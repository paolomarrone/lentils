import Big from './big.mjs';
import { convert, create_prices, set_price } from './lentils-prices.js';

function add(target, commodity, amount) {
	target[commodity] = (target[commodity] ?? new Big(0)).plus(amount);
}

function add_basis(basis, commodity, weights) {
	const current = basis[commodity] ??= Object.create(null);
	for (const [weightCommodity, amount] of Object.entries(weights)) {
		add(current, weightCommodity, amount);
	}
}

function value_weights(weights, quote, prices) {
	let total = new Big(0);
	let missing = !weights;
	let valued = false;
	for (const [commodity, amount] of Object.entries(weights ?? {})) {
		if (amount.eq(0)) continue;
		const converted = convert(prices, amount, commodity, quote);
		if (converted === undefined) missing = true;
		else {
			total = total.plus(converted);
			valued = true;
		}
	}
	return { total, missing, valued };
}

function value(holdings, basis, quote, prices) {
	let total = new Big(0);
	const missing = [];
	const at_cost = [];
	for (const [commodity, amount] of Object.entries(holdings)) {
		if (amount.eq(0)) continue;
		const market = convert(prices, amount, commodity, quote);
		if (market) {
			total = total.plus(market);
			continue;
		}
		const cost = value_weights(basis[commodity], quote, prices);
		total = total.plus(cost.total);
		if (cost.valued || !cost.missing) at_cost.push(commodity);
		if (cost.missing) missing.push(commodity);
	}
	return { total, missing, at_cost };
}

function entry_value(entry, weights, quote, prices) {
	if (entry.commodity === quote) return { total: entry.amount, missing: false };
	const valuation = entry.price ?? (entry.cost?.commodity ? entry.cost : undefined);
	if (valuation) {
		const total = entry.amount.lt(0) ? valuation.total_amount.times(-1) : valuation.total_amount;
		const result = value_weights({ [valuation.commodity]: total }, quote, prices);
		if (!result.missing) return result;
	}
	const market = convert(prices, entry.amount, entry.commodity, quote);
	if (market !== undefined) return { total: market, missing: false };
	const cost = value_weights(weights, quote, prices);
	if (entry.price) cost.missing = true;
	return cost;
}

function observe_entry(prices, entry) {
	if (entry.price) {
		set_price(prices, entry.commodity, entry.price.commodity,
			entry.price.total_amount, entry.amount.abs());
	}
}

function valuation_register(ledger, accountId, quote, from, to) {
	if (!ledger.weights) throw new Error('valuation requires an evaluated ledger');
	if (!ledger.accounts.some(account => account.id === accountId)) {
		throw new Error(`Unknown account: ${accountId}`);
	}
	const holdings = Object.create(null);
	const basis = Object.create(null);
	const prices = create_prices();
	const rows = [];
	const unavailable = new Set();
	let opening, last;
	let incoming = new Big(0);
	let outgoing = new Big(0);
	let market = new Big(0);

	function current() {
		const result = value(holdings, basis, quote, prices);
		for (const commodity of result.missing) unavailable.add(commodity);
		return result;
	}

	for (const statement of ledger.statements) {
		if (to && statement.date >= to) break;
		if (statement.type !== 'record' && statement.type !== 'price') continue;
		const active = !from || statement.date >= from;
		if (active && !last) {
			last = current();
			opening = last.total;
		}
		let flow = new Big(0);
		let relevant = false;

		if (statement.type === 'price') {
			set_price(prices, statement.base, statement.quote, statement.amount);
		} else {
			statement.entries.forEach(entry => observe_entry(prices, entry));
			for (const entry of statement.entries) {
				if (entry.account !== accountId && !entry.account.startsWith(`${accountId}:`)) continue;
				relevant = true;
				const weights = ledger.weights.get(entry);
				if (!weights) throw new Error('evaluated ledger is missing posting weights');
				if (active) {
					const converted = entry_value(entry, weights, quote, prices);
					flow = flow.plus(converted.total);
					if (converted.missing) unavailable.add(entry.commodity);
				}
				add(holdings, entry.commodity, entry.amount);
				add_basis(basis, entry.commodity, weights);
			}
			if (!relevant && !statement.entries.some(entry => entry.price)) continue;
		}

		if (!active) continue;
		const before = last.total;
		last = current();
		const after = last.total;
		const priceChange = after.minus(before).minus(flow);
		if (!flow.eq(0)) {
			if (flow.gt(0)) incoming = incoming.plus(flow);
			else outgoing = outgoing.minus(flow);
		}
		market = market.plus(priceChange);
		if (relevant || !after.eq(before)) {
			rows.push({
				type: statement.type,
				source: statement.source,
				line: statement.line,
				date: statement.date,
				info: statement.type === 'record' ? statement.info : `${statement.base} price`,
				flow,
				before,
				after,
			});
		}
	}

	last ??= current();
	return {
		opening: opening ?? last.total, incoming, outgoing, market, closing: last.total, rows,
		missing: last.missing, at_cost: last.at_cost, unavailable: [...unavailable],
	};
}

export { valuation_register };
