import Big from './big.mjs';
import { prorate } from './lentils-prices.js';

const DEFAULT_BOOKING_METHOD = 'AVG';

function location(statement) {
	return statement.source ? `${statement.source}:${statement.line}` : statement.line;
}

function parseDay(value, next = false) {
	const iso = `${value}T00:00:00.000Z`;
	const date = new Date(iso);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || isNaN(date) || date.toISOString() !== iso) {
		throw new Error(`Invalid date: ${value}`);
	}
	if (next) date.setUTCDate(date.getUTCDate() + 1);
	return date;
}

function includesAccount(parent, id) {
	return id === parent || id.startsWith(`${parent}:`);
}

function storeLot(account, lot, at) {
	const lots = account.lots[lot.commodity] ??= [];
	if (account.booking_method === 'FIFO' || !lots.length) {
		const last = lots[lots.length - 1];
		lots.push(lot);
		// Only transfers can bring in lots older than the last acquisition.
		if (last && last.date > lot.date) {
			lots.sort((left, right) => left.date - right.date);
		}
		return;
	}

	// AVG keeps a single lot per commodity.
	const current = lots[0];
	if (current.cost_commodity !== lot.cost_commodity) {
		throw new Error(`${at}: cannot average ${lot.commodity} lots priced in different commodities`);
	}
	current.amount = current.amount.plus(lot.amount);
	current.total_cost_amount = current.total_cost_amount.plus(lot.total_cost_amount);
	current.cost_amount = current.total_cost_amount.div(current.amount);
	current.date = new Date(Math.max(current.date, lot.date));
}

function splitLot(lot, amount) {
	const { amount: units, total_cost_amount: total } = lot;
	const part = { ...lot, amount };
	lot.amount = units.minus(amount);
	// Prorate the smaller part so a tiny remainder never rounds away.
	const [small, large] = amount.lt(lot.amount) ? [part, lot] : [lot, part];
	small.total_cost_amount = prorate(total, units, small.amount);
	large.total_cost_amount = total.minus(small.total_cost_amount);
	for (const side of [part, lot]) side.cost_amount = side.total_cost_amount.div(side.amount);
	return part;
}

function consumeLots(lots, commodity, quantity, line) {
	const consumed = [];
	let remaining = quantity;
	while (remaining.gt(0)) {
		const lot = lots[0];
		if (!lot) throw new Error(`${line}: insufficient lots to book ${quantity.toString()} ${commodity}`);
		if (lot.amount.gt(remaining)) {
			consumed.push(splitLot(lot, remaining));
			break;
		}
		consumed.push(lots.shift());
		remaining = remaining.minus(lot.amount);
	}
	return consumed;
}

const commodityPattern = /[\w$£€.]+(?:-[\w$£€.]+)*/.source;

const grammar = (() => {
	const date       = /\d\d\d\d-\d\d-\d\d(?:\s+\d\d:\d\d(?::\d\d)?)?/.source;
	const account    = /\w+(?:[-:]\w+)*/.source;
	const decimal    = /\d+(?:\.\d+)?/.source;
	const number     = `[+-]?${decimal}`;
	const commodity  = commodityPattern;
	const info       = /"[^\"]+"/.source;
	const labels     = /(?:\s+(?:#\w+|\^\w[\w.-]*))*/.source;
	const booking    = /AVG|FIFO/.source;
	const property   = /(?<property_key>[A-Za-z_][\w.-]*):\s*(?<property_value>"(?:[^"\\]|\\.)*")/.source;
	const s          = /\s+/.source;
	const endline    = /\s*(?:;.*)?$/.source;

	return new RegExp(
		`^${property}${endline}|` +
		`^(option${s}"booking_method"${s}"(?<option_booking_method>${booking})")${endline}|` +
		`^(option${s}"currency"${s}"(?<option_currency>${commodity})")${endline}|` +
		`^((?<date>${date})${s}` +
			`((open${s}(?<open_account>${account})(?:${s}(?<open_booking_method>${booking}))?)|` +
			`(close${s}(?<close_account>${account}))|` +
			`(balance${s}(?<bal_account>${account})${s}(?<bal_amount>${number})${s}(?<bal_commodity>${commodity})` +
				`(?:${s}~${s}(?<bal_tolerance>${decimal}))?)|` +
			`(price${s}(?<price_base>${commodity})${s}(?<price_amount>${number})${s}(?<price_quote>${commodity}))|` +
			`(commodity${s}(?<commodity>${commodity}))|` +
			`((document${s}(?<doc_account>${account})${s}(?<doc_path>${info})|` +
				`(?:(?<record_flag>!)${s})?(?<record_info>${info}))(?<labels>${labels})))` +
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
	return parseLines(input.split('\n').map((text, index) => ({ text, line: index + 1 })));
}

function parseLines(lines) {
	const options = [];
	const statements = [];

	let statement;
	for (const origin of lines) {
		const line = origin.text.trim();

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

			if (groups.option_booking_method || groups.option_currency) {
				const option = groups.option_currency
					? { name: 'currency', value: groups.option_currency }
					: { name: 'booking_method', value: groups.option_booking_method };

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
					tolerance: groups.bal_tolerance ? new Big(groups.bal_tolerance) : undefined,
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
			else if (groups.doc_account) {
				statement = {
					type: 'document',
					account: groups.doc_account,
					path: groups.doc_path.slice(1, -1),
				};
			}
			else if (groups.record_info) {
				statement = {
					type: 'record',
					flag: groups.record_flag,
					info: groups.record_info,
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

			if (groups.labels !== undefined) {
				statement.tags = groups.labels.match(/#\S+/g) ?? [];
				statement.links = groups.labels.match(/\^\S+/g) ?? [];
			}
			statement.line = origin.line;
			if (groups.date) {
				const [day, time = '00:00:00'] = groups.date.split(/\s+/);
				const iso = `${day}T${time.padEnd(8, ':00')}.000Z`;
				statement.date = new Date(iso);
				if (isNaN(statement.date) || statement.date.toISOString() !== iso) {
					throw new Error('Invalid date');
				}
			}
			if (origin.source) statement.source = origin.source;
			statements.push(statement);
		} catch (error) {
			const at = origin.source ? location(origin) : `line ${origin.line}`;
			throw new Error(`Parsing error at ${at}: ${line}. ${error}`);
		}
	}

	// A stable sort keeps include order at equal times, even across files.
	statements.sort((left, right) => left.date - right.date);

	return {
		statements,
		options,
	};
}

function commodityDeclarations(statements) {
	const declarations = new Map();
	for (const statement of statements) {
		if (statement.type !== 'commodity') continue;
		if (declarations.has(statement.commodity)) {
			throw new Error(`${location(statement)}: duplicated commodity: ${statement.commodity}`);
		}
		declarations.set(statement.commodity, statement);
	}
	return declarations;
}

function evaluate(parsed, { before } = {}) {
	const statements = before ? parsed.statements.filter(statement => statement.date < before) : parsed.statements;
	commodityDeclarations(statements);
	const accountsById = buildAccounts(parsed.options, statements);
	const balanced = balance(statements, accountsById);
	const accounts = Object.values(accountsById);
	for (const account of accounts) {
		if (!account.parent) rollUp(account);
	}
	return { statements: balanced, accounts, options: parsed.options };
}

function createAccount(id, bookingMethod, parent) {
	if (bookingMethod !== 'AVG' && bookingMethod !== 'FIFO') {
		throw new Error(`unsupported booking method: ${bookingMethod}`);
	}

	return {
		id,
		booking_method: bookingMethod,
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

	for (const statement of statements) {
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
		case 'document':
			if (!accountsById[statement.account]) {
				throw new Error(`${at}: unknown document account: ${statement.account}`);
			}
			break;
		case 'record':
			for (const entry of statement.entries) {
				if (!accountsById[entry.account]?.open) {
					throw new Error(`${at}: account not open: ${entry.account}`);
				}
			}
			break;
		}
	}

	return accountsById;
}

function balance(statements, accountsById) {
	const evaluated = [];

	for (const statement of statements) {
		const at = location(statement);
		if (statement.type === 'record') {
			const entries = statement.entries.map(entry => ({ ...entry }));
			const residuals = Object.create(null);
			const transfers = Object.create(null);
			const receivingEntries = [];
			let blank;

			function post(entry) {
				entry.weights = settleEntry(statement, entry, accountsById[entry.account], transfers);
				accumulateAmounts(residuals, entry.weights);
			}

			for (const entry of entries) {
				if (!entry.commodity) {
					if (blank) throw new Error(`${at}: too many empty entries`);
					blank = entry;
					continue;
				}

				// A receiving posting can precede the lots it draws from.
				if (entry.cost && !entry.cost.commodity && entry.amount.gt(0)) {
					receivingEntries.push(entry);
					continue;
				}
				post(entry);
			}

			for (const entry of receivingEntries) post(entry);
			if (Object.values(transfers).some(lots => lots.length)) {
				throw new Error(`${at}: unmatched transfer; use matching {} postings or an explicit sale price`);
			}

			if (blank) {
				const inferred = Object.entries(residuals)
					.filter(([, amount]) => !amount.eq(0))
					.map(([commodity, amount]) => ({
						account: blank.account,
						amount: amount.times(-1),
						commodity,
						inferred: true,
					}));

				entries.splice(entries.indexOf(blank), 1, ...inferred);
				for (const entry of inferred) post(entry);
			}

			if (!entries.length) throw new Error(`${at}: transaction requires at least one posting with an amount`);

			const remaining = Object.entries(residuals)
				.filter(([, amount]) => !amount.eq(0))
				.map(([commodity, amount]) => `${amount.toFixed()} ${commodity}`);
			if (remaining.length) {
				throw new Error(`${at}: doesn't balance to 0 (${remaining.join(', ')})`);
			}

			evaluated.push({ ...statement, entries });
			continue;
		}
		if (statement.type === 'price' && (statement.amount.lte(0) || statement.base === statement.quote)) {
			throw new Error(`${at}: prices must be positive and convert distinct commodities`);
		}

		if (statement.type === 'balance') {
			const { account, commodity, amount, tolerance = new Big(0) } = statement;
			const current = accountBalance(accountsById[account], commodity);
			const difference = current.minus(amount);
			if (difference.abs().gt(tolerance)) {
				throw new Error(`${at}: balance mismatch for ${account} in ${commodity}: expected ${amount.toFixed()}, ` +
					`actual ${current.toFixed()}, difference ${difference.toFixed()}, tolerance ${tolerance.toFixed()}`);
			}
		}
		evaluated.push(statement);
	}

	return evaluated;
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
	if (cost?.commodity === commodity || price?.commodity === commodity) {
		throw new Error(`${at}: costs and prices must convert distinct commodities`);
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
			if (amount.gt(0)) storeLot(account, lot, at);
			addAmount(weights, lot.cost_commodity, lot.total_cost_amount.times(amount.lt(0) ? -1 : 1));
		}
	} else {
		if (amount.lt(0) && account.lots[commodity]) {
			const held = account.lots[commodity].reduce((sum, lot) => sum.plus(lot.amount), new Big(0));
			if (account.commodities[commodity].plus(amount).lt(held)) {
				throw new Error(`${at}: use {} to reduce costed holdings in ${account.id}`);
			}
		}
		addAmount(weights, price?.commodity ?? commodity,
			price ? price.total_amount.times(amount.lt(0) ? -1 : 1) : amount);
	}
	addAmount(account.commodities, commodity, amount);
	return weights;
}

function addAmount(target, commodity, amount) {
	target[commodity] ??= new Big(0);
	target[commodity] = target[commodity].plus(amount);
}

function accumulateAmounts(target, source) {
	for (const [commodity, amount] of Object.entries(source)) {
		addAmount(target, commodity, amount);
	}
}

function rollUp(account) {
	const commodities = Object.create(null);
	const lots = Object.create(null);
	const children = account.children.map(rollUp);
	for (const source of [account, ...children]) {
		accumulateAmounts(commodities, source.commodities);
		for (const [commodity, items] of Object.entries(source.lots)) {
			const target = lots[commodity] ??= [];
			for (const lot of items) target.push(lot);
		}
	}
	account.rolled = { commodities, lots };
	return account.rolled;
}

export { parse, parseLines, evaluate, commodityDeclarations, commodityPattern, parseDay,
	includesAccount, addAmount, accumulateAmounts };
