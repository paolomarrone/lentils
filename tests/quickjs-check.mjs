import * as std from 'std';
import * as os from 'os';
import pkg from '../package.json' with { type: 'json' };
import { run } from '../lentils-cli.js';
import { load } from '../lentils-load.js';
import { evaluate } from '../lentils.js';
import { valuation_register } from '../lentils-value.js';
import { resolve } from '../lentils-quickjs.js';

let checks = 0;
function check(value, message) {
	if (!value) throw new Error(message);
	checks++;
}

function rejects(fn, pattern) {
	try {
		fn();
	} catch (error) {
		check(pattern.test(error.message), error.message);
		return;
	}
	throw new Error(`expected error: ${pattern}`);
}

function command(args) {
	const output = [], errors = [];
	const status = run(args, {
		log: (...args) => output.push(args.join(' ')),
		error: error => errors.push(String(error)),
	});
	return { status, output: output.join('\n'), errors: errors.join('\n') };
}

const directory = resolve(std.getenv('TMPDIR') || '/tmp', `lentils-qjs-${os.getpid()}`);
check(os.mkdir(directory, 0o700) === 0, 'create test directory');
const files = [];
let nested = false;
function write(name, text) {
	const path = `${directory}/${name}`;
	const file = std.open(path, 'w');
	if (!file) throw new Error(`create ${path}`);
	if (!files.includes(path)) files.push(path);
	file.puts(text);
	check(file.close() === 0, `write ${path}`);
}

try {
	check(os.mkdir(`${directory}/nested`, 0o700) === 0, 'create nested directory');
	nested = true;
	write('accounts.lentils', '2040-01-01 open Assets\n2040-01-01 open Equity\n');
	write('città #.lentils', '2040-01-02 ! "caffè" #demo ^receipt-1\nAssets 0.1 EUR\nEquity\n');
	write('nested/records.lentils', 'include "../città #.lentils"\n2040-01-03 "second"\nAssets 0.2 EUR\nEquity\n');
	write('main.lentils', `option "currency" "EUR"
include "accounts.lentils"
include "nested/records.lentils"
include "nested/../città #.lentils"
include "${directory}/accounts.lentils"
2040-01-02 document Assets "caffè.pdf" ^receipt-1
2040-01-03 balance Assets 0.3 EUR
`);
	const main = `${directory}/main.lentils`;
	const parsed = load(main);
	check(parsed.statements.length === 6, 'include each resolved path once');
	check(parsed.statements[2].source === 'città #.lentils', 'included source filename');
	check(parsed.statements[2].line === 1, 'included source line');
	const ledger = evaluate(parsed);
	check(ledger.options[0].name === 'currency' && ledger.options[0].value === 'EUR', 'reference currency');
	check(ledger.accounts.find(a => a.id === 'Assets').commodities.EUR.toString() === '0.3', 'exact decimal addition');
	const valued = valuation_register(ledger, 'Assets', 'EUR');
	check(valued.closing.toString() === '0.3', 'exact valuation');
	const balance = command(['balance', main]);
	check(balance.status === 0 && !balance.errors, 'balance command');
	check(balance.output.includes('! "caffè" #demo ^receipt-1'), 'UTF-8, flag, tags and links');
	check(balance.output.includes('DOCUMENT Assets "caffè.pdf" ^receipt-1'), 'document reference');
	check(/Assets\s+0\.3 EUR/.test(balance.output), 'balance output');
	const at = command(['balance', main, '--at', '2040-01-02']);
	check(at.status === 0 && /Assets\s+0\.1 EUR/.test(at.output), 'balance date filter after 2038');
	const register = command(['register', main, 'Assets', '--from', '2040-01-03', '--to', '2040-01-03']);
	check(register.status === 0 && register.output.split('\n').length === 2, 'register date range');
	check(register.output.endsWith('0.2 EUR\t0.3 EUR'), 'register keeps prior balance');
	check(command(['parse', main]).status === 0, 'parse command');
	check(command(['help']).status === 0, 'help command');
	const version = command(['--version']);
	check(version.status === 0 && version.output === `lentils ${pkg.version}`, 'package version');
	check(command(['balance', main, '--at', '2040-02-30']).status === 1, 'invalid report date');
	check(command(['balance', `${directory}/missing`]).status === 1, 'missing ledger');
	check(command(['balance', directory]).status === 1, 'directory is not a ledger');

	write('a.lentils', 'include "b.lentils"\n');
	write('b.lentils', 'include "./a.lentils"\n');
	rejects(() => load(`${directory}/a.lentils`), /Include cycle: a\.lentils -> b\.lentils -> a\.lentils/);
	write('broken.lentils', 'include "nested/bad.lentils"\n');
	write('nested/bad.lentils', '; comment\nnot a directive\n');
	rejects(() => load(`${directory}/broken.lentils`), /Parsing error at nested\/bad\.lentils:2:/);
	write('missing.lentils', 'include "absent.lentils"\n');
	rejects(() => load(`${directory}/missing.lentils`), /absent\.lentils/);

	check(resolve('a', '..', 'b') === resolve('b'), 'relative path normalization');
	check(resolve(directory, '/a', '../b') === '/b', 'absolute path overrides base');
	check(resolve('/..', '..') === '/', 'parent of root');
	print(`${checks} QuickJS integration checks passed`);
} finally {
	for (const path of files) os.remove(path);
	if (nested) os.remove(`${directory}/nested`);
	os.remove(directory);
}
