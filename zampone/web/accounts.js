import { el, empty, date_text, account_link, route_link } from './components.js';
import { location_for, record_id } from './router.js';
import { compare_amounts, decimal_column, table_head } from './table.js';

function inventory(account, format = value => value) {
	const amounts = account.balances.map(value => el('span', { className: 'units' }, format(value)));
	if (!amounts.length) amounts.push('—');
	if (!account.breakdown.length) return amounts;
	return el('details', {}, [
		el('summary', { title: 'Inventory and lots' }, el('span', {}, amounts)),
		...account.breakdown.map(line => el('div', {}, line)),
	]);
}

function accounts_page(route, { accounts }) {
	if (!accounts.length) return empty('No accounts.');
	const children = new Map();
	for (const account of accounts) {
		if (!children.has(account.parent)) children.set(account.parent, []);
		children.get(account.parent).push(account);
	}
	const format = decimal_column(accounts.flatMap(account => account.balances));
	const body = el('tbody');

	function draw(parent, depth) {
		for (const account of children.get(parent)) {
			const { id } = account;
			const href = location_for({ view: 'account', accountId: id, to: route.at });
			const journal = location_for({ view: 'journal', accountId: id, to: route.at });
			const name = el('div', { className: 'account-name' }, route_link(id.split(':').at(-1), href));
			if (children.has(id)) name.classList.add('parent');
			if (!account.open) name.append(el('span', { className: 'status' }, 'Closed'));
			body.append(el('tr', { className: depth ? '' : 'root' }, [
				el('td', { className: 'account', style: `--depth:${depth}` }, name),
				el('td', { className: 'activity numeric' }, account.transactions
					? route_link(account.transactions, journal) : '—'),
				el('td', { className: 'last' }, account.last
					? route_link(account.last.date, journal + '#' + encodeURIComponent(record_id(account.last))) : '—'),
				el('td', { className: 'inventory' }, inventory(account, format)),
			]));
			if (children.has(id)) draw(id, depth + 1);
		}
	}

	const head = table_head([
		{ label: 'Account', compare: (a, b) => a.id.localeCompare(b.id, 'en') },
		{ label: 'Transactions', numeric: true, className: 'activity', compare: (a, b) => a.transactions - b.transactions },
		{ label: 'Last entry', className: 'last', compare: (a, b) => (a.last?.date ?? '').localeCompare(b.last?.date ?? '') },
		{ label: 'Balance', numeric: true },
	], compare => {
		for (const group of children.values()) group.sort(compare);
		body.replaceChildren();
		draw(null, 0);
	});
	draw(null, 0);
	return el('table', { className: 'accounts' }, [head, body]);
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
			el('td', { className: 'amount' }, amount(entry.display)),
			el('td', { className: 'balance' }, balance(balance_text(row))),
		]);
	}
	const postings = new Map(rows.map(row => [row, posting(row)]));
	const body = el('tbody', {}, [...postings.values()]);
	const head = table_head([
		{ label: 'Date', compare: (a, b) => a.date.localeCompare(b.date) },
		{ label: 'Description', compare: (a, b) => a.description.localeCompare(b.description, 'en') },
		...(showAccount ? [{ label: 'Account', compare: (a, b) => a.entry.account.localeCompare(b.entry.account, 'en') }] : []),
		{ label: 'Amount', numeric: true, compare: (a, b) => compare_amounts(a.entry, b.entry) },
		{ label: 'Balance', numeric: true, compare: (a, b) => compare_amounts(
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
		el('span', {}, account.open ? 'Holdings' : 'Holdings · Closed'),
		el('div', { className: 'inventory' }, inventory(account)),
	]));
	return page;
}

export { accounts_page, account_page };
