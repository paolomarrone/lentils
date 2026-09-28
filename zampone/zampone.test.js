import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

import { create_zampone } from './zampone.js';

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

test('zampone renders the account tree and date snapshot', async () => {
	await with_server(async base => {
		const response = await fetch(`${base}/?at=2040-01-09`);
		const html = await response.text();

		assert.equal(response.status, 200);
		assert.match(response.headers.get('content-type'), /^text\/html/);
		assert.match(html, /<a class="brand" href="\/">zampone<\/a>/);
		assert.match(html, /href="\/account\/Assets%3AInvestments\?to=2040-01-09"/);
		assert.match(html, />Average<\/a>/);
		assert.match(html, /10 DEMOFUND \{12 EUR\}/);
		assert.doesNotMatch(html, /DEMOBOND/);
	});
});

test('zampone renders filtered descendant registers and errors', async () => {
	await with_server(async base => {
		const response = await fetch(`${base}/account/Assets%3AInvestments?from=2040-01-10&to=2040-01-14`);
		const html = await response.text();

		assert.equal(response.status, 200);
		assert.match(html, /Assets:Investments:FirstIn/);
		assert.match(html, /Example FIFO purchase/);
		assert.match(html, /Example average-cost sale/);
		assert.doesNotMatch(html, /Example average-cost purchase/);

		const missing = await fetch(`${base}/account/Missing`);
		assert.equal(missing.status, 404);
		assert.match(await missing.text(), /Account sconosciuto: Missing/);

		const invalid = await fetch(`${base}/?at=2040-02-30`);
		assert.equal(invalid.status, 400);
		assert.match(await invalid.text(), /Data non valida/);

		const reversed = await fetch(`${base}/account/Assets?from=2040-01-02&to=2040-01-01`);
		assert.equal(reversed.status, 400);
		assert.match(await reversed.text(), /data iniziale deve precedere/i);
	});
});
