import Big from './big.mjs';

const DEFAULT_BOOKING_METHOD = 'AVG';

function location(statement) {
	return statement.source ? `${statement.source}:${statement.line}` : statement.line;
}

function ensureLotBucket(account, commodity) {
	account.lots[commodity] ??= [];
	return account.lots[commodity];
}

function availableLotAmount(lots) {
	return lots.reduce(
		(total, lot) => lot.amount.gt(0) ? total.plus(lot.amount) : total,
		new Big(0)
	);
}

const AVG_BOOKING = {
	storeLot(account, lot, line) {
		const lots = ensureLotBucket(account, lot.commodity);

		if (!lots.length) {
			lots.push(lot);
			return;
		}

		if (lots.length !== 1) {
			throw new Error(`${line}: AVG accounts must keep a single lot per commodity`);
		}

		const current = lots[0];
		if (current.cost_commodity !== lot.cost_commodity) {
			throw new Error(`${line}: cannot average ${lot.commodity} lots priced in different commodities`);
		}

		const totalAmount = current.amount.plus(lot.amount);
		const totalCost = current.total_cost_amount.plus(lot.total_cost_amount);

		current.amount = totalAmount;
		current.total_cost_amount = totalCost;
		current.cost_amount = totalCost.div(totalAmount);
		current.date = new Date(Math.max(current.date, lot.date));
	},
};

const FIFO_BOOKING = {
	storeLot(account, lot) {
		const lots = ensureLotBucket(account, lot.commodity);
		lots.push(lot);
		lots.sort((left, right) => left.date - right.date);
	},
};

function consumeLots(lots, commodity, quantity, line) {
	if (availableLotAmount(lots).lt(quantity)) {
		throw new Error(`${line}: insufficient lots to book ${quantity.toString()} ${commodity}`);
	}

	const consumed = [];
	while (quantity.gt(0)) {
		const lot = lots[0];
		const amount = lot.amount.lt(quantity) ? lot.amount : quantity;
		const total = amount.eq(lot.amount)
			? lot.total_cost_amount
			: lot.total_cost_amount.times(amount).div(lot.amount);
		consumed.push({ ...lot, amount, total_cost_amount: total, cost_amount: total.div(amount) });
		lot.amount = lot.amount.minus(amount);
		lot.total_cost_amount = lot.total_cost_amount.minus(total);
		quantity = quantity.minus(amount);
		if (lot.amount.eq(0)) {
			lots.shift();
		} else {
			lot.cost_amount = lot.total_cost_amount.div(lot.amount);
		}
	}
	return consumed;
}

const BOOKING_METHODS = {
	AVG: AVG_BOOKING,
	FIFO: FIFO_BOOKING,
};

const grammar = (() => {
	const date       = /\d\d\d\d-\d\d-\d\d(?:\s+\d\d:\d\d(?::\d\d)?)?/.source;
	const account    = /\w+(?::\w+)*/.source;
	const number     = /(?:\+|-)?\d+(?:\.\d+)?/.source;
	const commodity  = /[\w\$\£\€\.]+/.source;
	const info       = /"[^\"]+"/.source;
	const tags       = /#\w+(?:\s+#\w+)*/.source;
	const booking    = /AVG|FIFO/.source;
	const property   = /(?<property_key>[A-Za-z_][\w.-]*):\s*(?<property_value>"(?:[^"\\]|\\.)*")/.source;
	const s          = /\s+/.source;
	const endline    = /\s*(?:;.*)?$/.source;

	return new RegExp(
		`^${property}${endline}|` +
		`^(option${s}"booking_method"${s}"(?<option_booking_method>${booking})")${endline}|` +
		`^((?<date>${date})${s}` +
			`((open${s}(?<open_account>${account})(?:${s}(?<open_booking_method>${booking}))?)|` +
			`(close${s}(?<close_account>${account}))|` +
			`(balance${s}(?<bal_account>${account})${s}(?<bal_amount>${number})${s}(?<bal_commodity>${commodity}))|` +
			`(price${s}(?<price_base>${commodity})${s}(?<price_amount>${number})${s}(?<price_quote>${commodity}))|` +
			`(commodity${s}(?<commodity>${commodity}))|` +
			`((?<record_info>${info})(${s}(?<record_tags>${tags}))?))` +
		`)${endline}|` +
		`^((?<entry_account>${account})` +
			`(${s}(?<entry_amount>${number})${s}(?<entry_commodity>${commodity})` +
				`(?:${s}(?<entry_cost_kind>\\{\\{?)\\s*(?:(?<entry_cost_amount>${number})${s}(?<entry_cost_commodity>${commodity})\\s*)?(?<entry_cost_end>\\}\\}?))?` +
				`(${s}(?<entry_price_kind>@@|@)${s}(?<entry_price_amount>${number})${s}(?<entry_price_commodity>${commodity}))?` +
			`)?` +
		`)${endline}`
	);
})();

function parseValuation(quantity, number, commodity, total) {
	if (!number) return undefined;
	const amount = new Big(number.replace(/^\+/, ''));
	return {
		amount: total && !quantity.eq(0) ? amount.div(quantity.abs()) : amount,
		total_amount: total ? amount : amount.times(quantity.abs()),
		commodity,
	};
}

function parse(input) {
	const options = [];
	const statements = [];

	let statement;
	const lines = input.split('\n');
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();

		try {
			if (line === '' || line[0] === ';') {
				continue;
			}

			const match = grammar.exec(line);
			if (!match) {
				throw new Error('Invalid line');
			}

			const { groups } = match;

			if (groups.property_key) {
				if (statement?.type !== 'commodity') {
					throw new Error('property outside commodity declaration');
				}
				if (groups.property_key in statement.properties) {
					throw new Error(`duplicated property: ${groups.property_key}`);
				}
				statement.properties[groups.property_key] = JSON.parse(groups.property_value);
				continue;
			}

			if (groups.option_booking_method) {
				const option = {
					name: 'booking_method',
					value: groups.option_booking_method,
				};

				if (options.some(current => current.name === option.name)) {
					throw new Error(`duplicated option: ${option.name}`);
				}
				options.push(option);
				statement = undefined;
				continue;
			}

			if (groups.open_account) {
				statement = {
					type: 'open',
					account: groups.open_account,
					booking_method: groups.open_booking_method,
				};
			}
			else if (groups.close_account) {
				statement = {
					type: 'close',
					account: groups.close_account,
				};
			}
			else if (groups.bal_account) {
				statement = {
					type: 'balance',
					account: groups.bal_account,
					amount: new Big(groups.bal_amount.replace(/^\+/, '')),
					commodity: groups.bal_commodity,
				};
			}
			else if (groups.price_base) {
				statement = {
					type: 'price',
					base: groups.price_base,
					amount: new Big(groups.price_amount.replace(/^\+/, '')),
					quote: groups.price_quote,
				};
			}
			else if (groups.commodity) {
				statement = {
					type: 'commodity',
					commodity: groups.commodity,
					properties: Object.create(null),
				};
			}
			else if (groups.record_info) {
				statement = {
					type: 'record',
					info: groups.record_info,
					tags: groups.record_tags,
					entries: [],
				};
			}

			else if (groups.entry_account) {
				if (statement?.type !== 'record') {
					throw new Error('entry for no record');
				}

				const amount = groups.entry_amount ? new Big(groups.entry_amount.replace(/^\+/, '')) : undefined;
				if (groups.entry_cost_kind && (
					groups.entry_cost_kind.length !== groups.entry_cost_end.length ||
					groups.entry_cost_kind === '{{' && !groups.entry_cost_amount
				)) {
					throw new Error('Invalid cost');
				}

				statement.entries.push({
					account: groups.entry_account,
					amount,
					commodity: groups.entry_commodity,
					cost: groups.entry_cost_kind
						? parseValuation(amount, groups.entry_cost_amount, groups.entry_cost_commodity, groups.entry_cost_kind === '{{') ?? {}
						: undefined,
					price: parseValuation(amount, groups.entry_price_amount, groups.entry_price_commodity, groups.entry_price_kind === '@@'),
				});
				continue;
			}
			else {
				throw new Error('invalid line');
			}

			statement.line = i + 1;
			if (groups.date) {
				const [day, time = '00:00:00'] = groups.date.split(/\s+/);
				const iso = `${day}T${time.padEnd(8, ':00')}.000Z`;
				statement.date = new Date(iso);
				if (isNaN(statement.date) || statement.date.toISOString() !== iso) {
					throw new Error('Invalid date');
				}
			}
			statements.push(statement);
		} catch (error) {
			throw new Error(`Parsing error at line ${i + 1}: ${line}. ${error}`);
		}
	}

	statements.sort((left, right) => left.date - right.date || left.line - right.line);

	return {
		statements,
		options,
	};
}

function evaluate(parsed, { before } = {}) {
	const statements = parsed.statements
		.filter(statement => !before || statement.date < before);
	const accountsById = buildAccounts(parsed.options, statements);
	const balanced = balance(statements, accountsById);
	const ledger = {
		statements: balanced.statements,
		weights: balanced.weights,
		accounts: Object.values(accountsById),
		options: parsed.options,
	};

	recomputeRollups(ledger.accounts);
	return ledger;
}

function createAccount(id, bookingMethod, parent) {
	const booking = BOOKING_METHODS[bookingMethod];
	if (!booking) {
		throw new Error(`unsupported booking method: ${bookingMethod}`);
	}

	return {
		id,
		booking_method: bookingMethod,
		booking,
		parent,
		children: [],
		open: true,
		commodities: Object.create(null),
		lots: Object.create(null),
		rolled: undefined,
	};
}

function buildAccounts(options, statements) {
	const defaultBookingMethod = options.find(option => option.name === 'booking_method')?.value || DEFAULT_BOOKING_METHOD;
	const accountsById = Object.create(null);

	for (let i = 0; i < statements.length; i++) {
		const statement = statements[i];
		const at = location(statement);

		switch (statement.type) {
		case 'open': {
			const id = statement.account;
			if (accountsById[id]?.open) {
				throw new Error(`${at}: ${id} account already open`);
			}

			const parentId = id.split(':').slice(0, -1).join(':');
			const parent = accountsById[parentId];
			if (parentId && !parent?.open) {
				throw new Error(`${at}: ${id} opening an orphan account`);
			}

			const account = accountsById[id] ?? createAccount(
				id, statement.booking_method ?? parent?.booking_method ?? defaultBookingMethod, parent
			);
			if (statement.booking_method && statement.booking_method !== account.booking_method) {
				throw new Error(`${at}: cannot change booking method for ${id}`);
			}
			if (!accountsById[id] && parent) parent.children.push(account);
			account.open = true;
			accountsById[id] = account;
			break;
		}
		case 'close': {
			const account = accountsById[statement.account];
			if (!account?.open) {
				throw new Error(`${at}: ${statement.account} closing invalid account`);
			}

			if (account.children.some(child => child.open)) {
				throw new Error(`${at}: ${statement.account} closing an account with opened sub-accounts`);
			}

			account.open = false;
			break;
		}
		case 'balance': {
			const account = accountsById[statement.account];
			if (!account?.open) {
				throw new Error(`${at}: ${statement.account} balancing invalid account`);
			}
			break;
		}
		case 'record':
			statement.entries.forEach(entry => {
				const account = accountsById[entry.account];

				if (!account?.open) {
					throw new Error(`${at}: account not open: ${entry.account}`);
				}
			});
			break;
		}
	}

	return accountsById;
}

function balance(statements, accountsById) {
	const evaluated = [];
	const weights = new WeakMap();
	const commodities = new Set();

	for (let i = 0; i < statements.length; i++) {
		const statement = statements[i];
		const at = location(statement);
		if (statement.type === 'record') {
			const residuals = Object.create(null);
			const transfers = Object.create(null);
			const receivingEntries = [];
			let balancingEntry;

			for (let e = 0; e < statement.entries.length; e++) {
				const entry = statement.entries[e];
				if (!entry.commodity) {
					if (balancingEntry) {
						throw new Error(`${at}: too many empty entries`);
					}

					balancingEntry = entry;
					continue;
				}

				if (entry.cost && !entry.cost.commodity && entry.amount.gt(0)) {
					receivingEntries.push(entry);
					continue;
				}
				const value = settleEntry(statement, entry, accountsById[entry.account], transfers);
				weights.set(entry, value);
				accumulateAmounts(residuals, value);
			}

			for (const entry of receivingEntries) {
				const value = settleEntry(statement, entry, accountsById[entry.account], transfers);
				weights.set(entry, value);
				accumulateAmounts(residuals, value);
			}
			if (Object.values(transfers).some(lots => lots.length)) {
				throw new Error(`${at}: unmatched transfer; use matching {} postings or an explicit sale price`);
			}

			let entries = statement.entries;
			if (balancingEntry) {
				const inferred = Object.entries(residuals)
					.filter(([, amount]) => !amount.eq(0))
					.map(([commodity, amount]) => ({
						account: balancingEntry.account,
						amount: amount.times(-1),
						commodity,
						inferred: true,
					}));

				const index = statement.entries.indexOf(balancingEntry);
				entries = [
					...statement.entries.slice(0, index),
					...inferred,
					...statement.entries.slice(index + 1),
				];

				for (const entry of inferred) {
					const value = settleEntry(statement, entry, accountsById[entry.account], transfers);
					weights.set(entry, value);
					accumulateAmounts(residuals, value);
				}
			}

			const remaining = Object.entries(residuals)
				.filter(([, amount]) => !amount.eq(0))
				.map(([commodity, amount]) => `${amount.toString()} ${commodity}`);

			if (remaining.length) {
				throw new Error(`${at}: doesn't balance to 0 (${remaining.join(', ')})`);
			}

			const record = entries === statement.entries ? statement : { ...statement, entries };
			validateSaleProceeds(record);
			evaluated.push(record);
			continue;
		}
		if (statement.type === 'price' && (statement.amount.lte(0) || statement.base === statement.quote)) {
			throw new Error(`${at}: prices must be positive and convert distinct commodities`);
		}
		if (statement.type === 'commodity') {
			if (commodities.has(statement.commodity)) {
				throw new Error(`${at}: duplicated commodity: ${statement.commodity}`);
			}
			commodities.add(statement.commodity);
		}

		if (statement.type === 'balance') {
			const current = accountBalance(accountsById[statement.account], statement.commodity);
			if (!current.eq(statement.amount)) {
				throw new Error(`${at}: balance mismatch. Cur = ${current.toString()} while ${statement.amount.toString()} was expected`);
			}
		}
		evaluated.push(statement);
	}

	return { statements: evaluated, weights };
}

function accountBalance(account, commodity) {
	return account.children.reduce(
		(total, child) => total.plus(accountBalance(child, commodity)),
		account.commodities[commodity] ?? new Big(0)
	);
}

function settleEntry(record, entry, account, transfers) {
	const { amount, commodity, cost, price } = entry;
	const at = location(record);
	if ((cost || price) && amount.eq(0)) {
		throw new Error(`${at}: costed or priced postings require non-zero units`);
	}
	if ([cost, price].some(value => value?.total_amount?.lt(0))) {
		throw new Error(`${at}: costs and prices must be non-negative`);
	}
	if (price?.total_amount.lte(0)) {
		throw new Error(`${at}: prices must be positive`);
	}

	const weights = Object.create(null);
	if (cost) {
		let lots;
		if (cost.commodity) {
			if (amount.lt(0)) throw new Error(`${at}: use {} for costed reductions`);
			lots = [{ date: new Date(record.date), amount, commodity,
				cost_amount: cost.amount, total_cost_amount: cost.total_amount, cost_commodity: cost.commodity }];
		} else if (amount.lt(0)) {
			const inventory = account.lots[commodity] ?? [];
			lots = consumeLots(inventory, commodity, amount.abs(), at);
			if (!inventory.length) delete account.lots[commodity];
			if (!price) (transfers[commodity] ??= []).push(...lots);
		} else {
			if (price) throw new Error(`${at}: receiving transfers cannot have a price`);
			lots = consumeLots(transfers[commodity] ?? [], commodity, amount, at);
		}

		for (const lot of lots) {
			if (amount.gt(0)) account.booking.storeLot(account, lot, at);
			addAmount(weights, lot.cost_commodity, lot.total_cost_amount.times(amount.lt(0) ? -1 : 1));
		}
	} else {
		const held = availableLotAmount(account.lots[commodity] ?? []);
		const uncosted = (account.commodities[commodity] ?? new Big(0)).minus(held);
		if (amount.lt(0) && held.gt(0) && uncosted.lt(amount.abs())) {
			throw new Error(`${at}: use {} to reduce costed holdings in ${account.id}`);
		}
		addAmount(weights, price?.commodity ?? commodity,
			price ? price.total_amount.times(amount.lt(0) ? -1 : 1) : amount);
	}
	addAmount(account.commodities, commodity, amount);
	return weights;
}

function validateSaleProceeds(record) {
	const residuals = Object.create(null);
	let hasPricedReduction = false;

	record.entries.forEach(entry => {
		if (!entry.commodity || entry.inferred) {
			return;
		}

		if (entry.cost && entry.price && entry.amount.lt(0)) {
			hasPricedReduction = true;
		}

		// Unpriced {} postings transfer the same lots, so their costs cancel.
		if (entry.cost && !entry.cost.commodity && !entry.price) return;
		const value = entry.cost?.commodity ? entry.cost : entry.price;
		addAmount(residuals, value?.commodity ?? entry.commodity,
			value ? value.total_amount.times(entry.amount.lt(0) ? -1 : 1) : entry.amount);
	});

	if (!hasPricedReduction) {
		return;
	}

	const remaining = Object.entries(residuals)
		.filter(([, amount]) => !amount.eq(0))
		.map(([commodity, amount]) => `${amount.toString()} ${commodity}`);

	if (remaining.length) {
		throw new Error(`${location(record)}: sale proceeds mismatch (${remaining.join(', ')})`);
	}
}

function addAmount(target, commodity, amount) {
	target[commodity] ??= new Big(0);
	target[commodity] = target[commodity].plus(amount);
}

function accumulateAmounts(target, source) {
	Object.entries(source).forEach(([commodity, amount]) => {
		addAmount(target, commodity, amount);
	});
}

function recomputeRollups(accounts) {
	accounts
		.filter(account => !account.parent)
		.forEach(buildAccountInventory);
}

function buildAccountInventory(account) {
	const inventory = {
		commodities: Object.create(null),
		lots: Object.create(null),
	};

	accumulateAmounts(inventory.commodities, account.commodities);
	Object.entries(account.lots).forEach(([commodity, lots]) => {
		inventory.lots[commodity] = [...lots];
	});

	account.children.forEach(child => {
		const childInventory = buildAccountInventory(child);
		accumulateAmounts(inventory.commodities, childInventory.commodities);

		Object.entries(childInventory.lots).forEach(([commodity, lots]) => {
			inventory.lots[commodity] ??= [];
			inventory.lots[commodity].push(...lots);
		});
	});

	account.rolled = account.children.length ? inventory : undefined;
	return inventory;
}

export { parse, evaluate };
