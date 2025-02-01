#!/bin/node

const grammar = (() => {
	const date    = /(?<date>\d\d\d\d-\d\d-\d\d(?:\s+\d\d:(?:\d\d(?::\d\d)?)?)?)/.source;
	const open    = /open/.source;
	const close   = /close/.source;
	const balance = /balance/.source;
	const info    = /(?<info>"[^\"]+")/.source;
	const account = /(?<account>\w+(?::\w+)*)/.source;
	const value   = /(?<amount>(?:\+|-)?\d+(?:\.\d+)?)\s+(?<currency>[\w\$\£\€\.]+)/.source;
	const tags    = /(?<tags>#\w+(?:\s+#\w+)*)/.source;
	const space   = /\s+/.source;
	const endline = /\s*(?:;.*)?$/.source;

	return {
		open:    new RegExp(`^${date}${space}${open}${space}${account}${endline}`),
		close:   new RegExp(`^${date}${space}${close}${space}${account}${endline}`),
		balance: new RegExp(`^${date}${space}${balance}${space}${account}${space}${value}${endline}`),
		record:  new RegExp(`^${date}${space}${info}(?:${space}${tags})?${endline}`),
		entry:   new RegExp(`^${account}(?:${space}${value})?${endline}`)
	};
})();

function parse (input) {
	const statements = [];
	const lines = input.split('\n');
	let s;
	for (let i = 0; i < lines.length; i++) {
		let line = lines[i].trim();
		let r;
		try {
			if (line == "" || line[0] == ';') {
				continue;
			}
			else if (r = grammar.open.exec(line)) {
				s = {
					type: "open",
					account: r.groups.account
				};
			}
			else if (r = grammar.close.exec(line)) {
				s = {
					type: "close",
					account: r.groups.account,
				};
			}
			else if (r = grammar.balance.exec(line)) {
				s = {
					type: "balance",
					account:  r.groups.account,
					amount:   r.groups.amount,
					currency: r.groups.currency,
				};
			}
			else if (r = grammar.record.exec(line)) {
				s = {
					type: "record",
					info: r.groups.info,
					tags: r.groups.tags,
					entries: [],
				};
			}
			else if (r = grammar.entry.exec(line)) {
				if (s?.type != "record")
					throw "entry for no record";
				s.entries.push({
					account:  r.groups.account,
					amount:   Number(r.groups.amount),
					currency: r.groups.currency
				});
				continue;
			}
			else {
				throw `invalid line`;
			}
			s.date = new Date(r.groups.date);
			s.line = i;
			statements.push(s);
		} catch (e) {
			throw `Parsing error at line ${i}: ${line}. ${e}`;
		}
	}
	return statements.sort((a, b) => a.date - b.date);
}

function balance(statements) {

	const accounts = {};

	for (let i = 0; i < statements.length; i++) {
		const s = statements[i];
		
		switch (s.type) {
		case "open": {
			if (accounts[s.account])
				throw `${s.line}: ${s.account} account already open`;
			accounts[s.account] = {};
			break;
		}
		case "close": {
			if (!accounts[s.account])
				throw `${s.line}: ${s.account} closing invalid account`;
			for (const c in accounts[s.account])
				if (accounts[s.account][c] != 0)
					throw `closing not empty account`
			delete accounts[s.account];
		}
		case "record": {
			const amounts = {};
			let emptyentry;
			for (let e = 0; e < s.entries.length; e++) {
				const entry = s.entries[e];
				if (!accounts[entry.account])
					throw `account not open: ${entry.account}`;
				if (entry.currency)
					amounts[entry.currency] = (amounts[entry.currency] ?? 0) + entry.amount;
				else {
					if (emptyentry)
						throw "too many empty entries: ", s;
					emptyentry = entry;
				}
			}
			if (emptyentry) {
				for (const c in amounts) {
					s.entries.push({
						account:  emptyentry.account,
						amount:   -amounts[c],
						currency: c
					});
					amounts[c] = 0;
				}
				s.entries.splice(s.entries.indexOf(emptyentry), 1);
			}
			let balanced = true;
			for (const c in amounts)
				if (amounts[c] != 0)
					balanced = false;

			if (!balanced) {
				if (Object.keys(amounts) == 2) {
					// TODO: we can infer price here. We can both add it to the future price system,
					//       and "tag" in order to calculate things like the capital gain
				}
				else
					throw "doesn't balance to 0";
			}

			for (let e = 0; e < s.entries.length; e++) {
				const entry = s.entries[e];
				accounts[entry.account][entry.currency] = (accounts[entry.account][entry.currency] ?? 0) + entry.amount;
			}
		}
		}
	}

	return accounts;
}


// Example usage
const input = `
2000-01-01 open Assets:Cash
2000-01-01 open Equity:Opening
2000-01-01 open Expenses:Supplies

2000-01-02 "Example opening balance"
    Equity:Opening -1000 EUR
    Assets:Cash 1000 EUR

2000-01-03 "Example supplies"
    Assets:Cash -25 EUR
    Expenses:Supplies 25 EUR
`;

let r = parse(input);
r.forEach(x => console.log(x));
let accounts = balance(r);
console.log("aaandd");
r.forEach(x => console.log(x));
console.log(accounts);