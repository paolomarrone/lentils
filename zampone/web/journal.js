import { date_text, el, empty, account_link, route_link } from './components.js';
import { location_for, record_id } from './router.js';
import { decimal_column, table_head } from './table.js';

function journal_page(route, { records }) {
	if (!records.length) return empty('No transactions.');
	const amount = decimal_column(records.flatMap(record => record.entries.map(entry => entry.display)));
	const table = el('table', { className: 'journal' });

	function transaction(record) {
		const { entries } = record;
		const body = el('tbody', { id: record_id(record) });
		for (const entry of entries) {
			const row = el('tr', { className: entry.inferred ? 'inferred' : '' });
			if (entry === entries[0]) {
				row.append(
					el('td', { className: 'date', rowspan: entries.length }, date_text(record.date)),
					el('td', { className: 'description', rowspan: entries.length }, [
						el('details', {}, [
							el('summary', {}, record.description),
							el('code', { className: 'source' }, `${record.source}:${record.line}`),
						]),
						...record.tags.map(tag => route_link(tag, location_for({ ...route, tag }), 'tag')),
					])
				);
			}
			row.append(
				el('td', { className: 'posting-account' }, account_link(entry.account, route)),
				el('td', { className: 'amount' }, amount(entry.display))
			);
			body.append(row);
		}
		return body;
	}

	const bodies = new Map(records.map(record => [record, transaction(record)]));
	const head = table_head([
		{ label: 'Date', compare: (a, b) => a.date.localeCompare(b.date) },
		{ label: 'Description', compare: (a, b) => a.description.localeCompare(b.description, 'en') },
		{ label: 'Account' }, { label: 'Amount', numeric: true },
	], compare => table.append(...records.toSorted(compare).map(record => bodies.get(record))));
	table.append(head, ...bodies.values());
	return table;
}

export { journal_page };
