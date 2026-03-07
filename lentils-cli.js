#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import { parse, balance } from './lentils.js';

const usage = `
	Usage: lentils-cli <command> <file>
	Commands:
	  parse   Parse the ledger file and show parsed transactions
	  balance Compute and display account balances
	  help	  Show this help message
`;

const args = process.argv.slice(2);
const commands = new Set(['parse', 'balance', 'help']);

if (args.length === 1 && args[0] === 'help') {
	console.log(usage);
	process.exit(0);
}

if (args.length < 2) {
	console.log(usage);
	process.exit(1);
}

let filePath;
let command;

if (commands.has(args[0])) {
	command = args[0];
	filePath = args[1];
} else {
	console.log(usage);
	process.exit(1);
}

if (!fs.existsSync(filePath)) {
	console.error(`Error: File not found: ${filePath}`);
	process.exit(1);
}

const input = fs.readFileSync(filePath, 'utf-8');

try {
	const { statements, accounts } = parse(input);

	if (command === 'parse') {
		print_statements(statements);
		print_accounts(accounts);
	} else if (command === 'balance') {
		balance(statements);
		print_statements(statements);
		print_accounts(accounts);
	} else {
		console.log(usage);
		process.exit(1);
	}
} catch (error) {
	console.error(error);
	process.exit(1);
}

function print_statements(statements) {
	console.log("Statements: ");
	for (let s = 0; s < statements.length; s++) {
		const st = statements[s];
		if (st.type == 'open' || st.type == 'close') {
			console.log(st.date, st.type.toUpperCase(), st.account.id);
		}
		else if (st.type == 'balance') {
			console.log(st.date, st.type.toUpperCase(), st.account.id, st.currency, st.amount);
		}
		else if (st.type == "record") {
			console.log(st.date, st.info, st.tags ?? "");
			for (let e = 0; e < st.entries.length; e++) {
				const en = st.entries[e];
				console.log("\t", en.account.id.padEnd(35, ' '), (en.currency ?? "").padEnd(5, ' '), en.amount)
			}
		}
	}
}

function print_accounts(accounts) {
	console.log('Accounts:');
	for (let a in accounts) {
		const ac = accounts[a];
		let amounts = "";
		for (let c in ac)
			if (c != "id" && c != "open")
				amounts += c.padEnd(5, ' ') + ((ac[c] ?? "") + "").padEnd(10, ' ');
		console.log(ac.id.padEnd(35, ' '), amounts)
	}
}
