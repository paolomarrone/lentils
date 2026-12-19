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

test('commodity properties do not act as prices or change valuation reports', () => {
	const ledger = evaluate(parse(source));
	const withMetadata = evaluate(parse(`${source}
		2000-01-04 commodity FUND
			price: "999"
			currency: "USD"
			yahoo: "not a provider symbol"
		2000-01-06 commodity UNUSED
	`));
	for (const from of [undefined, new Date('2000-01-04T00:00:00Z'), new Date('2000-01-06T00:00:00Z')]) {
		assert.deepEqual(valuation_register(withMetadata, 'Holdings', 'EUR', from),
			valuation_register(ledger, 'Holdings', 'EUR', from));
	}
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

test('a purchase uses the market price for the flow if the cost cannot be converted', () => {
	const ledger = evaluate(parse(`
		2000-01-01 open Holdings
		2000-01-01 open Cash
		2000-01-02 price FUND 30 EUR
		2000-01-03 "buy in dollars"
			Holdings 1 FUND {25 USD}
			Cash -25 USD
		2000-01-04 price FUND 32 EUR
	`));
	const report = valuation_register(ledger, 'Holdings', 'EUR');
	assert.equal(report.incoming.toString(), '30');
	assert.equal(report.market.toString(), '2');
	assert.equal(report.closing.toString(), '32');
	assert.deepEqual(report.unavailable, []);
	assert.deepEqual(valuation_register(ledger, 'Cash', 'EUR').missing, ['USD']);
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

test('a quiet range still reports unpriced opening holdings, regardless of metadata', () => {
	const input = `2000-01-01 open A
		2000-01-01 open B
		2000-01-02 "receive"
			A 1 TOKEN
			B
		2000-01-05 price TOKEN 10 EUR`;
	for (const extra of ['', '\n2000-01-04 commodity TOKEN']) {
		const report = valuation_register(evaluate(parse(input + extra)), 'A', 'EUR',
			new Date('2000-01-03'), new Date('2000-01-05'));
		assert.deepEqual(report.rows, []);
		assert.deepEqual(report.missing, ['TOKEN']);
		assert.deepEqual(report.unavailable, ['TOKEN']);
	}
});

test('tiny deposits and quoted purchases do not generate rounding gains or losses', () => {
	for (const posting of ['0.000000000000000000002 EUR', '2 TOKEN @ 0.000000000000000000001 EUR',
		'2 TOKEN @@ 0.000000000000000000002 EUR']) {
		const ledger = evaluate(parse(`
			2000-01-01 open A
			2000-01-01 open B
			2000-01-02 "deposit"
				A ${posting}
				B
		`));
		const report = valuation_register(ledger, 'A', 'EUR');
		assert.ok(report.closing.eq('2e-21'));
		assert.ok(report.market.eq(0));
	}
});

test('a transfer at a known unit price does not create a rounding gain', () => {
	const ledger = evaluate(parse(`
		2000-01-01 open A
		2000-01-01 open B
		2000-01-01 open Cash
		2000-01-02 "buy"
			A 2 TOKEN {1 EUR} @ 1 EUR
			Cash
		2000-01-03 "transfer"
			A -1.999999999999999999999 TOKEN {}
			B 1.999999999999999999999 TOKEN {}
	`));
	const a = valuation_register(ledger, 'A', 'EUR');
	const b = valuation_register(ledger, 'B', 'EUR');
	assert.ok(a.market.eq(0));
	assert.ok(a.closing.plus(b.closing).eq(2));
	assert.ok(a.outgoing.eq(b.incoming));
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

test('costed sale prices remain market observations independently of cash and gain inference', () => {
	let previous;
	for (const gain of ['Gains', 'Gains -9 EUR']) {
		const ledger = evaluate(parse(`
			2000-01-01 open Holdings
			2000-01-01 open Cash
			2000-01-01 open Gains
			2000-01-02 "buy"
				Holdings 2 FUND {20 EUR}
				Cash -40 EUR
			2000-01-03 "sell"
				Holdings -1 FUND {} @ 30 EUR
				Cash 29 EUR
				${gain}
		`));
		const report = valuation_register(ledger, 'Holdings', 'EUR');
		assert.equal(report.incoming.toString(), '40');
		assert.equal(report.outgoing.toString(), '30');
		assert.equal(report.market.toString(), '20');
		assert.equal(report.closing.toString(), '30');
		assert.deepEqual(report.at_cost, []);
		if (previous) assert.deepEqual(report, previous);
		previous = report;
	}
});

test('a sale valued at cost still flags an unconvertible sale price', () => {
	const ledger = evaluate(parse(`
		2000-01-01 open Holdings
		2000-01-01 open Cash
		2000-01-01 open Gains
		2000-01-02 "buy"
			Holdings 1 FUND {25 EUR}
			Cash -25 EUR
		2000-01-03 "sell"
			Holdings -1 FUND {} @ 40 USD
			Cash 30 EUR
			Gains
	`));
	const report = valuation_register(ledger, 'Holdings', 'EUR');
	assert.ok(report.outgoing.eq(25));
	assert.ok(report.market.eq(0));
	assert.deepEqual(report.unavailable, ['FUND']);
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
	const ledger = evaluate(parse(source));
	const entry = ledger.statements.find(statement => statement.type === 'record').entries[0];
	delete entry.weights;
	assert.throws(() => valuation_register(ledger, 'Holdings', 'EUR'), /missing posting weights/);
});

test('missing prices preserve the known portion of mixed holdings', () => {
	const ledger = evaluate(parse(`
		2000-01-01 open Holdings
		2000-01-01 open Outside
		2000-01-02 "costed"
			Holdings 2 FUND {10 EUR}
			Outside -20 EUR
		2000-01-03 "uncosted"
			Holdings 1 FUND
			Outside -1 FUND
	`));
	const report = valuation_register(ledger, 'Holdings', 'EUR');
	assert.equal(report.closing.toString(), '20');
	assert.equal(report.market.toString(), '0');
	assert.deepEqual(report.at_cost, ['FUND']);
	assert.deepEqual(report.missing, ['FUND']);
	assert.deepEqual(report.unavailable, ['FUND']);
});

test('transfers retain known cost flows when some cost currencies cannot be converted', () => {
	const ledger = evaluate(parse(`
		2000-01-01 open Holdings FIFO
		2000-01-01 open Outside FIFO
		2000-01-01 open Funding
		2000-01-02 "euro lot"
			Holdings 1 FUND {10 EUR}
			Funding -10 EUR
		2000-01-03 "dollar lot"
			Holdings 1 FUND {20 USD}
			Funding -20 USD
		2000-01-04 "transfer"
			Holdings -2 FUND {}
			Outside 2 FUND {}
	`));
	const report = valuation_register(ledger, 'Holdings', 'EUR');
	assert.equal(report.incoming.toString(), '10');
	assert.equal(report.outgoing.toString(), '10');
	assert.equal(report.market.toString(), '0');
	assert.equal(report.closing.toString(), '0');
	assert.deepEqual(report.missing, []);
	assert.deepEqual(report.unavailable, ['FUND']);
});

test('positive total prices are valid even when their derived unit price rounds to zero', () => {
	const ledger = evaluate(parse(`
		2000-01-01 open Holdings
		2000-01-01 open Outside
		2000-01-02 "small unit price"
			Holdings 1000000000000000000000 TOKEN @@ 1 EUR
			Outside -1 EUR
	`));
	const report = valuation_register(ledger, 'Holdings', 'EUR');
	assert.equal(report.incoming.toString(), '1');
	assert.equal(report.closing.toString(), '1');
	assert.equal(report.market.toString(), '0');
});

test('cost tracks remaining lots but converts uncosted cash at current rates', () => {
	const ledger = evaluate(parse(`
		2000-01-01 open A
		2000-01-01 open B
		2000-01-02 "cash"
			A 10 USD @ 2 EUR
			B
		2000-01-03 "buy"
			A 3 FUND {{60 EUR}}
			B
		2000-01-04 "sell"
			A -1 FUND {} @ 40 EUR
			B
		2000-01-05 price USD 3 EUR
	`));
	const cost = valuation_register(ledger, 'A', 'EUR', new Date('2000-01-04'), undefined, 'cost');
	assert.equal(cost.opening.toFixed(), '80');
	assert.equal(cost.outgoing.toFixed(), '20');
	assert.equal(cost.closing.toFixed(), '70');
	assert.equal(cost.market.toFixed(), '10');
	assert.equal(valuation_register(ledger, 'A', 'EUR').closing.toFixed(), '110');
	const units = valuation_register(ledger, 'A', 'FUND', undefined, undefined, 'units');
	assert.deepEqual(units.rows.map(row => row.after.toFixed()), ['3', '2']);
});

test('missing conversions preserve the exact unconverted remainder', () => {
	const ledger = evaluate(parse(`
		2000-01-01 open A
		2000-01-01 open B
		2000-01-02 "buy"
			A 1 FUND {12 EUR}
			B
		2000-01-03 "more"
			A 0.000000000000000000002 FUND
			B
	`));
	const report = valuation_register(ledger, 'A', 'EUR');
	assert.equal(report.closing.toFixed(), '12');
	assert.deepEqual(report.residual, ['0.000000000000000000002 FUND']);
	assert.deepEqual(report.at_cost, ['FUND']);
});
