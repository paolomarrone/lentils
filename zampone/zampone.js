#!/usr/bin/env node

import http from 'node:http';
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { evaluate } from '../lentils.js';
import { format_account_inventory, format_entry } from '../lentils-format.js';
import { load } from '../lentils-load.js';
import { register } from '../lentils-register.js';
import { valuation_register } from '../lentils-value.js';

const web = new URL('./web/', import.meta.url);
const assets = new Map([
	['/logo.svg', ['../../logo.svg', 'image/svg+xml']],
	['/app.js', ['app.js', 'text/javascript']],
	['/api.js', ['api.js', 'text/javascript']],
	['/router.js', ['router.js', 'text/javascript']],
	['/components.js', ['components.js', 'text/javascript']],
	['/table.js', ['table.js', 'text/javascript']],
	['/big.mjs', ['../../big.mjs', 'text/javascript']],
	['/accounts.js', ['accounts.js', 'text/javascript']],
	['/journal.js', ['journal.js', 'text/javascript']],
	['/gush.js', ['gush.js', 'text/javascript']],
	['/style.css', ['style.css', 'text/css']],
]);

class HttpError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

function parse_day(value, next = false) {
	if (!value) return;
	const iso = `${value}T00:00:00.000Z`;
	const date = new Date(iso);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || isNaN(date) || date.toISOString() !== iso) {
		throw new HttpError(400, `Invalid date: ${value}`);
	}
	if (next) date.setUTCDate(date.getUTCDate() + 1);
	return date;
}

function date_range(url) {
	const from = url.searchParams.get('from') ?? '';
	const to = url.searchParams.get('to') ?? '';
	const fromDate = parse_day(from);
	const toDate = parse_day(to, true);
	if (fromDate && toDate && fromDate >= toDate) {
		throw new HttpError(400, 'The start date must not be later than the end date.');
	}
	return { from, to, fromDate, toDate };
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

function amounts(values) {
	return Object.fromEntries(Object.entries(values).map(([commodity, amount]) => [commodity, amount.toString()]));
}

function serialize_lot(lot) {
	return {
		amount: lot.amount.toString(),
		commodity: lot.commodity,
		cost_amount: lot.cost_amount.toString(),
		total_cost_amount: lot.total_cost_amount.toString(),
		cost_commodity: lot.cost_commodity,
		date: lot.date.toISOString(),
	};
}

function serialize_account(account) {
	const inventory = account.rolled ?? account;
	return {
		id: account.id,
		parent: account.parent?.id ?? null,
		children: account.children.map(child => child.id),
		open: account.open,
		booking_method: account.booking_method,
		inventory: format_account_inventory(inventory),
		commodities: amounts(inventory.commodities),
		lots: Object.values(inventory.lots).flat().map(serialize_lot),
	};
}

function serialize_valuation(valuation) {
	if (!valuation) return valuation;
	return {
		amount: valuation.amount?.toString(),
		total_amount: valuation.total_amount?.toString(),
		commodity: valuation.commodity,
	};
}

function serialize_entry(entry) {
	return {
		account: entry.account,
		amount: entry.amount.toString(),
		commodity: entry.commodity,
		cost: serialize_valuation(entry.cost),
		price: serialize_valuation(entry.price),
		inferred: Boolean(entry.inferred),
		display: format_entry(entry),
	};
}

function description(info) {
	return info.startsWith('"') && info.endsWith('"') ? info.slice(1, -1) : info;
}

function serialize_record(record) {
	return {
		source: record.source,
		line: record.line,
		date: record.date.toISOString(),
		description: description(record.info),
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
		Object.keys((account.rolled ?? account).commodities).forEach(value => commodities.add(value));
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

function serialize_valuation_register(report) {
	return {
		opening: report.opening.toString(),
		incoming: report.incoming.toString(),
		outgoing: report.outgoing.toString(),
		market: report.market.toString(),
		closing: report.closing.toString(),
		missing: report.missing,
		at_cost: report.at_cost,
		unavailable: report.unavailable,
		rows: report.rows.map(row => ({
			type: row.type,
			source: row.source,
			line: row.line,
			date: row.date.toISOString(),
			description: description(row.info),
			flow: row.flow.toString(),
			before: row.before.toString(),
			after: row.after.toString(),
		})),
	};
}

function api_response(file, url) {
	if (url.pathname === '/api/accounts') {
		const at = url.searchParams.get('at') ?? '';
		const { snapshot } = load_ledger(file, parse_day(at, true));
		return {
			file: basename(file), at, commodities: ledger_commodities(snapshot),
			accounts: snapshot.accounts.map(serialize_account),
		};
	}
	if (url.pathname === '/api/journal') {
		const range = date_range(url);
		const { ledger } = load_ledger(file);
		const text = (url.searchParams.get('text') ?? '').trim().toLowerCase();
		const account = url.searchParams.get('account') ?? '';
		const tag = (url.searchParams.get('tag') ?? '').replace(/^#/, '');
		return {
			file: basename(file), from: range.from, to: range.to,
			accounts: ledger.accounts.map(account => account.id).sort((a, b) => a.localeCompare(b, 'en')),
			tags: [...new Set(ledger.statements.flatMap(record => record.tags?.split(/\s+/) ?? []))]
				.sort((a, b) => a.localeCompare(b, 'en')),
			records: records_in_range(ledger, range.fromDate, range.toDate).map(serialize_record).filter(record =>
				(!text || record.description.toLowerCase().includes(text)) &&
				(!account || record.entries.some(entry => entry.account === account || entry.account.startsWith(`${account}:`))) &&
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
		return {
			file: basename(file), account: account ? serialize_account(account) : null, from: range.from, to: range.to,
			commodities: ledger_commodities(ledger),
			rows: register(ledger, accountId, range.fromDate, range.toDate).map(row => ({
				source: row.source,
				line: row.line,
				date: row.date.toISOString(),
				description: description(row.info),
				entry: serialize_entry(row.entry),
				balance: row.balance.toString(),
			})),
		};
	}
	if (url.pathname.startsWith('/api/valuation/')) {
		const accountId = decodeURIComponent(url.pathname.slice('/api/valuation/'.length));
		const commodity = url.searchParams.get('commodity');
		if (!commodity) throw new HttpError(400, 'Missing commodity.');
		const range = date_range(url);
		const { ledger } = load_ledger(file);
		if (!ledger.accounts.some(account => account.id === accountId)) {
			throw new HttpError(404, `Unknown account: ${accountId}`);
		}
		return {
			file: basename(file), account: accountId, commodity, from: range.from, to: range.to,
			...serialize_valuation_register(valuation_register(
				ledger, accountId, commodity, range.fromDate, range.toDate
			)),
		};
	}
	throw new HttpError(404, 'Resource not found.');
}

function send(response, status, type, body) {
	response.writeHead(status, {
		'content-type': `${type}; charset=utf-8`,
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
				send(response, 200, asset[1], readFileSync(new URL(asset[0], web), 'utf8'));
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
