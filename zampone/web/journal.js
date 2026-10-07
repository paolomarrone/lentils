import { request } from './api.js';
import { date_input, date_text, el, empty, route_link } from './components.js';
import { router } from './router.js';
import { decimal_column, table_head } from './table.js';

function select_filter(name, value, label, values) {
	const options = value && !values.includes(value) ? [...values, value].sort((a, b) => a.localeCompare(b, 'en')) : values;
	const select = el('select', { name, 'aria-label': label }, [
		el('option', { value: '' }, label), ...options.map(value => el('option', { value }, value)),
	]);
	select.value = value;
	return select;
}

function controls(route, payload) {
	const form = el('form', { className: 'filters' }, [
		el('input', {
			type: 'search', name: 'text', value: route.text, placeholder: 'Search descriptions',
			'aria-label': 'Search descriptions', title: 'Search descriptions (Enter to apply)',
		}),
		select_filter('account', route.accountId, 'All accounts', payload.accounts),
		select_filter('tag', route.tag, 'All tags', payload.tags),
		date_input('from', route.from, 'from'), date_input('to', route.to, 'to'),
		// Enable native Enter submission in a form with multiple input fields.
		el('button', { type: 'submit', hidden: '' }, 'Search'),
	]);
	if (route.text || route.accountId || route.tag || route.from || route.to) {
		const clear = route_link('×', router.href({ view: 'journal' }), 'clear');
		clear.setAttribute('aria-label', 'Clear filters');
		form.append(clear);
	}
	form.addEventListener('change', () => form.requestSubmit());
	form.addEventListener('submit', event => {
		event.preventDefault();
		const data = new FormData(form);
		router.navigate({
			view: 'journal', text: data.get('text'), accountId: data.get('account'), tag: data.get('tag'),
			from: data.get('from'), to: data.get('to'),
		});
	});
	return form;
}

function record_rows(record, route, amount) {
	const entries = record.entries.length ? record.entries : [{ account: '', display: '' }];
	return entries.map((entry, index) => {
		const cells = [];
		if (index === 0) {
			cells.push(
				el('td', { className: 'date', rowspan: entries.length }, date_text(record.date)),
				el('td', { className: 'description', rowspan: entries.length }, [
					el('details', {}, [
						el('summary', {}, record.description || '(No description)'),
						el('code', { className: 'source', title: 'Source' }, `${record.source}:${record.line}`),
					]),
					...record.tags.map(tag => route_link(tag, router.href({ ...route, tag }), 'tag')),
				])
			);
		}
		cells.push(
			el('td', { className: 'posting-account' }, entry.account
				? route_link(entry.account, router.href({ view: 'account', accountId: entry.account }))
				: ''),
			el('td', { className: 'amount' }, amount(entry.display))
		);
		return el('tr', { className: entry.inferred ? 'inferred' : '' }, cells);
	});
}

async function journal_page(route) {
	const payload = await request('/api/journal', {
		text: route.text, account: route.accountId, tag: route.tag, from: route.from, to: route.to,
	});
	const amount = decimal_column(payload.records.flatMap(record => record.entries.map(entry => entry.display)));
	const bodies = new Map(payload.records.map(record => [record, el('tbody', {}, record_rows(record, route, amount))]));
	const head = table_head([
		{ label: 'Date', compare: (a, b) => a.date.localeCompare(b.date) },
		{ label: 'Description', compare: (a, b) => a.description.localeCompare(b.description, 'en') },
		{ label: 'Account' }, { label: 'Amount', numeric: true },
	], compare => table.append(...payload.records.toSorted(compare).map(record => bodies.get(record))));
	const table = el('table', { className: 'journal' }, [head, ...bodies.values()]);
	return {
		file: payload.file,
		controls: controls(route, payload),
		content: bodies.size ? el('div', { className: 'scroll' }, table) : empty('No transactions.'),
	};
}

export { journal_page };
