#!/usr/bin/env node

import fs from 'fs';
import { fileURLToPath } from 'url';
import { parse, balance, recomputeRollups } from './lentils.js';
import { format_account_inventory, format_entry } from './lentils-format.js';
import { register } from './lentils-register.js';

const usage = `
	Usage: lentils-cli <command> <file> [account]
	Commands:
	  parse    Parse the ledger file and show parsed transactions
	  balance  Compute and display account balances
	  register Show postings and running balances for an account and its descendants
	           Usage: lentils-cli register <file> <account>
	  help     Show this help message
`;

const commands = new Set(['parse', 'balance', 'register']);

function run(args, io = {}) {
	const log = io.log ?? console.log;
	const error = io.error ?? console.error;
	const existsSync = io.existsSync ?? fs.existsSync;
	const readFileSync = io.readFileSync ?? fs.readFileSync;
	const [command, filePath, accountId] = args;

	if (command === 'help' && args.length === 1) {
		log(usage);
		return 0;
	}

	if (!commands.has(command) || !filePath || args.length !== (command === 'register' ? 3 : 2)) {
		log(usage);
		return 1;
	}

	if (!existsSync(filePath)) {
		error(`Error: File not found: ${filePath}`);
		return 1;
	}

	try {
		const input = readFileSync(filePath, 'utf-8');
		const ledger = parse(input);
		const { statements, accounts, options } = ledger;

		if (command !== 'parse') balance(ledger);
		if (command === 'register') {
			print_register(register(ledger, accountId), log);
		} else {
			recomputeRollups(accounts);
			print_statements(options, statements, log);
			print_accounts(accounts, log);
		}
	} catch (caught_error) {
		error(caught_error);
		return 1;
	}

	return 0;
}

function is_main_module() {
	const entry = process.argv[1];
	return entry && fs.existsSync(entry) && fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url));
}

if (is_main_module()) {
	process.exit(run(process.argv.slice(2)));
}

function print_statements(options, statements, log = console.log) {
	log("Statements: ");
	for (let o = 0; o < options.length; o++) {
		log(`OPTION "${options[o].name}" "${options[o].value}"`);
	}
	for (let s = 0; s < statements.length; s++) {
		const st = statements[s];
		const date = st.date.toISOString().slice(0, 10);

		if (st.type == 'open') {
			const booking_method = st.booking_method ? ` ${st.booking_method}` : '';
			log(date, `${st.type.toUpperCase()} ${st.account.id}${booking_method}`);
		} else if (st.type == 'close') {
			log(date, st.type.toUpperCase(), st.account.id);
		} else if (st.type == 'balance') {
			log(date, st.type.toUpperCase(), st.account.id, st.commodity, st.amount);
		} else if (st.type == "record") {
			if (st.tags) {
				log(date, st.info, st.tags);
			} else {
				log(date, st.info);
			}
			for (let e = 0; e < st.entries.length; e++) {
				const en = st.entries[e];
				log("\t", en.account.id.padEnd(35, ' '), format_entry(en));
			}
		}
	}
}

function print_accounts(accounts, log = console.log) {
	log('Accounts:');
	accounts.forEach(account => {
		const inventory = format_account_inventory(account.rolled ?? account);
		log(account.id.padEnd(35, ' '), inventory);
	});
}

function print_register(rows, log) {
	log('Date\tDescription\tAccount\tPosting\tBalance');
	for (const { date, info, entry, balance } of rows) {
		log([
			date.toISOString().slice(0, 19).replace('T', ' '), info, entry.account.id,
			format_entry(entry), `${balance.toString()} ${entry.commodity}`,
		].join('\t'));
	}
}

export { run };
