import { parseLines } from './lentils.js';

const runtime = await import(typeof scriptArgs === 'undefined'
	? './lentils-node.js' : './lentils-quickjs.js');
const { basename, dirname, relative, resolve } = runtime;

const include = /^\s*include\s+"([^"]+)"\s*(?:;.*)?$/;

function load(file, io = {}) {
	const read = io.readFileSync ?? runtime.read_text;
	const root = resolve(file);
	const base = dirname(root);
	const active = new Set();
	const loaded = new Set();
	const lines = [];

	function name(path) {
		return relative(base, path) || basename(path);
	}

	function expand(path) {
		if (active.has(path)) {
			throw new Error(`Include cycle: ${[...active, path].map(name).join(' -> ')}`);
		}
		if (loaded.has(path)) return;
		active.add(path);
		loaded.add(path);
		const source = name(path);
		for (const [index, text] of read(path, 'utf8').split('\n').entries()) {
			const match = include.exec(text);
			if (match) {
				expand(resolve(dirname(path), match[1]));
			} else {
				lines.push({ text, source, line: index + 1 });
			}
		}
		active.delete(path);
	}

	expand(root);
	return parseLines(lines);
}

export { load, runtime };
