import assert from 'node:assert/strict';

import { parse, evaluate } from '../lentils.js';

function parseLedger(input) {
	return parse(input.trim());
}

function evaluateLedger(input, options) {
	return evaluate(parseLedger(input), options);
}

const parseAndBalanceLedger = evaluateLedger;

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

export { parseLedger, evaluateLedger, parseAndBalanceLedger, accountById, assertMessage };
