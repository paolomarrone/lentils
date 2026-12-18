#!/usr/bin/env node

import http from 'node:http';
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { evaluate, includesAccount, parseDay } from '../lentils.js';
import { inventory_lines, format_entry } from '../lentils-format.js';
import { load } from '../lentils-load.js';
import { register } from '../lentils-register.js';
import { valuation_register } from '../lentils-value.js';

const web = new URL('./web/', import.meta.url);
const assets = new Map([
	['/logo.svg', ['../../logo.svg', 'image/svg+xml']],
	['/app.js', ['app.js', 'text/javascript']],
	['/router.js', ['router.js', 'text/javascript']],
	['/components.js', ['components.js', 'text/javascript']],
	['/table.js', ['table.js', 'text/javascript']],
	['/big.mjs', ['../../big.mjs', 'text/javascript']],
	['/accounts.js', ['accounts.js', 'text/javascript']],
	['/journal.js', ['journal.js', 'text/javascript']],
	['/gush.js', ['gush.js', 'text/javascript']],
	['/vendor/d3.min.js', ['vendor/d3.min.js', 'text/javascript']],
	['/vendor/geist.woff2', ['vendor/geist.woff2', 'font/woff2']],
	['/vendor/geist-mono.woff2', ['vendor/geist-mono.woff2', 'font/woff2']],
	['/style.css', ['style.css', 'text/css']],
]);

class HttpError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

function query_day(value, next = false) {
	if (!value) return;
	try {
		return parseDay(value, next);
	} catch (error) {
		throw new HttpError(400, error.message);
	}
}

function date_range(url) {
	const from = url.searchParams.get('from') ?? '';
	const to = url.searchParams.get('to') ?? '';
	const fromDate = query_day(from);
	const toDate = query_day(to, true);
	if (fromDate && toDate && fromDate >= toDate) {
		throw new HttpError(400, 'The start date must not be later than the end date.');
	}
	return { fromDate, toDate };
}

function load_ledger(file, before) {
	try {
		const parsed = load(file);
		const ledger = evaluate(parsed);
		const snapshot = before && parsed.statements.at(-1)?.date >= before
			? evaluate(parsed, { before }) : ledger;
		return { ledger, snapshot };
	} catch (error) {
		throw new HttpError(422, error.message);
	}
}

function serialize_account(account) {
	const { commodities, lots } = account.rolled;
	return {
		id: account.id,
		parent: account.parent?.id ?? null,
		open: account.open,
		balances: inventory_lines({ commodities, lots: Object.create(null) }),
		breakdown: Object.keys(lots).length ? inventory_lines(account.rolled) : [],
	};
}

function account_list(ledger) {
	const accounts = ledger.accounts.map(account => ({
		...serialize_account(account), transactions: 0, last: null,
	}));
	const byId = new Map(accounts.map(account => [account.id, account]));
	for (const record of ledger.statements) {
		if (record.type !== 'record') continue;
		// A transfer between siblings counts once for their parent.
		const seen = new Set();
		const last = { date: record.date.toISOString().slice(0, 10), source: record.source, line: record.line };
		for (const entry of record.entries) {
			let account = byId.get(entry.account);
			while (account && !seen.has(account)) {
				seen.add(account);
				account.transactions++;
				account.last = last;
				account = byId.get(account.parent);
			}
		}
	}
	return accounts;
}

function serialize_entry(entry) {
	return {
		account: entry.account,
		amount: entry.amount.toFixed(),
		commodity: entry.commodity,
		inferred: Boolean(entry.inferred),
		display: format_entry(entry),
	};
}

function serialize_record(record) {
	return {
		source: record.source,
		line: record.line,
		date: record.date.toISOString(),
		description: record.info.slice(1, -1),
		tags: record.tags?.split(/\s+/) ?? [],
		entries: record.entries.map(serialize_entry),
	};
}

function records_in_range(ledger, from, to) {
	return ledger.statements.filter(statement =>
		statement.type === 'record' && (!from || statement.date >= from) && (!to || statement.date < to)
	);
}

function ledger_commodities(ledger) {
	const commodities = new Set();
	for (const account of ledger.accounts) {
		for (const value of Object.keys(account.rolled.commodities)) commodities.add(value);
	}
	for (const statement of ledger.statements) {
		if (statement.type === 'price') {
			commodities.add(statement.base);
			commodities.add(statement.quote);
		} else if (statement.type === 'record') {
			for (const entry of statement.entries) {
				if (entry.cost?.commodity) commodities.add(entry.cost.commodity);
				if (entry.price) commodities.add(entry.price.commodity);
			}
		}
	}
	return [...commodities];
}

function valuation(ledger, account, commodity, range) {
	const report = valuation_register(ledger, account, commodity, range.fromDate, range.toDate);
	return {
		opening: report.opening.toFixed(),
		incoming: report.incoming.toFixed(),
		outgoing: report.outgoing.toFixed(),
		market: report.market.toFixed(),
		closing: report.closing.toFixed(),
		missing: report.missing,
		at_cost: report.at_cost,
		unavailable: report.unavailable,
		rows: report.rows.map(row => ({
			source: row.source,
			line: row.line,
			date: row.date,
			flow: row.flow.toFixed(),
			after: row.after.toFixed(),
		})),
	};
}

function api_response(file, url) {
	if (url.pathname === '/api/accounts') {
		const at = url.searchParams.get('at') ?? '';
		const { snapshot } = load_ledger(file, query_day(at, true));
		return {
			file: basename(file),
			asOf: at || snapshot.statements.at(-1)?.date.toISOString().slice(0, 10),
			accounts: account_list(snapshot),
		};
	}
	if (url.pathname === '/api/journal') {
		const range = date_range(url);
		const { ledger } = load_ledger(file);
		const text = (url.searchParams.get('text') ?? '').trim().toLowerCase();
		const account = url.searchParams.get('account') ?? '';
		const tag = (url.searchParams.get('tag') ?? '').replace(/^#/, '');
		return {
			file: basename(file),
			accounts: ledger.accounts.map(account => account.id).sort((a, b) => a.localeCompare(b, 'en')),
			tags: [...new Set(ledger.statements.flatMap(record => record.tags?.split(/\s+/) ?? []))]
				.sort((a, b) => a.localeCompare(b, 'en')),
			records: records_in_range(ledger, range.fromDate, range.toDate).map(serialize_record).filter(record =>
				(!text || record.description.toLowerCase().includes(text)) &&
				(!account || record.entries.some(entry => includesAccount(account, entry.account))) &&
				(!tag || record.tags.includes(`#${tag}`))
			),
		};
	}
	if (url.pathname.startsWith('/api/register/')) {
		const accountId = decodeURIComponent(url.pathname.slice('/api/register/'.length));
		const range = date_range(url);
		const { ledger, snapshot } = load_ledger(file, range.toDate);
		const account = snapshot.accounts.find(current => current.id === accountId);
		if (!account && !ledger.accounts.some(current => current.id === accountId)) {
			throw new HttpError(404, `Unknown account: ${accountId}`);
		}
		const commodities = ledger_commodities(ledger);
		const commodity = url.searchParams.get('commodity') || commodities[0] || '';
		return {
			file: basename(file), account: account ? serialize_account(account) : null,
			commodities, commodity,
			valuation: commodities.includes(commodity) ? valuation(ledger, accountId, commodity, range) : null,
			rows: register(ledger, accountId, range.fromDate, range.toDate).map(row => ({
				source: row.source,
				line: row.line,
				date: row.date.toISOString(),
				description: row.info.slice(1, -1),
				entry: serialize_entry(row.entry),
				balance: row.balance.toFixed(),
			})),
		};
	}
	throw new HttpError(404, 'Resource not found.');
}

function send(response, status, type, body) {
	response.writeHead(status, {
		'content-type': type.startsWith('font/') ? type : `${type}; charset=utf-8`,
		'content-length': Buffer.byteLength(body),
		'cache-control': 'no-cache',
	});
	response.end(body);
}

function send_json(response, status, value) {
	send(response, status, 'application/json', JSON.stringify(value));
}

function create_zampone(file) {
	const ledgerFile = resolve(file);
	return http.createServer((request, response) => {
		let url;
		try {
			url = new URL(request.url, 'http://localhost');
			if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.');
			if (url.pathname.startsWith('/api/')) {
				send_json(response, 200, api_response(ledgerFile, url));
				return;
			}
			const asset = assets.get(url.pathname);
			if (asset) {
				send(response, 200, asset[1], readFileSync(new URL(asset[0], web)));
				return;
			}
			send(response, 200, 'text/html', readFileSync(new URL('index.html', web), 'utf8'));
		} catch (error) {
			const status = error.status ?? (error instanceof URIError || error.code === 'ERR_INVALID_URL' ? 400 : 500);
			if (url?.pathname.startsWith('/api/')) {
				send_json(response, status, { error: error.message });
			} else {
				send(response, status, 'text/plain', error.message);
			}
		}
	});
}

function main(args) {
	const [file, portValue = '3000'] = args;
	const port = Number(portValue);
	if (!file || !Number.isInteger(port) || port < 1 || port > 65535) {
		console.error('Usage: node zampone/zampone.js <ledger> [port]');
		return 1;
	}
	create_zampone(file).listen(port, '127.0.0.1', () => {
		console.log(`zampone · http://127.0.0.1:${port}`);
	});
	return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	process.exitCode = main(process.argv.slice(2));
}

export { create_zampone };
