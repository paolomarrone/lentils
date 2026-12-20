import test from 'node:test';
import assert from 'node:assert/strict';

import { parseLedger, evaluateLedger, accountById, assertMessage } from './helpers.js';

test('commodity declarations preserve arbitrary string properties and chronological order', () => {
	const { statements } = parseLedger(`
		2000-01-02 09:30 commodity DEMOFUND ; optional metadata
			name: "Demo fund"
			isin: "a user-defined identifier"
			; comments and blank lines do not end a declaration

			yahoo: "DEMO.DE"
			my-property.key: "custom"
		2000-01-01 commodity EUR
	`);
	assert.equal(statements.length, 2);
	assert.equal(statements[0].commodity, 'EUR');
	assert.deepEqual(Object.keys(statements[0].properties), []);
	const declaration = statements[1];
	assert.equal(declaration.type, 'commodity');
	assert.equal(declaration.commodity, 'DEMOFUND');
	assert.equal(declaration.date.toISOString(), '2000-01-02T09:30:00.000Z');
	assert.equal(declaration.line, 1);
	assert.deepEqual({ ...declaration.properties }, {
		name: 'Demo fund', isin: 'a user-defined identifier', yahoo: 'DEMO.DE', 'my-property.key': 'custom',
	});
});

test('commodity property strings accept empty values, Unicode, comments and JSON escapes', () => {
	const { statements } = parseLedger(String.raw`
		2000-01-01 commodity DEMO.FUND
			name: "Fondo città; \"demo\"" ; actual comment
			path: "a\\b"
			note: "first\nsecond\t\u20ac"
			empty: ""
	`);
	assert.deepEqual({ ...statements[0].properties }, {
		name: 'Fondo città; "demo"', path: 'a\\b', note: 'first\nsecond\t€', empty: '',
	});
});

test('commodity properties round-trip JSON strings and stay separate across declarations', () => {
	for (const value of ['', '"', '\\', '\\"; comment', '\t\n\r\b\f\u0000', 'città €']) {
		const { statements } = parseLedger([
			'2000-01-01 commodity EUR',
			`  name: ${JSON.stringify(value)} ; comment`,
			'2000-01-01 commodity USD',
			'  name: "Dollar"',
		].join('\r\n'));
		assert.equal(statements[0].properties.name, value);
		assert.equal(statements[1].properties.name, 'Dollar');
		assert.notEqual(statements[0].properties, statements[1].properties);
	}
});

test('commodity properties cannot overwrite statement fields or object prototypes', () => {
	const { statements } = parseLedger(`
		2000-01-01 commodity __proto__
			type: "record"
			date: "not a date"
			commodity: "EUR"
			__proto__: "custom"
			constructor: "custom"
			toString: "custom"
	`);
	const declaration = statements[0];
	assert.equal(declaration.type, 'commodity');
	assert.equal(declaration.date.toISOString(), '2000-01-01T00:00:00.000Z');
	assert.equal(declaration.commodity, '__proto__');
	assert.equal(Object.getPrototypeOf(declaration.properties), null);
	assert.deepEqual({ ...declaration.properties }, {
		type: 'record', date: 'not a date', commodity: 'EUR',
		['__proto__']: 'custom', constructor: 'custom', toString: 'custom',
	});
});

test('properties must belong to the immediately preceding commodity declaration', () => {
	for (const prefix of [
		'', '2000-01-01 open Wallet', '2000-01-01 close Wallet',
		'2000-01-01 balance Wallet 0 EUR', '2000-01-01 price DEMOFUND 10 EUR',
		'2000-01-01 "transaction"\nWallet 1 EUR',
		'2000-01-01 commodity DEMOFUND\noption "booking_method" "FIFO"',
	]) {
		assertMessage(() => parseLedger(`${prefix}\n  name: "misplaced"`), /property outside commodity declaration/);
	}
	assertMessage(() => parseLedger('2000-01-01 commodity DEMOFUND\nWallet 1 EUR'), /entry for no record/);
});

test('parse rejects repeated property keys and malformed commodity declarations or properties', () => {
	for (const key of ['name', '__proto__']) {
		assertMessage(() => parseLedger(`2000-01-01 commodity DEMOFUND\n${key}: ""\n${key}: "second"`),
			new RegExp(`Parsing error at line 3:.*duplicated property: ${key}`));
	}
	for (const property of ['name:', 'name: unquoted', 'name: 12', 'name: true', 'name: "unterminated',
		'name: "valid" trailing', '1key: "value"', String.raw`name: "bad\q"`, String.raw`name: "bad\uXXXX"`]) {
		assertMessage(() => parseLedger(`2000-01-01 commodity DEMOFUND\n${property}`), /Parsing error at line 2:/);
	}
	for (const declaration of ['2000-01-01 commodity', '2000-01-01 commodity DEMOFUND extra',
		'2000-02-30 commodity DEMOFUND', '2000-01-01 commodity "DEMOFUND"']) {
		assertMessage(() => parseLedger(declaration), /Parsing error at line 1:/);
	}
});

test('flags, links and documents leave postings and balances unchanged', () => {
	const { statements, accounts } = evaluateLedger(`
		2000-01-01 open Bank
		2000-01-01 open Income
		2000-01-02 document Bank "docs/città #1; 42.pdf" ^invoice-42 #work ; ^ignored
		2000-01-03 ! "Payment" #work ^invoice-42 #bank ^order.7
			Bank 10 EUR
			Income
		2000-01-03 balance Bank 10 EUR
		2000-01-04 close Bank
		2000-01-05 document Bank "closing.pdf"
	`);
	const doc = statements.find(statement => statement.type === 'document');
	assert.equal(doc.account, 'Bank');
	assert.equal(doc.path, 'docs/città #1; 42.pdf');
	assert.deepEqual(doc.tags, ['#work']);
	assert.deepEqual(doc.links, ['^invoice-42']);
	const payment = statements.find(statement => statement.type === 'record');
	assert.equal(payment.flag, '!');
	assert.equal(payment.info, '"Payment"');
	assert.deepEqual(payment.tags, ['#work', '#bank']);
	assert.deepEqual(payment.links, ['^invoice-42', '^order.7']);
	assert.equal(accountById(accounts, 'Income').commodities.EUR.toFixed(), '-10');
});

test('invalid flags, references and documents are rejected', () => {
	for (const text of ['!! "a"', '! open A', '"a" !', '"a" ^', '"a" ^x^y',
		'document A', 'document A file', 'document A ""', 'document "file"']) {
		assertMessage(() => parseLedger('2000-01-01 ' + text), /Invalid line/);
	}
	assertMessage(() => parseLedger('2000-01-01 document A "file"\nA 1 EUR'), /entry for no record/);
	assertMessage(() => evaluateLedger('2000-01-01 document A "file"'), /unknown document account: A/);
	assertMessage(() => evaluateLedger('2000-01-01 open A\n2000-01-02 ! "a" ^x\nA 1 EUR'), /doesn't balance/);
});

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

test('hyphenated accounts and commodities keep their spelling across directives and postings', () => {
	const { accounts, options } = evaluateLedger(`
		option "currency" "US-D"
		2000-01-01 commodity A-B.C-D
		2000-01-01 open My-Bank
		2000-01-01 open My-Bank:Long-Term
		2000-01-01 open Cash
		2000-01-02 "buy"
			My-Bank:Long-Term 2 A-B.C-D {10 US-D}
			Cash -20 US-D
		2000-01-03 price A-B.C-D 12 US-D
		2000-01-03 balance My-Bank 2 A-B.C-D
		2000-01-03 close My-Bank:Long-Term
	`);
	assert.equal(options[0].value, 'US-D');
	assert.equal(accountById(accounts, 'My-Bank:Long-Term').lots['A-B.C-D'][0].cost_commodity, 'US-D');
	assert.equal(accountById(accounts, 'Cash').commodities['US-D'].toFixed(), '-20');
	for (const name of ['-Bank', 'A:-Bank', 'A-:Bank', 'Bank-']) {
		assertMessage(() => parseLedger('2000-01-01 open ' + name), /Invalid line/);
	}
});

test('balance requires a non-negative decimal after the tolerance marker', () => {
	for (const suffix of ['~', '~ -0.01', '~ 0.01 EUR', '~ 1e-2', '~ 1 ~ 2']) {
		assertMessage(() => parseLedger('2000-01-01 balance A 10 EUR ' + suffix), /Invalid line/);
	}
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

test('currency is a single optional reporting preference, independent of booking', () => {
	const source = 'option "currency" "EUR"\noption "booking_method" "FIFO"\n2000-01-01 open A';
	const ledger = evaluateLedger(source);
	assert.deepEqual(ledger.options, [
		{ name: 'currency', value: 'EUR' }, { name: 'booking_method', value: 'FIFO' },
	]);
	assert.equal(ledger.accounts[0].booking_method, 'FIFO');
	assert.throws(() => parseLedger(source + '\noption "currency" "USD"'), /duplicated option: currency/);
	assert.throws(() => parseLedger('option "currency" "two words"'), /Invalid line/);
});
