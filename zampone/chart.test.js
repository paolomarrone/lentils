import test from 'node:test';
import assert from 'node:assert/strict';

import { periods, period_label } from './web/gush.js';
import { date_text } from './web/components.js';
import { record_id } from './web/router.js';

test('Gush keeps the records behind each bar separate even at the same instant', () => {
	const date = '2040-01-01T10:00:00.000Z';
	const rows = [
		{ date, source: 'a', line: 5, flow: '4', after: '4' },
		{ date, source: 'b', line: 5, flow: '-1', after: '3' },
		{ date, source: 'a', line: 8, flow: '0', after: '3' },
		{ date, source: 'b', line: 8, flow: '3', after: '6' },
	];
	const { buckets } = periods(rows, Date.parse('2040-01-01'), Date.parse('2040-01-02'));
	assert.equal(new Set(rows.map(record_id)).size, rows.length);
	assert.deepEqual(buckets[0].records.incoming, [record_id(rows[0]), record_id(rows[3])]);
	assert.deepEqual(buckets[0].records.outgoing, [record_id(rows[1])]);
});

test('daily flows keep exact decimals, sign and the last balance of each UTC day', () => {
	const { unit, buckets } = periods([
		{ date: '2040-01-01T08:15:12.000Z', flow: '0.00000001', after: '0.00000001' },
		{ date: '2040-01-01T08:15:55.000Z', flow: '0.00000002', after: '0.00000003' },
		{ date: '2040-01-01T23:59:59.000Z', flow: '-0.00000001', after: '0.00000002' },
		{ date: '2040-01-02T00:00:00.000Z', flow: '0', after: '0.00000004' },
	], Date.parse('2040-01-01'), Date.parse('2040-01-03'));
	assert.equal(unit, 'day');
	assert.equal(buckets.length, 2);
	assert.equal(period_label(buckets[0]), '2040-01-01');
	assert.equal(buckets[0].incoming.toFixed(), '0.00000003');
	assert.equal(buckets[0].outgoing.toFixed(), '0.00000001');
	assert.equal(buckets[0].balance, '0.00000002');
	assert.equal(buckets[1].balance, '0.00000004');
	assert.equal(date_text('2040-01-01T08:15:12.000Z'), '2040-01-01 08:15:12');
});

test('weeks start on Monday and Gush clips partial weeks and months to the visible range', () => {
	const rows = ['2024-02-25', '2024-02-26', '2024-02-29', '2024-03-01', '2024-06-01'].map(date =>
		({ date: date + 'T12:00:00.000Z', flow: '1', after: '1' }));
	const start = Date.parse('2024-02-25');
	const end = Date.parse('2024-06-02');
	const weekly = periods(rows, start, end);
	assert.equal(weekly.unit, 'week');
	assert.equal(weekly.buckets[0].start, start);
	assert.equal(weekly.buckets[1].start, Date.parse('2024-02-26'));
	assert.equal(weekly.buckets.at(-1).end, end);
	const monthly = periods(rows, start, Date.parse('2027-01-01'));
	assert.equal(monthly.unit, 'month');
	assert.equal(monthly.buckets[0].start, start);
	assert.equal(monthly.buckets[0].end, Date.parse('2024-03-01'));
	assert.equal(period_label(monthly.buckets[0]), '2024-02-25 – 2024-02-29');
	assert.equal(monthly.buckets[0].incoming.toFixed(), '3');
});

test('zoom counts only movements inside the visible window and retains price changes', () => {
	const rows = [
		{ date: '2040-01-01T04:00:00.000Z', flow: '4', after: '4' },
		{ date: '2040-01-01T06:00:00.000Z', flow: '1', after: '5' },
		{ date: '2040-01-01T07:00:00.000Z', flow: '0', after: '7' },
		{ date: '2040-01-01T08:00:00.000Z', flow: '-2', after: '5' },
	].map((row, i) => ({ ...row, source: 'entries', line: i + 1 }));
	const { buckets } = periods(rows, Date.parse(rows[1].date), Date.parse(rows[3].date));
	assert.equal(buckets.length, 1);
	assert.equal(period_label(buckets[0]), '2040-01-01 06:00:00 – 2040-01-01 08:00:00 UTC');
	assert.equal(buckets[0].count, 1);
	assert.deepEqual(buckets[0].records, { incoming: [record_id(rows[1])], outgoing: [] });
	assert.equal(buckets[0].incoming.toFixed(), '1');
	assert.equal(buckets[0].outgoing.toFixed(), '0');
	assert.equal(buckets[0].balance, '7');
});
