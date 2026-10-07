import { request } from './api.js';
import { date_input, date_text, el, empty, route_link } from './components.js';
import { gush_report } from './gush.js';
import { router } from './router.js';
import { compare_amounts, decimal_column, table_head } from './table.js';

const collapsed = new Set();

function filter(route) {
	const form = el('form', { className: 'filters' }, date_input('at', route.at, 'as of'));
	if (route.at) form.append(route_link('×', router.href({ view: 'accounts' }), 'clear'));
	form.addEventListener('change', () => form.requestSubmit());
	form.addEventListener('submit', event => {
		event.preventDefault();
		router.navigate({ view: 'accounts', at: new FormData(form).get('at') });
	});
	return form;
}

function range_filter(route, commodities, commodity) {
	const form = el('form', { className: 'filters' }, [
		date_input('from', route.from, 'from'), date_input('to', route.to, 'to'),
	]);
	if (commodities.length) {
		const currency = el('select', { name: 'commodity', 'aria-label': 'Reference commodity', title: 'Reference commodity' },
			commodities.map(value => el('option', { value }, value)));
		currency.value = commodity;
		form.prepend(currency);
	}
	if (route.from || route.to) {
		form.append(route_link('×', router.href({ view: 'account', accountId: route.accountId, commodity }), 'clear'));
	}
	form.addEventListener('change', () => form.requestSubmit());
	form.addEventListener('submit', event => {
		event.preventDefault();
		const data = new FormData(form);
		router.navigate({
			view: 'account', accountId: route.accountId, commodity: data.get('commodity'),
			from: data.get('from'), to: data.get('to'),
		});
	});
	return form;
}

async function accounts_page(route) {
	const payload = await request('/api/accounts', { at: route.at });
	const byId = new Map(payload.accounts.map(account => [account.id, account]));
	const roots = payload.accounts.filter(account => !account.parent);
	const nodes = new Map();
	const inventories = new Map(payload.accounts.map(account => [account.id, account.inventory ? account.inventory.split(' | ') : []]));
	const inventory = decimal_column([...inventories.values()].flat());

	function account_rows(account, depth) {
		const href = router.href({ view: 'account', accountId: account.id, to: route.at });
		const name = el('div', { className: 'account-name' }, route_link(account.id.split(':').at(-1), href));
		let toggle;
		if (account.children.length) {
			toggle = el('button', { type: 'button', className: 'account-toggle' }, '▸');
			toggle.addEventListener('click', () => {
				if (collapsed.has(account.id)) collapsed.delete(account.id);
				else collapsed.add(account.id);
				update(account);
			});
			name.prepend(toggle);
		}
		const row = el('tr', { className: `${account.parent ? '' : 'root'}${account.open ? '' : ' closed'}` }, [
			el('td', { className: 'account', style: `--depth:${depth}` }, name),
			el('td', { className: 'inventory' }, account.inventory
				? inventories.get(account.id).map(value => el('div', {}, inventory(value))) : '—'),
		]);
		nodes.set(account.id, { row, toggle });
		return [row, ...account.children.flatMap(id => account_rows(byId.get(id), depth + 1))];
	}

	function update(account, hidden = false) {
		const { row, toggle } = nodes.get(account.id);
		const expanded = !collapsed.has(account.id);
		row.hidden = hidden;
		if (toggle) {
			toggle.setAttribute('aria-expanded', String(expanded));
			toggle.setAttribute('aria-label', `${expanded ? 'Collapse' : 'Expand'} ${account.id}`);
		}
		for (const id of account.children) update(byId.get(id), hidden || !expanded);
	}

	const rows = roots.flatMap(account => account_rows(account, 0));
	for (const account of roots) update(account);
	const body = el('tbody', {}, rows);
	function ordered(accounts, compare) {
		return accounts.toSorted(compare).flatMap(account => [
			nodes.get(account.id).row, ...ordered(account.children.map(id => byId.get(id)), compare),
		]);
	}
	const head = table_head([
		{ label: 'Account', compare: (a, b) => a.id.localeCompare(b.id, 'en') },
		{ label: 'Inventory', numeric: true },
	], compare => body.replaceChildren(...ordered(roots, compare)));
	return {
		file: payload.file,
		controls: filter(route),
		content: rows.length
			? el('div', { className: 'scroll' }, el('table', { className: 'accounts' }, [head, body]))
			: empty('No accounts.'),
	};
}

async function account_page(route) {
	const payload = await request(`/api/register/${encodeURIComponent(route.accountId)}`, {
		from: route.from, to: route.to,
	});
	const commodity = payload.commodities.includes(route.commodity) ? route.commodity : payload.commodities[0];
	let chart;
	if (commodity) {
		try {
			chart = await gush_report(route.accountId, commodity, route.from, route.to);
		} catch (error) {
			chart = { content: el('p', { className: 'alert', role: 'alert' }, `Chart unavailable: ${error.message}`) };
		}
	}
	const showAccount = payload.rows.some(row => row.entry.account !== route.accountId);
	const amount = decimal_column(payload.rows.map(row => row.entry.display));
	const balance_text = row => `${row.balance} ${row.entry.commodity}`;
	const balance = decimal_column(payload.rows.map(balance_text));
	const rows = new Map(payload.rows.map(row => [row, el('tr', { className: row.entry.inferred ? 'inferred' : '' }, [
		el('td', { className: 'date' }, date_text(row.date)),
		el('td', { className: 'description' }, row.description),
		...(showAccount ? [el('td', { className: 'posting-account' },
			route_link(row.entry.account, router.href({ ...route, accountId: row.entry.account, commodity })))] : []),
		el('td', { className: 'amount' }, amount(row.entry.display)),
		el('td', { className: 'balance' }, balance(balance_text(row))),
	])]));
	const body = el('tbody', {}, [...rows.values()]);
	const head = table_head([
		{ label: 'Date', compare: (a, b) => a.date.localeCompare(b.date) },
		{ label: 'Description', compare: (a, b) => a.description.localeCompare(b.description, 'en') },
		...(showAccount ? [{ label: 'Account', compare: (a, b) => a.entry.account.localeCompare(b.entry.account, 'en') }] : []),
		{ label: 'Amount', numeric: true, compare: (a, b) => compare_amounts(a.entry, b.entry) },
		{ label: 'Balance', numeric: true, compare: (a, b) => compare_amounts(
			{ amount: a.balance, commodity: a.entry.commodity }, { amount: b.balance, commodity: b.entry.commodity }
		) },
	], compare => body.replaceChildren(...payload.rows.toSorted(compare).map(row => rows.get(row))));
	return {
		file: payload.file,
		context: route.accountId,
		controls: range_filter(route, payload.commodities, commodity),
		content: el('div', {}, [
			...(chart ? [chart.content] : []),
			rows.size
				? el('div', { className: 'scroll' }, el('table', { className: 'register' }, [head, body]))
				: empty('No entries.'),
		]),
		mount: chart?.mount,
	};
}

export { accounts_page, account_page };
