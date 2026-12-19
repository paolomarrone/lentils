import { el, empty, date_text, account_link, route_link } from './components.js';
import { location_for, record_id } from './router.js';
import { compare_amounts, decimal_column, table_head } from './table.js';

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

function accounts_page(route, { accounts }, search) {
	if (!accounts.length) return empty('No accounts.');
	const children = new Map();
	for (const { id, parent } of accounts) {
		if (!children.has(parent)) children.set(parent, []);
		children.get(parent).push(id);
	}
	const changes = accounts.flatMap(account => account.changes ?? []);
	const opening = decimal_column(changes.map(row => row.opening));
	const change = decimal_column(changes.map(row => row.change));
	const balance = decimal_column(route.from ? changes.map(row => row.closing) : accounts.flatMap(account => account.balances));
	const table = el('table', { className: route.from ? 'accounts comparison' : 'accounts' });
	const rows = new Map();
	for (const account of accounts) {
		const { id } = account;
		const parts = id.split(':');
		const href = location_for({ view: 'account', accountId: id, from: route.from, to: route.to });
		const name = el('div', { className: 'account-name' }, route_link(parts.at(-1), href));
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
			className: 'account', style: `--depth:${parts.length - 1}`, rowspan: account.changes?.length || 1,
		}, name));
		body.append(first);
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
		rows.set(id, body);
	}

	function draw() {
		const text = search.value.trim().toLowerCase();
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
		...(route.from ? [{ label: 'Opening', numeric: opening }, { label: 'Change', numeric: change }] : []),
		{ label: route.from ? 'Closing' : 'Balance', numeric: balance },
	], compare => {
		for (const group of children.values()) group.sort(compare);
		draw();
	});
	search.oninput = draw;
	const noMatches = el('caption', { className: 'empty' }, 'No matching accounts.');
	table.append(noMatches, head);
	draw();
	return table;
}

function register_table(route, { rows, commodity }) {
	if (!rows.length) return empty('No entries in this period.');
	const showAccount = rows.some(row => row.entry.account !== route.accountId);
	const amount = decimal_column(rows.map(row => row.entry.display));
	const balance_text = row => `${row.balance} ${row.entry.commodity}`;
	const balance = decimal_column(rows.map(balance_text));
	const journal = location_for({ ...route, view: 'journal' });
	function posting(row) {
		const { entry } = row;
		const link = journal + '#' + encodeURIComponent(record_id(row));
		const description = route_link(row.description, link);
		description.title = `View in journal · ${row.source}:${row.line}`;
		return el('tr', { 'data-record': record_id(row), className: entry.inferred ? 'inferred' : '' }, [
			el('td', { className: 'date' }, date_text(row.date)),
			el('td', { className: 'description' }, description),
			...(showAccount ? [el('td', { className: 'posting-account' }, account_link(entry.account, { ...route, commodity }))] : []),
			el('td', { className: 'amount' }, amount.format(entry.display)),
			el('td', { className: 'balance' }, balance.format(balance_text(row))),
		]);
	}
	const postings = new Map(rows.map(row => [row, posting(row)]));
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
	const labels = { opening: 'Opening', incoming: 'In', outgoing: 'Out', market: 'Market', closing: 'Closing' };
	const section = el('section', { className: 'valuation', 'aria-label': 'Account valuation' },
		el('dl', {}, Object.entries(labels).map(([key, label]) => el('div', { className: key }, [
			el('dt', {}, label), el('dd', {}, report[key] + ' ' + commodity),
		]))));
	for (const [key, label] of [['missing', 'Unpriced'], ['at_cost', 'At cost'], ['unavailable', 'Price unavailable during this period']]) {
		if (report[key].length) section.append(el('p', { className: 'chart-note' }, label + ' · ' + report[key].join(', ')));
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
	const { account, commodity, valuation } = data;
	if (!account) return empty('Account not yet open at the end of this period.');
	const page = el('div', { className: 'account-page' });
	const table = register_table(route, data);
	if (valuation) page.append(valuation_chart(valuation, commodity, route, table));
	else if (commodity) page.append(el('p', { className: 'alert', role: 'alert' },
		`Unknown reference commodity “${commodity}”. Choose a different one or clear the filters.`));
	page.append(table);
	page.append(el('div', { className: 'holdings' }, [
		el('span', {}, account.open ? 'Holdings' : ['Holdings', closed_icon()]),
		el('div', { className: 'inventory' }, inventory(account)),
	]));
	return page;
}

export { accounts_page, account_page };
