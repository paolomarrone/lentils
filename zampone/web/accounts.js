import Big from '../../big.mjs';
import { el, empty, date_text, account_link, reference_link, route_link } from './components.js';
import { accounts_route, journal_route, location_for, record_id } from './router.js';
import { compare_amounts, decimal_column, table_head, table_rows } from './table.js';
import { period_choices } from './period.js';

const collapsed = new Set();

function inventory(account, format = value => value) {
	const amounts = account.balances.map(value => el('span', { className: 'units' }, format(value)));
	if (!amounts.length) amounts.push(format('—'));
	return with_lots(amounts, account.breakdown);
}

function with_lots(amounts, breakdown) {
	if (!breakdown.length) return amounts;
	return el('details', {}, [
		el('summary', { title: 'Inventory and lots' }, el('span', {}, amounts)),
		...breakdown.map(line => el('div', {}, line)),
	]);
}

function closed_icon() {
	return el('span', { className: 'closed', role: 'img', 'aria-label': 'Closed account', tabindex: 0 });
}

function account_tree(route, accounts, search, style, columns, amounts) {
	if (!accounts.length) return empty('No accounts.');
	const children = new Map();
	for (const { id, parent } of accounts) {
		if (!children.has(parent)) children.set(parent, []);
		children.get(parent).push(id);
	}
	const table = el('table', { className: 'accounts ' + style });
	const base = route.accountId ? route.accountId.split(':').length - 1 : 0;
	const rows = new Map();
	for (const account of accounts) {
		const { id } = account;
		const parts = id.split(':');
		const href = location_for(route.view === 'journal'
			? { ...route, accountId: id, report: '' } : accounts_route(route, id));
		const name = el('div', { className: 'account-name' }, route_link(account.parent ? parts.at(-1) : id, href));
		if (!account.open) name.append(closed_icon());
		if (children.has(id)) {
			const toggle = el('button', {
				type: 'button', 'aria-label': 'Subaccounts of ' + id, 'aria-expanded': !collapsed.has(id),
			});
			toggle.onclick = () => {
				if (collapsed.has(id)) collapsed.delete(id);
				else collapsed.add(id);
				toggle.setAttribute('aria-expanded', !collapsed.has(id));
				draw();
				toggle.focus({ preventScroll: true });
			};
			name.append(toggle);
		}
		const body = el('tbody', { className: account.parent ? '' : 'root' });
		const first = el('tr', {}, el('td', {
			className: 'account', style: `--depth:${parts.length - 1 - base}`,
		}, name));
		body.append(first);
		amounts(account, body, first, href);
		first.cells[0].rowSpan = body.rows.length;
		body.dataset.account = id;
		rows.set(id, body);
	}

	function draw() {
		const text = search?.value.trim().toLowerCase();
		const matches = new Set();
		if (text) {
			// A parent is always opened before its children.
			for (const { id, parent } of accounts.toReversed()) {
				if (id.toLowerCase().includes(text) || matches.has(id)) {
					matches.add(id);
					matches.add(parent);
				}
			}
		}

		function branch(parent) {
			for (const id of children.get(parent)) {
				if (text && !matches.has(id)) continue;
				table.append(rows.get(id));
				if (children.has(id) && (text || !collapsed.has(id))) branch(id);
			}
		}

		table.classList.toggle('filtering', !!text);
		noMatches.hidden = !text || matches.size > 0;
		for (const body of rows.values()) body.remove();
		branch(null);
	}

	const head = table_head([
		{ label: 'Account', compare: (a, b) => a.localeCompare(b, 'en') },
		...columns,
	], compare => {
		for (const group of children.values()) group.sort(compare);
		draw();
	});
	if (search) search.oninput = draw;
	const noMatches = el('caption', { className: 'empty' }, 'No matching accounts.');
	table.append(noMatches, head);
	draw();
	return table;
}

function accounts_page(route, { accounts, periods, positions, commodity, mode }, search) {
	if (positions) return holdings_table({ ...route, commodity, mode }, positions);
	if (periods) return totals_table(route, accounts, periods, search);
	if (mode && mode !== 'units') return valued_table(route, accounts, search, commodity, mode);
	const changes = accounts.flatMap(account => account.changes ?? []);
	const opening = decimal_column(changes.map(row => row.opening));
	const change = decimal_column(changes.map(row => row.change));
	const balance = decimal_column(route.from ? changes.map(row => row.closing) : accounts.flatMap(account => account.balances));
	const columns = [
		...(route.from ? [{ label: 'Opening', numeric: opening }, { label: 'Change', numeric: change }] : []),
		{ label: route.from ? 'Closing' : 'Balance', numeric: balance },
	];
	return account_tree(route, accounts, search, route.from ? 'comparison' : '', columns, (account, body, first, href) => {
		if (!route.from) {
			first.append(el('td', { className: 'inventory' }, inventory(account, balance.format)));
		} else if (!account.changes.length) {
			for (const column of [opening, change, balance]) {
				first.append(el('td', { className: 'inventory' }, column.format('—')));
			}
		} else {
			for (const [i, row] of account.changes.entries()) {
				const line = i ? body.insertRow() : first;
				const negative = row.change.startsWith('-');
				const link = row.change === '0' ? '—' :
					route_link([negative ? '' : '+', change.format(row.change)], href, negative ? 'decrease' : 'increase');
				line.append(
					el('td', { className: 'inventory' }, opening.format(row.opening)),
					el('td', { className: 'inventory' }, link),
					el('td', { className: 'inventory' }, with_lots(balance.format(row.closing), row.breakdown)),
				);
			}
		}
	});
}

function valuation_note(residual, atCost) {
	if (residual.length) return 'Incomplete · ' + residual.join(', ');
	if (atCost.length) return 'At cost · ' + atCost.join(', ');
}

function balance_amount(amount, residual, unit) {
	if (residual?.length && amount === '0') return '—';
	return unit ? amount + ' ' + unit : amount;
}

function valued_table(route, accounts, search, commodity, mode) {
	const initial = decimal_column(['0', ...accounts.map(account => account.opening?.amount)]);
	const change = decimal_column(accounts.map(account => account.change));
	const label = mode === 'cost' ? 'Cost' : 'Market value';
	const closing = decimal_column(accounts.map(account => account.closing && account.closing.amount + ' ' + commodity));
	const columns = [
		...(route.from ? [{ label: 'Opening', numeric: initial }, { label: 'Change', numeric: change }] : []),
		{ label: route.from ? 'Closing' : label, numeric: closing },
	];
	function balance(value, amount) {
		if (!value) return amount;
		const note = valuation_note(value.residual, value.at_cost);
		return note ? [el('small', { className: 'price-note' }, note), amount] : amount;
	}
	return account_tree(route, accounts, search, route.from ? 'comparison' : '', columns, (account, body, line, href) => {
		const end = account.closing;
		if (route.from) {
			const delta = account.change;
			const link = !delta || delta === '0' ? '—' :
				route_link(change.format(delta), href, delta.startsWith('-') ? 'decrease' : 'increase');
			const start = end ? balance_amount(account.opening?.amount ?? '0', account.opening?.residual) : '—';
			line.append(
				el('td', { className: 'inventory' }, balance(account.opening, initial.format(start))),
				el('td', { className: 'inventory' }, link),
			);
		}
		const text = end ? balance_amount(end.amount, end.residual, commodity) : '—';
		const detail = account.breakdown.length ? account.breakdown : account.balances.filter(item => item !== text);
		line.append(el('td', { className: 'inventory' }, balance(end, with_lots(closing.format(text), detail))));
	});
}

function period_label({ from, to }) {
	if (from === to) return from;
	const active = period_choices({ from, to }).active;
	const year = from.slice(0, 4);
	if (active === 'Year') return year;
	if (active === 'Quarter') return 'Q' + Math.ceil(Number(from.slice(5, 7)) / 3) + ' ' + year;
	const month = new Date(from).toLocaleString('en', { month: 'short', timeZone: 'UTC' });
	if (active === 'Month') return month + ' ' + year;
	if (from.slice(0, 7) === to.slice(0, 7)) return month + ' ' + Number(from.slice(8)) + '–' + Number(to.slice(8)) + ' ' + year;
	return from + ' – ' + to;
}

function totals_table(route, accounts, periods, search) {
	if (!accounts.length) return empty('No transactions.');
	const journal = route.view === 'journal';
	const columns = periods.map((period, i) => ({
		label: journal ? 'Net change' : period_label(period),
		numeric: decimal_column(accounts.flatMap(account => account.totals.map(row => row.values[i]))),
	}));
	const table = account_tree(route, accounts, search, journal ? 'totals' : 'totals periods', [{ label: 'Unit' }, ...columns],
		(account, body, first, href) => {
			for (const [i, row] of account.totals.entries()) {
				const line = i ? body.insertRow() : first;
				line.append(el('td', { className: 'unit' }, row.unit));
				for (const [n, value] of row.values.entries()) {
					const cell = el('td', { className: 'inventory' });
					line.append(cell);
					if (row.notes?.[n]) cell.append(el('small', { className: 'price-note' }, row.notes[n]));
					if (value === null) {
						cell.append('—');
						continue;
					}
					const url = journal ? href : location_for({ ...accounts_route(route, account.id), ...periods[n] });
					const color = value === '0' ? '' : value.startsWith('-') ? 'decrease' : 'increase';
					cell.append(route_link(columns[n].numeric.format(value), url, color));
				}
			}
		});
	if (!journal) table.style.setProperty('--periods', periods.length);
	return el('div', { className: 'scroll' }, table);
}

function holdings_table(route, positions) {
	if (!positions.length) return empty('No open lots with a recorded cost.');
	const total = {};
	const columns = { quantity: 'Units', cost: 'Cost', value: 'Market value', gain: 'Unrealized' };
	const head = [{ label: 'Instrument' }];
	for (const [key, label] of Object.entries(columns)) {
		const values = positions.map(position => position[key]);
		if (key !== 'quantity' && !values.includes(null)) {
			total[key] = values.reduce((sum, amount) => sum.plus(amount), new Big(0)).toFixed();
		}
		head.push({ label, numeric: decimal_column([...values, total[key]]) });
	}
	function row(position, name) {
		const line = el('tr', {}, el('td', {}, name));
		for (const [i, key] of Object.keys(columns).entries()) {
			const value = position[key];
			const cell = el('td', { className: 'inventory' }, head[i + 1].numeric.format(value ?? '—'));
			if (key === 'gain' && value && value !== '0') cell.classList.add(value.startsWith('-') ? 'decrease' : 'increase');
			line.append(cell);
		}
		return line;
	}
	const body = el('tbody');
	for (const position of positions) {
		const links = position.accounts.map(id => account_link(id, route));
		body.append(row(position, [position.unit, ...links]));
	}
	const table = el('table', { className: 'portfolio' }, [
		table_head(head), body, el('tfoot', {}, row(total, 'Total · ' + route.commodity)),
	]);
	const result = el('div', { className: 'scroll' }, table);
	if (!total.gain) result.append(el('p', { className: 'chart-note' },
		'Missing prices or exchange rates. Incomplete values and totals are marked —.'));
	return result;
}

function register_table(route, { rows, mode, quote }) {
	if (!rows.length) return empty('No entries in this period.');
	const showAccount = rows.some(row => row.entry.account !== route.accountId);
	const amount = decimal_column(rows.map(row => row.entry.display));
	const balance_text = row => `${row.balance} ${row.entry.commodity}`;
	const balance = decimal_column(rows.map(balance_text));
	const journal = location_for({ ...journal_route(route), accountId: route.accountId, text: '', tags: [] });
	const filtered = location_for(journal_route(route));
	function posting(row) {
		const line = el('tr', { className: row.entry.inferred ? 'inferred' : '' });
		if (mode !== 'units' || row.entry.commodity === quote) line.dataset.record = record_id(row);
		if (row.match) line.classList.add('matched');
		return line;
	}
	function cells(line, row) {
		const { entry } = row;
		const link = (row.match ? filtered : journal) + '#' + encodeURIComponent(record_id(row));
		const description = route_link(row.description, link);
		description.title = `View in journal · ${row.source}:${row.line}`;
		line.append(
			el('td', { className: 'date' }, date_text(row.date)),
			el('td', { className: 'description' }, [
				...(row.flag ? [el('span', { className: 'flag', title: 'Needs review' }, row.flag)] : []),
				description, ...row.links.map(link => reference_link(link, route)),
			]),
			...(showAccount ? [el('td', { className: 'posting-account' }, account_link(entry.account, route))] : []),
			el('td', { className: 'amount' }, amount.format(entry.display)),
			el('td', { className: 'balance' }, balance.format(balance_text(row))),
		);
	}
	const postings = table_rows(rows, posting, cells);
	const body = el('tbody', {}, [...postings.values()]);
	const head = table_head([
		{ label: 'Date', compare: (a, b) => a.date.localeCompare(b.date) },
		{ label: 'Description', compare: (a, b) => a.description.localeCompare(b.description, 'en') },
		...(showAccount ? [{ label: 'Account', compare: (a, b) => a.entry.account.localeCompare(b.entry.account, 'en') }] : []),
		{ label: 'Amount', numeric: amount, compare: (a, b) => compare_amounts(a.entry, b.entry) },
		{ label: 'Balance', numeric: balance, compare: (a, b) => compare_amounts(
			{ amount: a.balance, commodity: a.entry.commodity }, { amount: b.balance, commodity: b.entry.commodity }
		) },
	], compare => body.append(...rows.toSorted(compare).map(row => postings.get(row))));
	return el('table', { className: 'register' }, [head, body]);
}

function valuation_chart(report, commodity, route, table) {
	const labels = { opening: 'Opening', incoming: 'In', outgoing: 'Out', market: 'Revaluation', closing: 'Closing' };
	function amount(key) {
		const residual = key === 'opening' ? report.opening_residual : key === 'closing' ? report.residual : null;
		if (key === 'market' && report.unavailable.length) return '—';
		return balance_amount(report[key], residual, commodity);
	}
	const section = el('section', { className: 'valuation', 'aria-label': 'Account valuation' },
		el('dl', {}, Object.entries(labels).map(([key, label]) => el('div', { className: key }, [
			el('dt', {}, label), el('dd', {}, amount(key)),
		]))));
	for (const [label, note] of [
		['Opening', valuation_note(report.opening_residual, report.opening_at_cost)],
		['Closing', valuation_note(report.residual, report.at_cost)],
		['Incomplete valuation during this period', report.unavailable.join(', ')],
	]) {
		if (note) section.append(el('p', { className: 'chart-note' }, label + ' · ' + note));
	}
	if (report.rows.length) {
		const host = el('div', { className: 'chart gush' });
		section.append(host);
		import('./gush.js')
			.then(({ mount_gush }) => mount_gush(host, report, commodity, route, table))
			.catch(error => host.replaceChildren(el('p', { className: 'alert' }, `Chart unavailable: ${error.message}`)));
	}
	return section;
}

function account_page(route, data) {
	const { account, quote, valuation } = data;
	if (!account) return empty('Account not yet open at the end of this period.');
	const page = el('div', { className: 'account-page' });
	const table = register_table(route, data);
	if (valuation) page.append(valuation_chart(valuation, quote, route, table));
	else if (quote) page.append(el('p', { className: 'alert', role: 'alert' },
		`Unknown reference commodity “${quote}”. Choose a different one.`));
	page.append(table);
	page.append(el('div', { className: 'holdings' }, [
		el('span', {}, account.open ? 'Holdings' : ['Holdings', closed_icon()]),
		el('div', { className: 'inventory' }, inventory(account)),
	]));
	return page;
}

export { accounts_page, account_page, totals_table };
