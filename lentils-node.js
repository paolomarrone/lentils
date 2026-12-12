import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export { resolve, dirname, basename, relative } from 'node:path';
export const args = process.argv.slice(2);
export const exists = existsSync;
export function exit(code) {
	process.exitCode = code;
}
export const log = (...values) => console.log(...values);
export const error = value => console.error(value);
export const read_text = path => readFileSync(path, 'utf8');

export function is_main(meta) {
	const entry = process.argv[1];
	return entry && existsSync(entry) && realpathSync(entry) === realpathSync(fileURLToPath(meta.url));
}
