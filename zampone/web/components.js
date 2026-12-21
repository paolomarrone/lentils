import Big from '../../big.mjs';
import { accounts_route, location_for } from './router.js';

function el(tag, props = {}, content) {
	const node = document.createElement(tag);
	for (const [name, value] of Object.entries(props)) {
		if (name === 'className') node.className = value;
		else node.setAttribute(name, value);
	}
	const children = Array.isArray(content) ? content : content === undefined ? [] : [content];
	for (const child of children) node.append(child instanceof Node ? child : document.createTextNode(String(child)));
	return node;
}

function route_link(label, href, className = '') {
	return el('a', { href, 'data-route': '', className }, label);
}

function account_link(accountId, route) {
	const href = location_for(accounts_route(route, accountId));
	const parts = accountId.split(':');
	const link = route_link(parts.shift(), href);
	for (const part of parts) link.append(':', el('wbr'), part);
	return link;
}

function reference_link(reference, route) {
	// Related documents and payments can span different periods and accounts.
	const href = location_for({ view: 'journal', mode: route.mode, commodity: route.commodity, tags: [reference] });
	const link = route_link(reference, href, 'tag');
	link.title = 'Show all entries for ' + reference;
	return link;
}

function empty(message) {
	return el('p', { className: 'empty' }, message);
}

function date_text(value) {
	if (value.endsWith('T00:00:00.000Z')) return value.slice(0, 10);
	return value.slice(0, value.endsWith(':00.000Z') ? 16 : 19).replace('T', ' ');
}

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

// Tables

function compare_amounts(left, right) {
	return left.commodity.localeCompare(right.commodity, 'en') || new Big(left.amount).cmp(right.amount);
}

function decimal_parts(value) {
	const space = value.indexOf(' ');
	const number = space < 0 ? value : value.slice(0, space);
	const [whole, fraction = ''] = new Big(number).toFixed().split('.');
	return { whole, fraction: fraction ? `.${fraction}` : '', suffix: space < 0 ? '' : value.slice(space) };
}

// Reserve the same space after the decimal point in every cell, without rounding.
function decimal_column(values) {
	const parts = new Map(values.filter(Boolean).map(value => [value, decimal_parts(value)]));
	let fraction = 0;
	let suffix = 0;
	for (const value of parts.values()) {
		fraction = Math.max(fraction, value.fraction.length);
		suffix = Math.max(suffix, value.suffix.length);
	}
	const suffixWidth = `${suffix}ch`;
	function format(value) {
		if (!value) return '';
		if (value === '—') return el('span', { className: 'numeric', style: `--suffix:${suffixWidth}` }, value);
		const part = parts.get(value);
		return el('span', { className: 'decimal', style: `--fraction:${fraction}ch;--suffix:${suffixWidth}` }, [
			el('span', { className: 'whole' }, part.whole),
			el('span', { className: 'fraction' }, part.fraction),
			el('span', { className: 'suffix' }, part.suffix),
		]);
	}
	return { format, suffixWidth };
}

const batch = 100;
const rowSelector = '.journal tbody, .register tbody tr';
const pending = new WeakMap();

function fill_row(row) {
	const fill = pending.get(row);
	if (!fill) return;
	pending.delete(row);
	fill();
}

function fill_rows(rows) {
	if (!rows.length) return;
	// New cells can change column widths and wrap text in already visible rows.
	const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
	const anchor = atEnd ? document.body
		: document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2)?.closest(rowSelector);
	const edge = atEnd ? 'bottom' : 'top';
	const y = anchor?.getBoundingClientRect()[edge];
	for (const row of rows) fill_row(row);
	if (!anchor || !window.scrollY) return;
	// Even a zero-distance scroll interrupts smooth scrolling.
	const delta = Math.round(anchor.getBoundingClientRect()[edge] - y);
	if (delta) window.scrollBy(0, delta);
}

function fill_visible(entries) {
	const visible = entries.filter(entry => entry.isIntersecting && entry.target.isConnected);
	fill_rows(visible.map(entry => entry.target));
}

// Keep a target for every journal link and Gush selection. Only build the
// cells near the viewport, once, even if the table is sorted again.
function table_rows(items, create, fill) {
	const rows = new Map();
	let observer;
	for (const item of items) {
		const row = create(item);
		rows.set(item, row);
		if (rows.size <= batch) fill(row, item);
		else {
			observer ??= new IntersectionObserver(fill_visible, { rootMargin: '1000px 0px' });
			pending.set(row, () => {
				observer.unobserve(row);
				fill(row, item);
			});
			observer.observe(row);
		}
	}
	return rows;
}

function scroll_to_row(row, block) {
	if (!row) return;
	// A jump can skip thousands of rows. Lay out its surroundings first.
	let before = row, after = row.nextElementSibling;
	for (let i = 0; i < batch && (before || after); i++) {
		fill_row(before);
		fill_row(after);
		before = before?.previousElementSibling;
		after = after?.nextElementSibling;
	}
	row.scrollIntoView({ block });
}

function fill_table() {
	fill_rows(document.querySelectorAll(rowSelector));
}

function table_head(columns, sort) {
	let selected;
	let direction = 1;
	const cells = columns.map(column => {
		const cell = el('th', { scope: 'col', className: column.numeric ? 'numeric' : '' });
		if (column.numeric) cell.style.setProperty('--suffix', column.numeric.suffixWidth);
		if (!column.compare) {
			cell.textContent = column.label;
			return cell;
		}
		cell.setAttribute('aria-sort', 'none');
		const button = el('button', { type: 'button', className: 'sort', title: 'Sort by ' + column.label }, column.label);
		button.addEventListener('click', () => {
			direction = selected === column ? -direction : 1;
			selected = column;
			for (const other of cells) if (other.hasAttribute('aria-sort')) other.setAttribute('aria-sort', 'none');
			cell.setAttribute('aria-sort', direction === 1 ? 'ascending' : 'descending');
			sort((left, right) => direction * column.compare(left, right));
		});
		cell.append(button);
		return cell;
	});
	return el('thead', {}, el('tr', {}, cells));
}

export {
	el, route_link, account_link, reference_link, empty, date_text, combobox,
	compare_amounts, decimal_parts, decimal_column, table_head, table_rows, scroll_to_row, fill_table,
};
