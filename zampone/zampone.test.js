import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { create_zampone } from './zampone.js';
import { location_for, parse_location } from './web/router.js';

const ledger = fileURLToPath(new URL('../tests/test.lentils', import.meta.url));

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
		for (const path of ['/accounts.js', '/journal.js', '/period.js', '/gush.js', '/table.js', '/big.mjs']) {
			const module = await fetch(base + path);
			assert.equal(module.status, 200);
			assert.match(module.headers.get('content-type'), /^text\/javascript/);
			assert.match(await module.text(), /export/);
		}
	});
});

test('zampone exposes account snapshots, registers, and journal records', async () => {
	await with_server(async base => {
		const accountsResponse = await fetch(`${base}/api/accounts?to=2040-01-09`);
		const accounts = await accountsResponse.json();
		assert.equal(accountsResponse.status, 200);
		assert.equal(accounts.file, 'test.lentils');
		assert.deepEqual(accounts.accounts.find(account => account.id === 'Assets:Cash').balances,
			['560 EUR', '25 USD']);
		assert.deepEqual(accounts.accounts.find(account => account.id === 'Assets:Investments:FirstIn').balances, []);
		assert.deepEqual(accounts.accounts.find(account => account.id === 'Assets:Investments').breakdown,
			['10 DEMOFUND {12 EUR} (2040-01-09)']);

		const registerResponse = await fetch(`${base}/api/register/Assets%3AInvestments?from=2040-01-10&to=2040-01-14`);
		const accountRegister = await registerResponse.json();
		assert.equal(registerResponse.status, 200);
		assert.equal(accountRegister.account.id, 'Assets:Investments');
		assert.equal(accountRegister.commodity, 'EUR');
		assert.deepEqual(accountRegister.account.balances, ['2 DEMOBOND', '8 DEMOFUND']);
		assert.equal(accountRegister.account.breakdown.length, 3);
		assert.equal(accountRegister.valuation.opening, '120');
		assert.equal(accountRegister.valuation.closing, '180');
		assert.equal(accountRegister.rows[0].source, 'test.lentils');
		assert.equal(accountRegister.valuation.rows[0].source, accountRegister.rows[0].source);
		assert.equal(accountRegister.valuation.rows[0].line, accountRegister.rows[0].line);
		assert.deepEqual(accountRegister.rows.map(row => row.description), [
			'Example FIFO purchase', 'Example FIFO addition', 'Example investment transfer',
			'Example investment transfer', 'Example average-cost sale', 'Example FIFO sale',
		]);

		const journalResponse = await fetch(`${base}/api/journal?from=2040-01-13&to=2040-01-14`);
		const journal = await journalResponse.json();
		assert.equal(journalResponse.status, 200);
		assert.deepEqual(journal.records.map(record => record.description), [
			'Example average-cost sale', 'Example FIFO sale',
		]);
		assert.equal(journal.records[0].source, 'test.lentils');
		assert.equal(journal.records[0].entries.at(-1).inferred, true);

		const valuationResponse = await fetch(`${base}/api/register/Assets?commodity=EUR`);
		const { valuation } = await valuationResponse.json();
		assert.equal(valuationResponse.status, 200);
		assert.equal(valuation.opening, '0');
		assert.equal(valuation.incoming, '1000');
		assert.equal(valuation.outgoing, '11');
		assert.equal(valuation.market, '60');
		assert.equal(valuation.closing, '1049');
		assert.deepEqual(valuation.missing, []);
		assert.deepEqual(valuation.at_cost, []);
	});
});

test('accounts default to the last statement date and respect an explicit date', async () => {
	await with_server(async base => {
		const latest = await (await fetch(base + '/api/accounts')).json();
		assert.equal(latest.asOf, '2040-01-15');
		const later = await (await fetch(base + '/api/accounts?to=2040-01-20')).json();
		assert.equal(later.asOf, '2040-01-20');
		assert.deepEqual(later.accounts, latest.accounts);
	});
});

test('accounts compare each unit across both inclusive dates and roll up internal transfers', async () => {
	await with_server(async base => {
		const response = await fetch(base + '/api/accounts?from=2040-01-07&to=2040-01-08');
		const { accounts } = await response.json();
		const changes = id => accounts.find(account => account.id === id).changes;
		assert.deepEqual(changes('Assets'), [
			{ opening: '0', change: '6', closing: '6 DEMOFUND', breakdown: ['6 DEMOFUND {10 EUR} (2040-01-08)'] },
			{ opening: '990', change: '-80', closing: '910 EUR', breakdown: [] },
			{ opening: '0', change: '25', closing: '25 USD', breakdown: [] },
		]);
		assert.deepEqual(changes('Assets:Bank'), [{ opening: '290', change: '0', closing: '290 EUR', breakdown: [] }]);
		assert.deepEqual(changes('Income'), []);

		const transfer = await (await fetch(base + '/api/accounts?from=2040-01-12&to=2040-01-12')).json();
		const change = id => transfer.accounts.find(account => account.id === id).changes[0].change;
		assert.equal(change('Assets:Investments'), '0');
		assert.equal(change('Assets:Investments:FirstIn'), '-1');
		assert.equal(change('Assets:Investments:Transferred'), '1');
	});
});

test('comparisons keep exact decimals, new accounts and balances that drop to zero', async () => {
	const directory = mkdtempSync(join(tmpdir(), 'zampone-'));
	const file = join(directory, 'ledger.lentils');
	try {
		writeFileSync(file, `2040-01-01 open Assets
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
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test('register inventory and account status reflect the end of the selected day', async () => {
	await with_server(async base => {
		const register = await (await fetch(`${base}/api/register/Assets%3ACash?to=2040-01-03`)).json();
		assert.equal(register.valuation.closing, register.rows.at(-1).balance);
		assert.deepEqual(register.account.balances, ['1000 EUR']);
		assert.ok(register.commodities.includes('USD'));
		const equity = await (await fetch(`${base}/api/register/Equity%3AOpening?to=2040-01-02`)).json();
		assert.equal(equity.account.open, true);
		const early = await (await fetch(`${base}/api/register/Assets?to=2039-12-31`)).json();
		assert.equal(early.account, null);
		assert.deepEqual(early.rows, []);
	});
});

test('commodity metadata does not change Zampone reports or transaction fields', async () => {
	const directory = mkdtempSync(join(tmpdir(), 'zampone-'));
	const file = join(directory, 'ledger.lentils');
	const source = `2000-01-01 open Wallet
2000-01-01 open Outside
2000-01-02 "Opening" #example
    Wallet 10 EUR
    Outside
`;
	try {
		writeFileSync(file, source);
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
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test('zampone returns JSON errors for invalid API requests', async () => {
	await with_server(async base => {
		const missing = await fetch(`${base}/api/register/Missing`);
		assert.equal(missing.status, 404);
		assert.match((await missing.json()).error, /Unknown account/);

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

test('journal filters compose without hiding counterpart postings or changing filter choices', async () => {
	const directory = mkdtempSync(join(tmpdir(), 'zampone-'));
	const file = join(directory, 'ledger.lentils');
	try {
		writeFileSync(file, `2000-01-01 open Wallet
2000-01-01 open Wallet:Card
2000-01-01 open WalletExtra
2000-01-01 open Outside
include "records.lentils"
2000-01-06 close Wallet:Card
`);
		writeFileSync(join(directory, 'records.lentils'), `2000-01-02 "Coffee & cake" #food #work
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
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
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

test('reference commodities include currencies used only by cost and price annotations', async () => {
	const directory = mkdtempSync(join(tmpdir(), 'zampone-'));
	const file = join(directory, 'ledger.lentils');
	try {
		writeFileSync(file, `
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
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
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

test('register and valuation use the same exact amounts and respect the requested currency', async () => {
	const directory = mkdtempSync(join(tmpdir(), 'zampone-'));
	const file = join(directory, 'ledger.lentils');
	try {
		writeFileSync(file, `2040-01-01 open Assets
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
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
