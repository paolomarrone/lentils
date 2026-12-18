import test from 'node:test';
import assert from 'node:assert/strict';

import Big from '../big.mjs';
import { convert, create_prices, set_price } from '../lentils-prices.js';

test('prices convert directly, inversely, and across commodities', () => {
	const prices = create_prices();
	set_price(prices, 'GBP', 'EUR', new Big('1.2'));
	set_price(prices, 'EUR', 'USD', new Big('1.1'));
	assert.equal(convert(prices, new Big(10), 'GBP', 'EUR').toString(), '12');
	assert.equal(convert(prices, new Big(12), 'EUR', 'GBP').toString(), '10');
	assert.equal(convert(prices, new Big(10), 'GBP', 'USD').toString(), '13.2');
	assert.equal(convert(prices, new Big(10), 'GBP', 'GBP').toString(), '10');
	assert.equal(convert(prices, new Big(10), 'GBP', 'CHF'), undefined);
});

test('a direct price takes precedence over an indirect conversion', () => {
	const prices = create_prices();
	set_price(prices, 'GBP', 'EUR', new Big('1.2'));
	set_price(prices, 'EUR', 'USD', new Big('1.1'));
	set_price(prices, 'GBP', 'USD', new Big('1.5'));
	assert.equal(convert(prices, new Big(1), 'GBP', 'USD').toString(), '1.5');
	set_price(prices, 'USD', 'GBP', new Big('0.8'));
	assert.equal(convert(prices, new Big(1), 'GBP', 'USD').toString(), '1.25');
});

test('prices retain exact total-to-units ratios', () => {
	const prices = create_prices();
	set_price(prices, 'ABC', 'EUR', new Big(100), new Big(3));
	assert.equal(convert(prices, new Big(3), 'ABC', 'EUR').toString(), '100');
	assert.equal(convert(prices, new Big(100), 'EUR', 'ABC').toString(), '3');
});

test('inverse quotes keep terminating decimals and round recurring ones', () => {
	const prices = create_prices();
	const units = new Big(2).pow(40);
	set_price(prices, 'ABC', 'EUR', units);
	for (const amount of [1, -1]) {
		const result = convert(prices, new Big(amount), 'EUR', 'ABC');
		assert.ok(result.times(units).eq(amount));
	}
	set_price(prices, 'ABC', 'EUR', new Big('123456789'));
	assert.ok(convert(prices, new Big(1), 'EUR', 'ABC').eq('0.0000000081000000737100006708'));
});

test('a direct unit price preserves all decimal places in the product', () => {
	const prices = create_prices();
	set_price(prices, 'ABC', 'EUR', new Big('1e-12'));
	assert.ok(convert(prices, new Big('1e-12'), 'ABC', 'EUR').eq('1e-24'));
});

test('a small fraction of a quoted total retains its value in both directions', () => {
	const prices = create_prices();
	set_price(prices, 'ABC', 'EUR', new Big('1e-20'), new Big(10));
	for (const amount of [1, -1, 9]) {
		const value = convert(prices, new Big(amount), 'ABC', 'EUR');
		assert.ok(value.eq(new Big('1e-21').times(amount)));
		assert.ok(convert(prices, value, 'EUR', 'ABC').eq(amount));
	}
});

test('price maps handle commodity names that are object properties', () => {
	const prices = create_prices();
	set_price(prices, '__proto__', 'constructor', new Big(2));
	assert.equal(convert(prices, new Big(3), '__proto__', 'constructor').toString(), '6');
});

test('prices must be positive', () => {
	for (const amount of ['0', '-1']) {
		assert.throws(() => set_price(create_prices(), 'ABC', 'EUR', new Big(amount)), /positive/);
	}
	const prices = create_prices();
	set_price(prices, 'ABC', 'ABC', new Big(2));
	assert.equal(convert(prices, new Big(1), 'ABC', 'ABC').toString(), '1');
});
