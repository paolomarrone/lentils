import test from 'node:test';
import assert from 'node:assert/strict';

import { format_account_inventory, format_entry } from '../lentils-format.js';
import { parseAndBalanceLedger, accountById } from './helpers.js';

test('formatters print explicit total prices and dated lots', () => {
	const { statements, accounts } = parseAndBalanceLedger(`
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs

	2001-04-01 "buy etf"
		Assets:Etfs 10 DEMOFUND @@ 300.00 EUR
		Assets:Cash -300 EUR
	`);

	const record = statements.find(statement => statement.type === 'record');

	assert.equal(format_entry(record.entries[0]), '10 DEMOFUND @@ 300 EUR');
	assert.equal(format_account_inventory(accountById(accounts, 'Assets:Etfs')), '10 DEMOFUND @ 30 EUR (2001-04-01)');
});

test('formatters print explicit unit prices', () => {
	const { statements } = parseAndBalanceLedger(`
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs

	2001-04-01 "buy etf"
		Assets:Etfs 10 DEMOFUND @ 30 EUR
		Assets:Cash -300 EUR
	`);

	const record = statements.find(statement => statement.type === 'record');

	assert.equal(format_entry(record.entries[0]), '10 DEMOFUND @ 30 EUR');
});

test('account inventory prints cash balances alongside lots', () => {
	const { accounts } = parseAndBalanceLedger(`
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Broker

	2001-04-01 "seed"
		Assets:Cash 500 EUR
		Assets:Broker -500 EUR

	2001-04-02 "buy etf"
		Assets:Broker 10 DEMOFUND @@ 300.00 EUR
		Assets:Cash -300 EUR
	`);

	assert.equal(format_account_inventory(accountById(accounts, 'Assets:Cash')), '200 EUR');
	assert.equal(format_account_inventory(accountById(accounts, 'Assets:Broker')), '-500 EUR | 10 DEMOFUND @ 30 EUR (2001-04-02)');
});

test('rolled-up account inventory includes descendant balances and lots', () => {
	const { accounts } = parseAndBalanceLedger(`
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Broker

	2001-04-01 "seed"
		Assets:Cash 500 EUR
		Assets:Broker -500 EUR

	2001-04-02 "buy etf"
		Assets:Broker 10 DEMOFUND @@ 300.00 EUR
		Assets:Cash -300 EUR
	`);

	assert.equal(format_account_inventory(accountById(accounts, 'Assets').rolled), '-300 EUR | 10 DEMOFUND @ 30 EUR (2001-04-02)');
	assert.equal(accountById(accounts, 'Assets:Cash').rolled, undefined);
	assert.deepEqual(
		accountById(accounts, 'Assets').children.map(account => account.id).sort(),
		['Assets:Broker', 'Assets:Cash']
	);
});

test('rolled-up inventories are updated for every root touched by a record', () => {
	const { accounts } = parseAndBalanceLedger(`
	2000-01-01 open Assets:Cash
	2000-01-01 open Income:Salary

	2001-04-01 "salary"
		Income:Salary -100 EUR
		Assets:Cash 100 EUR
	`);

	assert.equal(format_account_inventory(accountById(accounts, 'Assets').rolled), '100 EUR');
	assert.equal(format_account_inventory(accountById(accounts, 'Income').rolled), '-100 EUR');
});
