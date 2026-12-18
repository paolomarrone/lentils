import Big from './big.mjs';

function create_prices() {
	return Object.create(null);
}

function set_price(prices, base, quote, quoteAmount, baseAmount = new Big(1)) {
	if (quoteAmount.lte(0) || baseAmount.lte(0)) throw new Error('prices must be positive');
	if (base === quote) return;
	prices[base] ??= Object.create(null);
	prices[quote] ??= Object.create(null);
	prices[base][quote] = { numerator: quoteAmount, denominator: baseAmount };
	prices[quote][base] = { numerator: baseAmount, denominator: quoteAmount };
}

function ratio(prices, base, quote) {
	if (prices[base]?.[quote]) return prices[base][quote];
	const seen = new Set([base]);
	const queue = [[base, new Big(1), new Big(1)]];
	for (let index = 0; index < queue.length; index++) {
		const [current, numerator, denominator] = queue[index];
		for (const [next, edge] of Object.entries(prices[current] ?? {})) {
			if (seen.has(next)) continue;
			const result = {
				numerator: numerator.times(edge.numerator),
				denominator: denominator.times(edge.denominator),
			};
			if (next === quote) return result;
			seen.add(next);
			queue.push([next, result.numerator, result.denominator]);
		}
	}
}

function divide(product, units, places) {
	if (places <= Big.DP) return product.div(units);
	const Decimal = Big();
	Decimal.DP = places;
	return new Big(new Decimal(product).div(units));
}

function scale(value) {
	return value.c.length - value.e - 1;
}

function prorate(total, units, amount) {
	if (amount.eq(units)) return total;
	if (units.eq(1)) return total.times(amount);

	const product = total.times(amount);
	// For recurring decimals, preserve the total's scale and at least Big.DP significant digits.
	const roundingPlaces = Math.max(Big.DP, scale(total), Big.DP + units.e - product.e);

	// A terminating quotient may need more places. After shifting the decimal
	// points, only factors of 2 and 5 can remain in the reduced denominator.
	// Four places per divisor digit cover even a power of 2 (2^4 > 10).
	const exactBound = scale(product) - scale(units) + 4 * units.c.length;
	if (exactBound > roundingPlaces) {
		const candidate = divide(product, units, exactBound);
		if (candidate.times(units).eq(product)) return candidate;
	}
	return divide(product, units, roundingPlaces);
}

function convert(prices, amount, base, quote) {
	if (base === quote) return amount;
	const current = ratio(prices, base, quote);
	return current && prorate(current.numerator, current.denominator, amount);
}

export { convert, create_prices, set_price, prorate };
