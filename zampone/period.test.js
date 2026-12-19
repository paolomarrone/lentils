import test from 'node:test';
import assert from 'node:assert/strict';

import { calendar_period, comparison_periods, period_choices } from './web/period.js';

test('direct calendar selections reopen in the same mode, including leap years', () => {
	for (const [unit, from, to] of [
		['Month', '2040-02-01', '2040-02-29'],
		['Month', '2041-02-01', '2041-02-28'],
		['Quarter', '2040-10-01', '2040-12-31'],
		['Year', '2040-01-01', '2040-12-31'],
	]) {
		assert.deepEqual(calendar_period(from, unit), { from, to });
		assert.equal(period_choices({ from, to }).active, unit);
	}
	assert.equal(period_choices({ from: '2040-02-01', to: '2040-02-28' }).active, undefined);
});

test('calendar presets use the selected date, falling back to the ledger date', () => {
	const choices = period_choices({}, '2040-05-31');
	assert.deepEqual(choices, {
		Month: { from: '2040-05-01', to: '2040-05-31' },
		Quarter: { from: '2040-04-01', to: '2040-06-30' },
		Year: { from: '2040-01-01', to: '2040-12-31' },
	});
	assert.deepEqual(period_choices({ to: '2040-05-02' }, '2041-01-01'), choices);
	assert.deepEqual(period_choices({ from: '2040-05-01' }), choices);
});

test('adjacent periods follow calendar boundaries across leap days and year changes', () => {
	for (const [label, date, previous, next] of [
		['Month', '2040-01-15', '2039-12-01', '2040-02-29'],
		['Month', '2041-03-31', '2041-02-01', '2041-04-30'],
		['Quarter', '2040-12-31', '2040-07-01', '2041-03-31'],
		['Year', '2040-02-29', '2039-01-01', '2041-12-31'],
	]) {
		const range = period_choices({ to: date })[label];
		const { Previous, Next } = period_choices(range);
		assert.equal(Previous.from, previous);
		assert.equal(Next.to, next);
		assert.deepEqual(period_choices(Previous).Next, range);
		assert.deepEqual(period_choices(Next).Previous, range);
	}
});

test('custom periods step by whole days including both endpoints', () => {
	const { Previous, Next } = period_choices({ from: '2040-02-28', to: '2040-03-01' });
	assert.deepEqual(Previous, { from: '2040-02-25', to: '2040-02-27' });
	assert.deepEqual(Next, { from: '2040-03-02', to: '2040-03-04' });
	assert.deepEqual(period_choices({ from: '2040-12-31', to: '2040-12-31' }).Next,
		{ from: '2041-01-01', to: '2041-01-01' });
});

test('a custom range keeps its length when a step lands on an entire month', () => {
	const january = { from: '2041-01-04', to: '2041-01-31' };
	const february = period_choices(january).Next;
	const manual = period_choices(february, undefined, true);
	assert.equal(manual.active, undefined);
	assert.deepEqual(manual.Previous, january);
	assert.deepEqual(manual.Next, { from: '2041-03-01', to: '2041-03-28' });
	assert.equal(period_choices(february).Next.to, '2041-03-31');
});

test('unavailable or invalid dates never offer invalid period links', () => {
	assert.deepEqual(period_choices({}), {});
	assert.deepEqual(period_choices({ from: '2040-02-30' }), {});
	assert.equal(period_choices({ from: '2040-04-02', to: '2040-04-01' }).Next, undefined);
	assert.equal(period_choices({ from: '0001-01-01', to: '0001-12-31' }).Previous, undefined);
	assert.equal(period_choices({ from: '9999-12-01', to: '9999-12-31' }).Next, undefined);
});

test('comparisons end at the selected date and step by calendar or exact day ranges', () => {
	assert.deepEqual(comparison_periods({}, '2040-03-12'), [
		{ from: '2039-12-01', to: '2039-12-31' },
		{ from: '2040-01-01', to: '2040-01-31' },
		{ from: '2040-02-01', to: '2040-02-29' },
		{ from: '2040-03-01', to: '2040-03-12' },
	]);
	for (const unit of ['Month', 'Quarter', 'Year']) {
		const selected = calendar_period('2040-01-01', unit);
		const periods = comparison_periods(selected);
		assert.deepEqual(periods[0], calendar_period('2040-01-01', unit, -3));
		assert.deepEqual(periods[3], selected);
	}
	const custom = comparison_periods({ from: '2041-03-01', to: '2041-03-28' });
	assert.deepEqual(custom[1], { from: '2041-01-04', to: '2041-01-31' });
	assert.equal(comparison_periods({ to: '0001-01-30' }).length, 1);
	assert.deepEqual(comparison_periods({}), []);
});
