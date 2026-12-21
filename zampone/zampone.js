#!/usr/bin/env node

import http from 'node:http';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import pkg from '../package.json' with { type: 'json' };
import { evaluate, includesAccount, parseDay } from '../lentils.js';
import { inventory_lines, format_entry } from '../lentils-format.js';
import { load } from '../lentils-load.js';
import { register } from '../lentils-register.js';
import { valuation_register } from '../lentils-value.js';
import { account_totals, compare_values, difference, journal_totals, portfolio, valuations } from './reports.js';
import { comparison_periods } from './web/period.js';
import { journal_tags } from './web/router.js';

const web = new URL('./web/', import.meta.url);
const assets = new Map([
	['/logo.svg', ['../../logo.svg', 'image/svg+xml']],
	['/app.js', ['app.js', 'text/javascript']],
	['/router.js', ['router.js', 'text/javascript']],
	['/period.js', ['period.js', 'text/javascript']],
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

function load_ledger(file, toDate) {
	try {
		const parsed = load(file);
		const ledger = evaluate(parsed);
		const snapshot = toDate && parsed.statements.at(-1)?.date >= toDate
			? evaluate(parsed, { before: toDate }) : ledger;
		const last = ledger.statements.findLast(statement => statement.type !== 'commodity' && statement.type !== 'document');
		return { parsed, ledger, snapshot, latest: last?.date.toISOString().slice(0, 10) };
	} catch (error) {
		throw new HttpError(422, error.message);
	}
}

function account_changes(account, opening) {
	const { commodities, lots } = account.rolled;
	const changes = [];
	for (const unit of Object.keys(commodities).sort()) {
		const initial = opening?.[unit] ?? 0;
		const final = commodities[unit];
		const change = final.minus(initial);
		if (final.eq(0) && change.eq(0)) continue;
		changes.push({
			opening: initial.toFixed(),
			change: change.toFixed(),
			closing: `${final.toFixed()} ${unit}`,
			breakdown: lots[unit]?.length ? inventory_lines({
				commodities: { [unit]: final }, lots: { [unit]: lots[unit] },
			}) : [],
		});
	}
	return changes;
}

function serialize_account(account, opening) {
	const { commodities, lots } = account.rolled;
	const identity = {
		id: account.id,
		parent: account.parent?.id ?? null,
		open: account.open,
	};
	if (opening) return { ...identity, changes: account_changes(account, opening.get(account.id)) };
	return {
		...identity,
		balances: inventory_lines({ commodities, lots: Object.create(null) }),
		breakdown: Object.keys(lots).length ? inventory_lines(account.rolled) : [],
	};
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

function description(record) {
	return record.type === 'document' ? basename(record.path) : record.info.slice(1, -1);
}

function serialize_record(record) {
	const result = {
		source: record.source,
		line: record.line,
		date: record.date.toISOString(),
		description: description(record),
		tags: record.tags,
		links: record.links,
	};
	if (record.type === 'document') {
		const query = new URLSearchParams({ source: record.source, path: record.path });
		return { ...result, account: record.account, document: '/api/document?' + query };
	}
	return { ...result, flag: record.flag, entries: record.entries.map(serialize_entry) };
}

function records_in_range(ledger, from, to, documents = false) {
	return ledger.statements.filter(statement =>
		(statement.type === 'record' || documents && statement.type === 'document') &&
		(!from || statement.date >= from) && (!to || statement.date < to)
	);
}

function journal_labels(record) {
	if (!record.tags) return [];
	return [record.flag, ...record.tags, ...record.links].filter(Boolean);
}

function journal_filter(query) {
	const text = query.get('text')?.trim().toLowerCase();
	const account = query.get('account');
	const tags = journal_tags(query);
	if (!text && !account && !tags.length) return;
	return record => {
		if (text && !description(record).toLowerCase().includes(text)) return false;
		if (account && !(record.entries ?? [record]).some(entry => includesAccount(account, entry.account))) return false;
		const present = journal_labels(record);
		return tags.every(tag => present.includes(tag));
	};
}

function account_names(ledger) {
	return ledger.accounts.map(account => account.id).sort((a, b) => a.localeCompare(b, 'en'));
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

function valuation_settings(ledger, query) {
	const currency = ledger.options.find(option => option.name === 'currency')?.value;
	const commodities = ledger_commodities(ledger);
	if (currency && !commodities.includes(currency)) commodities.unshift(currency);
	const mode = query.get('mode') || (currency || query.get('commodity') ? 'market' : 'units');
	if (!['units', 'cost', 'market'].includes(mode)) throw new HttpError(400, 'Unknown valuation mode.');
	const firstLot = ledger.accounts.flatMap(account => Object.values(account.lots))[0]?.[0];
	const commodity = query.get('commodity') || currency || firstLot?.cost_commodity || commodities[0] || '';
	return { commodities, commodity, mode };
}

function valuation(ledger, account, commodity, range, mode) {
	const report = valuation_register(ledger, account, commodity, range.fromDate, range.toDate, mode);
	return {
		opening: report.opening.toFixed(),
		incoming: report.incoming.toFixed(),
		outgoing: report.outgoing.toFixed(),
		market: report.market.toFixed(),
		closing: report.closing.toFixed(),
		missing: report.missing,
		residual: report.residual,
		opening_residual: report.opening_residual,
		opening_at_cost: report.opening_at_cost,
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
	const query = url.searchParams;
	const report = query.get('report');
	const range = date_range(url);
	const { parsed, ledger, snapshot, latest } = load_ledger(file, url.pathname === '/api/journal' ? undefined : range.toDate);
	const settings = valuation_settings(ledger, query);
	const { commodity, commodities, mode } = settings;
	const base = { file: basename(file), asOf: latest, ...settings };
	if (url.pathname === '/api/accounts') {
		base.asOf = query.get('to') || latest;
		if (report === 'compare') {
			const periods = comparison_periods({ from: query.get('from'), to: query.get('to') }, latest);
			const accounts = mode === 'units' ? account_totals(snapshot.accounts, records_in_range(snapshot), periods)
				: compare_values(snapshot, periods, settings);
			return { ...base, periods, accounts };
		}
		if (report === 'holdings') {
			return { ...base, accounts: account_names(ledger), positions: portfolio(snapshot, commodity) };
		}
		if (mode !== 'units') {
			const cutoffs = range.fromDate ? [range.fromDate, range.toDate] : [range.toDate];
			const values = valuations(snapshot, cutoffs, settings);
			const accounts = snapshot.accounts.map(account => {
				const start = range.fromDate && values[0].get(account.id);
				const end = values.at(-1).get(account.id);
				return {
					...serialize_account(account), opening: start, closing: end,
					change: range.fromDate && difference(start, end),
				};
			});
			return { ...base, accounts };
		}
		const opening = range.fromDate && new Map(evaluate(parsed, { before: range.fromDate }).accounts.map(
			account => [account.id, account.rolled.commodities]
		));
		return { ...base, accounts: snapshot.accounts.map(account => serialize_account(account, opening)) };
	}
	if (url.pathname === '/api/journal') {
		const matches = journal_filter(query);
		const records = records_in_range(ledger, range.fromDate, range.toDate, report !== 'totals')
			.filter(record => !matches || matches(record));
		base.accounts = account_names(ledger);
		base.tags = [...new Set(ledger.statements.flatMap(journal_labels))]
			.sort((a, b) => a.localeCompare(b, 'en'));
		if (report === 'totals') return { ...base, totals: journal_totals(ledger, records, query.get('account'), settings) };
		return { ...base, records: records.map(serialize_record) };
	}
	if (url.pathname.startsWith('/api/register/')) {
		const accountId = decodeURIComponent(url.pathname.slice('/api/register/'.length));
		const account = snapshot.accounts.find(current => current.id === accountId);
		if (!account && !ledger.accounts.some(current => current.id === accountId)) {
			throw new HttpError(404, `Unknown account: ${accountId}`);
		}
		const units = account ? Object.keys(account.rolled.commodities) : [];
		const unit = [query.get('unit'), commodity].find(item => units.includes(item)) || units[0];
		const quote = mode === 'units' ? unit : commodity;
		const matches = journal_filter(query);
		const selected = matches && new Set(records_in_range(ledger, range.fromDate, range.toDate)
			.filter(matches).flatMap(record => record.entries));
		return {
			...base, units, quote, account: account ? serialize_account(account) : null,
			accounts: account_names(ledger),
			valuation: commodities.includes(quote) ? valuation(ledger, accountId, quote, range, mode) : null,
			rows: register(ledger, accountId, range.fromDate, range.toDate).map(row => ({
				source: row.source,
				line: row.line,
				date: row.date.toISOString(),
				description: row.info.slice(1, -1),
				flag: row.flag,
				links: row.links,
				entry: serialize_entry(row.entry),
				match: selected?.has(row.entry),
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

const document_types = new Map([
	['.pdf', 'application/pdf'], ['.png', 'image/png'], ['.jpg', 'image/jpeg'],
	['.jpeg', 'image/jpeg'], ['.webp', 'image/webp'], ['.txt', 'text/plain; charset=utf-8'],
]);

function read_document(file, doc) {
	if (!doc || isAbsolute(doc.path)) return;
	try {
		// Check the resolved path so symlinks cannot escape the ledger directory.
		const root = join(realpathSync(dirname(file)), sep);
		const path = realpathSync(resolve(root, dirname(doc.source), doc.path));
		if (path.startsWith(root) && statSync(path).isFile()) return readFileSync(path);
	} catch {
		return;
	}
}

function send_document(response, file, query) {
	const { ledger } = load_ledger(file);
	const source = query.get('source');
	const path = query.get('path');
	const doc = ledger.statements.find(st => st.type === 'document' && st.source === source && st.path === path);
	const body = read_document(file, doc);
	if (!body) return send(response, 404, 'text/plain', 'Document not found.');
	const type = document_types.get(extname(doc.path).toLowerCase());
	const disposition = type ? 'inline' : 'attachment';
	const name = encodeURIComponent(basename(doc.path)).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16));
	response.writeHead(200, {
		'content-type': type || 'application/octet-stream',
		'content-disposition': `${disposition}; filename*=UTF-8''${name}`,
		'content-length': body.length,
		'cache-control': 'no-store',
		'x-content-type-options': 'nosniff',
		'cross-origin-resource-policy': 'same-origin',
	});
	response.end(body);
}

function create_zampone(file) {
	const ledgerFile = resolve(file);
	return http.createServer((request, response) => {
		let url;
		try {
			url = new URL(request.url, 'http://localhost');
			if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.');
			if (url.pathname === '/api/document') {
				send_document(response, ledgerFile, url.searchParams);
				return;
			}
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
		console.log(`zampone ${pkg.version} · http://127.0.0.1:${port}`);
	});
	return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	process.exitCode = main(process.argv.slice(2));
}

export { create_zampone };
