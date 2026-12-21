import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluate } from '../lentils.js';
import { parseLedger, evaluateLedger, accountById, assertMessage } from './helpers.js';

test('commodity metadata survives evaluation without changing accounting or requiring declarations', () => {
	const parsed = parseLedger(`
		2000-01-01 open Wallet
		2000-01-01 open Broker
		2000-01-02 "buy"
			Broker 2 DEMOFUND {10 EUR}
			Wallet -20 EUR
		2000-01-03 commodity DEMOFUND
			name: "Demo fund"
			yahoo: "anything"
			price: "not a number"
		2000-01-04 balance Broker 2 DEMOFUND
	`);
	const declaration = parsed.statements.find(statement => statement.type === 'commodity');
	Object.freeze(declaration.properties);
	Object.freeze(declaration);
	for (const ledger of [evaluate(parsed), evaluate(parsed)]) {
		assert.equal(ledger.statements.find(statement => statement.type === 'commodity'), declaration);
		assert.deepEqual({ ...declaration.properties }, { name: 'Demo fund', yahoo: 'anything', price: 'not a number' });
		assert.equal(accountById(ledger.accounts, 'Broker').commodities.DEMOFUND.toString(), '2');
		assert.equal(accountById(ledger.accounts, 'Wallet').commodities.EUR.toString(), '-20');
	}
	const early = evaluate(parsed, { before: new Date('2000-01-03T00:00:00Z') });
	assert.equal(early.statements.some(statement => statement.type === 'commodity'), false);
	assert.equal(accountById(early.accounts, 'Broker').commodities.DEMOFUND.toString(), '2');
});

test('evaluate rejects repeated commodity declarations, without affecting syntax-only parsing', () => {
	for (const symbol of ['DEMOFUND', '__proto__']) {
		const parsed = parseLedger(`2000-01-02 commodity ${symbol}\n2000-01-01 commodity ${symbol}`);
		assert.equal(parsed.statements.length, 2);
		assertMessage(() => evaluate(parsed), new RegExp(`^1: duplicated commodity: ${symbol}$`));
		assert.equal(evaluate(parsed, { before: new Date('2000-01-02T00:00:00Z') }).statements.length, 1);
	}
});

test('the account index shares the accounts of each evaluation', () => {
	const parsed = parseLedger(`
		2000-01-01 open __proto__
		2000-01-02 open __proto__:Cash
	`);
	const early = evaluate(parsed, { before: new Date('2000-01-02') });
	const ledger = evaluate(parsed);
	assert.equal(early.accountsById['__proto__:Cash'], undefined);
	assert.equal(ledger.accountsById.constructor, undefined);
	assert.notEqual(early.accountsById.__proto__, ledger.accountsById.__proto__);
	for (const account of ledger.accounts) assert.equal(ledger.accountsById[account.id], account);
});

test('fills a missing posting from the transaction residual', () => {
	const { statements, accounts } = evaluateLedger(`
	2000-01-01 open Assets
	2000-01-01 open Equity
	2000-01-01 open Assets:Cash
	2000-01-01 open Equity:Opening

	2001-01-01 "Example opening balance"
		Equity:Opening -1000 EUR
		Assets:Cash
	`);

	const record = statements.find(statement => statement.type === 'record');

	assert.equal(record.entries.length, 2);
	assert.equal(record.entries[1].account, 'Assets:Cash');
	assert.equal(record.entries[1].amount.toString(), '1000');
	assert.equal(record.entries[1].commodity, 'EUR');
	assert.equal(accountById(accounts, 'Assets:Cash').commodities.EUR.toString(), '1000');
});

test('fills a missing posting with one balancing leg per residual commodity', () => {
	const { statements, accounts } = evaluateLedger(`
	2000-01-01 open Assets
	2000-01-01 open Equity
	2000-01-01 open Assets:Cash
	2000-01-01 open Equity:OpeningBalances

	2001-01-01 "seed cash"
		Equity:OpeningBalances -100 EUR
		Equity:OpeningBalances -50 USD
		Assets:Cash
	`);

	const record = statements.find(statement => statement.type === 'record');

	assert.equal(record.entries.length, 4);
	assert.equal(record.entries[2].account, 'Assets:Cash');
	assert.equal(record.entries[2].amount.toString(), '100');
	assert.equal(record.entries[2].commodity, 'EUR');
	assert.equal(record.entries[3].account, 'Assets:Cash');
	assert.equal(record.entries[3].amount.toString(), '50');
	assert.equal(record.entries[3].commodity, 'USD');
	assert.equal(accountById(accounts, 'Assets:Cash').commodities.EUR.toString(), '100');
	assert.equal(accountById(accounts, 'Assets:Cash').commodities.USD.toString(), '50');
});

test('evaluate is repeatable and does not mutate the parsed ledger', () => {
	const parsed = parseLedger(`
	2000-01-01 open Assets
	2000-01-01 open Income
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs AVG
	2000-01-01 open Income:CapitalGain

	2001-01-01 "buy"
		Assets:Etfs 10 DEMOFUND {{100 EUR}}
		Assets:Cash -100 EUR

	2001-01-02 "sell"
		Assets:Etfs -5 DEMOFUND {} @@ 80 EUR
		Assets:Cash 80 EUR
		Income:CapitalGain
	`);

	for (const statement of parsed.statements) {
		for (const entry of statement.entries ?? []) Object.freeze(entry);
	}
	const first = evaluate(parsed);
	const second = evaluate(parsed);

	for (const ledger of [first, second]) {
		assert.ok(ledger.statements.at(-2).entries[0].weights.EUR.eq(100));
		assert.deepEqual(ledger.statements.at(-1).entries.map(entry => entry.weights.EUR.toString()),
			['-50', '80', '-30']);
		assert.equal(accountById(ledger.accounts, 'Assets:Cash').commodities.EUR.toString(), '-20');
		assert.equal(accountById(ledger.accounts, 'Income:CapitalGain').commodities.EUR.toString(), '-30');
		assert.equal(accountById(ledger.accounts, 'Assets:Etfs').lots.DEMOFUND.length, 1);
		assert.equal(accountById(ledger.accounts, 'Assets:Etfs').lots.DEMOFUND[0].amount.toString(), '5');
	}
	assert.notEqual(first.accounts[0], second.accounts[0]);
	assert.notEqual(first.statements.at(-1).entries[0], second.statements.at(-1).entries[0]);
	assert.equal(parsed.statements.at(-1).entries[0].weights, undefined);
	assert.equal(first.statements.at(-1).entries.at(-1).account, 'Income:CapitalGain');
	assert.equal(first.statements.at(-1).entries.at(-1).inferred, true);
	assert.equal(parsed.statements.at(-1).entries.at(-1).amount, undefined);
	assert.equal(parsed.statements.at(-1).entries.at(-1).account, 'Income:CapitalGain');
	assert.equal(parsed.statements.at(-1).entries.at(-1).inferred, undefined);
});

test('AVG buys merge into one lot with an updated weighted price', () => {
	const { accounts } = evaluateLedger(`
	2000-01-01 open Assets
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs AVG

	2001-01-01 "buy 1"
		Assets:Etfs 10 DEMOFUND {{100.00 EUR}}
		Assets:Cash -100 EUR

	2001-01-02 "buy 2"
		Assets:Etfs 10 DEMOFUND {{300.00 EUR}}
		Assets:Cash -300 EUR
	`);

	assert.equal(accountById(accounts, 'Assets:Etfs').lots.DEMOFUND.length, 1);
	assert.equal(accountById(accounts, 'Assets:Etfs').lots.DEMOFUND[0].amount.toString(), '20');
	assert.equal(accountById(accounts, 'Assets:Etfs').lots.DEMOFUND[0].cost_amount.toString(), '20');
	assert.equal(accountById(accounts, 'Assets:Etfs').lots.DEMOFUND[0].date.toISOString().slice(0, 10), '2001-01-02');
});

test('unit costs on buys balance using their implied total cost', () => {
	const { accounts } = evaluateLedger(`
	2000-01-01 open Assets
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs

	2001-01-01 "buy"
		Assets:Etfs 10 DEMOFUND {30 EUR}
		Assets:Cash -300 EUR
	`);

	assert.equal(accountById(accounts, 'Assets:Cash').commodities.EUR.toString(), '-300');
	assert.equal(accountById(accounts, 'Assets:Etfs').lots.DEMOFUND[0].amount.toString(), '10');
	assert.equal(accountById(accounts, 'Assets:Etfs').lots.DEMOFUND[0].cost_amount.toString(), '30');
});

test('total costs on buys keep the exact transaction total', () => {
	const { accounts } = evaluateLedger(`
	2000-01-01 open Assets
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Bonds FIFO

	2001-01-01 "buy"
		Assets:Bonds 13 DEMOBOND {{200 EUR}}
		Assets:Cash -200 EUR
	`);

	assert.equal(accountById(accounts, 'Assets:Cash').commodities.EUR.toString(), '-200');
	assert.equal(accountById(accounts, 'Assets:Bonds').lots.DEMOBOND[0].amount.toString(), '13');
	assert.equal(accountById(accounts, 'Assets:Bonds').lots.DEMOBOND[0].total_cost_amount.toString(), '200');
	assert.equal(accountById(accounts, 'Assets:Bonds').lots.DEMOBOND[0].cost_amount.toString(), '15.38461538461538461538');
});

test('AVG sales infer gains into any blank posting account and keep one aggregate lot', () => {
	const { statements, accounts } = evaluateLedger(`
	2000-01-01 open Assets
	2000-01-01 open Results
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs AVG
	2000-01-01 open Results:Gain

	2001-01-01 "buy 1"
		Assets:Etfs 10 DEMOFUND {{100.00 EUR}}
		Assets:Cash -100 EUR

	2001-01-02 "buy 2"
		Assets:Etfs 10 DEMOFUND {{300.00 EUR}}
		Assets:Cash -300 EUR

	2001-01-03 "sell"
		Assets:Etfs -10 DEMOFUND {} @@ 500.00 EUR
		Assets:Cash 500 EUR
		Results:Gain
	`);

	const sale = statements.filter(statement => statement.type === 'record').at(-1);

	assert.equal(sale.entries[2].account, 'Results:Gain');
	assert.equal(sale.entries[2].amount.toString(), '-300');
	assert.equal(sale.entries[2].commodity, 'EUR');
	assert.equal(accountById(accounts, 'Assets:Cash').commodities.EUR.toString(), '100');
	assert.equal(accountById(accounts, 'Results:Gain').commodities.EUR.toString(), '-300');
	assert.equal(accountById(accounts, 'Assets:Etfs').lots.DEMOFUND.length, 1);
	assert.equal(accountById(accounts, 'Assets:Etfs').lots.DEMOFUND[0].amount.toString(), '10');
	assert.equal(accountById(accounts, 'Assets:Etfs').lots.DEMOFUND[0].cost_amount.toString(), '20');
	assert.equal(accountById(accounts, 'Assets:Etfs').lots.DEMOFUND[0].date.toISOString().slice(0, 10), '2001-01-02');
});

test('unit prices on sales are accepted and still infer gains from cost basis', () => {
	const { statements, accounts } = evaluateLedger(`
	2000-01-01 open Assets
	2000-01-01 open Income
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs AVG
	2000-01-01 open Income:CapitalGain

	2001-01-01 "buy"
		Assets:Etfs 10 DEMOFUND {10 EUR}
		Assets:Cash -100 EUR

	2001-01-02 "sell"
		Assets:Etfs -10 DEMOFUND {} @ 50 EUR
		Assets:Cash 500 EUR
		Income:CapitalGain
	`);

	const sale = statements.filter(statement => statement.type === 'record').at(-1);

	assert.equal(sale.entries[2].amount.toString(), '-400');
	assert.equal(accountById(accounts, 'Assets:Cash').commodities.EUR.toString(), '400');
	assert.equal(accountById(accounts, 'Income:CapitalGain').commodities.EUR.toString(), '-400');
	assert.equal(accountById(accounts, 'Assets:Etfs').lots.DEMOFUND, undefined);
});

test('costed sales balance independently of their annotated price', () => {
	const { statements, accounts } = evaluateLedger(`
	2000-01-01 open Assets
	2000-01-01 open Income
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs AVG
	2000-01-01 open Income:CapitalGain

	2001-01-01 "buy"
		Assets:Etfs 10 DEMOFUND {10 EUR}
		Assets:Cash -100 EUR

	2001-01-02 "sell"
		Assets:Etfs -5 DEMOFUND {} @@ 100 EUR
		Assets:Cash 90 EUR
		Income:CapitalGain
	`);

	assert.equal(statements.at(-1).entries[2].amount.toString(), '-40');
	assert.equal(accountById(accounts, 'Assets:Cash').commodities.EUR.toString(), '-10');
	assert.equal(accountById(accounts, 'Assets:Etfs').lots.DEMOFUND[0].total_cost_amount.toString(), '50');
});

test('costed sales include explicit fees when inferring gains', () => {
	const { statements, accounts } = evaluateLedger(`
	2000-01-01 open Assets
	2000-01-01 open Expenses
	2000-01-01 open Income
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs AVG
	2000-01-01 open Expenses:Fees
	2000-01-01 open Income:CapitalGain

	2001-01-01 "buy"
		Assets:Etfs 10 DEMOFUND {10 EUR}
		Assets:Cash -100 EUR

	2001-01-02 "sell"
		Assets:Etfs -5 DEMOFUND {} @@ 100 EUR
		Assets:Cash 98 EUR
		Expenses:Fees 2 EUR
		Income:CapitalGain
	`);

	const sale = statements.filter(statement => statement.type === 'record').at(-1);

	assert.equal(sale.entries[3].amount.toString(), '-50');
	assert.equal(accountById(accounts, 'Assets:Cash').commodities.EUR.toString(), '-2');
	assert.equal(accountById(accounts, 'Expenses:Fees').commodities.EUR.toString(), '2');
	assert.equal(accountById(accounts, 'Income:CapitalGain').commodities.EUR.toString(), '-50');
});

test('costed sales accept explicit gains and losses and can infer cash or fees', () => {
	for (const method of ['AVG', 'FIFO']) {
		for (const [price, cash, gain] of [['@ 30 EUR', '29', '-10'], ['@@ 15 EUR', '14', '5']]) {
			const prefix = `
				2000-01-01 open Broker ${method}
				2000-01-01 open Wallet
				2000-01-01 open Result
				2000-01-01 open Fees
				2000-01-02 "buy"
					Broker 2 ABC {20 EUR}
					Wallet -40 EUR
				2000-01-03 "sell"
					Broker -1 ABC {} ${price}
			`;
			const postings = [['Wallet', cash], ['Result', gain], ['Fees', '1']];
			const explicit = evaluateLedger(prefix + postings.map(([id, amount]) => `${id} ${amount} EUR`).join('\n'));
			assert.equal(accountById(explicit.accounts, 'Result').commodities.EUR.toString(), gain);
			assert.equal(accountById(explicit.accounts, 'Broker').lots.ABC[0].amount.toString(), '1');
			assert.equal(accountById(explicit.accounts, 'Broker').lots.ABC[0].total_cost_amount.toString(), '20');
			assert.ok(explicit.statements.at(-1).entries.every(entry => !entry.inferred));

			for (const [missing, amount] of postings) {
				const inferred = evaluateLedger(prefix + postings.map(([id, value]) =>
					id === missing ? id : `${id} ${value} EUR`
				).join('\n'));
				assert.deepEqual(inferred.accounts, explicit.accounts);
				assert.deepEqual(inferred.statements.at(-1).entries.filter(entry => entry.inferred).map(entry =>
					[entry.account, entry.amount.toString(), entry.commodity]
				), [[missing, amount, 'EUR']]);
			}
		}
	}
});

test('costed sales can split explicit gains across arbitrary accounts', () => {
	const { accounts } = evaluateLedger(`
		2000-01-01 open Broker
		2000-01-01 open Wallet
		2000-01-01 open First
		2000-01-01 open Second
		2000-01-02 "buy"
			Broker 1 ABC {20 EUR}
			Wallet -20 EUR
		2000-01-03 "sell"
			Broker -1 ABC {} @ 30 EUR
			Wallet 30 EUR
			First -4 EUR
			Second -6 EUR
	`);
	assert.equal(accountById(accounts, 'Wallet').commodities.EUR.toString(), '10');
	assert.equal(accountById(accounts, 'First').commodities.EUR.toString(), '-4');
	assert.equal(accountById(accounts, 'Second').commodities.EUR.toString(), '-6');
	assert.equal(accountById(accounts, 'Broker').lots.ABC, undefined);
});

test('costed sales reject any imbalance even when the annotated price matches cash', () => {
	for (const gain of ['-9', '-9.999999999999999999999']) {
		const ledger = parseLedger(`
			2000-01-01 open Broker
			2000-01-01 open Wallet
			2000-01-01 open Result
			2000-01-02 "buy"
				Broker 1 ABC {20 EUR}
				Wallet -20 EUR
			2000-01-03 "sell"
				Broker -1 ABC {} @ 30 EUR
				Wallet 30 EUR
				Result ${gain} EUR
		`);
		assertMessage(() => evaluate(ledger), /doesn't balance to 0/);
	}
});

test('FIFO sales consume the oldest lots first', () => {
	const { statements, accounts } = evaluateLedger(`
	2000-01-01 open Assets
	2000-01-01 open Income
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Bonds FIFO
	2000-01-01 open Income:CapitalGain

	2001-01-01 "buy 1"
		Assets:Bonds 10 DEMOBOND {{100.00 EUR}}
		Assets:Cash -100 EUR

	2001-01-02 "buy 2"
		Assets:Bonds 10 DEMOBOND {{300.00 EUR}}
		Assets:Cash -300 EUR

	2001-01-03 "sell"
		Assets:Bonds -10 DEMOBOND {} @@ 500.00 EUR
		Assets:Cash 500 EUR
		Income:CapitalGain
	`);

	const sale = statements.filter(statement => statement.type === 'record').at(-1);

	assert.equal(sale.entries[2].amount.toString(), '-400');
	assert.equal(accountById(accounts, 'Assets:Cash').commodities.EUR.toString(), '100');
	assert.equal(accountById(accounts, 'Income:CapitalGain').commodities.EUR.toString(), '-400');
	assert.equal(accountById(accounts, 'Assets:Bonds').lots.DEMOBOND.length, 1);
	assert.equal(accountById(accounts, 'Assets:Bonds').lots.DEMOBOND[0].amount.toString(), '10');
	assert.equal(accountById(accounts, 'Assets:Bonds').lots.DEMOBOND[0].cost_amount.toString(), '30');
	assert.equal(accountById(accounts, 'Assets:Bonds').lots.DEMOBOND[0].date.toISOString().slice(0, 10), '2001-01-02');
});

test('balance rejects transactions without postings after inference', () => {
	for (const posting of ['', '\nAssets']) {
		const parsed = parseLedger(`2000-01-01 open Assets\n2000-01-02 "incomplete"${posting}`);
		assertMessage(() => evaluate(parsed), /^2: transaction requires at least one posting/);
	}
});

test('balance rejects records with too many empty entries', () => {
	const ledger = parseLedger(`
	2000-01-01 open Assets
	2000-01-01 open Equity
	2000-01-01 open Assets:Cash
	2000-01-01 open Equity:Opening

	2001-01-01 "Example opening balance"
		Equity:Opening -1000 EUR
		Assets:Cash
		Assets:Cash
	`);

	assertMessage(() => evaluate(ledger), /too many empty entries/);
});

test('balance rejects records that do not net to zero', () => {
	const ledger = parseLedger(`
	2000-01-01 open Assets
	2000-01-01 open Equity
	2000-01-01 open Assets:Cash
	2000-01-01 open Equity:Opening

	2001-01-01 "Example opening balance"
		Equity:Opening -1000 EUR
		Assets:Cash 999 EUR
	`);

	assertMessage(() => evaluate(ledger), /doesn't balance to 0/);
});

test('balance rejects mismatched balance assertions', () => {
	const ledger = parseLedger(`
	2000-01-01 open Assets
	2000-01-01 open Equity
	2000-01-01 open Assets:Cash
	2000-01-01 open Equity:Opening

	2001-01-01 "Example opening balance"
		Equity:Opening -1000 EUR
		Assets:Cash 1000 EUR

	2001-01-02 balance Assets:Cash 999 EUR
	`);

	assertMessage(() => evaluate(ledger), /balance mismatch/);
});

test('parent assertions sum direct postings and descendants by commodity', () => {
	const { accounts } = evaluateLedger(`
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 open Assets:Bank
		2000-01-01 open Assets:Bank:Checking
		2000-01-01 open Assets:Bank:Checking:Card
		2000-01-01 open Assets:Other
		2000-01-02 "seed"
			Assets:Bank 0.1 EUR
			Assets:Bank:Checking 0.3 EUR
			Assets:Bank:Checking:Card -0.2 EUR
			Assets:Bank:Checking:Card 7 USD
			Assets:Bank:Checking:Card 3 ABC {10 EUR}
			Assets:Other 1000 EUR
			Equity
		2000-01-02 balance Assets:Bank 0.2 EUR
		2000-01-02 balance Assets:Bank 7 USD
		2000-01-02 balance Assets:Bank 3 ABC
		2000-01-02 balance Assets:Bank 0 GBP
		2000-01-02 balance Assets 1000.2 EUR
	`);

	const bank = accountById(accounts, 'Assets:Bank');
	assert.equal(bank.commodities.EUR.toString(), '0.1');
	assert.equal(bank.rolled.commodities.EUR.toString(), '0.2');
});

test('parent assertions use balances at each statement and include closed descendants', () => {
	const ledger = parseLedger(`
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 open Expenses
		2000-01-01 open Assets:Bank
		2000-01-01 open Assets:Bank:Checking
		2000-01-02 balance Assets:Bank 0 EUR
		2000-01-02 "deposit"
			Assets:Bank:Checking 10 EUR
			Equity
		2000-01-02 balance Assets:Bank 10 EUR
		2000-01-02 "withdraw"
			Assets:Bank:Checking -3 EUR
			Expenses
		2000-01-02 balance Assets:Bank 7 EUR
		2000-01-03 close Assets:Bank:Checking
		2000-01-04 balance Assets:Bank 7 EUR
	`);

	for (let i = 0; i < 2; i++) {
		const evaluated = evaluate(ledger);
		assert.equal(accountById(evaluated.accounts, 'Assets:Bank').rolled.commodities.EUR.toString(), '7');
	}
});

test('parent assertions reject even tiny differences from the exact subtree balance', () => {
	for (const expected of ['0.1', '0.300000000000000000001']) {
		const ledger = parseLedger(`
			2000-01-01 open Assets
			2000-01-01 open Equity
			2000-01-01 open Assets:Cash
			2000-01-02 "deposit"
				Assets 0.1 EUR
				Assets:Cash 0.2 EUR
				Equity -0.3 EUR
			2000-01-03 balance Assets ${expected} EUR
		`);

		assertMessage(() => evaluate(ledger), /balance mismatch for Assets in EUR: .*actual 0\.3, .*tolerance 0$/);
	}
});

test('balance tolerance is absolute, inclusive and local to one assertion', () => {
	const source = `
		2000-01-01 open Assets
		2000-01-01 open Assets:Cash
		2000-01-01 open Equity
		2000-01-02 "deposit"
			Assets:Cash 10 EUR
			Equity
		2000-01-02 balance Assets 9.99 EUR ~ 0.01
		2000-01-02 balance Assets 10.01 EUR ~ 0.01 ; other boundary
		2000-01-02 balance Equity -10.0013 EUR ~ 0.01
	`;
	const ledger = evaluateLedger(source);
	assert.equal(accountById(ledger.accounts, 'Assets').rolled.commodities.EUR.toFixed(), '10');
	const check = ledger.statements.find(statement => statement.type === 'balance');
	assert.equal(check.amount.toFixed(), '9.99');
	assert.equal(check.tolerance.toFixed(), '0.01');
	assertMessage(() => evaluateLedger(source + '2000-01-02 balance Assets 10.0001 EUR'), /difference -0\.0001, tolerance 0$/);
	assertMessage(() => evaluateLedger(source + '2000-01-02 balance Assets 9.9999 EUR ~ 0'), /difference 0\.0001, tolerance 0$/);
	assertMessage(() => evaluateLedger(source + '2000-01-02 balance Assets 10.010000000000000000001 EUR ~ 0.01'),
		/expected 10\.010000000000000000001, actual 10, difference -0\.010000000000000000001, tolerance 0\.01$/);
	assertMessage(() => evaluateLedger(source + '2000-01-02 "unbalanced"\nAssets:Cash 1 EUR\nEquity -0.999 EUR'),
		/doesn't balance to 0 \(0\.001 EUR\)/);
});

test('closing a parent leaves existing children open and included in ancestor balances', () => {
	const source = `
		2000-01-01 open Assets
		2000-01-01 open Assets:Bank
		2000-01-01 open Assets:Bank:Card
		2000-01-01 open Equity
		2000-01-02 close Assets:Bank
		2000-01-03 "deposit"
			Assets:Bank:Card 5 EUR
			Equity
		2000-01-03 balance Assets 5 EUR
	`;
	const { accounts } = evaluateLedger(source);
	const bank = accountById(accounts, 'Assets:Bank');
	assert.equal(bank.open, false);
	assert.equal(bank.children[0].open, true);
	assert.equal(bank.rolled.commodities.EUR.toFixed(), '5');
	assertMessage(() => evaluateLedger(source + '2000-01-04 "direct"\nAssets:Bank 1 EUR\nEquity'), /account not open: Assets:Bank/);
	assertMessage(() => evaluateLedger(source + '2000-01-04 open Assets:Bank:New'), /orphan account/);
});

test('balance rejects negative total costs', () => {
	const ledger = parseLedger(`
	2000-01-01 open Assets
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs

	2001-01-01 "buy"
		Assets:Etfs 1 DEMOFUND {{-10 EUR}}
		Assets:Cash 10 EUR
	`);

	assertMessage(() => evaluate(ledger), /costs and prices must be non-negative/);
});

test('balance rejects costed postings with zero units', () => {
	const ledger = parseLedger(`
	2000-01-01 open Assets
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs

	2001-01-01 "buy"
		Assets:Etfs 0 DEMOFUND {{10 EUR}}
		Assets:Cash -10 EUR
	`);

	assertMessage(() => evaluate(ledger), /priced postings require non-zero units/);
});

test('balance rejects reducing costed holdings without braces', () => {
	const ledger = parseLedger(`
	2000-01-01 open Assets
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs

	2001-01-01 "buy"
		Assets:Etfs 1 DEMOFUND {{10 EUR}}
		Assets:Cash -10 EUR

	2001-01-02 "sell"
		Assets:Etfs -1 DEMOFUND
		Assets:Cash 10 EUR
	`);

	assertMessage(() => evaluate(ledger), /use \{\} to reduce costed holdings/);
});

test('balance rejects AVG sales that exceed the available lots', () => {
	const ledger = parseLedger(`
	2000-01-01 open Assets
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs AVG

	2001-01-01 "buy"
		Assets:Etfs 1 DEMOFUND {{10 EUR}}
		Assets:Cash -10 EUR

	2001-01-02 "sell"
		Assets:Etfs -2 DEMOFUND {} @@ 20 EUR
		Assets:Cash 20 EUR
	`);

	assertMessage(() => evaluate(ledger), /insufficient lots to book 2 DEMOFUND/);
});

test('balance rejects FIFO sales that exceed the available lots', () => {
	const ledger = parseLedger(`
	2000-01-01 open Assets
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Bonds FIFO

	2001-01-01 "buy"
		Assets:Bonds 1 DEMOBOND {{10 EUR}}
		Assets:Cash -10 EUR

	2001-01-02 "sell"
		Assets:Bonds -2 DEMOBOND {} @@ 20 EUR
		Assets:Cash 20 EUR
	`);

	assertMessage(() => evaluate(ledger), /insufficient lots to book 2 DEMOBOND/);
});

test('balance rejects AVG lots priced in different commodities', () => {
	const ledger = parseLedger(`
	2000-01-01 open Assets
	2000-01-01 open Assets:Cash
	2000-01-01 open Assets:Etfs AVG

	2001-01-01 "buy 1"
		Assets:Etfs 1 DEMOFUND {{10 EUR}}
		Assets:Cash -10 EUR

	2001-01-02 "buy 2"
		Assets:Etfs 1 DEMOFUND {{10 USD}}
		Assets:Cash -10 USD
	`);

	assertMessage(() => evaluate(ledger), /cannot average DEMOFUND lots priced in different commodities/);
});

test('reopened accounts retain balances and lots across repeated calculations', () => {
	const ledger = parseLedger(`
		2000-01-01 open Assets
		2000-01-01 open Income
		2000-01-01 open Assets:Broker
		2000-01-01 open Assets:Broker:Etfs FIFO
		2000-01-02 "buy"
			Assets:Broker:Etfs 2 ABC {10 EUR}
			Assets:Broker -20 EUR
		2000-01-03 close Assets:Broker:Etfs
		2000-01-03 close Assets:Broker
		2000-01-04 open Assets:Broker
		2000-01-04 open Assets:Broker:Etfs
		2000-01-05 "buy more"
			Assets:Broker:Etfs 1 ABC {20 EUR}
			Assets:Broker -20 EUR
		2000-01-06 "sell"
			Assets:Broker:Etfs -1 ABC {} @ 30 EUR
			Assets:Broker 30 EUR
			Income
		2000-01-07 balance Assets:Broker -10 EUR
		2000-01-07 balance Assets:Broker:Etfs 2 ABC
	`);

	for (let i = 0; i < 2; i++) {
		const evaluated = evaluate(ledger);
		const root = accountById(evaluated.accounts, 'Assets');
		const broker = accountById(evaluated.accounts, 'Assets:Broker');
		const etfs = accountById(evaluated.accounts, 'Assets:Broker:Etfs');
		assert.equal(broker.commodities.EUR.toString(), '-10');
		assert.equal(root.rolled.commodities.EUR.toString(), '-10');
		assert.equal(root.rolled.commodities.ABC.toString(), '2');
		assert.equal(accountById(evaluated.accounts, 'Income').commodities.EUR.toString(), '-20');
		assert.deepEqual(etfs.lots.ABC.map(lot => lot.total_cost_amount.toString()), ['10', '20']);
		assert.equal(root.children.length, 1);
		assert.equal(broker.children.length, 1);
	}
});

test('explicit plus signs work in quantities, costs, and balance assertions', () => {
	const { accounts } = evaluateLedger(`
		2000-01-01 open Assets
		2000-01-01 open Equity
		2000-01-01 "buy at unit price"
			Assets +2 ABC {+10 EUR}
			Equity -20 EUR
		2000-01-02 "buy at total price"
			Assets +1 ABC {{+20 EUR}}
			Equity -20 EUR
		2000-01-03 balance Assets +3 ABC
	`);

	assert.equal(accountById(accounts, 'Assets').lots.ABC[0].total_cost_amount.toString(), '40');
});

test('prototype property names work as units and cost commodities', () => {
	for (const method of ['AVG', 'FIFO']) {
		for (const [commodity, currency] of [
			['constructor', '__proto__'], ['__proto__', 'toString'], ['toString', 'constructor'],
		]) {
			const ledger = parseLedger(`
				2000-01-01 open Assets
				2000-01-01 open Equity
				2000-01-01 open Income
				2000-01-01 open Assets:Stock ${method}
				2000-01-01 balance Assets:Stock 0 ${commodity}
				2000-01-02 "buy"
					Assets:Stock 2 ${commodity} {10 ${currency}}
					Equity
				2000-01-03 "sell"
					Assets:Stock -1 ${commodity} {} @ 15 ${currency}
					Assets 15 ${currency}
					Income
				2000-01-04 balance Assets:Stock 1 ${commodity}
			`);

			for (let i = 0; i < 2; i++) {
				const evaluated = evaluate(ledger);
				const rolled = accountById(evaluated.accounts, 'Assets').rolled.commodities;
				assert.equal(rolled[commodity].toString(), '1');
				assert.equal(rolled[currency].toString(), '15');
				assert.equal(accountById(evaluated.accounts, 'Assets:Stock').lots[commodity][0].total_cost_amount.toString(), '10');
				assert.equal(accountById(evaluated.accounts, 'Income').commodities[currency].toString(), '-5');
			}
		}
	}
});
