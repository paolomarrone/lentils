import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

import { create_zampone } from './zampone.js';
import { location_for, parse_location } from './web/router.js';

const ledger = fileURLToPath(new URL('../tests/test.lentils', import.meta.url));

async function with_server(run) {
	const server = create_zampone(ledger);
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
		for (const path of ['/', '/accounts/Assets%3AInvestments', '/journal', '/analysis']) {
			const response = await fetch(base + path);
			const html = await response.text();
			assert.equal(response.status, 200);
			assert.match(response.headers.get('content-type'), /^text\/html/);
			assert.match(html, /<script type="module" src="\/app\.js"><\/script>/);
			assert.match(html, /data-view="analysis"/);
		}

		const module = await fetch(`${base}/accounts.js`);
		assert.equal(module.status, 200);
		assert.match(module.headers.get('content-type'), /^text\/javascript/);
		assert.match(await module.text(), /async function accounts_page/);
	});
});

test('zampone exposes account snapshots, registers, and journal records', async () => {
	await with_server(async base => {
		const accountsResponse = await fetch(`${base}/api/accounts?at=2040-01-09`);
		const accounts = await accountsResponse.json();
		assert.equal(accountsResponse.status, 200);
		assert.equal(accounts.file, 'test.lentils');
		assert.ok(accounts.commodities.includes('EUR'));
		assert.match(accounts.accounts.find(account => account.id === 'Assets:Investments').inventory, /10 DEMOFUND/);
		assert.doesNotMatch(accounts.accounts.find(account => account.id === 'Assets:Investments').inventory, /DEMOBOND/);

		const registerResponse = await fetch(`${base}/api/register/Assets%3AInvestments?from=2040-01-10&to=2040-01-14`);
		const accountRegister = await registerResponse.json();
		assert.equal(registerResponse.status, 200);
		assert.equal(accountRegister.account.id, 'Assets:Investments');
		assert.equal(accountRegister.rows[0].source, 'test.lentils');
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

		const valuationResponse = await fetch(`${base}/api/valuation/Assets?commodity=EUR`);
		const valuation = await valuationResponse.json();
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

test('zampone returns JSON errors for invalid API requests', async () => {
	await with_server(async base => {
		const missing = await fetch(`${base}/api/register/Missing`);
		assert.equal(missing.status, 404);
		assert.match((await missing.json()).error, /Unknown account/);

		const invalid = await fetch(`${base}/api/accounts?at=2040-02-30`);
		assert.equal(invalid.status, 400);
		assert.match((await invalid.json()).error, /Invalid date/);

		const reversed = await fetch(`${base}/api/journal?from=2040-01-02&to=2040-01-01`);
		assert.equal(reversed.status, 400);
		assert.match((await reversed.json()).error, /start date must not be later/i);
	});
});

test('analysis routes retain the gush account and commodity', () => {
	const route = parse_location({
		pathname: '/analysis', search: '?account=Assets%3ABank&commodity=EUR&from=2040-01-01',
	});
	assert.deepEqual(route, {
		view: 'analysis', accountId: 'Assets:Bank', commodity: 'EUR', from: '2040-01-01', to: '',
	});
	assert.equal(location_for(route), '/analysis?account=Assets%3ABank&commodity=EUR&from=2040-01-01');
});
