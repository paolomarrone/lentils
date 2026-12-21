import test from 'node:test';
import assert from 'node:assert/strict';

import { compare_amounts, decimal_parts, decimal_column, scroll_to_row, table_rows } from './web/components.js';

test('a jump after sorting fills the destination and its neighbours only once', t => {
	const watched = new Set();
	globalThis.IntersectionObserver = class {
		observe(row) { watched.add(row); }
		unobserve(row) { watched.delete(row); }
	};
	t.after(() => { delete globalThis.IntersectionObserver; });

	const items = Array.from({ length: 1000 }, (_, i) => i);
	const rows = table_rows(items, () => ({ cells: [] }), (row, item) => row.cells.push(item));
	const target = rows.get(900);
	target.previousElementSibling = rows.get(720);
	target.nextElementSibling = rows.get(450);
	target.scrollIntoView = t.mock.fn(() => assert.deepEqual(target.cells, [900]));
	assert.deepEqual(rows.get(99).cells, [99]);
	assert.deepEqual(rows.get(100).cells, []);
	assert.ok(watched.has(target));
	scroll_to_row(target, 'nearest');
	scroll_to_row(target, 'nearest');
	assert.equal(target.scrollIntoView.mock.callCount(), 2);
	assert.ok(!watched.has(target));
	assert.deepEqual(rows.get(720).cells, [720]);
	assert.deepEqual(rows.get(450).cells, [450]);
	assert.deepEqual(rows.get(899).cells, []);
});

test('amount sorting compares exact decimals, not floats or formatted strings', () => {
	const values = ['10', '-3.5', '2', '9007199254740993', '9007199254740992', '-0.000000000000000001', '0'];
	const rows = values.map(amount => ({ amount, commodity: 'EUR' }));
	assert.deepEqual(rows.toSorted(compare_amounts).map(row => row.amount), [
		'-3.5', '-0.000000000000000001', '0', '2', '10', '9007199254740992', '9007199254740993',
	]);
	assert.deepEqual(rows.map(row => row.amount), values);
	assert.equal(compare_amounts({ amount: '1e-8', commodity: 'EUR' }, { amount: '0.00000001', commodity: 'EUR' }), 0);
});

test('numeric sorting keeps commodities distinct and equal amounts stable', () => {
	const rows = [
		{ id: 1, amount: '-1000', commodity: 'USD' },
		{ id: 2, amount: '2', commodity: 'EUR' },
		{ id: 3, amount: '2.0', commodity: 'EUR' },
		{ id: 4, amount: '1', commodity: 'EUR' },
	];
	assert.deepEqual(rows.toSorted(compare_amounts).map(row => row.id), [4, 2, 3, 1]);
	assert.deepEqual(rows.toSorted((a, b) => -compare_amounts(a, b)).map(row => row.id), [1, 2, 3, 4]);
});

test('decimal alignment separates whole, fraction and suffix without rounding', () => {
	assert.deepEqual(decimal_parts('-1200 EUR'), { whole: '-1200', fraction: '', suffix: ' EUR' });
	assert.deepEqual(decimal_parts('-1.25 USD'), { whole: '-1', fraction: '.25', suffix: ' USD' });
	assert.deepEqual(decimal_parts('12345678901234567890.000000000000000001 FUND {12.30 EUR} @ 13 EUR'), {
		whole: '12345678901234567890', fraction: '.000000000000000001', suffix: ' FUND {12.30 EUR} @ 13 EUR',
	});
	assert.deepEqual(decimal_parts('1e-8 BTC'), { whole: '0', fraction: '.00000001', suffix: ' BTC' });
	assert.deepEqual(decimal_parts('-1e+21 EUR'), { whole: '-1000000000000000000000', fraction: '', suffix: ' EUR' });
	assert.deepEqual(decimal_parts('0'), { whole: '0', fraction: '', suffix: '' });
	assert.equal(decimal_column([]).format(''), '');
});

test('numeric headings reserve the widest unit and annotation, excluding fractional digits', () => {
	const column = decimal_column(['-1.00000000001 USD', '5 FUND {12 EUR}', '10 GBP']);
	assert.equal(column.suffixWidth, '14ch');
	assert.equal(decimal_column(['0.123', '1']).suffixWidth, '0ch');
});
