import {
	el, empty, date_text, account_link, reference_link, route_link,
	combobox, decimal_column, table_head, table_rows,
} from './components.js';
import { location_for, record_id } from './router.js';

function journal_filters(route, data, apply) {
	return [
		el('input', { type: 'search', name: 'text', value: route.text,
			placeholder: 'Search descriptions', 'aria-label': 'Search descriptions' }),
		combobox('account', 'All accounts', data.accounts, [route.accountId], apply),
		combobox('tag', 'Tags and links', data.tags, route.tags, apply),
	];
}

function journal_page(route, { records }) {
	if (!records.length) return empty('No journal entries.');
	const amount = decimal_column(records.flatMap(record => record.entries?.map(entry => entry.display) ?? []));
	const table = el('table', { className: 'journal' });

	function tag_link(tag) {
		const active = route.tags.includes(tag);
		const tags = active ? route.tags.filter(value => value !== tag) : [...route.tags, tag];
		const link = route_link(tag, location_for({ ...route, tags }), tag === '!' ? 'flag' : 'tag');
		const label = tag === '!' ? 'Needs review' : tag;
		link.title = active ? 'Remove ' + label : 'Filter by ' + label;
		if (tag === '!') link.setAttribute('aria-label', link.title);
		return link;
	}

	function journal_entry(body, record) {
		const rows = record.entries?.length ?? 1;
		const first = body.rows[0];
		const description = el('td', { className: 'description', rowspan: rows });
		if (record.flag) description.append(tag_link(record.flag));
		if (record.document) {
			description.append(el('a', {
				href: record.document, target: '_blank', rel: 'noopener', className: 'document', title: 'Open document',
			}, record.description));
		} else description.append(record.description);
		description.append(...record.tags.map(tag_link), ...record.links.map(link => reference_link(link, route)));
		first.append(el('td', {
			className: 'date', rowspan: rows, title: `${record.source}:${record.line}`,
		}, date_text(record.date)), description);
		if (record.document) {
			first.append(el('td', { className: 'posting-account', colspan: 2 }, account_link(record.account, route)));
			return;
		}
		for (const entry of record.entries) {
			const row = entry === record.entries[0] ? first : body.insertRow();
			if (entry.inferred) row.className = 'inferred';
			row.append(
				el('td', { className: 'posting-account' }, account_link(entry.account, route)),
				el('td', { className: 'amount' }, amount.format(entry.display))
			);
		}
	}

	const bodies = table_rows(records, record => el('tbody', { id: record_id(record) }, el('tr')), journal_entry);
	const head = table_head([
		{ label: 'Date', compare: (a, b) => a.date.localeCompare(b.date) },
		{ label: 'Description', compare: (a, b) => a.description.localeCompare(b.description, 'en') },
		{ label: 'Account' }, { label: 'Amount', numeric: amount },
	], compare => table.append(...records.toSorted(compare).map(record => bodies.get(record))));
	table.append(head, ...bodies.values());
	return table;
}

export { journal_page, journal_filters };
