import { request } from './api.js';
import { date_input, date_text, el, empty, route_link } from './components.js';
import { router } from './router.js';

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

function range_filter(route) {
	const form = el('form', { className: 'filters' }, [
		date_input('from', route.from, 'from'), date_input('to', route.to, 'to'),
	]);
	if (route.from || route.to) {
		form.append(route_link('×', router.href({ view: 'account', accountId: route.accountId }), 'clear'));
	}
	form.addEventListener('change', () => form.requestSubmit());
	form.addEventListener('submit', event => {
		event.preventDefault();
		const data = new FormData(form);
		router.navigate({ view: 'account', accountId: route.accountId, from: data.get('from'), to: data.get('to') });
	});
	return form;
}

function account_rows(account, byId, depth, to) {
	const href = router.href({ view: 'account', accountId: account.id, to });
	const row = el('tr', { className: account.open ? '' : 'closed' }, [
		el('td', { className: 'account', style: `--depth:${depth}` }, route_link(account.id.split(':').at(-1), href)),
		el('td', { className: 'inventory' }, account.inventory || '—'),
	]);
	return [row, ...account.children.flatMap(id => account_rows(byId.get(id), byId, depth + 1, to))];
}

async function accounts_page(route) {
	const payload = await request('/api/accounts', { at: route.at });
	const byId = new Map(payload.accounts.map(account => [account.id, account]));
	const roots = payload.accounts.filter(account => !account.parent);
	const rows = roots.flatMap(account => account_rows(account, byId, 0, route.at));
	return {
		file: payload.file,
		controls: filter(route),
		content: rows.length
			? el('table', { className: 'accounts' }, el('tbody', {}, rows))
			: empty('No accounts.'),
	};
}

async function account_page(route) {
	const payload = await request(`/api/register/${encodeURIComponent(route.accountId)}`, {
		from: route.from, to: route.to,
	});
	const showAccount = payload.rows.some(row => row.entry.account !== route.accountId);
	const headings = ['Date', 'Description', ...(showAccount ? ['Account'] : []), 'Amount', 'Balance'];
	const head = el('thead', {}, el('tr', {}, headings.map(label => el('th', {}, label))));
	const rows = payload.rows.map(row => el('tr', { className: row.entry.inferred ? 'inferred' : '' }, [
		el('td', { className: 'date' }, date_text(row.date)),
		el('td', { className: 'description' }, row.description),
		...(showAccount ? [el('td', { className: 'posting-account' },
			route_link(row.entry.account, router.href({ view: 'account', accountId: row.entry.account })))] : []),
		el('td', { className: 'amount' }, row.entry.display),
		el('td', { className: 'balance' }, `${row.balance} ${row.entry.commodity}`),
	]));
	return {
		file: payload.file,
		context: route.accountId,
		controls: range_filter(route),
		content: rows.length
			? el('div', { className: 'scroll' }, el('table', { className: 'register' }, [head, el('tbody', {}, rows)]))
			: empty('No entries.'),
	};
}

export { accounts_page, account_page };
