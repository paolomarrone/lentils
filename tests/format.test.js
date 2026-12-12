import test from 'node:test';
import assert from 'node:assert/strict';

import { format_account_inventory, format_entry } from '../lentils-format.js';
import { parseLedger, parseAndBalanceLedger, accountById } from './helpers.js';

test('formatters print normalized unit costs and dated lots', () => {
	const { statements, accounts } = parseAndBalanceLedger(`
	2000-01-01 open Assets
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs

	2001-04-01 "buy etf"
		Assets:Etfs 10 DEMOFUND {{300.00 EUR}}
		Assets:Cash -300 EUR
	`);

	const record = statements.find(statement => statement.type === 'record');

	assert.equal(format_entry(record.entries[0]), '10 DEMOFUND {30 EUR}');
	assert.equal(format_account_inventory(accountById(accounts, 'Assets:Etfs')), '10 DEMOFUND {30 EUR} (2001-04-01)');
});

test('formatters print explicit unit costs', () => {
	const { statements } = parseAndBalanceLedger(`
	2000-01-01 open Assets
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs

	2001-04-01 "buy etf"
		Assets:Etfs 10 DEMOFUND {30 EUR}
		Assets:Cash -300 EUR
	`);

	const record = statements.find(statement => statement.type === 'record');

	assert.equal(format_entry(record.entries[0]), '10 DEMOFUND {30 EUR}');
});

test('account inventory prints cash balances alongside lots', () => {
	const { accounts } = parseAndBalanceLedger(`
	2000-01-01 open Assets
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Broker

	2001-04-01 "seed"
		Assets:Cash 500 EUR
		Assets:Broker -500 EUR

	2001-04-02 "buy etf"
		Assets:Broker 10 DEMOFUND {{300.00 EUR}}
		Assets:Cash -300 EUR
	`);

	assert.equal(format_account_inventory(accountById(accounts, 'Assets:Cash')), '200 EUR');
	assert.equal(format_account_inventory(accountById(accounts, 'Assets:Broker')), '-500 EUR | 10 DEMOFUND {30 EUR} (2001-04-02)');
});

test('rolled-up account inventory includes descendant balances and lots', () => {
	const { accounts } = parseAndBalanceLedger(`
	2000-01-01 open Assets
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Broker

	2001-04-01 "seed"
		Assets:Cash 500 EUR
		Assets:Broker -500 EUR

	2001-04-02 "buy etf"
		Assets:Broker 10 DEMOFUND {{300.00 EUR}}
		Assets:Cash -300 EUR
	`);

	assert.equal(format_account_inventory(accountById(accounts, 'Assets').rolled), '-300 EUR | 10 DEMOFUND {30 EUR} (2001-04-02)');
	assert.equal(accountById(accounts, 'Assets:Cash').rolled, undefined);
	assert.deepEqual(
		accountById(accounts, 'Assets').children.map(account => account.id).sort(),
		['Assets:Broker', 'Assets:Cash']
	);
});

test('rolled-up inventories are updated for every root touched by a record', () => {
	const { accounts } = parseAndBalanceLedger(`
	2000-01-01 open Assets
	2000-01-01 open Income
	2000-01-01 open Assets:Cash
	2000-01-01 open Income:Salary

	2001-04-01 "salary"
		Income:Salary -100 EUR
		Assets:Cash 100 EUR
	`);

	assert.equal(format_account_inventory(accountById(accounts, 'Assets').rolled), '100 EUR');
	assert.equal(format_account_inventory(accountById(accounts, 'Income').rolled), '-100 EUR');
});

test('inventories retain unpriced units alongside lots of the same commodity', () => {
	const { accounts } = parseAndBalanceLedger(`
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 open Assets:Stock
		2000-01-02 "unpriced units"
			Assets:Stock 5 ABC
			Assets -2 ABC
			Equity -3 ABC
		2000-01-03 "priced units"
			Assets:Stock 10 ABC {2 EUR}
			Equity -20 EUR
	`);

	assert.equal(format_account_inventory(accountById(accounts, 'Assets:Stock')), '5 ABC | 10 ABC {2 EUR} (2000-01-03)');
	assert.equal(format_account_inventory(accountById(accounts, 'Assets').rolled), '3 ABC | 10 ABC {2 EUR} (2000-01-03)');
});

test('formatting keeps exact totals when unit costs or prices would lose precision', () => {
	const { statements, accounts } = parseAndBalanceLedger(`
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 "buy"
			Assets 3 ABC {{100 EUR}} @@ 101 EUR
			Equity -100 EUR
	`);
	const record = statements.find(statement => statement.type === 'record');
	const rendered = format_entry(record.entries[0]);
	assert.equal(rendered, '3 ABC {{100 EUR}} @@ 101 EUR');
	assert.equal(format_account_inventory(accountById(accounts, 'Assets')), '3 ABC {{100 EUR}} (2000-01-01)');
	const parsed = parseLedger(`2000-01-01 "copy"\nAssets ${rendered}`).statements[0].entries[0];
	assert.equal(parsed.cost.total_amount.toString(), '100');
	assert.equal(parsed.price.total_amount.toString(), '101');
});

test('formatted amounts stay in ledger syntax outside the usual decimal range', () => {
	const text = '0.00000001 TOKEN {1000000000000000000000 EUR} @ 0.00000002 USD';
	const parsed = parseLedger(`2000-01-01 "copy"\nAssets ${text}`);
	assert.equal(format_entry(parsed.statements[0].entries[0]), text);
});

test('formatting distinguishes conversions, sales, and transfers', () => {
	const { statements } = parseLedger(`
		2000-01-01 "annotations"
			Assets 100 USD @ 0.9 EUR
			Assets -2 ABC {} @ 50 EUR
			Assets 2 ABC {}
	`);
	assert.deepEqual(statements[0].entries.map(format_entry), [
		'100 USD @ 0.9 EUR', '-2 ABC {} @ 50 EUR', '2 ABC {}',
	]);
});
