import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { create_zampone } from './zampone.js';
import { accounts_route, journal_route, location_for, parse_location } from './web/router.js';

const ledger = fileURLToPath(new URL('../tests/test.lentils', import.meta.url));

function temporary_ledger(t, source) {
	const directory = mkdtempSync(join(tmpdir(), 'zampone-'));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const file = join(directory, 'ledger.lentils');
	writeFileSync(file, source);
	return file;
}

async function with_server(run, file = ledger) {
	const server = create_zampone(file);
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	try {
		const { port } = server.address();
		await run(`http://127.0.0.1:${port}`);
	} finally {
		server.close();
		await once(server, 'close');
	}
}

test('zampone serves its SPA shell and frontend modules', async () => {
	await with_server(async base => {
		for (const path of ['/', '/accounts', '/accounts/Assets%3AInvestments', '/journal']) {
			const response = await fetch(base + path);
			const html = await response.text();
			assert.equal(response.status, 200);
			assert.match(response.headers.get('content-type'), /^text\/html/);
			assert.match(html, /<script type="module" src="\/app\.js"><\/script>/);
			assert.match(html, /<link rel="icon" href="\/logo\.svg" type="image\/svg\+xml" sizes="any">/);
			assert.match(html, /<img src="\/logo\.svg" width="24" height="24" alt="">/);
			assert.match(html, /data-view="accounts"[^>]+aria-label="Accounts"/);
			assert.match(html, /data-view="journal"[^>]+aria-label="Journal"/);
			assert.match(html, /<header>[\s\S]*<form class="filters"[\s\S]*<\/header>/);
			assert.doesNotMatch(html, /id="fileName"/);
			assert.doesNotMatch(html, /https?:\/\//);
		}

		const logo = await fetch(`${base}/logo.svg`);
		assert.equal(logo.status, 200);
		assert.match(logo.headers.get('content-type'), /^image\/svg\+xml/);
		assert.match(await logo.text(), /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
		const d3 = await fetch(base + '/vendor/d3.min.js');
		assert.match(d3.headers.get('content-type'), /^text\/javascript/);
		assert.match((await d3.text()).slice(0, 100), /d3js.org v7\.9\.0/);
		for (const family of ['geist', 'geist-mono']) {
			const font = await fetch(`${base}/vendor/${family}.woff2`);
			assert.equal(font.headers.get('content-type'), 'font/woff2');
			const asset = new URL(`./web/vendor/${family}.woff2`, import.meta.url);
			assert.deepEqual(Buffer.from(await font.arrayBuffer()), readFileSync(asset));
		}
		for (const path of ['/accounts.js', '/journal.js', '/period.js', '/gush.js', '/components.js', '/big.mjs']) {
			const module = await fetch(base + path);
			assert.equal(module.status, 200);
			assert.match(module.headers.get('content-type'), /^text\/javascript/);
			assert.match(await module.text(), /export/);
		}
	});
});

test('zampone exposes account snapshots, registers, and journal records', async () => {
	await with_server(async base => {
		const accountsResponse = await fetch(`${base}/api/accounts?to=2039-06-08`);
		const accounts = await accountsResponse.json();
		assert.equal(accountsResponse.status, 200);
		assert.equal(accounts.file, 'test.lentils');
		assert.deepEqual(accounts.accounts.find(account => account.id === 'Assets:Bank').balances,
			['5984.575 EUR', '825 USD']);
		assert.deepEqual(accounts.accounts.find(account => account.id === 'Assets:Investments:Broker').balances, []);
		assert.deepEqual(accounts.accounts.find(account => account.id === 'Assets:Investments').breakdown,
			['20 LEAF {42 EUR} (2039-06-08)']);

		const registerResponse = await fetch(`${base}/api/register/Assets%3AInvestments?from=2039-10-04&to=2039-10-17`);
		const accountRegister = await registerResponse.json();
		assert.equal(registerResponse.status, 200);
		assert.equal(accountRegister.account.id, 'Assets:Investments');
		assert.equal(accountRegister.commodity, 'EUR');
		assert.deepEqual(accountRegister.account.balances, ['5 BOND-45', '15 LEAF']);
		assert.equal(accountRegister.account.breakdown.length, 3);
		assert.equal(accountRegister.valuation.opening, '1784');
		assert.equal(accountRegister.valuation.closing, '1225');
		assert.equal(accountRegister.rows[0].source, 'test.lentils');
		assert.equal(accountRegister.valuation.rows[0].source, accountRegister.rows[0].source);
		assert.equal(accountRegister.valuation.rows[0].line, accountRegister.rows[0].line);
		assert.deepEqual(accountRegister.rows.map(row => row.description), [
			'Move two notes to custody', 'Move two notes to custody',
			'Trim the Leaf holding', 'Sell four Orchard notes',
		]);

		const journalResponse = await fetch(`${base}/api/journal?from=2039-10-16&to=2039-10-17`);
		const journal = await journalResponse.json();
		assert.equal(journalResponse.status, 200);
		assert.deepEqual(journal.records.map(record => record.description), [
			'Trim the Leaf holding', 'Sell four Orchard notes',
		]);
		assert.equal(journal.records[0].source, 'test.lentils');
		assert.equal(journal.records[0].entries.at(-1).inferred, true);

		const valuationResponse = await fetch(`${base}/api/register/Assets?commodity=EUR`);
		const { valuation } = await valuationResponse.json();
		assert.equal(valuationResponse.status, 200);
		assert.equal(valuation.opening, '0');
		assert.equal(valuation.incoming, '57363.665');
		assert.equal(valuation.outgoing, '43632.96');
		assert.equal(valuation.market, '109.325');
		assert.equal(valuation.closing, '13840.03');
		assert.deepEqual(valuation.missing, []);
		assert.deepEqual(valuation.at_cost, []);
	});
});

test('the sample invoice spans two years and clears on the second payment', async () => {
	await with_server(async base => {
		const { records } = await (await fetch(base + '/api/journal?tag=%5Einvoice-42')).json();
		const invoice = await fetch(base + records[0].document);
		assert.equal(invoice.status, 200);
		assert.match(await invoice.text(), /1800\.00 EUR/);
		const { rows } = await (await fetch(base + '/api/register/Assets:Receivables?tag=%5Einvoice-42')).json();
		assert.deepEqual(rows.filter(row => row.match).map(row => [row.date.slice(0, 10), row.balance]), [
			['2039-12-03', '1800'], ['2039-12-11', '1200'], ['2040-01-12', '0'],
		]);
	});
});

test('accounts default to the last statement date and respect an explicit date', async () => {
	await with_server(async base => {
		const latest = await (await fetch(base + '/api/accounts')).json();
		assert.equal(latest.asOf, '2040-12-31');
		const later = await (await fetch(base + '/api/accounts?to=2041-01-02')).json();
		assert.equal(later.asOf, '2041-01-02');
		assert.deepEqual(later.accounts, latest.accounts);
	});
});

test('accounts compare each unit across both inclusive dates and roll up internal transfers', async () => {
	await with_server(async base => {
		const response = await fetch(base + '/api/accounts?mode=units&from=2039-04-05&to=2039-04-06');
		const { accounts } = await response.json();
		const changes = id => accounts.find(account => account.id === id).changes;
		assert.deepEqual(changes('Assets'), [
			{ opening: '13014.375', change: '-920', closing: '12094.375 EUR', breakdown: [] },
			{ opening: '0', change: '12', closing: '12 LEAF', breakdown: ['12 LEAF {40 EUR} (2039-04-06)'] },
			{ opening: '0', change: '500', closing: '500 USD', breakdown: [] },
		]);
		assert.deepEqual(changes('Assets:Equipment'), [{ opening: '4800', change: '0', closing: '4800 EUR', breakdown: [] }]);
		assert.deepEqual(changes('Liabilities:Card'), []);

		const transfer = await (await fetch(base + '/api/accounts?mode=units&from=2039-10-04&to=2039-10-04')).json();
		const change = id => transfer.accounts.find(account => account.id === id).changes[0].change;
		assert.equal(change('Assets:Investments'), '0');
		assert.equal(change('Assets:Investments:Broker'), '-2');
		assert.equal(change('Assets:Investments:Long-Term'), '2');
	});
});

test('comparisons keep exact decimals, new accounts and balances that drop to zero', async t => {
	const file = temporary_ledger(t, `2040-01-01 open Assets
2040-01-01 open Outside
2040-01-01 "Opening"
    Assets 9007199254740993.00000001 USD
    Outside
2040-01-02 open Assets:New
2040-01-02 "Transfer"
    Assets -9007199254740993.00000001 USD
    Assets:New 9007199254740993 USD
    Outside
2040-01-02 23:59:59 "Empty"
    Assets:New -9007199254740993 USD
    Outside
2040-01-03 "Later"
    Assets:New 1 USD
    Outside
`);
	await with_server(async base => {
		const path = base + '/api/accounts?from=2040-01-02';
		const { accounts } = await (await fetch(path + '&to=2040-01-02')).json();
		assert.deepEqual(accounts[0].changes, [{
			opening: '9007199254740993.00000001', change: '-9007199254740993.00000001', closing: '0 USD', breakdown: [],
		}]);
		const latest = await (await fetch(path)).json();
		assert.equal(latest.accounts[0].changes[0].change, '-9007199254740992.00000001');
		assert.deepEqual(latest.accounts.find(account => account.id === 'Assets:New').changes, [
			{ opening: '0', change: '1', closing: '1 USD', breakdown: [] },
		]);
	}, file);
});

test('register inventory and account status reflect the end of the selected day', async () => {
	await with_server(async base => {
		const register = await (await fetch(`${base}/api/register/Assets%3ABank%3AChecking?to=2039-01-04`)).json();
		assert.equal(register.valuation.closing, register.rows.at(-1).balance);
		assert.deepEqual(register.account.balances, ['4680 EUR']);
		assert.ok(register.commodities.includes('USD'));
		const equity = await (await fetch(`${base}/api/register/Equity%3AOpening?to=2039-01-01`)).json();
		assert.equal(equity.account.open, true);
		const early = await (await fetch(`${base}/api/register/Assets?to=2038-12-31`)).json();
		assert.equal(early.account, null);
		assert.deepEqual(early.rows, []);
	});
});

test('commodity metadata does not change Zampone reports or transaction fields', async t => {
	const source = `2000-01-01 open Wallet
2000-01-01 open Outside
2000-01-02 "Opening" #example
    Wallet 10 EUR
    Outside
`;
	const file = temporary_ledger(t, source);
	await with_server(async base => {
		const paths = ['/api/accounts?to=2000-01-03', '/api/journal', '/api/register/Wallet?commodity=EUR'];
		const before = [];
		for (const path of paths) {
			const response = await fetch(base + path);
			assert.equal(response.status, 200);
			before.push(await response.json());
		}
		writeFileSync(file, source + `2000-01-03 commodity EUR
    name: "Euro"
    tags: "#not-a-transaction"
    price: "999"
    currency: "USD"
    yahoo: "not-a-provider-symbol"
    source: "not-a-source-file"
`);
		for (const [i, path] of paths.entries()) {
			const response = await fetch(base + path);
			assert.equal(response.status, 200);
			assert.deepEqual(await response.json(), before[i]);
		}
	}, file);
});

test('zampone returns JSON errors for invalid API requests', async () => {
	await with_server(async base => {
		for (const account of ['Missing', '__proto__', 'constructor']) {
			const missing = await fetch(`${base}/api/register/${account}`);
			assert.equal(missing.status, 404);
			assert.equal((await missing.json()).error, `Unknown account: ${account}`);
		}

		const invalid = await fetch(`${base}/api/accounts?to=2040-02-30`);
		assert.equal(invalid.status, 400);
		assert.match((await invalid.json()).error, /Invalid date/);

		for (const report of ['accounts', 'journal', 'register/Assets']) {
			const reversed = await fetch(`${base}/api/${report}?from=2040-01-02&to=2040-01-01`);
			assert.equal(reversed.status, 400);
			assert.match((await reversed.json()).error, /start date must not be later/i);
		}

		const malformed = await fetch(`${base}/api/register/%FF`);
		assert.equal(malformed.status, 400);
		assert.match((await malformed.json()).error, /URI malformed/);
	});
});

test('links group documents and payments while only postings affect totals and registers', async t => {
	const file = temporary_ledger(t, `2000-01-01 open Assets
2000-01-01 open Assets:Bank
2000-01-01 open Income
2000-01-02 document Assets:Bank "invoice.pdf" ^inv-1 #work
2000-02-01 ! "Deposit" ^inv-1 #work
    Assets:Bank 2 EUR
    Income
2000-03-01 "Paid" #work ^inv-1
    Assets:Bank 3 EUR
    Income
2000-04-01 "Other" ^inv-10
    Assets:Bank 4 EUR
    Income
2001-01-01 document Assets "annual.pdf"
`);
	await with_server(async base => {
		const get = async path => (await fetch(base + '/api/' + path)).json();
		const group = 'journal?tag=%5Einv-1';
		const { records, asOf } = await get(group);
		assert.equal(asOf, '2000-04-01');
		assert.deepEqual(records.map(row => row.description), ['invoice.pdf', 'Deposit', 'Paid']);
		assert.equal(records[0].account, 'Assets:Bank');
		assert.equal(records[1].flag, '!');
		assert.deepEqual(records[2].links, ['^inv-1']);
		const docs = await get(group + '&account=Assets&text=PDF&to=2000-01-31');
		assert.deepEqual(docs.records, [records[0]]);
		const flagged = await get(group + '&tag=!&tag=work');
		assert.deepEqual(flagged.records, [records[1]]);
		for (const mode of ['units', 'market']) {
			const { totals } = await get(group + '&report=totals&account=Assets&commodity=EUR&mode=' + mode);
			assert.deepEqual(totals[0].totals, [{ unit: 'EUR', values: ['5'] }]);
		}
		const { rows, valuation } = await get('register/Assets?tag=!&tag=%5Einv-1');
		assert.deepEqual(rows.map(row => row.match), [true, false, false]);
		assert.equal(rows[0].flag, '!');
		assert.deepEqual(rows[0].links, ['^inv-1']);
		assert.equal(valuation.closing, '9');
	}, file);
});

test('Zampone opens declared files relative to their include and confines them to the ledger directory', async t => {
	const file = temporary_ledger(t, '2000-01-01 open A\ninclude "nested/docs.lentils"');
	const folder = join(dirname(file), 'nested');
	mkdirSync(folder);
	const bytes = Buffer.from([37, 80, 68, 70, 0, 255]);
	writeFileSync(join(folder, "Città d'Italia (1) #1.PDF"), bytes);
	writeFileSync(join(folder, 'note.html'), '<p>text</p>');
	const outside = temporary_ledger(t, 'private');
	symlinkSync(outside, join(folder, 'outside.pdf'));
	writeFileSync(join(folder, 'docs.lentils'), `2000-01-01 document A "Città d'Italia (1) #1.PDF"
2000-01-01 document A "note.html"
2000-01-01 document A "missing.pdf"
2000-01-01 document A "outside.pdf"
2000-01-01 document A "${outside}"
2000-01-01 document A "."
`);
	await with_server(async base => {
		const { records } = await (await fetch(base + '/api/journal')).json();
		const pdf = await fetch(base + records[0].document);
		assert.equal(pdf.headers.get('content-type'), 'application/pdf');
		assert.equal(pdf.headers.get('content-disposition'),
			"inline; filename*=UTF-8''Citt%C3%A0%20d%27Italia%20%281%29%20%231.PDF");
		assert.deepEqual(Buffer.from(await pdf.arrayBuffer()), bytes);
		const html = await fetch(base + records[1].document);
		assert.match(html.headers.get('content-disposition'), /^attachment/);
		assert.equal(html.headers.get('x-content-type-options'), 'nosniff');
		for (const record of records.slice(2)) assert.equal((await fetch(base + record.document)).status, 404);
		assert.equal((await fetch(base + '/api/document?source=ledger.lentils&path=ledger.lentils')).status, 404);
		writeFileSync(file, '2000-01-01 open A');
		assert.equal((await fetch(base + records[0].document)).status, 404);
	}, file);
});

test('journal filters compose without hiding counterpart postings or changing filter choices', async t => {
	const file = temporary_ledger(t, `2000-01-01 open Wallet
2000-01-01 open Wallet:Card
2000-01-01 open WalletExtra
2000-01-01 open Outside
include "records.lentils"
2000-01-06 close Wallet:Card
`);
	writeFileSync(join(dirname(file), 'records.lentils'), `2000-01-02 "Coffee & cake" #food #work
    Wallet -3.50 EUR
    Outside
2000-01-03 23:59:59 "Coffee beans" #foodie
    Wallet:Card -5 EUR
    Outside 5 EUR
2000-01-04 "COFFEE extras" #food
    WalletExtra -7 EUR
    Outside 7 EUR
2000-01-05 "Lunch [.*]" #food #work
    Wallet:Card -11 EUR
    Outside 11 EUR
`);
	await with_server(async base => {
		const descriptions = ['Coffee & cake', 'Coffee beans', 'COFFEE extras', 'Lunch [.*]'];
		for (const [filters, indices] of [
			[{}, [0, 1, 2, 3]],
			[{ text: ' cOfFeE ' }, [0, 1, 2]],
			[{ text: 'Outside' }, []],
			[{ text: '[.*]' }, [3]],
			[{ account: 'Wallet' }, [0, 1, 3]],
			[{ account: 'Wallet:Card' }, [1, 3]],
			[{ account: 'WalletExtra' }, [2]],
			[{ text: 'cake', account: 'Outside' }, [0]],
			[{ account: 'Wall' }, []],
			[{ account: 'Missing' }, []],
			[{ tag: 'food' }, [0, 2, 3]],
			[{ tag: '#food' }, [0, 2, 3]],
			['tag=food&tag=%23work', [0, 3]],
			['tag=work&tag=food&tag=work&tag=', [0, 3]],
			['tag=food&tag=foodie', []],
			['tag=food&tag=missing', []],
			['tag=food&tag=work&account=Wallet&text=lunch&from=2000-01-05&to=2000-01-05', [3]],
			[{ tag: 'foo' }, []],
			[{ tag: '#FOOD' }, []],
			[{ from: '2000-01-03', to: '2000-01-03' }, [1]],
			[{ text: 'coffee', account: 'Wallet', tag: '#food', from: '2000-01-02', to: '2000-01-05' }, [0]],
			[{ text: 'coffee', account: 'Wallet', tag: '#food', from: '2000-01-03' }, []],
		]) {
			const query = new URLSearchParams(filters);
			const response = await fetch(`${base}/api/journal?${query}`);
			assert.equal(response.status, 200, query.toString());
			const payload = await response.json();
			assert.deepEqual(payload.records.map(record => record.description), indices.map(index => descriptions[index]), query.toString());
			assert.deepEqual(payload.accounts, ['Outside', 'Wallet', 'Wallet:Card', 'WalletExtra']);
			assert.deepEqual(payload.tags, ['#food', '#foodie', '#work']);
			for (const [position, record] of payload.records.entries()) {
				assert.equal(record.source, 'records.lentils');
				assert.equal(record.line, indices[position] * 3 + 1);
				assert.equal(record.entries.length, 2);
				assert.equal(record.entries[1].account, 'Outside');
				assert.equal(record.entries[1].inferred, indices[position] === 0);
			}
		}
	}, file);
});

test('malformed request targets do not crash the HTTP server', async () => {
	await with_server(async base => {
		const status = await new Promise((resolve, reject) => {
			get({ hostname: '127.0.0.1', port: new URL(base).port, path: 'http://[' }, response => {
				response.resume();
				response.on('end', () => resolve(response.statusCode));
			}).on('error', reject);
		});
		assert.equal(status, 400);
		assert.equal((await fetch(`${base}/api/accounts`)).status, 200);
	});
});

test('reference commodities include currencies used only by cost and price annotations', async t => {
	const file = temporary_ledger(t, `
		2000-01-01 open Holdings
		2000-01-01 open Outside
		2000-01-02 "purchase"
			Holdings 1 FUND {10 EUR}
			Outside -10 USD @ 1 EUR
	`);
	await with_server(async base => {
		const register = await (await fetch(`${base}/api/register/Holdings?commodity=EUR`)).json();
		assert.ok(register.commodities.includes('EUR'));
		const report = register.valuation;
		assert.equal(report.closing, '10');
		assert.deepEqual(report.at_cost, ['FUND']);
	}, file);
});

test('account routes round-trip the shared date range and reference commodity', () => {
	const route = parse_location({
		pathname: '/accounts/Assets%3ABank', search: '?commodity=EUR&from=2040-01-01&to=2040-01-14',
	});
	assert.deepEqual(route, {
		view: 'account', accountId: 'Assets:Bank', commodity: 'EUR', from: '2040-01-01', to: '2040-01-14',
	});
	assert.equal(location_for(route), '/accounts/Assets%3ABank?commodity=EUR&from=2040-01-01&to=2040-01-14');
	assert.deepEqual(parse_location(new URL(location_for(route), 'http://localhost')), route);
	assert.deepEqual(parse_location(new URL('http://localhost/accounts/Wallet')), {
		view: 'account', accountId: 'Wallet', commodity: '', from: '', to: '',
	});
});

test('accounts keep the snapshot date or the comparison range when opening a register', () => {
	for (const query of ['?to=2040-01-09', '?from=2040-01-01&to=2040-01-09', '?from=2040-01-02']) {
		const route = parse_location(new URL('http://localhost/accounts' + query));
		assert.equal(route.view, 'accounts');
		assert.equal(location_for(route), '/accounts' + query);
		assert.equal(location_for({ ...route, view: 'account', accountId: 'Assets' }), '/accounts/Assets' + query);
	}
});

test('journal routes round-trip all filters, including URL-sensitive text and tags', () => {
	const route = {
		view: 'journal', text: 'Coffee & cake + 10%', accountId: 'Wallet:Card', tags: ['#food', '#work'],
		from: '2000-01-02', to: '2000-01-05',
	};
	const url = new URL(location_for(route), 'http://localhost');
	assert.equal(url.pathname, '/journal');
	assert.equal(url.hash, '');
	assert.deepEqual(url.searchParams.getAll('tag'), route.tags);
	assert.deepEqual(parse_location(url), route);
	assert.deepEqual(parse_location(new URL('http://localhost/journal?tag=work&tag=%23work&tag=&tag=food')).tags,
		['#work', '#food']);
	assert.deepEqual(parse_location(new URL('http://localhost/journal')), {
		view: 'journal', text: '', accountId: '', tags: [], from: '', to: '',
	});
	assert.equal(location_for({ view: 'journal' }), '/journal');
});

test('register and valuation use the same exact amounts and respect the requested currency', async t => {
	const file = temporary_ledger(t, `2040-01-01 open Assets
2040-01-01 open Equity
2040-01-01 08:15:12 "first"
    Assets 0.00000001 BTC
    Equity
2040-01-01 08:15:55 "second"
    Assets 0.00000002 BTC
    Equity
2040-01-02 "large"
    Assets 9007199254740993 BTC
    Equity
`);
	await with_server(async base => {
		const path = base + '/api/register/Assets';
		const first = await (await fetch(path + '?to=2040-01-01')).json();
		assert.equal(first.commodity, 'BTC');
		assert.equal(first.valuation.closing, '0.00000003');
		assert.equal(first.valuation.rows[1].after, first.rows[1].balance);
		assert.equal(first.valuation.rows[1].flow, '0.00000002');
		const all = await (await fetch(path)).json();
		assert.equal(all.valuation.closing, '9007199254740993.00000003');
		const unknown = await (await fetch(path + '?commodity=EUR')).json();
		assert.equal(unknown.commodity, 'EUR');
		assert.equal(unknown.valuation, null);
		assert.deepEqual(unknown.rows, all.rows);
	}, file);
});

test('journal context survives a different register, the account tree and a reload', () => {
	const journal = {
		view: 'journal', text: 'COFFEE & cake', tags: ['#food', '#work', '!', '^invoice-42'], accountId: 'Expenses',
		from: '2040-01-01', to: '2040-01-31',
	};
	const reload = route => parse_location(new URL(location_for(route), 'http://localhost'));
	const account = reload(accounts_route(journal, 'Card'));
	assert.equal(account.accountId, 'Card');
	assert.deepEqual(reload(journal_route(account)), journal);
	const tree = reload({ ...accounts_route(account), report: 'compare' });
	assert.equal(tree.report, 'compare');
	assert.deepEqual(reload(journal_route(tree)), journal);
	assert.equal(reload({ ...journal, report: 'totals' }).report, 'totals');
});

test('journal context marks matching entries without filtering the register or its valuation', async () => {
	await with_server(async base => {
		const path = base + '/api/register/Assets:Bank:Checking?from=2039-04-01&to=2039-06-08';
		const full = await (await fetch(path)).json();
		const result = await (await fetch(path + '&tag=buy&tag=fund&account=Assets:Investments&text=leaf')).json();
		assert.deepEqual(result.rows.filter(row => row.match).map(row => row.description), [
			'Leaf spring subscription', 'Leaf summer subscription',
		]);
		assert.deepEqual(result.rows.map(({ match, ...row }) => row), full.rows);
		assert.deepEqual(result.valuation, full.valuation);
		assert.ok(result.accounts.includes('Assets:Bank:Checking'));
	});
});

test('journal totals respect filters, account boundaries and native units', async () => {
	await with_server(async base => {
		const path = base + '/api/journal?mode=units&report=totals&tag=buy&tag=fund&text=Leaf';
		const all = await (await fetch(path)).json();
		assert.deepEqual(all.totals.find(account => account.id === 'Assets').totals, [
			{ unit: 'LEAF', values: ['20'] }, { unit: 'EUR', values: ['-840'] },
		]);
		const result = await (await fetch(path + '&account=Assets:Investments&to=2039-04-06')).json();
		assert.deepEqual(result.totals.map(account => account.id), ['Assets:Investments', 'Assets:Investments:Fund']);
		assert.equal(result.totals[0].parent, null);
		assert.deepEqual(result.totals[0].totals, [{ unit: 'LEAF', values: ['12'] }]);
		assert.deepEqual((await (await fetch(path + '&tag=sell')).json()).totals, []);
	});
});

test('comparison separates inactive periods from zero net transfers and includes the last second', async t => {
	const file = temporary_ledger(t, `2039-12-01 open Wallet
2039-12-01 open Wallet:Card
2039-12-01 open Other
2039-12-31 "Opening"
    Wallet 9007199254740993.00000001 USD
    Other
2040-02-29 23:59:59 "Transfer"
    Wallet -2 USD
    Wallet:Card
2040-03-01 "Next month"
    Wallet:Card 1 USD
    Other
2040-03-13 "Later"
    Wallet 20 USD
    Other
`);
	await with_server(async base => {
		const result = await (await fetch(base + '/api/accounts?report=compare&to=2040-03-12')).json();
		const amounts = id => result.accounts.find(account => account.id === id).totals[0].values;
		assert.deepEqual(amounts('Wallet'), ['9007199254740993.00000001', null, '0', '1']);
		assert.deepEqual(amounts('Wallet:Card'), [null, null, '2', '1']);
		assert.equal(result.periods.at(-1).to, '2040-03-12');
	}, file);
});

test('holdings aggregate remaining lots once across accounts and use only prices known at the cutoff', async () => {
	await with_server(async base => {
		const path = base + '/api/accounts?report=holdings';
		const early = await (await fetch(path + '&to=2039-06-08')).json();
		assert.deepEqual(early.positions, [{
			unit: 'LEAF', quantity: '20', accounts: ['Assets:Investments:Fund'],
			cost: '840', value: null, gain: null,
		}]);
		const result = await (await fetch(path + '&from=2040-12-01')).json();
		assert.equal(result.commodity, 'EUR');
		assert.deepEqual(result.positions.find(position => position.unit === 'BOND-45'), {
			unit: 'BOND-45', accounts: ['Assets:Investments:Broker', 'Assets:Investments:Long-Term'],
			quantity: '5', cost: '489', value: '485', gain: '-4',
		});
		assert.deepEqual(result.positions.find(position => position.unit === 'DUNE'), {
			unit: 'DUNE', accounts: ['Assets:Investments:Broker'],
			quantity: '7.5', cost: '120', value: '144', gain: '24',
		});
		const usd = await (await fetch(path + '&commodity=USD')).json();
		assert.equal(usd.positions.find(position => position.unit === 'BOND-45').gain, '-5');
	});
});

test('positions exclude uncosted units and withhold the full cost when one exchange rate is missing', async t => {
	const file = temporary_ledger(t, `2040-01-01 open First
2040-01-01 open Second
2040-01-01 open Other
2040-01-01 "Purchase"
    First 1 ABC {12 EUR}
    Other -12 EUR
2040-01-02 "Purchase"
    Second 2 ABC {5 USD}
    Other -10 USD
2040-01-03 "Uncosted"
    Second 3 ABC
    Other -3 ABC
2040-01-04 price ABC 9 EUR
2040-01-05 price USD 0.8 EUR
`);
	await with_server(async base => {
		const path = base + '/api/accounts?report=holdings';
		const before = await (await fetch(path + '&to=2040-01-04')).json();
		assert.equal(before.commodity, 'EUR');
		const position = { accounts: ['First', 'Second'], unit: 'ABC', quantity: '3', value: '27' };
		assert.deepEqual(before.positions, [{ ...position, cost: null, gain: null }]);
		const after = await (await fetch(path)).json();
		assert.deepEqual(after.positions, [{ ...position, cost: '20', gain: '7' }]);
	}, file);
});

test('global valuation follows the register and portfolio on both sides of a transfer and sale', async () => {
	await with_server(async base => {
		const get = async path => (await fetch(base + '/api/' + path)).json();
		const data = await get('accounts');
		assert.equal(data.mode, 'market');
		assert.equal(data.commodity, 'EUR');
		assert.equal(data.accounts[0].closing.amount, '13840.03');
		assert.equal((await get('accounts?mode=cost')).accounts[0].closing.amount, '13670.03');
		assert.equal((await get('accounts?mode=market&commodity=USD')).accounts[0].closing.amount, '17300.0375');
		assert.deepEqual((await get('accounts?to=2039-06-08')).accounts[0].closing.at_cost, ['LEAF']);
		for (const mode of ['market', 'cost']) {
			for (const currency of ['EUR', 'USD']) {
				const query = '?mode=' + mode + '&commodity=' + currency + '&from=2039-10-04&to=2039-10-17';
				const { accounts } = await get('accounts' + query);
				const { accounts: comparison } = await get('accounts' + query + '&report=compare');
				for (const account of accounts.filter(account => account.id.startsWith('Assets'))) {
					const { valuation } = await get('register/' + account.id + query);
					assert.equal(account.closing?.amount ?? '0', valuation.closing, account.id);
					assert.equal(account.opening?.amount ?? '0', valuation.opening);
					const change = comparison.find(row => row.id === account.id)?.totals[0].values.at(-1);
					assert.equal(change ?? '0', account.change, account.id);
				}
			}
		}
		const native = await get('register/Assets?mode=units&unit=LEAF&commodity=EUR');
		assert.equal(native.valuation.closing, '15');
		assert.equal(native.quote, 'LEAF');
		assert.equal(native.commodity, 'EUR');
		assert.equal((await fetch(base + '/api/accounts?mode=bogus')).status, 400);
	});
});

test('a partial sale under a closed parent updates the market price of the remaining lots', async t => {
	const file = temporary_ledger(t, `option "currency" "EUR"
2040-01-01 open Broker
2040-01-01 open Broker:Long-Term
2040-01-01 open Cash
2040-01-01 open Gains
2040-01-02 "Buy"
    Broker:Long-Term 5 BOND-30 {10 EUR}
    Cash
2040-01-03 price BOND-30 12 EUR
2040-01-03 close Broker
2040-01-04 "Sell"
    Broker:Long-Term -2 BOND-30 {} @@ 30 EUR
    Cash 30 EUR
    Gains
`);
	await with_server(async base => {
		const get = async path => (await fetch(base + '/api/' + path)).json();
		const { accounts } = await get('accounts');
		assert.equal(accounts[0].open, false);
		assert.equal(accounts[0].closing.amount, '45');
		assert.equal(accounts[1].open, true);
		const { positions } = await get('accounts?report=holdings');
		assert.equal(positions[0].cost, '30');
		assert.equal(positions[0].value, '45');
		const { valuation } = await get('register/Broker:Long-Term?from=2040-01-04');
		assert.equal(valuation.opening, '60');
		assert.equal(valuation.outgoing, '30');
		assert.equal(valuation.closing, '45');
		const { totals } = await get('journal?report=totals&account=Broker&from=2040-01-04');
		assert.deepEqual(totals[0].totals, [{ unit: 'EUR', values: ['-30'] }]);
	}, file);
});

test('compare includes quiet repricing and offsetting children, journal totals use transaction dates', async t => {
	const file = temporary_ledger(t, `2040-01-01 open A
2040-01-01 open A:Long
2040-01-01 open A:Short
2040-01-01 open B
2040-01-01 price USD 2 EUR
2040-01-01 "first" #match
    A:Long 1 USD
    A:Short -1 USD
2040-01-02 price USD 3 EUR
2040-01-03 "second" #match
    A:Long 1 USD
    A:Short -1 USD
2040-01-04 price USD 4 EUR
2040-01-05 "third" #match
    B 2 TOKEN
    A:Long
`);
	await with_server(async base => {
		const get = async path => (await fetch(base + '/api/' + path)).json();
		assert.equal((await get('accounts')).mode, 'units');
		const path = 'accounts?report=compare&mode=market&commodity=EUR&from=2040-01-04&to=2040-01-04';
		const { accounts } = await get(path);
		assert.deepEqual(accounts.map(a => a.id), ['A', 'A:Long', 'A:Short']);
		assert.deepEqual(accounts[0].totals[0].values, ['0', '0', '0', '0']);
		assert.deepEqual(accounts[1].totals[0].values, ['2', '1', '3', '2']);
		const filtered = 'journal?report=totals&tag=match&mode=market&commodity=EUR';
		const { totals } = await get(filtered + '&account=A:Long');
		assert.deepEqual(totals[0].totals[0], { unit: 'EUR', values: ['5'] });
		assert.deepEqual(totals[0].totals[1].values, ['-2']);
		const missing = await get('accounts?mode=market&commodity=EUR&from=2040-01-05');
		assert.equal(missing.accounts[0].change, null);
		assert.deepEqual(missing.accounts[0].closing.residual, ['-2 TOKEN']);
	}, file);
});

test('a transfer keeps its convertible lots in journal totals and combines missing costs by currency', async t => {
	const file = temporary_ledger(t, `option "currency" "EUR"
2040-01-01 open First FIFO
2040-01-01 open Second FIFO
2040-01-01 open Cash
2040-01-02 "Buy"
    First 1 ABC {12 EUR}
    First 2 ABC {5 USD}
    Second 10 USD
    Cash
2040-01-03 "Transfer" #move
    First -3 ABC {}
    Second 3 ABC {}
2040-01-04 price USD 0.8 EUR
`);
	await with_server(async base => {
		for (const mode of ['market', 'cost']) {
			const query = '?mode=' + mode + '&to=2040-01-03';
			const get = async (path, filters = '') => (await fetch(base + '/api/' + path + query + filters)).json();
			const { valuation } = await get('register/Second');
			assert.equal(valuation.incoming, '12');
			assert.deepEqual(valuation.residual, ['20 USD']);
			const { totals } = await get('journal', '&report=totals&tag=move&account=Second');
			assert.deepEqual(totals[0].totals, [
				{ unit: 'EUR', values: ['12'] },
				{ unit: 'Unconverted · USD', values: ['10'] },
			]);
		}
	}, file);
});

test('valuation and reference currency stay in links across sections and register drilldowns', () => {
	const read = route => parse_location(new URL(location_for(route), 'http://localhost'));
	const journal = read({ view: 'journal', mode: 'cost', commodity: 'USD', tags: ['#buy'], report: 'totals' });
	const tree = read(accounts_route(journal));
	const account = read(accounts_route(tree, 'Assets'));
	const back = read(journal_route(account));
	for (const route of [journal, tree, account, back]) {
		assert.equal(route.mode, 'cost');
		assert.equal(route.commodity, 'USD');
	}
	assert.deepEqual(back.tags, ['#buy']);
});
