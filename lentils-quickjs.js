import * as std from 'std';
import * as os from 'os';

export const args = scriptArgs.slice(1);
export const exists = path => os.stat(path)[1] === 0;
export const exit = code => std.exit(code);
export const is_main = meta => meta.main;
export const log = (...values) => std.out.puts(values.join(' ') + '\n');
export const error = value => std.err.puts(String(value) + '\n');

export function read_text(path) {
	const errors = {};
	const file = std.open(path, 'r', errors);
	if (!file) throw new Error(`${path}: ${std.strerror(errors.errno)}`);
	try {
		const text = file.readAsString();
		if (file.error()) throw new Error(`${path}: read failed`);
		return text;
	} finally {
		file.close();
	}
}

// Includes use lexical paths, so missing files retain their original names.
export function resolve(...paths) {
	let path = '';
	for (const part of paths) {
		path = part.startsWith('/') || !path ? part : `${path}/${part}`;
	}
	if (!path.startsWith('/')) {
		const [cwd, error] = os.getcwd();
		if (error) throw new Error(`getcwd: ${std.strerror(-error)}`);
		path = `${cwd}/${path}`;
	}
	const parts = [];
	for (const part of path.split('/')) {
		if (part === '..') parts.pop();
		else if (part && part !== '.') parts.push(part);
	}
	return '/' + parts.join('/');
}

export function dirname(path) {
	return path.slice(0, path.lastIndexOf('/')) || '/';
}

export function basename(path) {
	return path.slice(path.lastIndexOf('/') + 1);
}

export function relative(base, path) {
	const a = resolve(base).split('/').filter(Boolean);
	const b = resolve(path).split('/').filter(Boolean);
	let i = 0;
	while (i < a.length && i < b.length && a[i] === b[i]) i++;
	return [...Array(a.length - i).fill('..'), ...b.slice(i)].join('/');
}
