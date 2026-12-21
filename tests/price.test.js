import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import pkg from '../package.json' with { type: 'json' };
import { run } from '../lentils-price.js';
import { parse, evaluate } from '../lentils.js';

const time = date => Date.parse(date) / 1000;

test.beforeEach(t => {
	t.mock.method(Date, 'now', () => Date.parse('2026-10-16T18:00:00Z'));
});

function yahoo(meta = {}, history = {}) {
	return JSON.stringify({ chart: { error: null, result: [{
		meta: { currency: 'EUR', regularMarketPrice: 123.45,
			regularMarketTime: time('2026-10-16T15:30:00Z'), exchangeTimezoneName: 'Europe/Berlin', ...meta },
		...history,
	}] } });
}

function ecb() {
	return `<gesmes:Envelope><Cube>
		<Cube time='2026-10-19'><Cube currency='USD' rate='1.5'/></Cube>
		<Cube time="2026-10-16">
			<Cube currency="USD" rate="1.25"/><Cube rate='0.75' currency='GBP'/>
		</Cube>
		<Cube time='2026-10-15'><Cube currency='USD' rate='1.2'/></Cube>
	</Cube></gesmes:Envelope>`;
}

async function command(args, body = yahoo(), status = 200) {
	const output = [], errors = [], calls = [];
	const code = await run(args, {
		log: text => output.push(text), error: text => errors.push(text),
		fetch: async (url, options) => {
			calls.push(url);
			assert.ok(options.signal instanceof AbortSignal);
			const value = typeof body === 'function' ? body(url) : body;
			return new Response(value, { status });
		},
	});
	return { code, output, errors, calls };
}

async function with_ledger(files, run) {
	const directory = mkdtempSync(join(tmpdir(), 'lentils-price-'));
	try {
		for (const [name, text] of Object.entries(files)) {
			const path = join(directory, name);
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(path, text);
		}
		await run(join(directory, 'main.lentils'));
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

test('the price guide examples produce valid ledger directives', async () => {
	const guide = readFileSync(new URL('../docs/prices.md', import.meta.url), 'utf8');
	const [, ledger] = guide.match(/```text\n([\s\S]*?)```/);
	const body = url => url.includes('ecb.europa.eu') ? ecb() : yahoo({}, {
		timestamp: [time('2026-10-16')], indicators: { quote: [{ close: [28.864999771118164] }] },
	});
	await with_ledger({ 'main.lentils': ledger }, async file => {
		const prices = [];
		for (const [, line] of guide.matchAll(/^node lentils-price\.js ([^>\n]+)/gm)) {
			const args = line.trim().split(/\s+/).map(arg => arg === 'ledger.lentils' ? file : arg);
			const result = await command(args, body);
			assert.equal(result.code, 0, result.errors.join('\n'));
			prices.push(...result.output);
		}
		assert.deepEqual(prices, [
			'2026-10-19 price USD 0.66666666666666666667 EUR',
			'2026-10-16 price VWCE 123.45 EUR\n2026-10-19 price USD 0.66666666666666666667 EUR',
			'2026-10-16 price VWCE 28.865 EUR\n2026-10-16 price USD 0.8 EUR',
		]);
		evaluate(parse(prices.join('\n')));
	});
});

test('price reads provider metadata from included commodities without evaluating transactions', async () => {
	await with_ledger({
		'main.lentils': `include "nested/commodities.lentils"
include "nested/commodities.lentils"
2000-01-02 "Unresolved transaction"
    Unopened 1 EUR
`,
		'nested/commodities.lentils': `2000-01-01 commodity FUND
    name: "Demo fund"
    isin: "an arbitrary identifier"
    url: "https://example.invalid/ignored"
    yahoo: "FUND.DE"
2000-01-01 commodity USD
    ecb: "USD"
2000-01-01 commodity EUR
    name: "Euro"
`,
	}, async file => {
		const result = await command([file], url => url.includes('ecb.europa.eu') ? ecb() : yahoo());
		assert.equal(result.code, 0);
		assert.deepEqual(result.errors, []);
		assert.equal(result.calls.length, 2);
		assert.match(result.calls[0], /\/chart\/FUND\.DE\?/);
		assert.deepEqual(result.output, [
			'2026-10-16 price FUND 123.45 EUR\n2026-10-19 price USD 0.66666666666666666667 EUR',
		]);
		evaluate(parse(result.output[0]));
	});
});

test('ledger date option selects historical quotes, not commodity declaration dates', async () => {
	await with_ledger({
		'main.lentils': `2030-01-01 commodity FUND
    yahoo: "FUND.DE"
2030-01-01 commodity EUR
    ecb: "EUR/USD"
`,
	}, async file => {
		const body = url => url.includes('ecb.europa.eu') ? ecb() : yahoo({}, {
			timestamp: [time('2026-10-16T15:30:00Z')], indicators: { quote: [{ close: [12.5] }] },
		});
		for (const args of [[file, '--date', '2026-10-18'], ['--date', '2026-10-18', file]]) {
			const result = await command(args, body);
			assert.equal(result.code, 0);
			assert.deepEqual(result.errors, []);
			assert.deepEqual(result.output, ['2026-10-16 price FUND 12.5 EUR\n2026-10-16 price EUR 1.25 USD']);
			assert.ok(result.calls.every(url => !url.includes('daily') && !url.includes('range=')));
		}
	});
});

test('ledgers with no supported price sources make no requests and print nothing', async () => {
	for (const text of ['', '2000-01-01 open Wallet', `2000-01-01 commodity FUND
    name: "Demo fund"
    price: "100"
    url: "https://example.invalid/ignored"
    __proto__: "ignored"
`]) {
		await with_ledger({ 'main.lentils': text }, async file => {
			const result = await command([file]);
			assert.equal(result.code, 0);
			assert.deepEqual(result.errors, []);
			assert.deepEqual(result.output, []);
			assert.deepEqual(result.calls, []);
		});
	}
});

test('ledger declarations and provider values are validated before any network requests', async () => {
	for (const [text, message] of [
		['2000-01-02 commodity BAD\n  yahoo: "BAD"\n  currency: ""', /BAD: Invalid expected quote currency/],
		['2000-01-02 commodity BAD\n  currency: "BAD"\n  ecb: "USD"', /BAD: Invalid expected quote currency/],
		['2000-01-02 commodity BAD\n  yahoo: ""', /commodities\.lentils:4 BAD: Invalid quote specification/],
		['2000-01-02 commodity BAD\n  yahoo: "https://example.invalid/quote"', /commodities\.lentils:4 BAD: Invalid Yahoo symbol/],
		['2000-01-02 commodity BAD\n  ecb: "USD/EUR/GBP"', /commodities\.lentils:4 BAD: Invalid ECB pair/],
		['2000-01-02 commodity BAD\n  ecb: "USD/USD"', /commodities\.lentils:4 BAD: Invalid ECB pair/],
		['2000-01-02 commodity FUND', /commodities\.lentils:4: duplicated commodity: FUND/],
		['2000-01-02 commodity BAD\n  yahoo: "BAD"\n  yahoo: "SECOND"', /commodities\.lentils:6:.*duplicated property/],
		['not valid', /commodities\.lentils:4:/],
		['include "missing.lentils"', /missing\.lentils/],
		['include "main.lentils"', /Include cycle/],
	]) {
		await with_ledger({
			'main.lentils': 'include "commodities.lentils"',
			'commodities.lentils': `; comment\n2000-01-01 commodity FUND\n  yahoo: "FUND.DE"\n${text}`,
		}, async file => {
			const result = await command([file]);
			assert.equal(result.code, 1);
			assert.deepEqual(result.output, []);
			assert.deepEqual(result.calls, []);
			assert.equal(result.errors.length, 1);
			assert.match(result.errors[0], message);
		});
	}
});

test('a currency mismatch identifies the source and rejects the whole batch', async () => {
	await with_ledger({
		'main.lentils': 'include "funds.lentils"',
		'funds.lentils': `2000-01-01 commodity USD
    ecb: "USD"
2000-01-01 commodity FUND
    yahoo: "FUND.L"
    currency: "EUR"
`,
	}, async file => {
		const result = await command([file], url => url.includes('ecb.europa.eu') ? ecb() : yahoo({ currency: 'USD' }));
		assert.equal(result.code, 1);
		assert.deepEqual(result.output, []);
		assert.deepEqual(result.errors, ['funds.lentils:3 FUND=yahoo/FUND.L: Expected EUR, got USD']);
	});
});

test('expected currency and rounding use the final unit for both providers', async () => {
	await with_ledger({
		'main.lentils': `2000-01-01 commodity FUND
    currency: "GBP"
    yahoo: "FUND.L"
2000-01-01 commodity USD
    ecb: "USD"
    currency: "EUR"`,
	}, async file => {
		const result = await command([file, '--precision', '3'],
			url => url.includes('ecb.europa.eu') ? ecb() : yahoo({ currency: 'GBp' }));
		assert.equal(result.code, 0);
		assert.deepEqual(result.errors, []);
		assert.deepEqual(result.output, ['2026-10-16 price FUND 1.235 GBP\n2026-10-19 price USD 0.667 EUR']);
	});
});

test('ledger quote failures identify their declaration and print no partial batch', async () => {
	await with_ledger({
		'main.lentils': 'include "commodities.lentils"',
		'commodities.lentils': `2000-01-01 commodity FUND
    yahoo: "FUND.DE"
2000-01-01 commodity MISSING
    ecb: "XXX"
`,
	}, async file => {
		const result = await command([file], url => url.includes('ecb.europa.eu') ? ecb() : yahoo());
		assert.equal(result.code, 1);
		assert.equal(result.calls.length, 2);
		assert.deepEqual(result.output, []);
		assert.match(result.errors[0], /^commodities\.lentils:3 MISSING=ecb\/XXX: No ECB rate/);
	});
});

test('all supported provider properties are fetched in declaration order without an implicit priority', async () => {
	await with_ledger({
		'main.lentils': `2000-01-01 commodity USD
    yahoo: "USDEUR=X"
    ecb: "USD"
`,
	}, async file => {
		const result = await command([file], url => url.includes('ecb.europa.eu') ? ecb() : yahoo());
		assert.equal(result.code, 0);
		assert.deepEqual(result.errors, []);
		assert.equal(result.calls.length, 2);
		assert.deepEqual(result.output, [
			'2026-10-16 price USD 123.45 EUR\n2026-10-19 price USD 0.66666666666666666667 EUR',
		]);
	});
});

test('price reports the package version offline', async () => {
	assert.deepEqual(await command(['--version']), {
		code: 0, output: [`lentils-price ${pkg.version}`], errors: [], calls: [],
	});
});

test('price help is offline; malformed arguments fail before requesting anything', async () => {
	for (const option of ['--help', '-h', 'help']) {
		const result = await command([option]);
		assert.equal(result.code, 0);
		assert.match(result.output[0], /Usage: lentils-price/);
		assert.equal(result.calls.length, 0);
	}
	for (const args of [
		[], ['VWCE'], ['VWCE=other/X'], ['VWCE=__proto__/X'], ['VWCE=yahoo/'],
		['BAD NAME=yahoo/ABC'], ['ABC\n=yahoo/ABC'], ['ABC=yahoo/../etc'],
		['BOND-=yahoo/ABC'], ['BOND--2030=yahoo/ABC'],
		['ABC=yahoo/X?x=1'], ['ABC=yahoo/X/Y'], ['ABC=ecb/USD/EUR/GBP'], ['ABC=ecb/usd'],
		['ABC=ecb/EUR'], ['ABC=ecb/JPY/JPY'], ['USD=ecb/EUR/USD'],
		['--unknown'], ['--version', 'USD=ecb/USD'], ['--date'], ['--date', '2026-02-30', 'ABC=yahoo/ABC'],
		['--date', '2026-1-1', 'ABC=yahoo/ABC'],
		['--date', '2026-10-16', '--date', '2026-10-15', 'ABC=yahoo/ABC'],
		['ABC=yahoo/ABC', '--precision'], ['--precision', '-1', 'ABC=yahoo/ABC'],
		['--precision', '2.5', 'ABC=yahoo/ABC'], ['--precision', '1e2', 'ABC=yahoo/ABC'],
		['--precision', '1000001', 'ABC=yahoo/ABC'], ['--precision', '0', '--precision', '4', 'ABC=yahoo/ABC'],
		['ABC=yahoo/ABC', 'invalid'],
	]) {
		const result = await command(args);
		assert.equal(result.code, 1, args.join(' '));
		assert.deepEqual(result.output, []);
		assert.equal(result.errors.length, 1);
		assert.equal(result.calls.length, 0);
	}
});

test('Yahoo latest uses the trading currency and actual market date, with an explicit ledger alias', async () => {
	const result = await command(['FUND=yahoo/FUND.DE']);
	assert.equal(result.code, 0);
	assert.deepEqual(result.errors, []);
	assert.deepEqual(result.output, ['2026-10-16 price FUND 123.45 EUR']);
	const url = new URL(result.calls[0]);
	assert.equal(url.hostname, 'query1.finance.yahoo.com');
	assert.equal(url.pathname, '/v8/finance/chart/FUND.DE');
	assert.equal(url.searchParams.get('range'), '5d');
	assert.equal(url.searchParams.get('interval'), '1d');
	const ledger = evaluate(parse(result.output[0]));
	assert.equal(ledger.statements[0].amount.toString(), '123.45');
});

test('Yahoo replaces stale metadata with the newest available close and warns on stderr', async () => {
	const body = yahoo({ regularMarketTime: time('2025-10-10'), regularMarketPrice: 25.515 }, {
		timestamp: ['2026-10-15', '2026-10-16', '2026-10-14', '2026-10-17'].map(time),
		indicators: { quote: [{ close: [28.864999771118164, null, 27, 99] }] },
	});
	for (const [options, expected] of [[[], '28.864999771118164'], [['--precision', '4'], '28.865']]) {
		const result = await command([...options, 'FUND=yahoo/FUND.MI'], body);
		assert.equal(result.code, 0);
		assert.equal(result.calls.length, 1);
		assert.deepEqual(result.errors, [
			'Warning: FUND=yahoo/FUND.MI: Stale Yahoo quote from 2025-10-10, using close from 2026-10-15',
		]);
		assert.deepEqual(result.output, [`2026-10-15 price FUND ${expected} EUR`]);
	}
});

test('Yahoo prefers live metadata on the same exchange day and ignores it for --date', async () => {
	const body = yahoo({}, {
		timestamp: [time('2026-10-16T07:00:00Z')], indicators: { quote: [{ close: [12.5] }] },
	});
	const latest = await command(['FUND=yahoo/FUND'], body);
	assert.deepEqual(latest.errors, []);
	assert.deepEqual(latest.output, ['2026-10-16 price FUND 123.45 EUR']);
	const past = await command(['--precision', '0', 'FUND=yahoo/FUND', '--date', '2026-10-16'], body);
	assert.deepEqual(past.errors, []);
	assert.deepEqual(past.output, ['2026-10-16 price FUND 13 EUR']);
});

test('Yahoo latest enforces the seven day window in the exchange timezone', async () => {
	const meta = { regularMarketTime: time('2026-10-09T03:00:00Z') };
	const ok = await command(['FUND=yahoo/FUND'], yahoo(meta));
	assert.equal(ok.code, 0);
	assert.deepEqual(ok.output, ['2026-10-09 price FUND 123.45 EUR']);
	// It is already October 17 in Auckland.
	const old = await command(['FUND=yahoo/FUND'], yahoo({ ...meta, exchangeTimezoneName: 'Pacific/Auckland' }));
	assert.equal(old.code, 1);
	assert.match(old.errors[0], /within 7 days before 2026-10-17/);
	assert.deepEqual(old.output, []);
});

test('Yahoo latest refuses stale closes and future metadata', async () => {
	for (const body of [
		yahoo({ regularMarketTime: time('2025-10-10') }, {
			timestamp: [time('2026-10-08')], indicators: { quote: [{ close: [34] }] },
		}),
		yahoo({ regularMarketTime: time('2026-10-17') }),
	]) {
		const result = await command(['FUND=yahoo/FUND'], body);
		assert.equal(result.code, 1);
		assert.deepEqual(result.output, []);
		assert.equal(result.errors.length, 1);
	}
});

test('rounding to zero fails without emitting a partial batch', async () => {
	const result = await command(['USD=ecb/USD', '--precision', '4', 'FUND=yahoo/FUND'],
		url => url.includes('ecb.europa.eu') ? ecb() : yahoo({ regularMarketPrice: 0.00001 }));
	assert.equal(result.code, 1);
	assert.deepEqual(result.output, []);
	assert.match(result.errors[0], /positive after rounding/);
});

test('hyphenated price aliases produce valid ledger directives', async () => {
	const result = await command(['BOND-2030=yahoo/DEMO.DE']);
	assert.equal(result.code, 0);
	assert.equal(parse(result.output[0]).statements[0].base, 'BOND-2030');
});

test('Yahoo FX symbols are URL encoded, and price numbers retain their source precision', async () => {
	const body = yahoo({ currency: 'USD' }).replace('123.45', '1.000000000000000000123');
	const result = await command(['EUR=yahoo/EURUSD=X'], body);
	assert.equal(result.code, 0);
	assert.match(result.calls[0], /EURUSD%3DX\?/);
	assert.deepEqual(result.output, ['2026-10-16 price EUR 1.000000000000000000123 USD']);
	const small = await command(['TOKEN=yahoo/TOKEN-EUR'], yahoo().replace('123.45', '1e-12'));
	assert.equal(small.output[0], '2026-10-16 price TOKEN 0.000000000001 EUR');
	evaluate(parse(small.output[0]));
});

test('Yahoo dates follow the exchange timezone rather than UTC or the machine timezone', async () => {
	for (const [zone, timestamp, expected] of [
		['Pacific/Auckland', '2026-10-15T23:00:00Z', '2026-10-16'],
		['America/New_York', '2026-10-17T00:30:00Z', '2026-10-16'],
	]) {
		const result = await command(['FUND=yahoo/FUND'], yahoo({
			exchangeTimezoneName: zone, regularMarketTime: time(timestamp),
		}));
		assert.equal(result.code, 0);
		assert.ok(result.output[0].startsWith(expected));
	}
});

test('Yahoo minor currency units are converted without rounding', async () => {
	for (const [currency, major] of [['GBp', 'GBP'], ['GBX', 'GBP'], ['ZAc', 'ZAR'], ['ILA', 'ILS']]) {
		const result = await command(['STOCK=yahoo/STOCK'], yahoo({ currency }));
		assert.equal(result.code, 0);
		assert.equal(result.output[0], `2026-10-16 price STOCK 1.2345 ${major}`);
	}
	const result = await command(['STOCK=yahoo/STOCK'], yahoo({ currency: 'GBp' }).replace('123.45', '1e-24'));
	assert.equal(result.output[0], '2026-10-16 price STOCK 0.00000000000000000000000001 GBP');
});

test('Yahoo historical quotes use the last non-null close, not adjusted close or current price', async () => {
	const result = await command(['FUND=yahoo/FUND.DE', '--date', '2026-10-18'], yahoo({}, {
		timestamp: ['2026-10-19', '2026-10-15', '2026-10-16', '2026-10-17'].map(date => time(`${date}T15:30:00Z`)),
		indicators: { quote: [{ close: [99, 10, 12.5, null] }], adjclose: [{ adjclose: [98, 9, 11.5, null] }] },
	}));
	assert.equal(result.code, 0);
	assert.deepEqual(result.output, ['2026-10-16 price FUND 12.5 EUR']);
	const url = new URL(result.calls[0]);
	assert.equal(Number(url.searchParams.get('period1')), time('2026-10-10T00:00:00Z'));
	assert.equal(Number(url.searchParams.get('period2')), time('2026-10-20T00:00:00Z'));
	assert.equal(url.searchParams.has('range'), false);
});

test('Yahoo history accepts the requested exchange day even when its UTC date differs', async () => {
	const result = await command(['--date', '2026-10-16', 'FUND=yahoo/FUND'], yahoo({ exchangeTimezoneName: 'Pacific/Auckland' }, {
		timestamp: [time('2026-10-15T23:00:00Z'), time('2026-10-16T23:00:00Z')],
		indicators: { quote: [{ close: [15, 99] }] },
	}));
	assert.equal(result.code, 0);
	assert.equal(result.output[0], '2026-10-16 price FUND 15 EUR');
});

test('Yahoo history includes the first allowed exchange day even when it starts on the previous UTC day', async () => {
	const timestamp = time('2026-10-15T23:00:00Z');
	const result = await command(['--date', '2026-10-23', 'FUND=yahoo/FUND'], url => {
		const query = new URL(url).searchParams;
		const included = timestamp >= Number(query.get('period1')) && timestamp < Number(query.get('period2'));
		return yahoo({ exchangeTimezoneName: 'Pacific/Auckland' }, {
			timestamp: included ? [timestamp] : [],
			indicators: { quote: [{ close: included ? [15] : [] }] },
		});
	});
	assert.equal(result.code, 0, result.errors.join('\n'));
	assert.deepEqual(result.output, ['2026-10-16 price FUND 15 EUR']);
});

test('Yahoo rejects missing, invalid, stale and empty historical data', async () => {
	for (const history of [
		{}, { timestamp: [], indicators: { quote: [{ close: [] }] } },
		{ timestamp: [time('2026-10-16T00:00:00Z')], indicators: { quote: [{ close: [] }] } },
		{ timestamp: [time('2026-10-01T00:00:00Z')], indicators: { quote: [{ close: [10] }] } },
		{ timestamp: [time('2026-10-16T00:00:00Z')], indicators: { quote: [{ close: [null] }] } },
		{ timestamp: [time('2026-10-16T00:00:00Z')], indicators: { quote: [{ close: [-1] }] } },
	]) {
		const result = await command(['--date', '2026-10-18', 'FUND=yahoo/FUND'], yahoo({}, history));
		assert.equal(result.code, 1);
		assert.deepEqual(result.output, []);
	}
});

test('Yahoo refuses malformed responses, invalid prices, missing dates and invalid currencies', async () => {
	for (const body of [
		'<html>maintenance</html>', '{}', '{"chart":{"result":[]}}',
		'{"chart":{"error":{"description":"No data found"}}}',
		...[0, -1, null, false, '', 'NaN'].map(regularMarketPrice => yahoo({ regularMarketPrice })),
		yahoo({ regularMarketTime: null }), yahoo({ regularMarketTime: 'broken' }), yahoo({ regularMarketTime: true }),
		yahoo({ exchangeTimezoneName: undefined }), yahoo({ exchangeTimezoneName: 'invalid/zone' }),
		yahoo({ currency: null }), yahoo({ currency: 42 }), yahoo({ currency: 'EUR\nprice' }), yahoo({ currency: 'FUND' }),
	]) {
		const result = await command(['FUND=yahoo/FUND'], body);
		assert.equal(result.code, 1, body);
		assert.deepEqual(result.output, []);
		assert.match(result.errors[0], /^FUND=yahoo\/FUND:/);
	}
});

test('ECB latest uses its publication date and fetches the daily feed once per batch', async () => {
	const result = await command(['USD=ecb/USD', 'EUR=ecb/EUR/USD', 'DOLLAR=ecb/USD', 'USD=ecb/USD'], ecb());
	assert.equal(result.code, 0);
	assert.deepEqual(result.output, [
		'2026-10-19 price USD 0.66666666666666666667 EUR\n' +
		'2026-10-19 price EUR 1.5 USD\n' +
		'2026-10-19 price DOLLAR 0.66666666666666666667 EUR',
	]);
	assert.deepEqual(result.calls, ['https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml']);
	evaluate(parse(result.output[0]));
});

test('ECB historical cross rates use one observation date and preserve decimal arithmetic', async () => {
	const result = await command(['--date', '2026-10-18', 'USD=ecb/USD', 'GBP=ecb/GBP/USD'], ecb());
	assert.equal(result.code, 0);
	assert.deepEqual(result.output, ['2026-10-16 price USD 0.8 EUR\n2026-10-16 price GBP 1.66666666666666666667 USD']);
	assert.deepEqual(result.calls, ['https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml']);
});

test('ECB rounds once at the requested precision without affecting later requests', async () => {
	const body = '<Cube time="2026-10-16"><Cube currency="USD" rate="1.234449999999999999999"/></Cube>';
	const rounded = await command(['--precision', '4', 'EUR=ecb/EUR/USD'], body);
	assert.deepEqual(rounded.output, ['2026-10-16 price EUR 1.2344 USD']);
	const normal = await command(['EUR=ecb/EUR/USD'], body);
	assert.deepEqual(normal.output, ['2026-10-16 price EUR 1.23445 USD']);
});

test('ECB rates that round to zero fail instead of emitting an invalid price directive', async () => {
	const result = await command(['USD=ecb/USD'],
		'<Cube time="2026-10-16"><Cube currency="USD" rate="1e21"/></Cube>');
	assert.equal(result.code, 1);
	assert.deepEqual(result.output, []);
	assert.match(result.errors[0], /positive.*rounding/);
});

test('ECB rejects missing or invalid rates, missing dates, and identical ledger currencies', async () => {
	for (const [args, body] of [
		[['USD=ecb/USD'], '<html>maintenance</html>'],
		[['USD=ecb/USD'], '<Cube time="2026-02-30"><Cube currency="USD" rate="1"/></Cube>'],
		[['USD=ecb/USD'], ecb().replace("rate='1.5'", "rate='0'")],
		[['USD=ecb/USD'], ecb().replace("rate='1.5'", "rate='NaN'")],
		[['USD=ecb/USD'], ecb().replace("rate='1.5'", "rate='-1'")],
		[['JPY=ecb/JPY'], ecb()],
		[['GBP=ecb/GBP'], ecb()], // Do not combine rates from different days.
		[['EUR=ecb/EUR'], ecb()],
		[['--date', '2026-10-14', 'USD=ecb/USD'], ecb()],
		[['--date', '2026-11-01', 'USD=ecb/USD'], ecb()],
	]) {
		const result = await command(args, body);
		assert.equal(result.code, 1);
		assert.deepEqual(result.output, []);
	}
});

test('network errors and rate limits fail with stderr only', async () => {
	for (const status of [404, 429, 500]) {
		const result = await command(['FUND=yahoo/FUND'], 'error', status);
		assert.equal(result.code, 1);
		assert.deepEqual(result.output, []);
		assert.match(result.errors[0], new RegExp(`HTTP ${status}`));
	}
	for (const message of ['fetch failed', 'The operation was aborted due to timeout']) {
		const result = await command(['FUND=yahoo/FUND'], () => { throw new Error(message); });
		assert.equal(result.code, 1);
		assert.deepEqual(result.output, []);
		assert.ok(result.errors[0].endsWith(message));
	}
});

test('mixed sources preserve input order and emit nothing if any quote fails', async () => {
	const body = url => url.includes('ecb.europa.eu') ? ecb() : yahoo();
	const ok = await command(['FUND=yahoo/FUND', 'USD=ecb/USD'], body);
	assert.equal(ok.code, 0);
	assert.equal(ok.output[0].split('\n').length, 2);
	const failed = await command(['FUND=yahoo/FUND', 'UNKNOWN=ecb/XXX'], body);
	assert.equal(failed.code, 1);
	assert.equal(failed.calls.length, 2);
	assert.deepEqual(failed.output, []);
	assert.match(failed.errors[0], /^UNKNOWN=ecb\/XXX:/);
});

test('price CLI can be imported without side effects and runs through a symlink', () => {
	const module = new URL('../lentils-price.js', import.meta.url);
	const imported = spawnSync(process.execPath, ['--input-type=module', '-'], {
		input: `import { run } from ${JSON.stringify(module.href)}; console.log(typeof run);`, encoding: 'utf8',
	});
	assert.equal(imported.status, 0, imported.stderr);
	assert.equal(imported.stdout, 'function\n');
	const directory = mkdtempSync(join(tmpdir(), 'lentils-price-'));
	try {
		const bin = join(directory, 'lentils-price');
		symlinkSync(fileURLToPath(module), bin);
		const help = spawnSync(process.execPath, [bin, '--help'], { encoding: 'utf8' });
		assert.equal(help.status, 0, help.stderr);
		assert.match(help.stdout, /^Usage: lentils-price/);
		const invalid = spawnSync(process.execPath, [bin, 'BAD=unknown/BAD'], { encoding: 'utf8' });
		assert.equal(invalid.status, 1);
		assert.equal(invalid.stdout, '');
		assert.match(invalid.stderr, /Unknown source: unknown/);
		const file = join(directory, 'metadata.lentils');
		writeFileSync(file, '2000-01-01 commodity EUR\n  name: "Euro"');
		const ledger = spawnSync(process.execPath, [bin, file], { encoding: 'utf8' });
		assert.equal(ledger.status, 0, ledger.stderr);
		assert.equal(ledger.stdout, '');
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
