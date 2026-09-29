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
	if (!weights) return;
	let total = new Big(0);
	for (const [commodity, amount] of Object.entries(weights)) {
		if (amount.eq(0)) continue;
		const converted = convert(prices, amount, commodity, quote);
		if (!converted) return;
		total = total.plus(converted);
	}
	return total;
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
		if (cost !== undefined) {
			total = total.plus(cost);
			at_cost.push(commodity);
		} else {
			missing.push(commodity);
		}
	}
	return { total, missing, at_cost };
}

function entry_value(entry, weights, quote, prices) {
	if (entry.commodity === quote) return entry.amount;
	const valuation = entry.price ?? (entry.cost?.commodity ? entry.cost : undefined);
	if (valuation) {
		const total = entry.amount.lt(0) ? valuation.total_amount.times(-1) : valuation.total_amount;
		return convert(prices, total, valuation.commodity, quote);
	}
	return convert(prices, entry.amount, entry.commodity, quote)
		?? value_weights(weights, quote, prices);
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
	let opening;
	let incoming = new Big(0);
	let outgoing = new Big(0);
	let market = new Big(0);

	function current(track = false) {
		const result = value(holdings, basis, quote, prices);
		if (track) result.missing.forEach(commodity => unavailable.add(commodity));
		return result.total;
	}

	function in_range(statement) {
		return (!from || statement.date >= from) && (!to || statement.date < to);
	}

	for (const statement of ledger.statements) {
		if (to && statement.date >= to) break;
		const active = !from || statement.date >= from;
		if (active && opening === undefined && from) opening = current(true);
		const before = current(active);
		let flow = new Big(0);
		let relevant = false;

		if (statement.type === 'price') {
			set_price(prices, statement.base, statement.quote, statement.amount);
		} else if (statement.type === 'record') {
			statement.entries.forEach(entry => observe_entry(prices, entry));
			for (const entry of statement.entries) {
				if (entry.account === accountId || entry.account.startsWith(`${accountId}:`)) {
					relevant = true;
					const weights = ledger.weights.get(entry);
					if (!weights) throw new Error('evaluated ledger is missing posting weights');
					const converted = entry_value(entry, weights, quote, prices);
					if (converted) flow = flow.plus(converted);
					else if (active) unavailable.add(entry.commodity);
					add(holdings, entry.commodity, entry.amount);
					add_basis(basis, entry.commodity, weights);
				}
			}
		} else {
			continue;
		}

		const after = current(active);
		if (!in_range(statement)) continue;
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

	if (opening === undefined) opening = from ? current() : new Big(0);
	const final = value(holdings, basis, quote, prices);
	return {
		opening, incoming, outgoing, market, closing: final.total, rows,
		missing: final.missing, at_cost: final.at_cost, unavailable: [...unavailable],
	};
}

export { valuation_register };
