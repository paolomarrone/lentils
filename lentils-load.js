import { readFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';

import { parse } from './lentils.js';

const include = /^\s*include\s+"([^"]+)"\s*(?:;.*)?$/;

function load(file, io = {}) {
	const read = io.readFileSync ?? readFileSync;
	const root = resolve(file);
	const base = dirname(root);
	const active = new Set();
	const loaded = new Set();
	const lines = [];

	function name(path) {
		return relative(base, path) || basename(path);
	}

	function expand(path, stack) {
		if (active.has(path)) {
			throw new Error(`Include cycle: ${[...stack, path].map(name).join(' -> ')}`);
		}
		if (loaded.has(path)) return;
		active.add(path);
		loaded.add(path);
		const source = read(path, 'utf8');
		for (const [index, text] of source.split('\n').entries()) {
			const match = include.exec(text);
			if (match) {
				expand(resolve(dirname(path), match[1]), [...stack, path]);
			} else {
				lines.push({ text, source: name(path), line: index + 1 });
			}
		}
		active.delete(path);
	}

	expand(root, []);
	let parsed;
	try {
		parsed = parse(lines.map(line => line.text).join('\n'));
	} catch (error) {
		const match = error.message.match(/^Parsing error at line (\d+):/);
		const origin = match && lines[Number(match[1]) - 1];
		if (!origin) throw error;
		throw new Error(error.message.replace(
			`Parsing error at line ${match[1]}:`, `Parsing error at ${origin.source}:${origin.line}:`
		), { cause: error });
	}
	for (const statement of parsed.statements) {
		const origin = lines[statement.line - 1];
		statement.source = origin.source;
		statement.line = origin.line;
	}
	return parsed;
}

export { load };
