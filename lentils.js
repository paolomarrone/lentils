import Big from './big.mjs';

const ROOT_ACCOUNT_IDS = ['Assets', 'Equity', 'Income', 'Expenses', 'Liabilities'];
const DEFAULT_BOOKING_METHOD = 'AVG';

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
		current.date = lot.date;
	},

	consumeCostBasis(account, commodity, quantity, line) {
		const lots = account.lots[commodity] ?? [];
		if (!lots.length || !lots[0].amount.gt(0)) {
			throw new Error(`${line}: insufficient lots in ${account.id} to sell ${commodity}`);
		}

		if (lots.length !== 1) {
			throw new Error(`${line}: AVG accounts must keep a single lot per commodity`);
		}

		const lot = lots[0];
		if (lot.amount.lt(quantity)) {
			throw new Error(`${line}: insufficient lots in ${account.id} to sell ${quantity.toString()} ${commodity}`);
		}

		const costBasisAmount = quantity.times(lot.total_cost_amount).div(lot.amount);
		lot.amount = lot.amount.minus(quantity);
		lot.total_cost_amount = lot.total_cost_amount.minus(costBasisAmount);

		if (lot.amount.eq(0)) {
			delete account.lots[commodity];
		} else {
			lot.cost_amount = lot.total_cost_amount.div(lot.amount);
		}

		return {
			[lot.cost_commodity]: costBasisAmount,
		};
	},
};

const FIFO_BOOKING = {
	storeLot(account, lot) {
		ensureLotBucket(account, lot.commodity).push(lot);
	},

	consumeCostBasis(account, commodity, quantity, line) {
		const lots = account.lots[commodity] ?? [];
		if (availableLotAmount(lots).lt(quantity)) {
			throw new Error(`${line}: insufficient lots in ${account.id} to sell ${quantity.toString()} ${commodity}`);
		}

		const costBasis = Object.create(null);
		let remaining = quantity;

		for (let i = 0; i < lots.length && remaining.gt(0); ) {
			const lot = lots[i];
			if (!lot.amount.gt(0)) {
				lots.splice(i, 1);
				continue;
			}

			const consumed = lot.amount.lt(remaining) ? lot.amount : remaining;
			if (consumed.eq(0)) {
				i++;
				continue;
			}

				const costBasisAmount = lot.total_cost_amount.times(consumed).div(lot.amount);

				addAmount(costBasis, lot.cost_commodity, costBasisAmount);
				lot.total_cost_amount = lot.total_cost_amount.minus(costBasisAmount);
				lot.amount = lot.amount.minus(consumed);
				remaining = remaining.minus(consumed);

				if (lot.amount.eq(0)) {
					lots.splice(i, 1);
				} else {
					lot.cost_amount = lot.total_cost_amount.div(lot.amount);
					i++;
				}
			}

		if (!lots.length) {
			delete account.lots[commodity];
		}
		return costBasis;
	},
};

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
	const s          = /\s+/.source;
	const endline    = /\s*(?:;.*)?$/.source;

	return new RegExp(
		`^(option${s}"booking_method"${s}"(?<option_booking_method>${booking})")${endline}|` +
		`^((?<date>${date})${s}` +
			`((open${s}(?<open_account>${account})(?:${s}(?<open_booking_method>${booking}))?)|` +
			`(close${s}(?<close_account>${account}))|` +
			`(balance${s}(?<bal_account>${account})${s}(?<bal_amount>${number})${s}(?<bal_commodity>${commodity}))|` +
			`((?<record_info>${info})(${s}(?<record_tags>${tags}))?))` +
		`)${endline}|` +
		`^((?<entry_account>${account})` +
			`(${s}(?<entry_amount>${number})${s}(?<entry_commodity>${commodity})` +
				`(${s}(?<entry_price_kind>@@|@)${s}(?<entry_price_amount>${number})${s}(?<entry_price_commodity>${commodity}))?` +
			`)?` +
		`)${endline}`
	);
})();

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

			if (groups.option_booking_method) {
				const option = {
					name: 'booking_method',
					value: groups.option_booking_method,
				};

				if (options.some(current => current.name === option.name)) {
					throw new Error(`duplicated option: ${option.name}`);
				}
				options.push(option);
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
				const priceAmount = groups.entry_price_amount ? new Big(groups.entry_price_amount.replace(/^\+/, '')) : undefined;
				const usesTotalPrice = groups.entry_price_kind === '@@';

				statement.entries.push({
					account: groups.entry_account,
					amount,
					commodity: groups.entry_commodity,
					cost_amount: priceAmount
						? usesTotalPrice
							? amount.eq(0)
								? priceAmount
								: priceAmount.div(amount.abs())
							: priceAmount
						: undefined,
					cost_total_amount: priceAmount
						? usesTotalPrice
							? priceAmount
							: priceAmount.times(amount.abs())
						: undefined,
					cost_commodity: groups.entry_price_commodity,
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
		accounts: bindAccounts(options, statements),
		options,
	};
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

function bindAccounts(options, statements) {
	const defaultBookingMethod = options.find(option => option.name === 'booking_method')?.value || DEFAULT_BOOKING_METHOD;
	const accountsById = Object.fromEntries(
		ROOT_ACCOUNT_IDS.map(id => [id, createAccount(id, defaultBookingMethod)])
	);

	for (let i = 0; i < statements.length; i++) {
		const statement = statements[i];

		switch (statement.type) {
		case 'open': {
			const id = statement.account;
			if (accountsById[id]?.open) {
				throw new Error(`${statement.line}: ${id} account already open`);
			}

			const parent = accountsById[id.split(':').slice(0, -1).join(':')];
			if (!parent?.open) {
				throw new Error(`${statement.line}: ${id} opening an orphan account`);
			}

			const account = accountsById[id] ?? createAccount(id, statement.booking_method ?? parent.booking_method, parent);
			if (statement.booking_method && statement.booking_method !== account.booking_method) {
				throw new Error(`${statement.line}: cannot change booking method for ${id}`);
			}
			if (!accountsById[id]) parent.children.push(account);
			account.open = true;
			accountsById[id] = account;
			statement.account = account;
			break;
		}
		case 'close': {
			const account = accountsById[statement.account];
			if (!account?.open) {
				throw new Error(`${statement.line}: ${statement.account} closing invalid account`);
			}

			if (account.children.some(child => child.open)) {
				throw new Error(`${statement.line}: ${statement.account} closing an account with opened sub-accounts`);
			}

			account.open = false;
			statement.account = account;
			break;
		}
		case 'balance': {
			const account = accountsById[statement.account];
			if (!account?.open) {
				throw new Error(`${statement.line}: ${statement.account} balancing invalid account`);
			}

			statement.account = account;
			break;
		}
		case 'record':
			statement.entries.forEach(entry => {
				const account = accountsById[entry.account];

				if (!account?.open) {
					throw new Error(`${statement.line}: account not open: ${entry.account}`);
				}

				entry.account = account;
			});
			break;
		}
	}

	return Object.values(accountsById);
}

function balance(ledger) {
	const { statements, accounts } = ledger;

	accounts.forEach(account => {
		account.commodities = Object.create(null);
		account.lots = Object.create(null);
		account.rolled = undefined;
	});

	for (let i = 0; i < statements.length; i++) {
		const statement = statements[i];

		if (statement.type === 'record') {
			const residuals = Object.create(null);
			let balancingEntry;

			for (let e = 0; e < statement.entries.length; e++) {
				const entry = statement.entries[e];
				if (!entry.commodity) {
					if (balancingEntry) {
						throw new Error(`${statement.line}: too many empty entries`);
					}

					balancingEntry = entry;
					continue;
				}

				accumulateAmounts(residuals, settleEntry(statement, entry));
			}

			if (balancingEntry) {
				const entries = Object.entries(residuals)
					.filter(([, amount]) => !amount.eq(0))
					.map(([commodity, amount]) => ({
						account: balancingEntry.account,
						amount: amount.times(-1),
						commodity,
					}));

				const index = statement.entries.indexOf(balancingEntry);
				statement.entries.splice(index, 1, ...entries);

				for (let e = 0; e < entries.length; e++) {
					accumulateAmounts(residuals, settleEntry(statement, entries[e]));
				}
			}

			const remaining = Object.entries(residuals)
				.filter(([, amount]) => !amount.eq(0))
				.map(([commodity, amount]) => `${amount.toString()} ${commodity}`);

			if (remaining.length) {
				throw new Error(`${statement.line}: doesn't balance to 0 (${remaining.join(', ')})`);
			}

			validateSaleProceeds(statement);
			continue;
		}

		if (statement.type === 'balance') {
			const current = statement.account.commodities[statement.commodity] ?? new Big(0);
			if (!current.eq(statement.amount)) {
				throw new Error(`${statement.line}: balance mismatch. Cur = ${current.toString()} while ${statement.amount.toString()} was expected`);
			}
		}
	}
}

function settleEntry(record, entry) {
	if (!entry.cost_commodity) {
		return postUnpricedEntry(record, entry);
	}

	if (entry.cost_amount.lt(0)) {
		throw new Error(`${record.line}: prices must be positive`);
	}

	if (entry.amount.eq(0)) {
		throw new Error(`${record.line}: priced postings require non-zero units`);
	}

	return entry.amount.gt(0)
		? postPricedIncrease(record, entry)
		: postPricedReduction(record, entry);
}

function postUnpricedEntry(record, entry) {
	if (entry.amount.lt(0)) {
		if (availableLotAmount(entry.account.lots[entry.commodity] ?? []).gt(0)) {
			throw new Error(`${record.line}: selling lots without an explicit price is not supported yet`);
		}
	}

	addAmount(entry.account.commodities, entry.commodity, entry.amount);
	return {
		[entry.commodity]: entry.amount,
	};
}

function postPricedIncrease(record, entry) {
	addAmount(entry.account.commodities, entry.commodity, entry.amount);
	entry.account.booking.storeLot(
		entry.account,
		{
			date: new Date(record.date),
			amount: new Big(entry.amount),
			commodity: entry.commodity,
			total_cost_amount: entry.cost_total_amount,
			cost_amount: entry.cost_amount.abs(),
			cost_commodity: entry.cost_commodity,
		},
		record.line
	);

	return {
		[entry.cost_commodity]: entry.cost_total_amount,
	};
}

function postPricedReduction(record, entry) {
	const costBasis = entry.account.booking.consumeCostBasis(
		entry.account,
		entry.commodity,
		entry.amount.abs(),
		record.line
	);
	addAmount(entry.account.commodities, entry.commodity, entry.amount);

	return Object.fromEntries(
		Object.entries(costBasis).map(([commodity, amount]) => [commodity, amount.times(-1)])
	);
}

function validateSaleProceeds(record) {
	const residuals = Object.create(null);
	let hasPricedReduction = false;

	record.entries.forEach(entry => {
		if (!entry.commodity || isIncomeAccount(entry.account)) {
			return;
		}

		if (!entry.cost_commodity) {
			addAmount(residuals, entry.commodity, entry.amount);
			return;
		}

		if (entry.amount.lt(0)) {
			hasPricedReduction = true;
		}

		addAmount(residuals, entry.cost_commodity, entry.cost_total_amount.times(entry.amount.lt(0) ? -1 : 1));
	});

	if (!hasPricedReduction) {
		return;
	}

	const remaining = Object.entries(residuals)
		.filter(([, amount]) => !amount.eq(0))
		.map(([commodity, amount]) => `${amount.toString()} ${commodity}`);

	if (remaining.length) {
		throw new Error(`${record.line}: sale proceeds mismatch (${remaining.join(', ')})`);
	}
}

function isIncomeAccount(account) {
	return account.id === 'Income' || account.id.startsWith('Income:');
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

export { parse, balance, recomputeRollups };
