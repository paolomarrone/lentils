import assert from 'node:assert/strict';

import { parse, balance } from '../lentils.js';

function parseLedger(input) {
	return parse(input.trim());
}

function parseAndBalanceLedger(input) {
	const parsed = parseLedger(input);
	balance(parsed.statements);
	return parsed;
}

function assertMessage(fn, pattern) {
	assert.throws(fn, error => {
		assert.match(error.message, pattern);
		return true;
	});
}

export { parseLedger, parseAndBalanceLedger, assertMessage };
