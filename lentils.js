import Big from './big.mjs';

const grammar = (() => {
	const date       = /\d\d\d\d-\d\d-\d\d(?:\s+\d\d:(?:\d\d(?::\d\d)?)?)?/.source;
	const account    = /\w+(?::\w+)*/.source;
	const number     = /(?:\+|-)?\d+(?:\.\d+)?/.source;
	const currency   = /[\w\$\£\€\.]+/.source;
	const info       = /"[^\"]+"/.source;
	const tags       = /#\w+(?:\s+#\w+)*/.source;
	const booking_method = /AVG|FIFO/.source;
	const s          = /\s+/.source;
	const endline    = /\s*(?:;.*)?$/.source;

	return new RegExp(
		`^(option${s}"booking_method"${s}"(?<option_booking_method>${booking_method})")${endline}|` +
		`^((?<date>${date})${s}` +
			`((open${s}(?<open_account>${account})(?:${s}(?<open_booking_method>${booking_method}))?)|` +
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
	const statements = [];
	const lines = input.split('\n');
	let statement;

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();

		try {
			if (line == "" || line[0] == ';') {
				continue;
			}

			const match = grammar.exec(line);
			if (!match) {
				throw new Error("Invalid line");
			}

			if (match.groups.option_booking_method) {
				statement = {
					type: "option",
					name: "booking_method",
					value: match.groups.option_booking_method,
				};
			}
			else if (match.groups.open_account) {
				statement = {
					type: "open",
					account: match.groups.open_account,
					booking_method: match.groups.open_booking_method,
				};
			}
			else if (match.groups.close_account) {
				statement = {
					type: "close",
					account: match.groups.close_account,
				};
			}
			else if (match.groups.bal_account) {
				statement = {
					type: "balance",
					account: match.groups.bal_account,
					amount: new Big(match.groups.bal_amount),
					currency: match.groups.bal_currency,
				};
			}
			else if (match.groups.record_info) {
				statement = {
					type: "record",
					info: match.groups.record_info,
					tags: match.groups.record_tags,
					entries: [],
				};
			}
			else if (match.groups.entry_account) {
				if (statement?.type != "record") {
					throw new Error("entry for no record");
				}

				statement.entries.push({
					account: match.groups.entry_account,
					amount: match.groups.entry_amount ? new Big(match.groups.entry_amount) : undefined,
					currency: match.groups.entry_currency,
					price_kind: match.groups.entry_price_kind == '@' ? 'unit' : match.groups.entry_price_kind == '@@' ? 'total' : undefined,
					price_amount: match.groups.entry_price_amount ? new Big(match.groups.entry_price_amount) : undefined,
					price_currency: match.groups.entry_price_currency,
				});
				continue;
			}
			else {
				throw new Error("invalid line");
			}

			statement.line = i + 1;
			if (match.groups.date) {
				statement.date = new Date(match.groups.date);
			}
			statements.push(statement);
		} catch (error) {
			throw new Error(`Parsing error at line ${i + 1}: ${line}. ${error}`);
		}
	}

	statements.sort((left, right) => {
		if (left.type == 'option' && right.type != 'option') {
			return -1;
		}
		if (right.type == 'option' && left.type != 'option') {
			return 1;
		}
		if (left.type == 'option' && right.type == 'option') {
			return left.line - right.line;
		}
		return left.date - right.date || left.line - right.line;
	});

	return {
		statements: statements,
		accounts: parse_accounts(statements),
	};
}

function parse_accounts(statements) {
	const accounts = {};
	let default_booking_method = 'AVG';
	let saw_booking_method_option = false;

	for (let i = 0; i < statements.length; i++) {
		const statement = statements[i];

		switch (statement.type) {
		case "option": {
			if (statement.name == 'booking_method') {
				if (saw_booking_method_option) {
					throw new Error(`${statement.line}: booking_method option already set`);
				}
				default_booking_method = statement.value;
				saw_booking_method_option = true;
			}
			break;
		}
		case "open": {
			if (accounts[statement.account]?.open) {
				throw new Error(`${statement.line}: ${statement.account} account already open`);
			}

			accounts[statement.account] = {
				id: statement.account,
				open: true,
				booking_method: statement.booking_method,
				parent: undefined,
				children: [],
				currencies: {},
				lots: {},
				rolled: undefined,
			};
			statement.account = accounts[statement.account];
			break;
		}
		case "close": {
			if (!accounts[statement.account]?.open) {
				throw new Error(`${statement.line}: ${statement.account} closing invalid account`);
			}
			accounts[statement.account].open = false;
			statement.account = accounts[statement.account];
			break;
		}
		case "balance": {
			if (!accounts[statement.account]?.open) {
				throw new Error(`${statement.line}: ${statement.account} balancing invalid account`);
			}
			statement.account = accounts[statement.account];
			break;
		}
		case "record": {
			for (let e = 0; e < statement.entries.length; e++) {
				const entry = statement.entries[e];
				if (!accounts[entry.account]?.open) {
					throw new Error(`${statement.line}: account not open: ${entry.account}`);
				}
				entry.account = accounts[entry.account];
			}
			break;
		}
		}
	}

	link_account_hierarchy(accounts);
	apply_booking_method_inheritance(accounts, default_booking_method);
	const opened_accounts = Object.values(accounts);

	for (let i = 0; i < opened_accounts.length; i++) {
		if (!opened_accounts[i].parent) {
			update_parent_rollups(opened_accounts[i]);
		}
	}

	return accounts;
}

function link_account_hierarchy(accounts) {
	const opened_accounts = Object.values(accounts);

	for (let i = 0; i < opened_accounts.length; i++) {
		opened_accounts[i].parent = undefined;
		opened_accounts[i].children = [];
	}

	for (let i = 0; i < opened_accounts.length; i++) {
		const account = opened_accounts[i];
		let parent;
		let parent_id = account.id;

		while (true) {
			const separator = parent_id.lastIndexOf(':');
			if (separator == -1) {
				break;
			}

			parent_id = parent_id.slice(0, separator);
			if (accounts[parent_id]) {
				parent = accounts[parent_id];
				break;
			}
		}

		if (!parent) {
			continue;
		}

		account.parent = parent;
		parent.children.push(account);
	}

	for (let i = 0; i < opened_accounts.length; i++) {
		opened_accounts[i].children.sort((left, right) => left.id.localeCompare(right.id));
	}
}

function apply_booking_method_inheritance(accounts, default_booking_method) {
	const opened_accounts = Object.values(accounts);

	for (let i = 0; i < opened_accounts.length; i++) {
		if (!opened_accounts[i].parent) {
			propagate_booking_method(opened_accounts[i], default_booking_method);
		}
	}
}

function propagate_booking_method(account, inherited_booking_method) {
	account.booking_method = account.booking_method || inherited_booking_method;

	for (let i = 0; i < account.children.length; i++) {
		propagate_booking_method(account.children[i], account.booking_method);
	}
}

function update_parent_rollups(account) {
	for (let i = 0; i < account.children.length; i++) {
		update_parent_rollups(account.children[i]);
	}

	if (!account.children.length) {
		account.rolled = undefined;
		return;
	}

	account.rolled = {
		currencies: {},
		lots: {},
	};
	accumulate_account_rollup(account.rolled, account);
}

function accumulate_account_rollup(target, account) {
	for (const currency in account.currencies) {
		add_amount_by_currency(target.currencies, currency, account.currencies[currency]);
	}

	for (const commodity in account.lots) {
		target.lots[commodity] ??= [];
		target.lots[commodity].push(...account.lots[commodity]);
	}

	for (let i = 0; i < account.children.length; i++) {
		accumulate_account_rollup(target, account.children[i]);
	}
}

function balance(statements) {
	for (let i = 0; i < statements.length; i++) {
		const statement = statements[i];

		if (statement.type == "record") {
			balance_record(statement);
		}
		else if (statement.type == "balance") {
			const current_balance = statement.account.currencies[statement.currency] || new Big(0);
			if (!current_balance.eq(statement.amount)) {
				throw new Error(`${statement.line}: balance mismatch. Cur = ${current_balance.toString()} while ${statement.amount.toString()} was expected`);
			}
		}
	}

	const root_accounts = [];
	const seen_root_accounts = new Set();

	for (let i = 0; i < statements.length; i++) {
		const statement = statements[i];

		if (statement.type == 'option') {
			continue;
		}

		if (statement.type == 'record') {
			for (let e = 0; e < statement.entries.length; e++) {
				let account = statement.entries[e].account;

				while (account.parent) {
					account = account.parent;
				}

				if (seen_root_accounts.has(account)) {
					continue;
				}

				seen_root_accounts.add(account);
				root_accounts.push(account);
			}
			continue;
		}

		let account = statement.account;

		while (account.parent) {
			account = account.parent;
		}

		if (seen_root_accounts.has(account)) {
			continue;
		}

		seen_root_accounts.add(account);
		root_accounts.push(account);
	}

	for (let i = 0; i < root_accounts.length; i++) {
		update_parent_rollups(root_accounts[i]);
	}
}

function balance_record(record) {
	const residuals = {};
	let empty_entry;

	for (let e = 0; e < record.entries.length; e++) {
		const entry = record.entries[e];

		if (!entry.currency) {
			if (empty_entry) {
				throw new Error(`${record.line}: too many empty entries`);
			}
			empty_entry = entry;
			continue;
		}

		merge_amounts_by_currency(residuals, apply_record_entry(record, entry));
	}

	if (empty_entry) {
		fill_balancing_entry(record, empty_entry, residuals);
	}

	const non_zero_residuals = [];

	for (const currency in residuals) {
		if (!residuals[currency].eq(0)) {
			non_zero_residuals.push(`${residuals[currency].toString()} ${currency}`);
		}
	}

	if (non_zero_residuals.length) {
		throw new Error(`${record.line}: doesn't balance to 0 (${non_zero_residuals.join(', ')})`);
	}
}

function apply_record_entry(record, entry) {
	if (entry.price_kind) {
		validate_priced_entry(entry, record.line);
		if (entry.amount.gt(0)) {
			return apply_priced_purchase(record, entry);
		}

		return apply_priced_sale(record, entry);
	}

	return apply_unpriced_entry(record, entry);
}

function apply_priced_purchase(record, entry) {
	add_account_currency(entry.account, entry.currency, entry.amount);
	const lot = lot_from_priced_entry(record.date, entry);

	if (entry.account.booking_method == 'AVG') {
		merge_avg_lot(entry.account, lot, record.line);
	} else {
		entry.account.lots[lot.currency] ??= [];
		entry.account.lots[lot.currency].push(lot);
	}

	return {
		[entry.price_currency]: entry.price_kind == 'unit' ? entry.price_amount.times(entry.amount.abs()) : entry.price_amount,
	};
}

function apply_priced_sale(record, entry) {
	const quantity = entry.amount.abs();
	const cost_basis_by_currency = entry.account.booking_method == 'FIFO'
		? consume_fifo_lots(entry.account, entry.currency, quantity, record.line)
		: consume_avg_lot(entry.account, entry.currency, quantity, record.line);

	add_account_currency(entry.account, entry.currency, entry.amount);

	for (const currency in cost_basis_by_currency) {
		cost_basis_by_currency[currency] = cost_basis_by_currency[currency].times(-1);
	}

	return cost_basis_by_currency;
}

function apply_unpriced_entry(record, entry) {
	if (entry.amount.lt(0) && available_lot_amount(entry.account.lots[entry.currency] || []).gt(0)) {
		throw new Error(`${record.line}: selling lots without an explicit price is not supported yet`);
	}

	add_account_currency(entry.account, entry.currency, entry.amount);
	return {
		[entry.currency]: entry.amount,
	};
}

function lot_from_priced_entry(date, entry) {
	const cost_amount = entry.price_kind == 'unit' ? entry.price_amount.abs() : entry.price_amount.abs().div(entry.amount.abs());

	return {
		date: new Date(date),
		amount: new Big(entry.amount),
		currency: entry.currency,
		cost_amount: cost_amount,
		cost_currency: entry.price_currency,
	};
}

function validate_priced_entry(entry, line) {
	if (entry.price_amount.lt(0)) {
		throw new Error(`${line}: prices must be positive`);
	}
	if (entry.amount.eq(0)) {
		throw new Error(`${line}: priced postings require non-zero units`);
	}
}

function consume_fifo_lots(account, currency, quantity, line) {
	const lots = account.lots[currency] || [];
	const available = available_lot_amount(lots);

	if (available.lt(quantity)) {
		throw new Error(`${line}: insufficient lots in ${account.id} to sell ${quantity.toString()} ${currency}`);
	}

	let remaining = quantity;
	const cost_by_currency = {};

	for (let i = 0; i < lots.length && remaining.gt(0); ) {
		const lot = lots[i];
		if (!lot.amount.gt(0)) {
			lots.splice(i, 1);
			continue;
		}

		const amount = lot.amount.lt(remaining) ? lot.amount : remaining;

		if (amount.eq(0)) {
			i++;
			continue;
		}

		add_amount_by_currency(cost_by_currency, lot.cost_currency, amount.times(lot.cost_amount));
		lot.amount = lot.amount.minus(amount);
		remaining = remaining.minus(amount);

		if (lot.amount.eq(0)) {
			lots.splice(i, 1);
		} else {
			i++;
		}
	}

	if (!lots.length) {
		delete account.lots[currency];
	}

	return cost_by_currency;
}

function consume_avg_lot(account, currency, quantity, line) {
	const lots = account.lots[currency] || [];
	const cost_by_currency = {};

	if (!lots.length || !lots[0].amount.gt(0)) {
		throw new Error(`${line}: insufficient lots in ${account.id} to sell ${currency}`);
	}

	if (lots.length != 1) {
		throw new Error(`${line}: AVG accounts must keep a single lot per commodity`);
	}

	const lot = lots[0];

	if (lot.amount.lt(quantity)) {
		throw new Error(`${line}: insufficient lots in ${account.id} to sell ${quantity.toString()} ${currency}`);
	}

	add_amount_by_currency(cost_by_currency, lot.cost_currency, quantity.times(lot.cost_amount));
	lot.amount = lot.amount.minus(quantity);
	if (lot.amount.eq(0)) {
		delete account.lots[currency];
	}
	return cost_by_currency;
}

function available_lot_amount(lots) {
	let total = new Big(0);

	for (let i = 0; i < lots.length; i++) {
		if (!lots[i].amount.gt(0)) {
			continue;
		}
		total = total.plus(lots[i].amount);
	}

	return total;
}

function fill_balancing_entry(record, empty_entry, residuals) {
	const fillings = [];

	for (const currency in residuals) {
		if (residuals[currency].eq(0)) {
			continue;
		}

		fillings.push({
			account: empty_entry.account,
			amount: residuals[currency].times(-1),
			currency: currency,
		});
	}

	const index = record.entries.indexOf(empty_entry);
	record.entries.splice(index, 1, ...fillings);

	for (let i = 0; i < fillings.length; i++) {
		merge_amounts_by_currency(residuals, apply_unpriced_entry(record, fillings[i]));
	}
}

function merge_avg_lot(account, lot, line) {
	account.lots[lot.currency] ??= [];
	const lots = account.lots[lot.currency];

	if (!lots.length) {
		lots.push(lot);
		return;
	}

	if (lots.length != 1) {
		throw new Error(`${line}: AVG accounts must keep a single lot per commodity`);
	}

	const current = lots[0];

	if (current.cost_currency != lot.cost_currency) {
		throw new Error(`${line}: cannot average ${lot.currency} lots priced in different currencies`);
	}

	const total_amount = current.amount.plus(lot.amount);
	const total_cost = current.amount.times(current.cost_amount).plus(
		lot.amount.times(lot.cost_amount)
	);

	current.amount = total_amount;
	current.cost_amount = total_cost.div(total_amount);
	current.date = lot.date;
}

function add_account_currency(account, currency, amount) {
	add_amount_by_currency(account.currencies, currency, amount);
}

function add_amount_by_currency(target, currency, amount) {
	target[currency] ??= new Big(0);
	target[currency] = target[currency].plus(amount);
}

function merge_amounts_by_currency(target, source) {
	for (const currency in source) {
		add_amount_by_currency(target, currency, source[currency]);
	}
}

export { parse, balance };
