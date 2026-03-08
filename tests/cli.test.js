import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { format } from 'node:util';

import { run } from '../lentils-cli.js';

test('balance command prints statements and accounts for a simple ledger', () => {
	const tempDir = mkdtempSync(join(tmpdir(), 'lentils-cli-'));
	const ledgerPath = join(tempDir, 'smoke.lentils');
	const output = [];

	writeFileSync(ledgerPath, `
option "booking_method" "FIFO"
2000-01-01 open Assets:Cash
2000-01-01 open Assets:Etfs

2001-01-01 "buy"
	Assets:Etfs 1 DEMOFUND @ 10 EUR
	Assets:Cash -10 EUR
	`.trim());

	try {
		const exit_code = run(['balance', ledgerPath], {
			log: (...args) => {
				output.push(format(...args));
			},
		});
		const printed = output.join('\n');

		assert.equal(exit_code, 0);
		assert.match(printed, /^OPTION "booking_method" "FIFO"$/m);
		assert.match(printed, /^Statements:/m);
		assert.match(printed, /^2000-01-01 OPEN Assets:Etfs$/m);
		assert.match(printed, /^2001-01-01 "buy"$/m);
		assert.match(printed, /1 DEMOFUND @ 10 EUR/);
		assert.match(printed, /^Accounts:/m);
		assert.match(printed, /Assets\s+-10 EUR \| 1 DEMOFUND @ 10 EUR \(2001-01-01\)/);
		assert.match(printed, /Assets:Etfs\s+1 DEMOFUND @ 10 EUR \(2001-01-01\)/);
	} finally {
		rmSync(tempDir, { recursive: true, force: true });
	}
});
