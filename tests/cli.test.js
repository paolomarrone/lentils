import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { format } from 'node:util';
import { fileURLToPath } from 'node:url';

import pkg from '../package.json' with { type: 'json' };
import { run } from '../lentils-cli.js';

test('balance command prints statements and accounts for a simple ledger', () => {
	const tempDir = mkdtempSync(join(tmpdir(), 'lentils-cli-'));
	const ledgerPath = join(tempDir, 'smoke.lentils');
	const output = [];

	writeFileSync(ledgerPath, `
option "booking_method" "FIFO"
2000-01-01 open Assets
2000-01-01 open Assets:Cash
2000-01-01 open Assets:Etfs

2001-01-01 "buy"
	Assets:Etfs 1 DEMOFUND {10 EUR}
	Assets:Cash -10 EUR
	`.trim());

	try {
		const exit_code = run(['balance', ledgerPath], {
			log: (...args) => {
				output.push(format(...args));
			},
		});
		const printed = output.join('\n');

		assert.equal(exit_code, 0);
		assert.match(printed, /^OPTION "booking_method" "FIFO"$/m);
		assert.match(printed, /^Statements:/m);
		assert.match(printed, /^2000-01-01 OPEN Assets:Etfs$/m);
		assert.match(printed, /^2001-01-01 "buy"$/m);
		assert.match(printed, /1 DEMOFUND \{10 EUR\}/);
		assert.match(printed, /^Accounts:/m);
		assert.match(printed, /Assets\s+-10 EUR \| 1 DEMOFUND \{10 EUR\} \(2001-01-01\)/);
		assert.match(printed, /Assets:Etfs\s+1 DEMOFUND \{10 EUR\} \(2001-01-01\)/);
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
	}
});

test('CLI loads ledger includes relative to the containing file', () => {
	const tempDir = mkdtempSync(join(tmpdir(), 'lentils-cli-'));
	const ledgerPath = join(tempDir, 'main.lentils');
	const output = [];

	writeFileSync(join(tempDir, 'accounts.lentils'), `
		2000-01-01 open Assets
		2000-01-01 open Equity
	`.trim());
	writeFileSync(ledgerPath, `
		include "accounts.lentils"
		2001-01-01 "included"
			Assets 3 EUR
			Equity
	`.trim());

	try {
		const exit_code = run(['balance', ledgerPath], {
			log: (...args) => output.push(format(...args)),
		});
		assert.equal(exit_code, 0);
		assert.match(output.join('\n'), /^Assets\s+3 EUR$/m);
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
	}
});

test('CLI runs through an installed-style symlink', () => {
	const tempDir = mkdtempSync(join(tmpdir(), 'lentils-cli-'));
	try {
		const bin = join(tempDir, 'lentils');
		symlinkSync(fileURLToPath(new URL('../lentils-cli.js', import.meta.url)), bin);
		const result = spawnSync(process.execPath, [bin, 'help'], { encoding: 'utf8' });
		assert.equal(result.status, 0);
		assert.equal(result.stderr, '');
		assert.match(result.stdout, /Usage:/);
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
	}
});

test('CLI flushes a large register to a pipe before exiting', () => {
	const directory = mkdtempSync(join(tmpdir(), 'lentils-cli-'));
	try {
		const file = join(directory, 'large.lentils');
		const description = 'x'.repeat(800000);
		writeFileSync(file, `2000-01-01 open A\n2000-01-01 open B\n2000-01-02 "${description}"\nA 1 EUR\nB\n`);
		const cli = fileURLToPath(new URL('../lentils-cli.js', import.meta.url));
		const result = spawnSync(process.execPath, [cli, 'register', file, 'A'], { encoding: 'utf8' });
		assert.equal(result.status, 0, result.stderr);
		assert.ok(result.stdout.endsWith(`"${description}"\tA\t1 EUR\t1 EUR\n`));
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test('CLI reports file read failures and returns an error code', () => {
	const errors = [];
	const failure = new Error('permission denied');
	const result = run(['balance', 'unreadable.lentils'], {
		existsSync: () => true,
		readFileSync: () => { throw failure; },
		error: error => errors.push(error),
	});

	assert.equal(result, 1);
	assert.deepEqual(errors, [failure]);
});

test('CLI can be imported from stdin without running a command', () => {
	const result = spawnSync(process.execPath, ['--input-type=module', '-'], {
		input: `import { run } from ${JSON.stringify(new URL('../lentils-cli.js', import.meta.url).href)}; console.log(typeof run);`,
		encoding: 'utf8',
	});
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stdout, 'function\n');
});

function runLedger(args, input = '') {
	const output = [];
	const errors = [];
	const status = run(args, {
		existsSync: () => true,
		readFileSync: () => input,
		log: (...args) => output.push(format(...args)),
		error: error => errors.push(error),
	});
	return { status, output, errors };
}

test('CLI reports the package version without a ledger', () => {
	assert.deepEqual(runLedger(['--version']), {
		status: 0, output: [`lentils ${pkg.version}`], errors: [],
	});
});

test('CLI displays commodity declarations and quoted properties in parse and balance output', () => {
	for (const command of ['parse', 'balance']) {
		const result = runLedger([command, 'ledger.lentils'], String.raw`
			2000-01-01 09:30 commodity DEMOFUND
				name: "Demo \"fund\"; example"
				yahoo: "DEMO.DE"
				note: "first\nsecond"
				empty: ""
		`);
		assert.equal(result.status, 0);
		assert.deepEqual(result.errors, []);
		assert.deepEqual(result.output.slice(1, 6), [
			'2000-01-01 09:30:00 COMMODITY DEMOFUND',
			'\tname: "Demo \\"fund\\"; example"',
			'\tyahoo: "DEMO.DE"',
			'\tnote: "first\\nsecond"',
			'\tempty: ""',
		]);
	}
});

test('CLI prints document paths, flags and links without reading attachments', () => {
	const source = `
		2000-01-01 open Bank
		2000-01-01 open Income
		2000-01-02 document Bank "invoice 42.pdf" ^invoice-42
		2000-01-03 ! "Payment" #work ^invoice-42
			Bank 10 EUR
			Income
	`;
	for (const command of ['parse', 'balance']) {
		const result = runLedger([command, 'ledger.lentils'], source);
		assert.equal(result.status, 0);
		assert.ok(result.output.includes('2000-01-02 DOCUMENT Bank "invoice 42.pdf" ^invoice-42'));
		assert.ok(result.output.includes('2000-01-03 ! "Payment" #work ^invoice-42'));
	}
	const result = runLedger(['register', 'ledger.lentils', 'Bank'], source);
	assert.deepEqual(result.output.slice(1), ['2000-01-03 00:00:00\t! "Payment" ^invoice-42\tBank\t10 EUR\t10 EUR']);
});

test('CLI prints price and balance decimals without losing statement times', () => {
	const result = runLedger(['parse', 'ledger.lentils'], `
		2000-01-01 open Holdings
		2000-01-02 09:30:15 price TOKEN 0.123456789012345678901 EUR
		2000-01-02 10:00 balance Holdings 0 EUR
		2000-01-02 11:00 balance Holdings 0.01 EUR ~ 0.01
	`);
	assert.equal(result.status, 0);
	assert.deepEqual(result.output.slice(-3), [
		'2000-01-02 09:30:15 PRICE TOKEN 0.123456789012345678901 EUR',
		'2000-01-02 10:00:00 BALANCE Holdings EUR 0',
		'2000-01-02 11:00:00 BALANCE Holdings EUR 0.01 ~ 0.01',
	]);
});

test('register includes descendants and exact running balances in chronological posting order', () => {
	const result = runLedger(['register', 'ledger.lentils', 'Assets:Bank'], `
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 open Expenses
		2000-01-01 open Assets:Bank
		2000-01-01 open Assets:Bank:Checking
		2000-01-01 open Assets:Banking
		2000-01-02 09:00 "deposit"
			Assets:Bank:Checking 0.1 EUR
			Assets:Bank 0.2 EUR
			Assets:Banking 99 EUR
			Equity
		2000-01-02 08:00 "dollars"
			Assets:Bank 2 USD
			Equity
		2000-01-02 09:00 "move"
			Assets:Bank:Checking -0.1 EUR
			Assets:Bank 0.1 EUR
		2000-01-03 close Assets:Bank:Checking
		2000-01-04 open Assets:Bank:Checking
		2000-01-04 "reopened"
			Assets:Bank:Checking 0.4 EUR
			Equity
		2000-01-05 close Assets:Bank:Checking
		2000-01-05 "spend"
			Assets:Bank -2 USD
			Expenses
	`);

	assert.equal(result.status, 0);
	assert.deepEqual(result.errors, []);
	assert.equal(result.output[0], 'Date\tDescription\tAccount\tPosting\tBalance');
	assert.deepEqual(result.output.slice(1).map(line => line.split('\t')), [
		['2000-01-02 08:00:00', '"dollars"', 'Assets:Bank', '2 USD', '2 USD'],
		['2000-01-02 09:00:00', '"deposit"', 'Assets:Bank:Checking', '0.1 EUR', '0.1 EUR'],
		['2000-01-02 09:00:00', '"deposit"', 'Assets:Bank', '0.2 EUR', '0.3 EUR'],
		['2000-01-02 09:00:00', '"move"', 'Assets:Bank:Checking', '-0.1 EUR', '0.2 EUR'],
		['2000-01-02 09:00:00', '"move"', 'Assets:Bank', '0.1 EUR', '0.3 EUR'],
		['2000-01-04 00:00:00', '"reopened"', 'Assets:Bank:Checking', '0.4 EUR', '0.7 EUR'],
		['2000-01-05 00:00:00', '"spend"', 'Assets:Bank', '-2 USD', '0 USD'],
	]);
});

test('register date filters keep historical running balances and include the whole final day', () => {
	const result = runLedger([
		'register', 'ledger.lentils', 'Assets',
		'--from', '2000-01-02', '--to', '2000-01-03',
	], `
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 23:59 "before"
			Assets 10 EUR
			Equity
		2000-01-02 "first"
			Assets 2 EUR
			Equity
		2000-01-03 23:59:59 "last"
			Assets -4 EUR
			Equity
		2000-01-04 "after"
			Assets 1 EUR
			Equity
	`);

	assert.equal(result.status, 0);
	assert.deepEqual(result.errors, []);
	assert.deepEqual(result.output.slice(1).map(line => line.split('\t')), [
		['2000-01-02 00:00:00', '"first"', 'Assets', '2 EUR', '12 EUR'],
		['2000-01-03 23:59:59', '"last"', 'Assets', '-4 EUR', '8 EUR'],
	]);
});

test('balance at a date includes that whole day and excludes later statements', () => {
	const result = runLedger(['balance', 'ledger.lentils', '--at', '2000-01-02'], `
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 "before"
			Assets 5 EUR
			Equity
		2000-01-02 23:59:59 "last"
			Assets 3 EUR
			Equity
		2000-01-03 "after"
			Assets 7 EUR
			Equity
	`);

	assert.equal(result.status, 0);
	assert.deepEqual(result.errors, []);
	assert.match(result.output.join('\n'), /^Assets\s+8 EUR$/m);
	assert.doesNotMatch(result.output.join('\n'), /"after"/);
});

test('register shows investment units, annotations, inferred gains, and multiple inferred commodities', () => {
	const input = `
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 open Income
		2000-01-01 open Assets:Cash
		2000-01-01 open Assets:Broker FIFO
		2000-01-02 "seed"
			Assets:Cash 100 EUR
			Assets:Cash 20 USD
			Equity
		2000-01-03 "buy"
			Assets:Broker 2 ABC {10 EUR}
			Assets:Cash -20 EUR
		2000-01-04 "sell"
			Assets:Broker -1 ABC {} @ 15 EUR
			Assets:Cash 15 EUR
			Income
	`;
	for (const [account, expected] of [
		['Assets:Broker', [['2 ABC {10 EUR}', '2 ABC'], ['-1 ABC {} @ 15 EUR', '1 ABC']]],
		['Income', [['-5 EUR', '-5 EUR']]],
		['Equity', [['-100 EUR', '-100 EUR'], ['-20 USD', '-20 USD']]],
	]) {
		const result = runLedger(['register', 'ledger.lentils', account], input);
		assert.equal(result.status, 0);
		assert.deepEqual(result.errors, []);
		assert.deepEqual(result.output.slice(1).map(line => line.split('\t').slice(3)), expected);
	}
});

test('register handles empty accounts and rejects unknown accounts', () => {
	const input = '2000-01-01 open Assets';
	const empty = runLedger(['register', 'ledger.lentils', 'Assets'], input);
	assert.equal(empty.status, 0);
	assert.deepEqual(empty.errors, []);
	assert.deepEqual(empty.output, ['Date\tDescription\tAccount\tPosting\tBalance']);

	const unknown = runLedger(['register', 'ledger.lentils', 'Assets:Missing'], input);
	assert.equal(unknown.status, 1);
	assert.deepEqual(unknown.output, []);
	assert.match(unknown.errors[0].message, /Unknown account: Assets:Missing/);
});

test('report commands validate the entire ledger before printing, even with date filters', () => {
	for (const [invalid, message] of [
		['not a directive', /Parsing error/],
		['2000-01-03 balance Assets 0 EUR', /balance mismatch/],
		['2000-01-03 "unbalanced"\nExpenses 1 EUR', /doesn\'t balance to 0/],
		['2000-01-03 commodity EUR\n2000-01-04 commodity EUR', /duplicated commodity: EUR/],
	]) {
		for (const args of [
			['register', 'ledger.lentils', 'Assets', '--to', '2000-01-02'],
			['balance', 'ledger.lentils', '--at', '2000-01-02'],
		]) {
			const result = runLedger(args, `
				2000-01-01 open Assets
				2000-01-01 open Equity
				2000-01-01 open Expenses
				2000-01-02 "valid"
					Assets 1 EUR
					Equity
				${invalid}
			`);
			assert.equal(result.status, 1);
			assert.deepEqual(result.output, []);
			assert.match(result.errors[0].message, message);
		}
	}
});

test('CLI requires exactly the arguments advertised for each command', () => {
	for (const args of [
		['register'], ['register', 'ledger.lentils'],
		['register', 'ledger.lentils', 'Assets', 'extra'],
		['register', 'ledger.lentils', 'Assets', '--at', '2000-01-01'],
		['parse', 'ledger.lentils', 'Assets'], ['balance', 'ledger.lentils', 'Assets'],
		['balance', 'ledger.lentils', '--from', '2000-01-01'],
		['help', 'ledger.lentils'], ['--version', 'ledger.lentils'],
	]) {
		const result = runLedger(args);
		assert.equal(result.status, 1);
		assert.match(result.output.join('\n'), /lentils register <file> <account>/);
	}
});

test('CLI rejects invalid report dates and reversed ranges', () => {
	for (const [args, message] of [
		[['balance', 'ledger.lentils', '--at', '2000-02-30'], /Invalid date/],
		[[
			'register', 'ledger.lentils', 'Assets',
			'--from', '2000-01-02', '--to', '2000-01-01',
		], /--from must not be after --to/],
	]) {
		const result = runLedger(args);
		assert.equal(result.status, 1);
		assert.deepEqual(result.output, []);
		assert.match(result.errors[0].message, message);
	}
});

test('register supports prototype property names as commodities', () => {
	const result = runLedger(['register', 'ledger.lentils', 'Assets'], `
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 "seed"
			Assets 1 constructor
			Assets 2 __proto__
			Assets 3 constructor
			Equity
	`);
	assert.equal(result.status, 0);
	assert.deepEqual(result.errors, []);
	assert.deepEqual(result.output.slice(1).map(line => line.split('\t')[4]), [
		'1 constructor', '2 __proto__', '4 constructor',
	]);
});
