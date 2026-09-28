#!/usr/bin/env node

import http from 'node:http';
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parse, evaluate } from '../lentils.js';
import { format_account_inventory, format_entry } from '../lentils-format.js';
import { register } from '../lentils-register.js';

const style = readFileSync(new URL('./style.css', import.meta.url), 'utf8');

class HttpError extends Error {
	constructor(status, message) {
		super(message);
		this.status = status;
	}
}

function escape_html(value) {
	return String(value)
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;');
}

function parse_day(value, next = false) {
	if (!value) return;
	const iso = `${value}T00:00:00.000Z`;
	const date = new Date(iso);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || isNaN(date) || date.toISOString() !== iso) {
		throw new HttpError(400, `Data non valida: ${value}`);
	}
	if (next) date.setUTCDate(date.getUTCDate() + 1);
	return date;
}

function load_ledger(file, at) {
	const input = readFileSync(file, 'utf8');
	try {
		const parsed = parse(input);
		const ledger = evaluate(parsed);
		return at ? evaluate(parsed, { before: parse_day(at, true) }) : ledger;
	} catch (error) {
		if (error instanceof HttpError) throw error;
		throw new HttpError(422, error.message);
	}
}

function layout(file, context, controls, content) {
	const title = context ? `${context} · zampone` : 'zampone';
	return `<!doctype html>
<html lang="it">
<head>
	<meta charset="utf-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<title>${escape_html(title)}</title>
	<link rel="stylesheet" href="/style.css">
</head>
<body>
	<header>
		<a class="brand" href="/">zampone</a>
		<span class="file">${escape_html(basename(file))}</span>
		${context ? `<span class="context">${escape_html(context)}</span>` : ''}
		${controls}
	</header>
	<main>${content}</main>
</body>
</html>`;
}

function account_rows(account, depth, query) {
	const inventory = format_account_inventory(account.rolled ?? account) || '—';
	const leaf = account.id.split(':').at(-1);
	let rows = `<tr class="${account.open ? '' : 'closed'}">
	<td class="account" style="--depth:${depth}"><a href="/account/${encodeURIComponent(account.id)}${query}" title="${escape_html(account.id)}">${escape_html(leaf)}</a></td>
	<td class="inventory">${escape_html(inventory)}</td>
</tr>`;
	for (const child of account.children) rows += account_rows(child, depth + 1, query);
	return rows;
}

function render_accounts(file, ledger, at = '') {
	const query = at ? `?to=${encodeURIComponent(at)}` : '';
	const roots = ledger.accounts.filter(account => !account.parent);
	const rows = roots.map(account => account_rows(account, 0, query)).join('');
	const controls = `<form class="filters" method="get">
	<label>al <input type="date" name="at" value="${escape_html(at)}"></label>
	<button>mostra</button>${at ? '<a class="clear" href="/" aria-label="Rimuovi filtro">×</a>' : ''}
</form>`;
	return layout(file, '', controls,
		rows ? `<table class="accounts"><tbody>${rows}</tbody></table>` : '<p class="empty">Nessun account.</p>');
}

function format_date(date) {
	const iso = date.toISOString();
	return iso.endsWith('T00:00:00.000Z')
		? iso.slice(0, 10)
		: iso.slice(0, 16).replace('T', ' ');
}

function description(info) {
	return info.startsWith('"') && info.endsWith('"') ? info.slice(1, -1) : info;
}

function render_register(file, ledger, accountId, from = '', to = '') {
	if (!ledger.accounts.some(account => account.id === accountId)) {
		throw new HttpError(404, `Account sconosciuto: ${accountId}`);
	}
	const fromDate = parse_day(from);
	const toDate = parse_day(to, true);
	if (fromDate && toDate && fromDate >= toDate) {
		throw new HttpError(400, 'La data iniziale deve precedere quella finale.');
	}
	const rows = register(ledger, accountId, fromDate, toDate);
	const showAccount = rows.some(row => row.entry.account !== accountId);
	const head = `<thead><tr><th>Data</th><th>Descrizione</th>${showAccount ? '<th>Account</th>' : ''}<th>Movimento</th><th>Saldo</th></tr></thead>`;
	const body = rows.map(row => `<tr>
	<td class="date">${escape_html(format_date(row.date))}</td>
	<td class="description">${escape_html(description(row.info))}</td>
	${showAccount ? `<td class="posting-account">${escape_html(row.entry.account)}</td>` : ''}
	<td class="amount">${escape_html(format_entry(row.entry))}</td>
	<td class="balance">${escape_html(`${row.balance.toString()} ${row.entry.commodity}`)}</td>
</tr>`).join('');
	const controls = `<form class="filters" method="get">
	<label>dal <input type="date" name="from" value="${escape_html(from)}"></label>
	<label>al <input type="date" name="to" value="${escape_html(to)}"></label>
	<button>mostra</button>${from || to ? `<a class="clear" href="/account/${encodeURIComponent(accountId)}" aria-label="Rimuovi filtri">×</a>` : ''}
</form>`;
	const content = body
		? `<div class="scroll"><table class="register">${head}<tbody>${body}</tbody></table></div>`
		: '<p class="empty">Nessun movimento.</p>';
	return layout(file, accountId, controls, content);
}

function render_error(file, error) {
	return layout(file, '', '', `<p class="error">${escape_html(error.message)}</p>`);
}

function send(response, status, type, body) {
	response.writeHead(status, {
		'content-type': `${type}; charset=utf-8`,
		'content-length': Buffer.byteLength(body),
	});
	response.end(body);
}

function create_zampone(file) {
	const ledgerFile = resolve(file);
	return http.createServer((request, response) => {
		try {
			if (request.method !== 'GET') throw new HttpError(405, 'Metodo non consentito.');
			const url = new URL(request.url, 'http://localhost');
			if (url.pathname === '/style.css') {
				send(response, 200, 'text/css', style);
				return;
			}
			if (url.pathname === '/') {
				const at = url.searchParams.get('at') ?? '';
				send(response, 200, 'text/html', render_accounts(ledgerFile, load_ledger(ledgerFile, at), at));
				return;
			}
			if (url.pathname.startsWith('/account/')) {
				const accountId = decodeURIComponent(url.pathname.slice('/account/'.length));
				if (!accountId) throw new HttpError(404, 'Pagina non trovata.');
				const from = url.searchParams.get('from') ?? '';
				const to = url.searchParams.get('to') ?? '';
				send(response, 200, 'text/html', render_register(
					ledgerFile, load_ledger(ledgerFile), accountId, from, to
				));
				return;
			}
			throw new HttpError(404, 'Pagina non trovata.');
		} catch (error) {
			const status = error.status ?? 500;
			send(response, status, 'text/html', render_error(ledgerFile, error));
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
	const server = create_zampone(file);
	server.listen(port, '127.0.0.1', () => {
		console.log(`zampone · http://127.0.0.1:${port}`);
	});
	return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	process.exitCode = main(process.argv.slice(2));
}

export { create_zampone };
