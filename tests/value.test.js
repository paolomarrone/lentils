import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluate, parse } from '../lentils.js';
import { valuation_register } from '../lentils-value.js';

const source = `
2000-01-01 open Holdings
2000-01-01 open Holdings:Cash
2000-01-01 open Holdings:Fund
2000-01-01 open Outside

2000-01-02 "opening"
    Holdings:Cash 100 EUR
    Outside -100 EUR

2000-01-03 "internal purchase"
    Holdings:Cash -40 EUR
    Holdings:Fund 2 FUND {20 EUR}

2000-01-04 price FUND 25 EUR

2000-01-05 "external contribution"
    Holdings:Fund 1 FUND {30 EUR}
    Outside -30 EUR
`;

test('price statements are parsed, evaluated, and validated', () => {
	const ledger = evaluate(parse(source));
	const price = ledger.statements.find(statement => statement.type === 'price');
	assert.equal(price.base, 'FUND');
	assert.equal(price.amount.toString(), '25');
	assert.equal(price.quote, 'EUR');
	assert.throws(() => evaluate(parse('2000-01-01 price FUND 0 EUR')), /prices must be positive/);
	assert.throws(() => evaluate(parse('2000-01-01 price FUND 1 FUND')), /distinct commodities/);
	assert.throws(() => evaluate(parse(`
		2000-01-01 open Assets
		2000-01-02 "free"
			Assets 1 FUND @ 0 EUR
			Assets -0 EUR
	`)), /prices must be positive/);
});

test('valuation register separates account flows from market changes', () => {
	const report = valuation_register(evaluate(parse(source)), 'Holdings', 'EUR');
	assert.equal(report.opening.toString(), '0');
	assert.equal(report.incoming.toString(), '130');
	assert.equal(report.outgoing.toString(), '0');
	assert.equal(report.market.toString(), '5');
	assert.equal(report.closing.toString(), '135');
	assert.deepEqual(report.rows.map(row => [row.type, row.flow.toString(), row.before.toString(), row.after.toString()]), [
		['record', '100', '0', '100'],
		['record', '0', '100', '100'],
		['price', '0', '100', '110'],
		['record', '30', '110', '135'],
	]);
	assert.deepEqual(report.missing, []);
	assert.deepEqual(report.at_cost, []);
});

test('valuation register carries holdings and prices into a date range', () => {
	const report = valuation_register(
		evaluate(parse(source)), 'Holdings', 'EUR', new Date('2000-01-04T00:00:00.000Z')
	);
	assert.equal(report.opening.toString(), '100');
	assert.equal(report.incoming.toString(), '30');
	assert.equal(report.market.toString(), '5');
	assert.equal(report.closing.toString(), '135');
});

test('missing historical prices do not leak into a later range', () => {
	const ledger = evaluate(parse(`
		2000-01-01 open Holdings
		2000-01-01 open Outside
		2000-01-02 "receive"
			Holdings 1 TOKEN
			Outside -1 TOKEN
		2000-01-03 "send"
			Holdings -1 TOKEN
			Outside 1 TOKEN
	`));
	const report = valuation_register(ledger, 'Holdings', 'EUR', new Date('2000-01-04T00:00:00.000Z'));
	assert.deepEqual(report.unavailable, []);
	assert.deepEqual(report.missing, []);
});

test('unpriced holdings retain their exact cost basis without creating market prices', () => {
	const ledger = evaluate(parse(`
		2000-01-01 open Holdings
		2000-01-01 open Outside
		2000-01-02 "first lot"
			Holdings 2 BOND {10 EUR}
			Outside -20 EUR
		2000-01-03 "second lot"
			Holdings 1 BOND {20 EUR}
			Outside -20 EUR
	`));
	const report = valuation_register(ledger, 'Holdings', 'EUR');
	assert.equal(report.incoming.toString(), '40');
	assert.equal(report.market.toString(), '0');
	assert.equal(report.closing.toString(), '40');
	assert.deepEqual(report.at_cost, ['BOND']);
	assert.deepEqual(report.missing, []);
});

test('total transaction prices become exact market observations', () => {
	const ledger = evaluate(parse(`
		2000-01-01 open Holdings
		2000-01-01 open Outside
		2000-01-02 "quoted lot"
			Holdings 3 ABC {20 EUR} @@ 100 EUR
			Outside -60 EUR
	`));
	const report = valuation_register(ledger, 'Holdings', 'EUR');
	assert.equal(report.incoming.toString(), '100');
	assert.equal(report.market.toString(), '0');
	assert.equal(report.closing.toString(), '100');
});

test('a transaction price values every leg of the same transaction', () => {
	const ledger = evaluate(parse(`
		2000-01-01 open Holdings
		2000-01-02 "exchange"
			Holdings 100 EUR @ 2 USD
			Holdings -200 USD
	`));
	const report = valuation_register(ledger, 'Holdings', 'EUR');
	assert.equal(report.incoming.toString(), '0');
	assert.equal(report.outgoing.toString(), '0');
	assert.equal(report.market.toString(), '0');
	assert.equal(report.closing.toString(), '0');
	assert.deepEqual(report.unavailable, []);
});

test('the last observation wins at equal timestamps', () => {
	function closing(statements) {
		const ledger = evaluate(parse(`
			2000-01-01 open Holdings
			2000-01-01 open Outside
			${statements}
		`));
		return valuation_register(ledger, 'Holdings', 'EUR').closing.toString();
	}
	const purchase = `
		2000-01-02 "buy"
			Holdings 1 ABC {10 EUR} @ 10 EUR
			Outside -10 EUR`;
	assert.equal(closing(`${purchase}\n2000-01-02 price ABC 12 EUR`), '12');
	assert.equal(closing(`2000-01-02 price ABC 12 EUR\n${purchase}`), '10');
});

test('valuation requires evaluated posting weights', () => {
	assert.throws(() => valuation_register(parse(source), 'Holdings', 'EUR'), /evaluated ledger/);
});
