import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { format } from 'node:util';
import { fileURLToPath } from 'node:url';

import { run } from '../lentils-cli.js';

test('balance command prints statements and accounts for a simple ledger', () => {
	const tempDir = mkdtempSync(join(tmpdir(), 'lentils-cli-'));
	const ledgerPath = join(tempDir, 'smoke.lentils');
	const output = [];

	writeFileSync(ledgerPath, `
option "booking_method" "FIFO"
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

test('register includes descendants and exact running balances in chronological posting order', () => {
	const result = runLedger(['register', 'ledger.lentils', 'Assets:Bank'], `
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

test('register shows investment units, annotations, inferred gains, and multiple inferred commodities', () => {
	const input = `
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
	const empty = runLedger(['register', 'ledger.lentils', 'Assets']);
	assert.equal(empty.status, 0);
	assert.deepEqual(empty.errors, []);
	assert.deepEqual(empty.output, ['Date\tDescription\tAccount\tPosting\tBalance']);

	const unknown = runLedger(['register', 'ledger.lentils', 'Assets:Missing']);
	assert.equal(unknown.status, 1);
	assert.deepEqual(unknown.output, []);
	assert.match(unknown.errors[0].message, /Unknown account: Assets:Missing/);
});

test('register validates the entire ledger before printing any rows', () => {
	for (const [invalid, message] of [
		['not a directive', /Parsing error/],
		['2000-01-03 balance Assets 0 EUR', /balance mismatch/],
		['2000-01-03 "unbalanced"\nExpenses 1 EUR', /doesn\'t balance to 0/],
	]) {
		const result = runLedger(['register', 'ledger.lentils', 'Assets'], `
			2000-01-02 "valid"
				Assets 1 EUR
				Equity
			${invalid}
		`);
		assert.equal(result.status, 1);
		assert.deepEqual(result.output, []);
		assert.match(result.errors[0].message, message);
	}
});

test('CLI requires exactly the arguments advertised for each command', () => {
	for (const args of [
		['register'], ['register', 'ledger.lentils'],
		['register', 'ledger.lentils', 'Assets', 'extra'],
		['parse', 'ledger.lentils', 'Assets'], ['balance', 'ledger.lentils', 'Assets'],
		['help', 'ledger.lentils'],
	]) {
		const result = runLedger(args);
		assert.equal(result.status, 1);
		assert.match(result.output.join('\n'), /Usage: lentils-cli register <file> <account>/);
	}
});

test('register supports prototype property names as commodities', () => {
	const result = runLedger(['register', 'ledger.lentils', 'Assets'], `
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
