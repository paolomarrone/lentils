import Big from '../../big.mjs';
import { el } from './components.js';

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

export { compare_amounts, decimal_parts, decimal_column, table_head, table_rows, scroll_to_row, fill_table };
