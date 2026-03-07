#!/usr/bin/env node

import fs from 'fs';
import { parse, balance } from './lentils.js';
import { format_account_inventory, format_entry } from './lentils-format.js';

const usage = `
	Usage: lentils-cli <command> <file>
	Commands:
	  parse   Parse the ledger file and show parsed transactions
	  balance Compute and display account balances
	  help	  Show this help message
`;

const [command, filePath] = process.argv.slice(2);
const commands = new Set(['parse', 'balance', 'help']);

if (command === 'help' && !filePath) {
	console.log(usage);
	process.exit(0);
}

if (!commands.has(command) || !filePath) {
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

		if (st.type == 'open') {
			const lot_method = st.account.lot_method == 'AVG' ? '' : ` ${st.account.lot_method}`;
			console.log(st.date, `${st.type.toUpperCase()} ${st.account.id}${lot_method}`);
		} else if (st.type == 'close') {
			console.log(st.date, st.type.toUpperCase(), st.account.id);
		} else if (st.type == 'balance') {
			console.log(st.date, st.type.toUpperCase(), st.account.id, st.currency, st.amount);
		} else if (st.type == "record") {
			console.log(st.date, st.info, st.tags ?? "");
			for (let e = 0; e < st.entries.length; e++) {
				const en = st.entries[e];
				console.log("\t", en.account.id.padEnd(35, ' '), format_entry(en));
			}
		}
	}
}

function print_accounts(accounts) {
	console.log('Accounts:');
	for (let a in accounts) {
		const ac = accounts[a];
		const inventory = format_account_inventory(ac);
		console.log(ac.id.padEnd(35, ' '), inventory);
	}
}
