import Big from '../big.mjs';
import { addAmount, includesAccount, parseDay } from '../lentils.js';
import { create_prices } from '../lentils-prices.js';
import { add_position, entry_value, observe_prices, value_inventory } from '../lentils-value.js';

// Prices and quantities advance together. Each cutoff is exclusive.
function valuations(ledger, cutoffs, { commodity, mode }) {
	const prices = create_prices();
	const byId = new Map(ledger.accounts.map(account => [account.id, account]));
	const inventories = new Map();
	let index = 0;
	return cutoffs.map(before => {
		const active = new Set();
		while (index < ledger.statements.length) {
			const statement = ledger.statements[index];
			if (before && statement.date >= before) break;
			index++;
			observe_prices(prices, statement);
			if (statement.type !== 'record') continue;
			for (const entry of statement.entries) {
				for (let account = byId.get(entry.account); account; account = account.parent) {
					const id = account.id;
					active.add(id);
					if (!inventories.has(id)) inventories.set(id, Object.create(null));
					add_position(inventories.get(id), entry);
				}
			}
		}
		const values = new Map();
		for (const [id, inventory] of inventories) {
			const result = value_inventory(inventory, commodity, prices, mode);
			values.set(id, {
				amount: result.total.toFixed(), residual: result.residual, at_cost: result.at_cost, active: active.has(id),
			});
		}
		return values;
	});
}

function difference(start, end) {
	if (start?.residual.length || end?.residual.length) return null;
	return new Big(end?.amount ?? 0).minus(start?.amount ?? 0).toFixed();
}

function compare_values(ledger, periods, settings) {
	if (!periods.length) return [];
	const dates = [parseDay(periods[0].from), ...periods.map(period => parseDay(period.to, true))];
	const snapshots = valuations(ledger, dates, settings);
	const rows = [];
	// Work upwards so offsetting price changes count as activity in the parent.
	for (const { id, parent, open } of ledger.accounts.toReversed()) {
		const notes = [];
		const values = periods.map((_, i) => {
			const start = snapshots[i].get(id);
			const end = snapshots[i + 1].get(id);
			if (!end) return null;
			const change = difference(start, end);
			if (!end.active && change === '0') return null;
			if (parent) snapshots[i + 1].get(parent.id).active = true;
			if (change === null) {
				notes[i] = 'Unconverted · ' + [...new Set([...(start?.residual ?? []), ...end.residual])].join(', ');
			} else if (start?.at_cost.length || end.at_cost.length) {
				notes[i] = 'At cost · ' + [...new Set([...(start?.at_cost ?? []), ...end.at_cost])].join(', ');
			}
			return change;
		});
		if (notes.length || values.some(value => value !== null)) {
			rows.push({ id, parent: parent?.id ?? null, open, totals: [{ unit: settings.commodity, values, notes }] });
		}
	}
	return rows.reverse();
}

// Replay even the prices outside the search results, but value each posting
// at its own transaction, before later prices can affect it.
function journal_totals(ledger, records, root, { commodity, mode }) {
	if (mode === 'units') return account_totals(ledger.accounts, records, [{}], root);
	const selected = new Set(records);
	const prices = create_prices();
	const converted = [];
	for (const statement of ledger.statements) {
		observe_prices(prices, statement);
		if (!selected.has(statement)) continue;
		const entries = [];
		for (const entry of statement.entries) {
			const value = entry_value(entry, commodity, prices, mode);
			// Keep the original posting if the price is missing and all we have is an estimate.
			if (value.missing && (value.total.eq(0) || !value.residual.length)) {
				entries.push({ ...entry, unconverted: true });
				continue;
			}
			entries.push({ account: entry.account, amount: value.total, commodity });
			// A single transfer can draw on lots bought in several currencies.
			for (const rest of value.residual ?? []) {
				entries.push({ account: entry.account, ...rest, unconverted: true });
			}
		}
		converted.push({ date: statement.date, entries });
	}
	return account_totals(ledger.accounts, converted, [{}], root);
}

// A missing value means no activity. A zero can be a transfer between two children.
function account_totals(accounts, records, periods, root) {
	const byId = new Map(accounts.map(account => [account.id, account]));
	const ranges = periods.map(({ from, to }) => ({
		start: from && parseDay(from), end: to && parseDay(to, true),
	}));
	const totals = new Map();
	for (const record of records) {
		const i = ranges.findIndex(({ start, end }) =>
			(!start || record.date >= start) && (!end || record.date < end));
		if (i < 0) continue;
		for (const entry of record.entries) {
			if (root && !includesAccount(root, entry.account)) continue;
			for (let account = byId.get(entry.account); account; account = account.parent) {
				if (!totals.has(account.id)) totals.set(account.id, new Map());
				const units = totals.get(account.id);
				const key = entry.unconverted ? 'Unconverted · ' + entry.commodity : entry.commodity;
				if (!units.has(key)) units.set(key, Array(periods.length).fill(null));
				const values = units.get(key);
				values[i] = entry.amount.plus(values[i] ?? 0);
				if (account.id === root) break;
			}
		}
	}
	return accounts.filter(account => totals.has(account.id)).map(account => ({
		id: account.id, open: account.open,
		parent: account.id === root ? null : account.parent?.id ?? null,
		totals: [...totals.get(account.id)].map(([unit, values]) => ({
			unit, values: values.map(amount => amount?.toFixed() ?? null),
		})),
	}));
}

function portfolio(snapshot, quote) {
	const prices = create_prices();
	for (const statement of snapshot.statements) observe_prices(prices, statement);

	// Only direct lots belong here. Rolled inventories include the same
	// purchases once for every ancestor.
	const positions = new Map();
	for (const account of snapshot.accounts) {
		for (const [unit, lots] of Object.entries(account.lots)) {
			if (!positions.has(unit)) positions.set(unit, {
				unit, quantity: new Big(0), costs: Object.create(null), accounts: [],
			});
			const position = positions.get(unit);
			position.accounts.push(account.id);
			for (const lot of lots) {
				position.quantity = position.quantity.plus(lot.amount);
				addAmount(position.costs, lot.cost_commodity, lot.total_cost_amount);
			}
		}
	}

	return [...positions.values()].map(({ unit, quantity, costs, accounts }) => {
		const inventory = { [unit]: { quantity, basis: costs } };
		const basis = value_inventory(inventory, quote, prices, 'cost');
		const market = value_inventory(inventory, quote, prices, 'market');
		const cost = basis.missing.length ? null : basis.total;
		const value = market.missing.length || market.at_cost.length ? null : market.total;
		return {
			unit, accounts, quantity: quantity.toFixed(),
			cost: cost?.toFixed() ?? null, value: value?.toFixed() ?? null,
			gain: value && cost ? value.minus(cost).toFixed() : null,
		};
	});
}

export { account_totals, compare_values, difference, journal_totals, portfolio, valuations };
