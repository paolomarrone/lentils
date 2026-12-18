import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluate } from '../lentils.js';
import { parseLedger, parseAndBalanceLedger, accountById, assertMessage } from './helpers.js';

test('currency prices convert postings without creating lots or restricting spending', () => {
	const { accounts } = parseAndBalanceLedger(`
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 open Expenses
		2000-01-01 "seed"
			Assets 100 EUR
			Equity -100 EUR
		2000-01-02 "exchange"
			Assets 100 USD @ +0.9 EUR
			Assets -90 EUR
		2000-01-03 "spend"
			Assets -20 USD
			Expenses 20 USD
		2000-01-04 "exchange back"
			Assets -10 USD @@ +9 EUR
			Assets 9 EUR
	`);
	const cash = accountById(accounts, 'Assets');
	assert.equal(cash.commodities.USD.toString(), '70');
	assert.equal(cash.commodities.EUR.toString(), '19');
	assert.deepEqual(Object.keys(cash.lots), []);
});

test('acquisition cost controls inventory and balancing independently of price', () => {
	const { accounts } = parseAndBalanceLedger(`
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 "buy"
			Assets 2 ABC {10 EUR} @ 15 EUR
			Equity -20 EUR
	`);
	assert.equal(accountById(accounts, 'Assets').lots.ABC[0].total_cost_amount.toString(), '20');
});

test('FIFO transfers retain dates, exact totals, and order when later sold', () => {
	const ledger = parseLedger(`
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 open Income
		2000-01-01 open Assets:Source FIFO
		2000-01-01 open Assets:Target FIFO
		2000-01-02 "buy source"
			Assets:Source 3 ABC {{100 EUR}}
			Equity -100 EUR
		2000-01-03 "buy target"
			Assets:Target 1 ABC {50 EUR}
			Equity -50 EUR
		2000-01-04 "buy source again"
			Assets:Source 2 ABC {40 EUR}
			Equity -80 EUR
		2000-01-05 "move across lots, recipient first"
			Assets:Target 4 ABC {}
			Assets:Source -4 ABC {}
		2000-01-06 "sell oldest transferred units"
			Assets:Target -2 ABC {} @ 50 EUR
			Assets 100 EUR
			Income
	`);
	for (let i = 0; i < 2; i++) {
		const evaluated = evaluate(ledger);
		const source = accountById(evaluated.accounts, 'Assets:Source');
		const target = accountById(evaluated.accounts, 'Assets:Target');
		assert.equal(source.commodities.ABC.toString(), '1');
		assert.equal(source.lots.ABC[0].total_cost_amount.toString(), '40');
		assert.equal(target.commodities.ABC.toString(), '3');
		assert.deepEqual(target.lots.ABC.map(lot => [lot.date.toISOString().slice(0, 10), lot.total_cost_amount.toString()]), [
			['2000-01-02', '33.33333333333333333333'], ['2000-01-03', '50'], ['2000-01-04', '40'],
		]);
		assert.equal(accountById(evaluated.accounts, 'Income').commodities.EUR.toString(), '-33.33333333333333333333');
		assert.equal(accountById(evaluated.accounts, 'Assets').rolled.commodities.ABC.toString(), '4');
	}
});

test('AVG transfers preserve basis and merge using the receiving booking method', () => {
	for (const method of ['AVG', 'FIFO']) {
		const { accounts } = parseAndBalanceLedger(`
			2000-01-01 open Assets
			2000-01-01 open Equity
			2000-01-01 open Assets:Source AVG
			2000-01-01 open Assets:Target ${method}
			2000-01-02 "buy"
				Assets:Source 10 ABC {10 EUR}
				Equity -100 EUR
			2000-01-03 "buy again"
				Assets:Source 10 ABC {30 EUR}
				Equity -300 EUR
			2000-01-04 "buy target"
				Assets:Target 5 ABC {40 EUR}
				Equity -200 EUR
			2000-01-05 "transfer"
				Assets:Source -10 ABC {}
				Assets:Target 10 ABC {}
		`);
		const source = accountById(accounts, 'Assets:Source');
		const target = accountById(accounts, 'Assets:Target');
		assert.equal(source.lots.ABC[0].total_cost_amount.toString(), '200');
		assert.equal(target.commodities.ABC.toString(), '15');
		assert.equal(target.lots.ABC.reduce((sum, lot) => sum.plus(lot.total_cost_amount), source.lots.ABC[0].total_cost_amount).toString(), '600');
		assert.deepEqual(target.lots.ABC.map(lot => lot.date.toISOString().slice(0, 10)),
			method === 'AVG' ? ['2000-01-04'] : ['2000-01-03', '2000-01-04']);
	}
});

test('splitting a transfer preserves the exact total cost', () => {
	const { accounts } = parseAndBalanceLedger(`
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 open Assets:Source FIFO
		2000-01-01 open Assets:First FIFO
		2000-01-01 open Assets:Second FIFO
		2000-01-02 "buy"
			Assets:Source 3 ABC {{100 EUR}}
			Equity -100 EUR
		2000-01-03 "split"
			Assets:First 1 ABC {}
			Assets:Source -3 ABC {}
			Assets:Second 2 ABC {}
	`);
	const first = accountById(accounts, 'Assets:First').lots.ABC[0];
	const second = accountById(accounts, 'Assets:Second').lots.ABC[0];
	assert.equal(first.total_cost_amount.toString(), '33.33333333333333333333');
	assert.equal(second.total_cost_amount.toString(), '66.66666666666666666667');
	assert.equal(first.total_cost_amount.plus(second.total_cost_amount).toString(), '100');
	assert.equal(accountById(accounts, 'Assets:Source').lots.ABC, undefined);
});

test('a partial transfer cannot round past the cost of the whole lot', () => {
	const { accounts } = parseAndBalanceLedger(`
		2000-01-01 open A
		2000-01-01 open B
		2000-01-01 open Cash
		2000-01-02 "buy"
			A 10 TOKEN {{0.000000000000000000006 EUR}}
			Cash
		2000-01-03 "transfer"
			A -9 TOKEN {}
			B 9 TOKEN {}
	`);
	const remaining = accountById(accounts, 'A').lots.TOKEN[0];
	const moved = accountById(accounts, 'B').lots.TOKEN[0];
	assert.ok(remaining.total_cost_amount.eq('6e-22'));
	assert.ok(moved.total_cost_amount.eq('5.4e-21'));
});

test('selling almost a whole lot at cost preserves the exact cost of the remainder', () => {
	for (const method of ['AVG', 'FIFO']) {
		const { accounts } = parseAndBalanceLedger(`
			2000-01-01 open Fund ${method}
			2000-01-01 open Cash
			2000-01-02 "buy"
				Fund 2 TOKEN {1 EUR}
				Cash -2 EUR
			2000-01-03 "sell"
				Fund -1.999999999999999999999 TOKEN {} @ 1 EUR
				Cash 1.999999999999999999999 EUR
		`);
		const lot = accountById(accounts, 'Fund').lots.TOKEN[0];
		assert.ok(lot.amount.eq('1e-21'));
		assert.ok(lot.total_cost_amount.eq('1e-21'));
	}
});

test('splitting a lot with a recurring unit cost preserves both quantities and total cost', () => {
	for (const quantity of ['0.000000000000000000001', '1', '2', '2.999999999999999999999']) {
		const { accounts } = parseAndBalanceLedger(`
			2000-01-01 open A
			2000-01-01 open B
			2000-01-01 open Cash
			2000-01-02 "buy"
				A 3 TOKEN {{1 EUR}}
				Cash
			2000-01-03 "transfer"
				A -${quantity} TOKEN {}
				B ${quantity} TOKEN {}
		`);
		const a = accountById(accounts, 'A').lots.TOKEN[0];
		const b = accountById(accounts, 'B').lots.TOKEN[0];
		assert.ok(b.amount.eq(quantity));
		assert.ok(a.amount.plus(b.amount).eq(3));
		assert.ok(a.total_cost_amount.gt(0) && b.total_cost_amount.gt(0));
		assert.ok(a.total_cost_amount.plus(b.total_cost_amount).eq(1));
	}
});

test('FIFO transfers retain lots with different cost commodities', () => {
	const { accounts } = parseAndBalanceLedger(`
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 open Assets:Source FIFO
		2000-01-01 open Assets:Target FIFO
		2000-01-02 "buy"
			Assets:Source 1 __proto__ {10 constructor}
			Equity -10 constructor
		2000-01-03 "buy again"
			Assets:Source 1 __proto__ {20 EUR}
			Equity -20 EUR
		2000-01-04 "transfer"
			Assets:Source -2 __proto__ {}
			Assets:Target 2 __proto__ {}
	`);
	assert.deepEqual(accountById(accounts, 'Assets:Target').lots.__proto__.map(lot => lot.cost_commodity), ['constructor', 'EUR']);
});

const holdings = `
2000-01-01 open Assets
2000-01-01 open Equity
2000-01-01 open Assets:Source
2000-01-01 open Assets:Target
2000-01-02 "buy"
	Assets:Source 2 ABC {10 EUR}
	Equity -20 EUR
2000-01-03 "move"
`;

test('transfers require matching quantities and explicit receiving postings', () => {
	for (const [postings, error] of [
		['Assets:Source -2 ABC {}\nAssets:Target 1 ABC {}', /unmatched transfer/],
		['Assets:Source -1 ABC {}\nAssets:Target 2 ABC {}', /insufficient lots/],
		['Assets:Source -3 ABC {}\nAssets:Target 3 ABC {}', /insufficient lots/],
		['Assets:Target 1 ABC {}', /insufficient lots/],
		['Assets:Source -1 ABC {}\nAssets:Target 1 ABC', /unmatched transfer/],
		['Assets:Source -1 ABC {}\nAssets:Target 1 ABC {} @ 10 EUR', /receiving transfers cannot have a price/],
		['Assets:Source -1 ABC {10 EUR}\nAssets:Target 1 ABC {}', /use \{\} for costed reductions/],
	]) {
		assertMessage(() => parseAndBalanceLedger(holdings + postings), error);
	}
});

test('uncosted units remain spendable alongside costed holdings', () => {
	const source = `
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 open Expenses
		2000-01-01 "buy"
			Assets 3 ABC {10 EUR}
			Equity -30 EUR
		2000-01-02 "uncosted units"
			Assets 2 ABC
			Equity -2 ABC
		2000-01-03 "spend uncosted units"
			Assets -2 ABC
			Expenses 2 ABC
	`;
	const { accounts } = parseAndBalanceLedger(source);
	assert.equal(accountById(accounts, 'Assets').lots.ABC[0].amount.toString(), '3');
	for (const price of ['', '@ 10 EUR']) {
		assertMessage(() => parseAndBalanceLedger(source + `\n2000-01-04 "missing cost marker"\nAssets -1 ABC ${price}\nExpenses`), /use \{\} to reduce costed holdings/);
	}
});

test('cost and price annotations reject negative values and zero quantities', () => {
	const accounts = '2000-01-01 open Assets\n2000-01-01 open Equity\n';
	for (const annotation of ['{ -10 EUR }', '{{-10 EUR}}', '@ -10 EUR', '@@ -10 EUR', '{10 EUR} @ -20 EUR']) {
		assertMessage(() => parseAndBalanceLedger(`${accounts}2000-01-01 "bad"\nAssets 1 ABC ${annotation}\nEquity`), /must be non-negative/);
	}
	for (const annotation of ['{10 EUR}', '{{10 EUR}}', '@ 10 EUR', '@@ 10 EUR', '{}']) {
		assertMessage(() => parseAndBalanceLedger(`${accounts}2000-01-01 "bad"\nAssets 0 ABC ${annotation}\nEquity`), /require non-zero units/);
	}
});

test('costs and prices cannot rebalance a commodity against itself', () => {
	for (const annotation of ['{20 EUR}', '{{20 EUR}}', '@ 20 EUR', '@@ 20 EUR']) {
		assertMessage(() => parseAndBalanceLedger(`
			2000-01-01 open A
			2000-01-01 open B
			2000-01-02 "bad conversion"
				A 1 EUR ${annotation}
				B -20 EUR
		`), /3: .*distinct commodities/);
	}
});
