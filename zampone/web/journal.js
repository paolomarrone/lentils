import { request } from './api.js';
import { date_input, date_text, el, empty, route_link } from './components.js';
import { router } from './router.js';

function controls(route) {
	const form = el('form', { className: 'filters' }, [
		date_input('from', route.from, 'from'), date_input('to', route.to, 'to'),
	]);
	if (route.from || route.to) form.append(route_link('×', router.href({ view: 'journal' }), 'clear'));
	form.addEventListener('change', () => form.requestSubmit());
	form.addEventListener('submit', event => {
		event.preventDefault();
		const data = new FormData(form);
		router.navigate({ view: 'journal', from: data.get('from'), to: data.get('to') });
	});
	return form;
}

function record_rows(record) {
	const entries = record.entries.length ? record.entries : [{ account: '', display: '' }];
	return entries.map((entry, index) => {
		const cells = [];
		if (index === 0) {
			cells.push(
				el('td', { className: 'date', rowspan: entries.length }, date_text(record.date)),
				el('td', { className: 'description', rowspan: entries.length }, [
					record.description,
					...record.tags.map(tag => el('span', { className: 'tag' }, tag)),
				])
			);
		}
		cells.push(
			el('td', { className: 'posting-account' }, entry.account
				? route_link(entry.account, router.href({ view: 'account', accountId: entry.account }))
				: ''),
			el('td', { className: 'amount' }, entry.display)
		);
		return el('tr', { className: entry.inferred ? 'inferred' : '' }, cells);
	});
}

async function journal_page(route) {
	const payload = await request('/api/journal', { from: route.from, to: route.to });
	const bodies = payload.records.map(record => el('tbody', {}, record_rows(record)));
	const table = el('table', { className: 'journal' }, [
		el('thead', {}, el('tr', {}, ['Date', 'Description', 'Account', 'Amount'].map(label => el('th', {}, label)))),
		...bodies,
	]);
	return {
		file: payload.file,
		controls: controls(route),
		content: bodies.length ? el('div', { className: 'scroll' }, table) : empty('No transactions.'),
	};
}

export { journal_page };
