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
	if (base === quote) return { numerator: new Big(1), denominator: new Big(1) };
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

function convert(prices, amount, base, quote) {
	const current = ratio(prices, base, quote);
	return current && amount.times(current.numerator).div(current.denominator);
}

export { convert, create_prices, set_price };
