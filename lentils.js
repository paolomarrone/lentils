import Big from './big.mjs';

const grammar = (() => {
	const date     = /\d\d\d\d-\d\d-\d\d(?:\s+\d\d:(?:\d\d(?::\d\d)?)?)?/.source;
	const account  = /\w+(?::\w+)*/.source;
	const number   = /(?:\+|-)?\d+(?:\.\d+)?/.source;
	const currency = /[\w\$\£\€\.]+/.source;
	const info     = /"[^\"]+"/.source;
	const tags     = /#\w+(?:\s+#\w+)*/.source;
	const s        = /\s+/.source;
	const endline  = /\s*(?:;.*)?$/.source;

	return new RegExp(
		`^((?<date>${date})${s}` +
			`((open${s}(?<open_account>${account}))|` +
			`(close${s}(?<close_account>${account}))|` +
			`(balance${s}(?<bal_account>${account})${s}(?<bal_amount>${number})${s}(?<bal_currency>${currency}))|` + 
			`((?<record_info>${info})(${s}(?<record_tags>${tags}))?))` +
		')|' +
		`^((?<entry_account>${account})` +
			`(${s}(?<entry_amount>${number})${s}(?<entry_currency>${currency})` +
				`(${s}@@${s}(?<entry_price_amount>${number})${s}(?<entry_price_currency>${currency}))?` +
			`)?` +
		`)` +
		endline
	);
})();

function parse (input) {
	const statements = [];
	const lines = input.split('\n');
	let s;
	for (let i = 0; i < lines.length; i++) {
		let line = lines[i].trim();
		try {
			if (line == "" || line[0] == ';') {
				continue;
			}
			const r = grammar.exec(line);
			if (!r)
				throw new Error("Invalid line");

			if (r.groups.open_account) {
				s = {
					type: "open",
					account: r.groups.open_account
				};
			}
			else if (r.groups.close_account) {
				s = {
					type: "close",
					account: r.groups.close_account
				};
			}
			else if (r.groups.bal_account) {
				s = {
					type: "balance",
					account:  r.groups.bal_account,
					amount:   new Big(r.groups.bal_amount),
					currency: r.groups.bal_currency,
				};
			}
			else if (r.groups.record_info) {
				s = {
					type: "record",
					info: r.groups.record_info,
					tags: r.groups.record_tags,
					entries: [],
				};
			}
			else if (r.groups.entry_account) {
				if (s?.type != "record")
					throw new Error("entry for no record");
				s.entries.push({
					account:  r.groups.entry_account,
					amount:   r.groups.entry_amount ? new Big(r.groups.entry_amount) : undefined,
					currency: r.groups.entry_currency,
					price_amount: r.groups.entry_price_amount ? new Big(r.groups.entry_price_amount) : undefined,
					price_currency: r.groups.entry_price_currency,
				});
				continue;
			}
			else {
				throw new Error(`invalid line`);
			}
			s.date = new Date(r.groups.date);
			s.line = i + 1;
			statements.push(s);
		} catch (e) {
			throw new Error(`Parsing error at line ${i}: ${line}. ${e}`);
		}
	}
	statements.sort((a, b) => a.date - b.date);
	return {
		statements: statements,
		accounts: parse_accounts(statements)
	};
}

function parse_accounts(statements) {
	const accounts = {};

	for (let i = 0; i < statements.length; i++) {
		const s = statements[i];
		
		switch (s.type) {
		case "open": {
			if (accounts[s.account]?.open)
				throw new Error(`${s.line}: ${s.account} account already open`);
			accounts[s.account] = { id: s.account, open: true };
			s.account = accounts[s.account];
			break;
		}
		case "close": {
			if (!accounts[s.account]?.open)
				throw new Error(`${s.line}: ${s.account} closing invalid account`);
			accounts[s.account].open = false;
			s.account = accounts[s.account];
			break;
		}
		case "balance": {
			if (!accounts[s.account])
				throw new Error(`${s.line}: ${s.account} balancing invalid account`);
			s.account = accounts[s.account];
			break;
		}
		case "record": {
			for (let e = 0; e < s.entries.length; e++) {
				const entry = s.entries[e];
				if (!accounts[entry.account])
					throw new Error(`${s.line}: account not open: ${entry.account}`);
				entry.account = accounts[entry.account];
			}
			break;
		}
		}
	}
	return accounts;
}

function balance(statements) {

	for (let i = 0; i < statements.length; i++) {
		const s = statements[i];
		
		if (s.type == "record") {
			const amounts = {};
			let emptyentry;
			for (let e = 0; e < s.entries.length; e++) {
				const entry = s.entries[e];
				if (entry.currency) {
					amounts[entry.currency] ??= new Big(0);
					amounts[entry.currency] = amounts[entry.currency].plus(entry.amount);
				}
				else {
					if (emptyentry)
						throw new Error(`${s.line}: too many empty entries`);
					emptyentry = entry;
				}
			}
			if (emptyentry) {
				for (const c in amounts) {
					if (amounts[c].eq(0))
						continue;
					s.entries.push({
						account:  emptyentry.account,
						amount:   amounts[c].times(-1), 
						currency: c
					});
					amounts[c] = new Big(0);
				}
				s.entries.splice(s.entries.indexOf(emptyentry), 1);
			}
			let balanced = true;
			for (const c in amounts)
				if (!amounts[c].eq(0))
					balanced = false;

			if (!balanced) {
				if (Object.keys(amounts).filter(ak => !amounts[ak].eq(0)).length >= 2) {
					// TODO: we can infer price here. We can both add it to the future price system,
					//       and "tag" in order to calculate things like the capital gain
					throw new Error(`${s.line}: multicurrency conversion not implemented yet`);
				}
				else
					throw new Error(`${s.line}: doesn't balance to 0`);
			}

			for (let e = 0; e < s.entries.length; e++) {
				const entry = s.entries[e];
				entry.account[entry.currency] ??= new Big(0);
				entry.account[entry.currency] = entry.account[entry.currency].plus(entry.amount);
			}
		}
		else if (s.type == 'balance') {
			const currentBal = s.account[s.currency] || new Big(0);
			if (!currentBal.eq(s.amount)) {
				throw new Error(`${s.line}: balance mismatch. Cur = ${currentBal.toString()} while ${s.amount.toString()} was expected`);
			}
		}
	}
}

export { parse, balance };
