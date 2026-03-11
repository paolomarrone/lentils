import test from 'node:test';
import assert from 'node:assert/strict';

import { parseLedger, accountById, assertMessage } from './helpers.js';

test('open accounts default to the AVG booking method', () => {
	const { accounts } = parseLedger(`
		2000-01-01 open Assets:Etfs
		`);

	assert.equal(accountById(accounts, 'Assets:Etfs').booking_method, 'AVG');
	assert.deepEqual(accountById(accounts, 'Assets:Etfs').commodities, {});
});

test('global booking_method option applies to accounts without an explicit override', () => {
	const { options, accounts } = parseLedger(`
		option "booking_method" "FIFO"
		2000-01-01 open Assets:Etfs
		2000-01-01 open Assets:Bonds AVG
		`);

	assert.equal(options[0].name, 'booking_method');
	assert.equal(options[0].value, 'FIFO');
	assert.equal(accountById(accounts, 'Assets').booking_method, 'FIFO');
	assert.equal(accountById(accounts, 'Assets:Etfs').booking_method, 'FIFO');
	assert.equal(accountById(accounts, 'Assets:Bonds').booking_method, 'AVG');
});

test('accounts are linked into a parent-child tree', () => {
	const { accounts } = parseLedger(`
		2000-01-01 open Assets:Investments
		2000-01-01 open Assets:Investments:Etfs
		2000-01-01 open Assets:Investments:Bonds
		2000-01-01 open Assets:Investments:Etfs:Accumulating
		`);

	assert.equal(accountById(accounts, 'Assets:Investments:Etfs').parent, accountById(accounts, 'Assets:Investments'));
	assert.equal(accountById(accounts, 'Assets:Investments:Bonds').parent, accountById(accounts, 'Assets:Investments'));
	assert.equal(accountById(accounts, 'Assets:Investments:Etfs:Accumulating').parent, accountById(accounts, 'Assets:Investments:Etfs'));
	assert.deepEqual(
		accountById(accounts, 'Assets:Investments').children.map(account => account.id).sort(),
		['Assets:Investments:Bonds', 'Assets:Investments:Etfs']
	);
});

test('subaccounts inherit booking_method from the nearest ancestor account', () => {
	const { accounts } = parseLedger(`
		option "booking_method" "AVG"
		2000-01-01 open Assets:Investments FIFO
		2000-01-01 open Assets:Investments:Etfs
		2000-01-01 open Assets:Investments:Bonds AVG
		`);

	assert.equal(accountById(accounts, 'Assets').booking_method, 'AVG');
	assert.equal(accountById(accounts, 'Assets:Investments').parent, accountById(accounts, 'Assets'));
	assert.equal(accountById(accounts, 'Assets:Investments').booking_method, 'FIFO');
	assert.equal(accountById(accounts, 'Assets:Investments:Etfs').parent, accountById(accounts, 'Assets:Investments'));
	assert.equal(accountById(accounts, 'Assets:Investments:Etfs').booking_method, 'FIFO');
	assert.equal(accountById(accounts, 'Assets:Investments:Bonds').booking_method, 'AVG');
});

test('parse rejects a second booking_method option', () => {
	assertMessage(
		() => parseLedger(`
		option "booking_method" "AVG"
		option "booking_method" "FIFO"
		2000-01-01 open Assets:Etfs
		`),
		/duplicated option: booking_method/
	);
});

test('parse sorts statements by date', () => {
	const { statements } = parseLedger(`
		2001-01-03 "third"
		Assets:Cash 1 EUR
	2001-01-01 open Assets:Cash
	2001-01-02 "second"
		Assets:Cash -1 EUR
	`);

	assert.equal(statements[0].type, 'open');
	assert.equal(statements[1].info, '"second"');
	assert.equal(statements[2].info, '"third"');
});

test('parse normalizes prices to per-unit costs', () => {
	const { statements } = parseLedger(`
		2000-01-01 open Assets:Cash
		2000-01-01 open Assets:Etfs

		2001-01-01 "buy"
			Assets:Etfs 1 DEMOFUND @ 10 EUR
			Assets:Cash -10 EUR

		2001-01-02 "buy"
			Assets:Etfs 1 DEMOFUND @@ 10 EUR
			Assets:Cash -10 EUR
		`);

	const records = statements.filter(statement => statement.type === 'record');

	assert.equal(records[0].entries[0].cost_amount.toString(), '10');
	assert.equal(records[0].entries[0].cost_commodity, 'EUR');
	assert.equal(records[1].entries[0].cost_amount.toString(), '10');
	assert.equal(records[1].entries[0].cost_commodity, 'EUR');
});

test('parse rejects invalid lines', () => {
	assertMessage(
		() => parseLedger(`
		2000-01-01 nope Assets:Cash
		`),
		/Invalid line/
	);
});

test('parse rejects entries outside records', () => {
	assertMessage(
		() => parseLedger(`
		2000-01-01 open Assets:Cash
		Assets:Cash 1 EUR
		`),
		/entry for no record/
	);
});

test('parse rejects duplicate account openings', () => {
	assertMessage(
		() => parseLedger(`
		2000-01-01 open Assets:Cash
		2000-01-02 open Assets:Cash
		`),
		/account already open/
	);
});

test('parse rejects reopening a built-in root account', () => {
	assertMessage(
		() => parseLedger(`
		2000-01-01 open Assets
		`),
		/Assets account already open/
	);
});

test('parse rejects opening an orphan account', () => {
	assertMessage(
		() => parseLedger(`
		2000-01-01 open Assets:Investments:Etfs
		`),
		/opening an orphan account/
	);
});

test('parse rejects closing an unopened account', () => {
	assertMessage(
		() => parseLedger(`
		2000-01-01 close Assets:Cash
		`),
		/closing invalid account/
	);
});

test('parse rejects record entries for unopened accounts', () => {
	assertMessage(
		() => parseLedger(`
		2000-01-01 open Assets:Bank
		2001-01-01 "x"
			Assets:Cash 1 EUR
			Assets:Bank -1 EUR
		`),
		/account not open: Assets:Cash/
	);
});

test('parse rejects record entries for closed accounts', () => {
	assertMessage(
		() => parseLedger(`
		2000-01-01 open Assets:Cash
		2000-01-02 close Assets:Cash
		2001-01-01 "x"
			Assets:Cash 1 EUR
		`),
		/account not open: Assets:Cash/
	);
});

test('parse rejects balance assertions on closed accounts', () => {
	assertMessage(
		() => parseLedger(`
		2000-01-01 open Assets:Cash
		2000-01-02 close Assets:Cash
		2000-01-03 balance Assets:Cash 0 EUR
		`),
		/balancing invalid account/
	);
});
