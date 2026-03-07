import test from 'node:test';
import assert from 'node:assert/strict';

import { parse, balance } from '../lentils.js';
import { format_account_inventory, format_entry } from '../lentils-format.js';

test('open accounts default to AVG lot method', () => {
	const { accounts } = parse(`
2000-01-01 open Assets:Etfs
`.trim());

	assert.equal(accounts['Assets:Etfs'].lot_method, 'AVG');
});

test('fills a missing posting from the transaction residual', () => {
	const { statements, accounts } = parse(`
2000-01-01 open Assets:Cash
2000-01-01 open Equity:Opening

2001-01-01 "Example opening balance"
	Equity:Opening -1000 EUR
	Assets:Cash
`.trim());

	balance(statements);

	const record = statements.find(statement => statement.type === 'record');

	assert.equal(record.entries.length, 2);
	assert.equal(record.entries[1].account.id, 'Assets:Cash');
	assert.equal(record.entries[1].amount.toString(), '1000');
	assert.equal(record.entries[1].currency, 'EUR');
	assert.equal(accounts['Assets:Cash'].EUR.toString(), '1000');
});

test('AVG buys merge into one lot with an updated weighted price', () => {
	const { statements, accounts } = parse(`
2000-01-01 open Assets:Cash
2000-01-01 open Assets:Etfs AVG

2001-01-01 "buy 1"
	Assets:Etfs 10 DEMOFUND @@ 100.00 EUR
	Assets:Cash -100 EUR

2001-01-02 "buy 2"
	Assets:Etfs 10 DEMOFUND @@ 300.00 EUR
	Assets:Cash -300 EUR
`.trim());

	balance(statements);

	assert.equal(accounts['Assets:Etfs'].lots.DEMOFUND.length, 1);
	assert.equal(accounts['Assets:Etfs'].lots.DEMOFUND[0].amount.toString(), '20');
	assert.equal(accounts['Assets:Etfs'].lots.DEMOFUND[0].cost_amount.toString(), '20');
	assert.equal(accounts['Assets:Etfs'].lots.DEMOFUND[0].date.toISOString().slice(0, 10), '2001-01-02');
});

test('AVG sales infer gains from weighted average cost and keep one aggregate lot', () => {
	const { statements, accounts } = parse(`
2000-01-01 open Assets:Cash
2000-01-01 open Assets:Etfs AVG
2000-01-01 open Income:CapitalGain

2001-01-01 "buy 1"
	Assets:Etfs 10 DEMOFUND @@ 100.00 EUR
	Assets:Cash -100 EUR

2001-01-02 "buy 2"
	Assets:Etfs 10 DEMOFUND @@ 300.00 EUR
	Assets:Cash -300 EUR

2001-01-03 "sell"
	Assets:Etfs -10 DEMOFUND @@ 500.00 EUR
	Assets:Cash 500 EUR
	Income:CapitalGain
`.trim());

	balance(statements);

	const sale = statements.filter(statement => statement.type === 'record').at(-1);

	assert.equal(sale.entries[2].account.id, 'Income:CapitalGain');
	assert.equal(sale.entries[2].amount.toString(), '-300');
	assert.equal(sale.entries[2].currency, 'EUR');
	assert.equal(accounts['Assets:Cash'].EUR.toString(), '100');
	assert.equal(accounts['Income:CapitalGain'].EUR.toString(), '-300');
	assert.equal(accounts['Assets:Etfs'].lots.DEMOFUND.length, 1);
	assert.equal(accounts['Assets:Etfs'].lots.DEMOFUND[0].amount.toString(), '10');
	assert.equal(accounts['Assets:Etfs'].lots.DEMOFUND[0].cost_amount.toString(), '20');
	assert.equal(accounts['Assets:Etfs'].lots.DEMOFUND[0].date.toISOString().slice(0, 10), '2001-01-02');
});

test('FIFO sales consume the oldest lots first', () => {
	const { statements, accounts } = parse(`
2000-01-01 open Assets:Cash
2000-01-01 open Assets:Bonds FIFO
2000-01-01 open Income:CapitalGain

2001-01-01 "buy 1"
	Assets:Bonds 10 DEMOBOND @@ 100.00 EUR
	Assets:Cash -100 EUR

2001-01-02 "buy 2"
	Assets:Bonds 10 DEMOBOND @@ 300.00 EUR
	Assets:Cash -300 EUR

2001-01-03 "sell"
	Assets:Bonds -10 DEMOBOND @@ 500.00 EUR
	Assets:Cash 500 EUR
	Income:CapitalGain
`.trim());

	balance(statements);

	const sale = statements.filter(statement => statement.type === 'record').at(-1);

	assert.equal(sale.entries[2].amount.toString(), '-400');
	assert.equal(accounts['Assets:Cash'].EUR.toString(), '100');
	assert.equal(accounts['Income:CapitalGain'].EUR.toString(), '-400');
	assert.equal(accounts['Assets:Bonds'].lots.DEMOBOND.length, 1);
	assert.equal(accounts['Assets:Bonds'].lots.DEMOBOND[0].amount.toString(), '10');
	assert.equal(accounts['Assets:Bonds'].lots.DEMOBOND[0].cost_amount.toString(), '30');
	assert.equal(accounts['Assets:Bonds'].lots.DEMOBOND[0].date.toISOString().slice(0, 10), '2001-01-02');
});

test('formatters print explicit total prices and dated lots', () => {
	const { statements, accounts } = parse(`
2000-01-01 open Assets:Cash
2000-01-01 open Assets:Etfs

2001-04-01 "buy etf"
	Assets:Etfs 10 DEMOFUND @@ 300.00 EUR
	Assets:Cash -300 EUR
`.trim());

	balance(statements);

	const record = statements.find(statement => statement.type === 'record');

	assert.equal(format_entry(record.entries[0]), '10 DEMOFUND @@ 300 EUR');
	assert.equal(format_account_inventory(accounts['Assets:Etfs']), '10 DEMOFUND @ 30 EUR (2001-04-01)');
});
