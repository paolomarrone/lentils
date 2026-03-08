import assert from 'node:assert/strict';

import { parse, balance, recomputeRollups } from '../lentils.js';

function parseLedger(input) {
	const parsed = parse(input.trim());
	recomputeRollups(parsed.accounts);
	return parsed;
}

function parseAndBalanceLedger(input) {
	const parsed = parseLedger(input);
	balance(parsed);
	recomputeRollups(parsed.accounts);
	return parsed;
}

function accountById(accounts, id) {
	const account = accounts.find(account => account.id == id);
	assert.ok(account, `missing account: ${id}`);
	return account;
}

function assertMessage(fn, pattern) {
	assert.throws(fn, error => {
		assert.match(error.message, pattern);
		return true;
	});
}

export { parseLedger, parseAndBalanceLedger, accountById, assertMessage };
