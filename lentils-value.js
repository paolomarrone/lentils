import Big from './big.mjs';
import { addAmount, accumulateAmounts, includesAccount } from './lentils.js';
import { convert, create_prices, set_price } from './lentils-prices.js';

function add_position(inventory, { commodity: unit, amount, cost, weights }) {
	const position = inventory[unit] ??= { quantity: new Big(0), basis: Object.create(null) };
	position.quantity = position.quantity.plus(amount);
	// A price observes an exchange rate. Only a lot has a cost basis.
	if (cost) accumulateAmounts(position.basis, weights);
	else addAmount(position.basis, unit, amount);
}

function value_weights(weights, quote, prices) {
	let total = new Big(0);
	const residual = [];
	for (const [unit, amount] of Object.entries(weights)) {
		if (amount.eq(0)) continue;
		const converted = convert(prices, amount, unit, quote);
		if (converted === undefined) residual.push({ amount, commodity: unit });
		else total = total.plus(converted);
	}
	return { total, missing: residual.length > 0, residual };
}

function value_inventory(inventory, quote, prices, mode) {
	let total = new Big(0);
	const missing = [], at_cost = [];
	const unconverted = Object.create(null);
	for (const [unit, { quantity, basis }] of Object.entries(inventory)) {
		if (mode === 'units') {
			if (unit === quote) total = quantity;
			continue;
		}
		if (mode === 'market') {
			const market = convert(prices, quantity, unit, quote);
			if (market !== undefined) {
				total = total.plus(market);
				continue;
			}
			if (!quantity.eq(basis[unit] ?? 0)) at_cost.push(unit);
		}
		const cost = value_weights(basis, quote, prices);
		total = total.plus(cost.total);
		if (cost.missing) {
			missing.push(unit);
			for (const { commodity, amount } of cost.residual) addAmount(unconverted, commodity, amount);
		}
	}
	const residual = Object.entries(unconverted)
		.filter(([, amount]) => !amount.eq(0))
		.map(([unit, amount]) => amount.toFixed() + ' ' + unit);
	return { total, missing, at_cost, residual };
}

function entry_value(entry, quote, prices, mode) {
	if (mode === 'cost' && entry.cost) return value_weights(entry.weights, quote, prices);
	if (entry.commodity === quote) return { total: entry.amount, missing: false };
	const valuation = entry.price ?? (entry.cost?.commodity ? entry.cost : undefined);
	if (valuation) {
		const total = entry.amount.lt(0) ? valuation.total_amount.times(-1) : valuation.total_amount;
		const result = value_weights({ [valuation.commodity]: total }, quote, prices);
		if (!result.missing) return result;
	}
	const market = convert(prices, entry.amount, entry.commodity, quote);
	if (market !== undefined) return { total: market, missing: false };
	const cost = value_weights(entry.weights, quote, prices);
	if (entry.price) cost.missing = true;
	return cost;
}

function observe_prices(prices, statement) {
	if (statement.type === 'price') {
		set_price(prices, statement.base, statement.quote, statement.amount);
	} else if (statement.type === 'record') {
		for (const entry of statement.entries) {
			if (entry.price) set_price(prices, entry.commodity, entry.price.commodity,
				entry.price.total_amount, entry.amount.abs());
		}
	}
}

function valuation_register(ledger, accountId, quote, from, to, mode = 'market') {
	if (!ledger.accounts) throw new Error('valuation requires an evaluated ledger');
	if (!ledger.accounts.some(account => account.id === accountId)) {
		throw new Error(`Unknown account: ${accountId}`);
	}
	const inventory = Object.create(null);
	const prices = create_prices();
	const rows = [];
	const unavailable = new Set();
	let opening, last;
	let incoming = new Big(0);
	let outgoing = new Big(0);

	function current() {
		const result = value_inventory(inventory, quote, prices, mode);
		for (const commodity of result.missing) unavailable.add(commodity);
		return result;
	}

	for (const statement of ledger.statements) {
		if (to && statement.date >= to) break;
		if (statement.type !== 'record' && statement.type !== 'price') continue;
		const active = !from || statement.date >= from;
		if (active && !last) {
			last = current();
			opening = last;
		}
		let flow = new Big(0);
		let relevant = false;

		observe_prices(prices, statement);
		if (statement.type === 'record') {
			for (const entry of statement.entries) {
				if (!includesAccount(accountId, entry.account)) continue;
				if (mode === 'units' && entry.commodity !== quote) continue;
				relevant = true;
				if (!entry.weights) throw new Error('evaluated ledger is missing posting weights');
				if (active) {
					const converted = entry_value(entry, quote, prices, mode);
					flow = flow.plus(converted.total);
					if (converted.missing) unavailable.add(entry.commodity);
				}
				add_position(inventory, entry);
			}
			if (!relevant && !statement.entries.some(entry => entry.price)) continue;
		}

		if (!active) continue;
		const before = last.total;
		last = current();
		const after = last.total;
		if (flow.gt(0)) incoming = incoming.plus(flow);
		if (flow.lt(0)) outgoing = outgoing.minus(flow);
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
	const closing = last.total;
	opening ??= last;
	const market = closing.minus(opening.total).minus(incoming).plus(outgoing);
	return {
		opening: opening.total, incoming, outgoing, market, closing, rows,
		opening_residual: opening.residual, opening_at_cost: opening.at_cost, residual: last.residual,
		missing: last.missing, at_cost: last.at_cost, unavailable: [...unavailable],
	};
}

export { add_position, entry_value, observe_prices, value_inventory, valuation_register };
