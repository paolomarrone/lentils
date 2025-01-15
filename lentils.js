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
	for (let i = 0; i < lines.length; i++) {
		try {
			var line = lines[i].trim();
			var r;
			var s;
			if (line == "") {
				continue;
			}
			else if (r = grammar.open.exec(line)) {
				s = {
					type: "open",
					date: new Date(r.groups.date),
					account: r.groups.account,
					line: i
				};
			}
			else if (r = grammar.close.exec(line)) {
				s = {
					type: "close",
					date: new Date(r.groups.date),
					account: r.groups.account,
					line: i
				};
			}
			else if (r = grammar.balance.exec(line)) {
				s = {
					type: "balance",
					date: new Date(r.groups.date),
					account: r.groups.account,
					amount: r.groups.amount,
					currency: r.groups.currency,
					line: i
				};
			}
			else if (r = grammar.record.exec(line)) {
				s = {
					type: "record",
					date: new Date(r.groups.date),
					info: r.groups.info,
					tags: r.groups.tags,
					entries: [],
					line: i
				};
			}
			else if (r = grammar.entry.exec(line)) {
				if (!s || s.type != "record")
					throw "entry for no record";
				s.entries.push({
					account:  r.groups.account,
					amount:   r.groups.amount,
					currency: r.groups.currency
				});
				continue;
			}
			else {
				throw `invalid line`;
			}
			statements.push(s);
		} catch (e) {
			throw `Parsing error at line ${i}: ${line}. ${e}`;
		}
	}
	return statements.sort((a, b) => a.date - b.date);
}

function analyze(statements) {

	const accounts = {};

	for (let i = 0; i < statements.length; i++) {
		const s = statements[i];
		
		switch (s.type) {
		case "open": {
			let cur = accounts;
			let pre;
			for (const a of s.account.split(':')) {
				pre = cur[a];
				cur = cur[a] = cur[a] ?? {};
			}
			if (pre)
				throw `${s.line}: ${s.account} account already open`;
			break;
		}
		case "close": {
			let cur = accounts;
			let pre;
			for (var a of s.account.split(':')) {
				pre = cur;
				cur = cur[a];
				if (!cur)
					throw `${s.line}: closing invalid account`;
			}
			delete pre[a];
		}
		case "record": {

		}
		}
	}
	console.log(accounts)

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

var r = parse(input);
r.forEach(x => console.log(x));
r = analyze(r);