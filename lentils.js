import Big from './big.mjs';

const ROOT_ACCOUNT_IDS = ['Assets', 'Equity', 'Income', 'Expenses', 'Liabilities'];
const DEFAULT_BOOKING_METHOD = 'AVG';
const Booking = {
	lots(account, currency) {
		return account.lots[currency] || [];
	},

	ensureLotBucket(account, currency) {
		account.lots[currency] ??= [];
		return account.lots[currency];
	},

	clearLotBucket(account, currency, lots) {
		if (!lots.length) {
			delete account.lots[currency];
		}
	},

	availableLotAmount(lots) {
		let total = new Big(0);

		for (let i = 0; i < lots.length; i++) {
			if (!lots[i].amount.gt(0)) {
				continue;
			}

			total = total.plus(lots[i].amount);
		}

		return total;
	},

	validateUnpricedReduction(account, currency, line) {
		if (this.availableLotAmount(this.lots(account, currency)).gt(0)) {
			throw new Error(`${line}: selling lots without an explicit price is not supported yet`);
		}
	},
};

const AVGBooking = Object.create(Booking);
AVGBooking.storeLot = function(account, lot, line) {
	const lots = this.ensureLotBucket(account, lot.currency);

	if (!lots.length) {
		lots.push(lot);
		return;
	}

	if (lots.length !== 1) {
		throw new Error(`${line}: AVG accounts must keep a single lot per commodity`);
	}

	const current = lots[0];
	if (current.cost_currency !== lot.cost_currency) {
		throw new Error(`${line}: cannot average ${lot.currency} lots priced in different currencies`);
	}

	const totalAmount = current.amount.plus(lot.amount);
	const totalCost = current.amount.times(current.cost_amount).plus(
		lot.amount.times(lot.cost_amount)
	);

	current.amount = totalAmount;
	current.cost_amount = totalCost.div(totalAmount);
	current.date = lot.date;
};
AVGBooking.consumeCostBasis = function(account, currency, quantity, line) {
	const lots = this.lots(account, currency);
	if (!lots.length || !lots[0].amount.gt(0)) {
		throw new Error(`${line}: insufficient lots in ${account.id} to sell ${currency}`);
	}

	if (lots.length !== 1) {
		throw new Error(`${line}: AVG accounts must keep a single lot per commodity`);
	}

	const lot = lots[0];
	if (lot.amount.lt(quantity)) {
		throw new Error(`${line}: insufficient lots in ${account.id} to sell ${quantity.toString()} ${currency}`);
	}

	const costBasis = {
		[lot.cost_currency]: quantity.times(lot.cost_amount),
	};

	lot.amount = lot.amount.minus(quantity);
	if (lot.amount.eq(0)) {
		delete account.lots[currency];
	}

	return costBasis;
};

const FIFOBooking = Object.create(Booking);
FIFOBooking.storeLot = function(account, lot) {
	this.ensureLotBucket(account, lot.currency).push(lot);
};
FIFOBooking.consumeCostBasis = function(account, currency, quantity, line) {
	const lots = this.lots(account, currency);
	if (this.availableLotAmount(lots).lt(quantity)) {
		throw new Error(`${line}: insufficient lots in ${account.id} to sell ${quantity.toString()} ${currency}`);
	}

	const costBasis = {};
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

		addAmount(costBasis, lot.cost_currency, consumed.times(lot.cost_amount));
		lot.amount = lot.amount.minus(consumed);
		remaining = remaining.minus(consumed);

		if (lot.amount.eq(0)) {
			lots.splice(i, 1);
		} else {
			i++;
		}
	}

	this.clearLotBucket(account, currency, lots);
	return costBasis;
};

const BOOKING_METHODS = {
	AVG: AVGBooking,
	FIFO: FIFOBooking,
};

const grammar = (() => {
	const date       = /\d\d\d\d-\d\d-\d\d(?:\s+\d\d:(?:\d\d(?::\d\d)?)?)?/.source;
	const account    = /\w+(?::\w+)*/.source;
	const number     = /(?:\+|-)?\d+(?:\.\d+)?/.source;
	const currency   = /[\w\$\£\€\.]+/.source;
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
			`(balance${s}(?<bal_account>${account})${s}(?<bal_amount>${number})${s}(?<bal_currency>${currency}))|` +
			`((?<record_info>${info})(${s}(?<record_tags>${tags}))?))` +
		`)${endline}|` +
		`^((?<entry_account>${account})` +
			`(${s}(?<entry_amount>${number})${s}(?<entry_currency>${currency})` +
				`(${s}(?<entry_price_kind>@@|@)${s}(?<entry_price_amount>${number})${s}(?<entry_price_currency>${currency}))?` +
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
					amount: new Big(groups.bal_amount),
					currency: groups.bal_currency,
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

				statement.entries.push({
					account: groups.entry_account,
					amount: groups.entry_amount ? new Big(groups.entry_amount) : undefined,
					currency: groups.entry_currency,
					price_kind: groups.entry_price_kind === '@'
						? 'unit'
						: groups.entry_price_kind === '@@'
							? 'total'
							: undefined,
					price_amount: groups.entry_price_amount ? new Big(groups.entry_price_amount) : undefined,
					price_currency: groups.entry_price_currency,
				});
				continue;
			}
			else {
				throw new Error('invalid line');
			}

			statement.line = i + 1;
			if (groups.date) {
				statement.date = new Date(groups.date);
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
		currencies: {},
		lots: {},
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

			const account = createAccount(id, statement.booking_method ?? parent.booking_method, parent);
			accountsById[id] = account;
			statement.account = account;
			parent.children.push(account);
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
			for (let e = 0; e < statement.entries.length; e++) {
				const entry = statement.entries[e];
				const account = accountsById[entry.account];

				if (!account?.open) {
					throw new Error(`${statement.line}: account not open: ${entry.account}`);
				}

				entry.account = account;
			}
			break;
		}
	}

	return Object.values(accountsById);
}

function balance(ledger) {
	const { statements, accounts } = ledger;

	for (let i = 0; i < statements.length; i++) {
		const statement = statements[i];

		if (statement.type === 'record') {
			const residuals = {};
			let balancingEntry;

			for (let e = 0; e < statement.entries.length; e++) {
				const entry = statement.entries[e];
				if (entry.currency) {
					accumulateAmounts(residuals, settleEntry(statement, entry));
					continue;
				}

				if (balancingEntry) {
					throw new Error(`${statement.line}: too many empty entries`);
				}

				balancingEntry = entry;
			}

			if (balancingEntry) {
				expandBalancingEntry(statement, balancingEntry, residuals);
			}

			assertNoResiduals(statement, residuals);
		} else if (statement.type === 'balance') {
			const current = statement.account.currencies[statement.currency] || new Big(0);
			if (!current.eq(statement.amount)) {
				throw new Error(`${statement.line}: balance mismatch. Cur = ${current.toString()} while ${statement.amount.toString()} was expected`);
			}
		}
	}

}

function settleEntry(record, entry) {
	if (!entry.price_kind) {
		return postUnpricedEntry(record, entry);
	}

	validatePricedEntry(entry, record.line);

	return entry.amount.gt(0)
		? postPricedPurchase(record, entry)
		: postPricedSale(record, entry);
}

function postUnpricedEntry(record, entry) {
	if (entry.amount.lt(0)) {
		entry.account.booking.validateUnpricedReduction(entry.account, entry.currency, record.line);
	}

	addAmount(entry.account.currencies, entry.currency, entry.amount);
	return {
		[entry.currency]: entry.amount,
	};
}

function postPricedPurchase(record, entry) {
	addAmount(entry.account.currencies, entry.currency, entry.amount);
	entry.account.booking.storeLot(entry.account, createLot(record.date, entry), record.line);

	return {
		[entry.price_currency]: entry.price_kind === 'unit'
			? entry.price_amount.times(entry.amount.abs())
			: entry.price_amount,
	};
}

function postPricedSale(record, entry) {
	const costBasis = entry.account.booking.consumeCostBasis(
		entry.account,
		entry.currency,
		entry.amount.abs(),
		record.line
	);
	addAmount(entry.account.currencies, entry.currency, entry.amount);

	const residual = {};
	for (const currency in costBasis) {
		residual[currency] = costBasis[currency].times(-1);
	}
	return residual;
}

function validatePricedEntry(entry, line) {
	if (entry.price_amount.lt(0)) {
		throw new Error(`${line}: prices must be positive`);
	}

	if (entry.amount.eq(0)) {
		throw new Error(`${line}: priced postings require non-zero units`);
	}
}

function createLot(date, entry) {
	return {
		date: new Date(date),
		amount: new Big(entry.amount),
		currency: entry.currency,
		cost_amount: entry.price_kind === 'unit'
			? entry.price_amount.abs()
			: entry.price_amount.abs().div(entry.amount.abs()),
		cost_currency: entry.price_currency,
	};
}

function expandBalancingEntry(record, emptyEntry, residuals) {
	const entries = [];

	for (const currency in residuals) {
		if (residuals[currency].eq(0)) {
			continue;
		}

		entries.push({
			account: emptyEntry.account,
			amount: residuals[currency].times(-1),
			currency,
		});
	}

	const index = record.entries.indexOf(emptyEntry);
	record.entries.splice(index, 1, ...entries);

	for (let i = 0; i < entries.length; i++) {
		accumulateAmounts(residuals, postUnpricedEntry(record, entries[i]));
	}
}

function assertNoResiduals(record, residuals) {
	const remaining = [];

	for (const currency in residuals) {
		if (!residuals[currency].eq(0)) {
			remaining.push(`${residuals[currency].toString()} ${currency}`);
		}
	}

	if (remaining.length) {
		throw new Error(`${record.line}: doesn't balance to 0 (${remaining.join(', ')})`);
	}
}

function addAmount(target, currency, amount) {
	target[currency] ??= new Big(0);
	target[currency] = target[currency].plus(amount);
}

function accumulateAmounts(target, source) {
	for (const currency in source) {
		addAmount(target, currency, source[currency]);
	}
}

function recomputeRollups(accounts) {
	function collectAccountInventory(target, account) {
		accumulateAmounts(target.currencies, account.currencies);
		for (const commodity in account.lots) {
			target.lots[commodity] ??= [];
			target.lots[commodity].push(...account.lots[commodity]);
		}

		for (let i = 0; i < account.children.length; i++) {
			collectAccountInventory(target, account.children[i]);
		}
	}

	function refreshRollup(account) {
		if (!account.children.length) {
			account.rolled = undefined;
			return;
		}

		const rolled = {
			currencies: {},
			lots: {},
		};

		for (let i = 0; i < account.children.length; i++) {
			refreshRollup(account.children[i]);
		}

		collectAccountInventory(rolled, account);
		account.rolled = rolled;
	}

	accounts.filter(account => !account.parent).forEach(refreshRollup);
}

export { parse, balance, recomputeRollups };
