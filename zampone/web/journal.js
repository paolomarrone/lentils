import { date_text, el, empty, account_link, reference_link, route_link } from './components.js';
import { location_for, record_id } from './router.js';
import { decimal_column, table_head } from './table.js';

function combobox(name, label, options = [], values, apply) {
	const multiple = name === 'tag';
	const selected = new Set(values.filter(Boolean));
	const picks = el('div', { className: 'picks' });
	const list = el('div', { id: name + '-options', role: 'listbox', 'aria-label': label, hidden: '' });
	const input = el('input', {
		role: 'combobox', 'aria-label': label, 'aria-controls': list.id, 'aria-expanded': false,
		'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: false,
	});
	if (name === 'jump') input.setAttribute('aria-keyshortcuts', '/');
	const box = el('div', { className: 'combo' }, [picks, input, list]);
	let current;

	function option_text(value) {
		return value === '!' ? '! Needs review' : value;
	}

	function draw() {
		picks.replaceChildren();
		input.placeholder = selected.size ? '' : label;
		for (const value of selected) {
			const remove = el('button', { type: 'button', 'aria-label': 'Remove ' + option_text(value) }, '×');
			remove.onclick = () => toggle(value);
			picks.append(
				el('input', { type: 'hidden', name, value }),
				el('span', { className: 'pick' }, [el('span', { title: value }, option_text(value)), remove])
			);
		}
	}

	function highlight(option) {
		current?.setAttribute('aria-selected', false);
		current = option;
		if (!option) return input.removeAttribute('aria-activedescendant');
		option.setAttribute('aria-selected', true);
		input.setAttribute('aria-activedescendant', option.id);
		option.scrollIntoView({ block: 'nearest' });
	}

	function open() {
		const text = input.value.trim().toLowerCase();
		list.replaceChildren();
		for (const value of options) {
			const label = option_text(value);
			if (selected.has(value) || !label.toLowerCase().includes(text)) continue;
			const option = el('div', { role: 'option', id: list.id + '-' + list.childElementCount }, label);
			option.onclick = () => toggle(value);
			list.append(option);
		}
		list.hidden = false;
		input.setAttribute('aria-expanded', true);
		highlight(text ? list.firstElementChild : null);
		if (!list.childElementCount) list.append(el('div', { className: 'empty' }, 'No matches'));
	}

	function close() {
		highlight(null);
		list.hidden = true;
		input.setAttribute('aria-expanded', false);
		input.value = '';
	}

	function toggle(value) {
		if (name === 'jump') return apply(value);
		const adding = !selected.has(value);
		if (adding) {
			if (!multiple) selected.clear();
			selected.add(value);
		} else selected.delete(value);
		draw();
		input.focus();
		close();
		if (multiple && adding && options.some(option => !selected.has(option))) open();
		apply();
	}

	box.onclick = event => {
		if (event.target === box || event.target === input || event.target.closest('.pick span')) {
			input.focus();
			if (list.hidden) open();
		}
	};
	// Keep focus on the input until the option's click has been handled.
	list.onmousedown = event => event.preventDefault();
	input.onfocus = input.oninput = open;
	input.onblur = close;
	input.onkeydown = event => {
		if (event.isComposing) return;
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			if (list.hidden) open();
			const down = event.key === 'ArrowDown';
			const next = down ? current?.nextElementSibling : current?.previousElementSibling;
			const option = next || (down ? list.firstElementChild : list.lastElementChild);
			if (option?.role === 'option') highlight(option);
		} else if (event.key === 'Enter') {
			current?.click();
		} else if (event.key === 'Escape') {
			close();
			if (name === 'jump') input.blur();
		} else if (event.key === 'Backspace' && !input.value && selected.size) {
			toggle([...selected].at(-1));
		} else return;
		event.preventDefault();
	};
	draw();
	return box;
}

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

	function journal_entry(record) {
		const rows = record.entries?.length ?? 1;
		const body = el('tbody', { id: record_id(record) });
		const first = body.insertRow();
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
			return body;
		}
		for (const entry of record.entries) {
			const row = entry === record.entries[0] ? first : body.insertRow();
			if (entry.inferred) row.className = 'inferred';
			row.append(
				el('td', { className: 'posting-account' }, account_link(entry.account, route)),
				el('td', { className: 'amount' }, amount.format(entry.display))
			);
		}
		return body;
	}

	const bodies = new Map(records.map(record => [record, journal_entry(record)]));
	const head = table_head([
		{ label: 'Date', compare: (a, b) => a.date.localeCompare(b.date) },
		{ label: 'Description', compare: (a, b) => a.description.localeCompare(b.description, 'en') },
		{ label: 'Account' }, { label: 'Amount', numeric: amount },
	], compare => table.append(...records.toSorted(compare).map(record => bodies.get(record))));
	table.append(head, ...bodies.values());
	return table;
}

export { combobox, journal_page, journal_filters };
