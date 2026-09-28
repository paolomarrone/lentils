import test from 'node:test';
import assert from 'node:assert/strict';

import { parseLedger, evaluateLedger, accountById, assertMessage } from './helpers.js';

test('open accounts default to the AVG booking method', () => {
	const { accounts } = evaluateLedger(`
		2000-01-01 open Assets
		2000-01-01 open Assets:Etfs
		`);

	assert.equal(accountById(accounts, 'Assets:Etfs').booking_method, 'AVG');
	assert.deepEqual(Object.keys(accountById(accounts, 'Assets:Etfs').commodities), []);
});

test('global booking_method option applies to accounts without an explicit override', () => {
	const { options, accounts } = evaluateLedger(`
		option "booking_method" "FIFO"
		2000-01-01 open Assets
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
	const { accounts } = evaluateLedger(`
		2000-01-01 open Assets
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
	const { accounts } = evaluateLedger(`
		option "booking_method" "AVG"
		2000-01-01 open Assets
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

test('parse returns syntax without resolving accounts or inferring postings', () => {
	const parsed = parseLedger(`
		2000-01-01 "unresolved"
			Anything:AtAll
	`);

	assert.equal(parsed.accounts, undefined);
	assert.equal(parsed.statements[0].entries[0].account, 'Anything:AtAll');
	assert.equal(parsed.statements[0].entries[0].amount, undefined);
});

test('parse normalizes prices independently of costs', () => {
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

	assert.equal(records[0].entries[0].price.amount.toString(), '10');
	assert.equal(records[0].entries[0].price.commodity, 'EUR');
	assert.equal(records[1].entries[0].price.amount.toString(), '10');
	assert.equal(records[1].entries[0].price.commodity, 'EUR');
	assert.equal(records[0].entries[0].cost, undefined);
	assert.equal(records[1].entries[0].cost, undefined);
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

test('evaluate rejects duplicate account openings', () => {
	assertMessage(
		() => evaluateLedger(`
		2000-01-01 open Assets
		2000-01-02 open Assets
		`),
		/account already open/
	);
});

test('top-level accounts are explicit, arbitrary, and behave like other accounts', () => {
	const { accounts } = evaluateLedger(`
		2000-01-01 open Wallet FIFO
		2000-01-01 open Wallet:Cash
		2000-01-02 close Wallet:Cash
		2000-01-02 close Wallet
		2000-01-03 open Wallet
	`);

	assert.deepEqual(accounts.map(account => account.id), ['Wallet', 'Wallet:Cash']);
	assert.equal(accountById(accounts, 'Wallet').booking_method, 'FIFO');
	assert.equal(accountById(accounts, 'Wallet').open, true);
});

test('evaluate rejects opening an orphan account', () => {
	assertMessage(
		() => evaluateLedger(`
		2000-01-01 open Assets
		2000-01-01 open Assets:Investments:Etfs
		`),
		/opening an orphan account/
	);
});

test('evaluate rejects closing an unopened account', () => {
	assertMessage(
		() => evaluateLedger(`
		2000-01-01 close Assets
		`),
		/closing invalid account/
	);
});

test('evaluate rejects record entries for unopened accounts', () => {
	assertMessage(
		() => evaluateLedger(`
		2000-01-01 open Assets
		2000-01-01 open Assets:Bank
		2001-01-01 "x"
			Assets:Cash 1 EUR
			Assets:Bank -1 EUR
		`),
		/account not open: Assets:Cash/
	);
});

test('evaluate rejects record entries for closed accounts', () => {
	assertMessage(
		() => evaluateLedger(`
		2000-01-01 open Assets
		2000-01-01 open Assets:Cash
		2000-01-02 close Assets:Cash
		2001-01-01 "x"
			Assets:Cash 1 EUR
		`),
		/account not open: Assets:Cash/
	);
});

test('evaluate rejects balance assertions on closed accounts', () => {
	assertMessage(
		() => evaluateLedger(`
		2000-01-01 open Assets
		2000-01-01 open Assets:Cash
		2000-01-02 close Assets:Cash
		2000-01-03 balance Assets:Cash 0 EUR
		`),
		/balancing invalid account/
	);
});

test('parse rejects invalid calendar dates and times at their source line', () => {
	for (const date of [
		'2000-99-99', '2025-02-30', '1900-02-29', '2025-04-31', '2025-00-01', '2025-01-00',
		'2025-01-01 24:00', '2025-01-01 12:60', '2025-01-01 12:00:60', '2025-01-01 12:',
	]) {
		assertMessage(() => parseLedger(`; comment\n${date} "invalid"`), /Parsing error at line 2:.*Invalid (date|line)/);
	}
});

test('parse accepts leap days and sorts dates and times consistently', () => {
	const { statements } = parseLedger(`
		2000-02-29 00:30:01 "third"
		2000-02-29 00:30 "second"
		2000-02-29 "first"
	`);

	assert.deepEqual(statements.map(statement => statement.date.toISOString()), [
		'2000-02-29T00:00:00.000Z',
		'2000-02-29T00:30:00.000Z',
		'2000-02-29T00:30:01.000Z',
	]);
});

test('reopening an account cannot change its booking method', () => {
	assertMessage(() => evaluateLedger(`
		2000-01-01 open Assets
		2000-01-01 open Assets:Etfs FIFO
		2000-01-02 close Assets:Etfs
		2000-01-03 open Assets:Etfs AVG
	`), /cannot change booking method/);
});

test('costs, prices, and automatic lot booking are distinct annotations', () => {
	const { statements } = parseLedger(`
		2000-01-01 "buy"
			Assets 3 ABC {{+100 EUR}} @ +40 EUR
		2000-01-02 "sell"
			Assets -2 ABC {} @@ +80 EUR
	`);
	const buy = statements[0].entries[0];
	const sale = statements[1].entries[0];
	assert.equal(buy.cost.total_amount.toString(), '100');
	assert.equal(buy.cost.amount.toString(), '33.33333333333333333333');
	assert.equal(buy.price.total_amount.toString(), '120');
	assert.deepEqual(sale.cost, {});
	assert.equal(sale.price.amount.toString(), '40');
	assert.equal(sale.price.total_amount.toString(), '80');
});

test('parse rejects malformed or incomplete cost annotations', () => {
	for (const annotation of ['{{}}', '{10 EUR}}', '{{10 EUR}', '{10}', '{EUR}', '{10 EUR} {20 EUR}', '@ 10 EUR {20 EUR}']) {
		assertMessage(() => parseLedger(`2000-01-01 "bad"\nAssets 1 ABC ${annotation}`), /Parsing error at line 2/);
	}
});
