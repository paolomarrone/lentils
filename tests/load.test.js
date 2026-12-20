import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

import { load } from '../lentils-load.js';
import { evaluate } from '../lentils.js';

function fixture(files, run) {
	const directory = mkdtempSync(join(tmpdir(), 'lentils-load-'));
	try {
		for (const [name, contents] of Object.entries(files)) {
			const path = join(directory, name);
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(path, contents.trim());
		}
		run(directory);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

test('load expands nested relative includes once and preserves statement order and origin', () => {
	fixture({
		'main.lentils': `
			include "accounts.lentils"
			2001-01-01 "before"
				Assets 1 EUR
				Equity
			include "nested/middle.lentils"
			2001-01-01 "after"
				Assets 1 EUR
				Equity
			include "accounts.lentils" ; duplicate
		`,
		'accounts.lentils': `
			2000-01-01 open Assets
			2000-01-01 open Equity
		`,
		'nested/middle.lentils': `
			include "../other.lentils"
			2001-01-01 "middle"
				Assets 1 EUR
				Equity
		`,
		'other.lentils': `
			2001-01-01 "nested"
				Assets 1 EUR
				Equity
		`,
	}, directory => {
		const parsed = load(join(directory, 'main.lentils'));
		const records = parsed.statements.filter(statement => statement.type === 'record');
		assert.deepEqual(records.map(record => record.info), ['"before"', '"nested"', '"middle"', '"after"']);
		assert.deepEqual(records.map(record => record.source), [
			'main.lentils', 'other.lentils', 'nested/middle.lentils', 'main.lentils',
		]);
		assert.deepEqual(records.map(record => record.line), [2, 1, 2, 6]);
		assert.equal(evaluate(parsed).accounts.find(account => account.id === 'Assets').commodities.EUR.toString(), '4');
	});
});

test('balance checks at equal timestamps run where the include appears', () => {
	fixture({
		'main.lentils': `
			2000-01-01 open Cash
			2000-01-01 open Other
			2000-01-02 balance Cash 0 EUR
			include "deposit.lentils"
			2000-01-02 00:00 balance Cash 1 EUR
		`,
		'deposit.lentils': '2000-01-02 "deposit"\nCash 1 EUR\nOther',
	}, directory => {
		evaluate(load(join(directory, 'main.lentils')));
	});
});

test('load reports include cycles and parse errors with their source file', () => {
	assert.throws(() => load('file$&.lentils', { readFileSync: () => 'invalid syntax' }),
		/Parsing error at file\$&\.lentils:1:/);

	fixture({
		'a.lentils': 'include "b.lentils"',
		'b.lentils': 'include "a.lentils"',
	}, directory => {
		assert.throws(() => load(join(directory, 'a.lentils')), /Include cycle: a\.lentils -> b\.lentils -> a\.lentils/);
	});

	fixture({
		'main.lentils': 'include "nested/broken.lentils"',
		'nested/broken.lentils': `
			; first line
			not valid
		`,
	}, directory => {
		assert.throws(() => load(join(directory, 'main.lentils')), /Parsing error at nested\/broken\.lentils:2:/);
	});

	fixture({
		'main.lentils': `
			include "first.lentils"
			include "second.lentils"
		`,
		'first.lentils': 'option "booking_method" "AVG"',
		'second.lentils': 'option "booking_method" "FIFO"',
	}, directory => {
		assert.throws(() => load(join(directory, 'main.lentils')),
			/Parsing error at second\.lentils:1:.*duplicated option: booking_method/);
	});
});

test('evaluation errors identify the included file', () => {
	fixture({
		'main.lentils': `
			include "accounts.lentils"
			include "broken.lentils"
		`,
		'accounts.lentils': '2000-01-01 open Assets',
		'broken.lentils': `
			2001-01-01 "broken"
				Missing 1 EUR
				Assets
		`,
	}, directory => {
		assert.throws(() => evaluate(load(join(directory, 'main.lentils'))), /broken\.lentils:1: account not open: Missing/);
	});
});

test('load preserves included commodity metadata and its source location', () => {
	fixture({
		'main.lentils': 'include "commodities.lentils"\n2000-01-01 commodity EUR',
		'commodities.lentils': '; comment\n2000-01-01 commodity DEMOFUND\n  name: "Demo fund"\n  yahoo: "DEMO.DE"',
	}, directory => {
		const { statements } = evaluate(load(join(directory, 'main.lentils')));
		assert.equal(statements[0].source, 'commodities.lentils');
		assert.equal(statements[0].line, 2);
		assert.deepEqual({ ...statements[0].properties }, { name: 'Demo fund', yahoo: 'DEMO.DE' });
		assert.deepEqual(Object.keys(statements[1].properties), []);
	});
});

test('commodity errors in includes identify the declaration or property source line', () => {
	fixture({
		'main.lentils': 'include "commodities.lentils"',
		'commodities.lentils': '2000-01-01 commodity DEMOFUND\n  name: "First"\n  name: "Second"',
	}, directory => {
		assert.throws(() => load(join(directory, 'main.lentils')),
			/Parsing error at commodities\.lentils:3:.*duplicated property: name/);
	});
	fixture({
		'main.lentils': '2000-01-01 commodity DEMOFUND\ninclude "commodities.lentils"',
		'commodities.lentils': '; comment\n2000-01-02 commodity DEMOFUND',
	}, directory => {
		assert.throws(() => evaluate(load(join(directory, 'main.lentils'))),
			/commodities\.lentils:2: duplicated commodity: DEMOFUND/);
	});
});
