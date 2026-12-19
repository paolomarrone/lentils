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

export { compare_amounts, decimal_parts, decimal_column, table_head };
