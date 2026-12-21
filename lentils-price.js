#!/usr/bin/env node

import Big from './big.mjs';
import pkg from './package.json' with { type: 'json' };
import { is_main } from './lentils-node.js';
import { load } from './lentils-load.js';
import { commodityDeclarations, commodityPattern, parseDay } from './lentils.js';

const usage = `Usage: lentils-price [--date YYYY-MM-DD] [--precision N] FILE
       lentils-price [--date YYYY-MM-DD] [--precision N] COMMODITY=SOURCE/SYMBOL ...
       lentils-price --version

Reads commodity properties from FILE and its includes:
  yahoo: "VWCE.DE"        Yahoo symbol
  ecb: "USD"              ECB reference rate in EUR (or "USD/GBP" for GBP)
  currency: "EUR"         Optional expected quote currency
Other properties and commodities without a supported source are ignored.

Direct quotes without a ledger:
  VWCE=yahoo/VWCE.DE      Yahoo quote in its trading currency
  USD=ecb/USD             ECB reference rate in EUR
  EUR=ecb/EUR/USD         ECB reference rate in another currency

Prints price directives to stdout; never modifies ledger files.
--date selects the latest observation on or before that day (up to 7 days back).
--precision N rounds prices to at most N decimal places.
Without --date, a newer Yahoo daily close replaces a stale quote with a warning.
Requires Node.js 22 or newer.`;

const day_ms = 86400000;
const commodity = new RegExp(`^${commodityPattern}$`);

function day(value) {
	return parseDay(value).getTime();
}

function positive(value) {
	if (typeof value !== 'string' || !/^\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value)) {
		throw new Error('Missing or invalid price');
	}
	const amount = new Big(value);
	if (amount.lte(0)) throw new Error('Price must be positive');
	return amount;
}

function market_day(timestamp, timeZone) {
	if (!timeZone || typeof timestamp !== 'string' || !/^-?\d+$/.test(timestamp)) {
		throw new Error('Missing or invalid quote time or timezone');
	}
	const date = new Date(Number(timestamp) * 1000);
	const parts = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
		.formatToParts(date);
	const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
	return `${values.year}-${values.month}-${values.day}`;
}

function yahoo_close(result, date) {
	const timestamps = result.timestamp ?? [];
	const closes = result.indicators?.quote?.[0]?.close ?? [];
	if (!Array.isArray(timestamps) || !Array.isArray(closes) || timestamps.length !== closes.length) {
		throw new Error('Invalid Yahoo daily closes');
	}
	let quote;
	for (let i = 0; i < timestamps.length; i++) {
		if (closes[i] === null) continue;
		const at = market_day(timestamps[i], result.meta.exchangeTimezoneName);
		if (at > date || (quote && Number(timestamps[i]) <= quote.time)) continue;
		quote = { date: at, amount: closes[i], time: Number(timestamps[i]) };
	}
	return quote;
}

async function yahoo(symbol, date, read, precision) {
	const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`);
	url.searchParams.set('interval', '1d');
	if (date) {
		// Allow for exchanges whose trading day starts or ends on another UTC date.
		url.searchParams.set('period1', (day(date) - 8 * day_ms) / 1000);
		url.searchParams.set('period2', (day(date) + 2 * day_ms) / 1000);
	} else {
		url.searchParams.set('range', '5d');
	}
	// Keep the provider's decimal text rather than round it through a JS Number.
	const data = JSON.parse(await read(url.href), (key, value, context) =>
		typeof value === 'number' && key !== 'currency' ? context.source : value);
	if (data.chart?.error) throw new Error(data.chart.error.description || 'Yahoo returned an error');
	const result = data.chart?.result?.[0];
	const meta = result?.meta;
	if (!meta) throw new Error('Yahoo returned no quote');
	const until = date ?? market_day(String(Math.floor(Date.now() / 1000)), meta.exchangeTimezoneName);
	let quote = yahoo_close(result, until);
	if (!date) {
		// Yahoo can keep stale metadata even when the daily series is current.
		const at = market_day(meta.regularMarketTime, meta.exchangeTimezoneName);
		if (at > until) throw new Error(`Yahoo quote dated in the future: ${at}`);
		if (!quote || at >= quote.date) {
			quote = { date: at, amount: meta.regularMarketPrice };
		} else {
			quote.warning = `Stale Yahoo quote from ${at}, using close from ${quote.date}`;
		}
	}
	if (!quote || day(quote.date) < day(until) - 7 * day_ms) {
		throw new Error(`No quote on or within 7 days before ${until}`);
	}
	quote.amount = positive(quote.amount);
	quote.commodity = meta.currency;
	// Yahoo also quotes securities in minor currency units.
	const major = new Map([['GBp', 'GBP'], ['GBX', 'GBP'], ['ZAc', 'ZAR'], ['ILA', 'ILS']]).get(meta.currency);
	if (major) {
		quote.commodity = major;
		quote.amount = quote.amount.times('0.01');
	}
	if (precision !== undefined) quote.amount = quote.amount.round(precision);
	return quote;
}

async function ecb(symbol, date, read, precision = Big.DP) {
	const [base, currency = 'EUR'] = symbol.split('/');
	const xml = await read(`https://www.ecb.europa.eu/stats/eurofxref/eurofxref-${date ? 'hist' : 'daily'}.xml`);
	let selected;
	// This is the ECB's small, fixed Cube format, not a general XML reader.
	for (const match of xml.matchAll(/<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]\s*>([\s\S]*?)<\/Cube>/g)) {
		const at = match[1];
		day(at);
		if (date && (at > date || day(at) < day(date) - 7 * day_ms)) continue;
		if (!selected || at > selected[1]) selected = match;
	}
	if (!selected) throw new Error(date ? `No ECB rates on or within 7 days before ${date}` : 'ECB returned no rates');
	const rates = new Map([['EUR', new Big(1)]]);
	for (const [tag] of selected[2].matchAll(/<Cube\b[^>]*\/>/g)) {
		const code = tag.match(/\bcurrency=['"]([A-Z]{3})['"]/)?.[1];
		const value = tag.match(/\brate=['"]([^'"]+)['"]/)?.[1];
		if (code) rates.set(code, positive(value));
	}
	if (!rates.has(base) || !rates.has(currency)) throw new Error(`No ECB rate for ${symbol} on ${selected[1]}`);
	// Round once, during division, without changing the engine's precision.
	const Rate = Big();
	Rate.DP = Math.min(precision, Big.DP);
	const amount = new Rate(rates.get(currency)).div(rates.get(base));
	return { date: selected[1], amount, commodity: currency };
}

const sources = new Map([['yahoo', yahoo], ['ecb', ecb]]);

function quote_request(base, source, symbol, expected) {
	const label = `${base}=${source}/${symbol}`;
	if (!symbol || !commodity.test(base)) throw new Error(`Invalid quote specification: ${label}`);
	if (!sources.has(source)) throw new Error(`Unknown source: ${source}`);
	if (expected !== undefined && (!commodity.test(expected) || expected === base)) {
		throw new Error('Invalid expected quote currency');
	}
	if (source === 'yahoo' && (!/^[A-Za-z0-9^][A-Za-z0-9.^=_-]*$/.test(symbol) || symbol.length > 100)) {
		throw new Error(`Invalid Yahoo symbol: ${symbol}`);
	}
	if (source === 'ecb') {
		const [currency, quote = 'EUR'] = symbol.split('/');
		if (!/^[A-Z]{3}(?:\/[A-Z]{3})?$/.test(symbol) || currency === quote || base === quote) {
			throw new Error(`Invalid ECB pair: ${symbol}`);
		}
	}
	return { base, source, symbol, expected, label };
}

function specification(value) {
	const match = value.match(/^([^=]+)=([^/]+)\/(.+)$/);
	if (!match) throw new Error(`Invalid quote specification: ${value}`);
	return quote_request(match[1], match[2], match[3]);
}

function ledger_requests(file, io) {
	const { statements } = load(file, io);
	const requests = [];
	for (const statement of commodityDeclarations(statements).values()) {
		for (const [source, symbol] of Object.entries(statement.properties)) {
			if (!sources.has(source)) continue;
			const at = `${statement.source}:${statement.line}`;
			try {
				const request = quote_request(statement.commodity, source, symbol, statement.properties.currency);
				requests.push({ ...request, label: `${at} ${request.label}` });
			} catch (cause) {
				throw new Error(`${at} ${statement.commodity}: ${cause.message}`);
			}
		}
	}
	return requests;
}

async function run(args, io = {}) {
	const log = io.log ?? console.log;
	const error = io.error ?? console.error;
	const fetch = io.fetch ?? globalThis.fetch;
	if (args.length === 1 && args[0] === '--version') {
		log(`lentils-price ${pkg.version}`);
		return 0;
	}
	if (args.length === 1 && ['help', '--help', '-h'].includes(args[0])) {
		log(usage);
		return 0;
	}
	try {
		let date, precision;
		const inputs = new Set();
		for (let i = 0; i < args.length; i++) {
			if (args[i] === '--date' && !date) {
				date = args[++i];
				day(date);
			} else if (args[i] === '--precision' && precision === undefined) {
				const value = args[++i];
				if (!/^\d+$/.test(value) || Number(value) > 1e6) {
					throw new Error('--precision expects an integer from 0 to 1000000');
				}
				precision = Number(value);
			} else if (args[i].startsWith('-')) {
				throw new Error(`Unknown or repeated option: ${args[i]}`);
			} else inputs.add(args[i]);
		}
		if (!inputs.size) throw new Error(usage);
		const values = [...inputs];
		const requests = values.length === 1 && !/^[^/\\=]+=/.test(values[0])
			? ledger_requests(values[0], io)
			: values.map(specification);
		const cache = new Map();
		function read(url) {
			if (!cache.has(url)) cache.set(url, (async () => {
				const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
				if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
				return response.text();
			})());
			return cache.get(url);
		}
		const lines = [];
		for (const { base, source, symbol, expected, label } of requests) {
			try {
				const quote = await sources.get(source)(symbol, date, read, precision);
				if (typeof quote.commodity !== 'string' || !commodity.test(quote.commodity) || base === quote.commodity) {
					throw new Error('Missing, invalid or identical quote currency');
				}
				if (expected !== undefined && expected !== quote.commodity) {
					throw new Error(`Expected ${expected}, got ${quote.commodity}`);
				}
				if (quote.amount.lte(0)) throw new Error('Price must be positive after rounding');
				day(quote.date);
				if (quote.warning) error(`Warning: ${label}: ${quote.warning}`);
				lines.push(`${quote.date} price ${base} ${quote.amount.toFixed()} ${quote.commodity}`);
			} catch (cause) {
				throw new Error(`${label}: ${cause.message}`);
			}
		}
		// A failed batch must not leave a partially usable price file on stdout.
		if (lines.length) log(lines.join('\n'));
		return 0;
	} catch (cause) {
		error(cause.message);
		return 1;
	}
}

if (is_main(import.meta)) process.exitCode = await run(process.argv.slice(2));

export { run };
