#!/usr/bin/env node

import * as runtime from './lentils-runtime.js';
import { evaluate } from './lentils.js';
import { format_account_inventory, format_entry } from './lentils-format.js';
import { load } from './lentils-load.js';
import { register } from './lentils-register.js';

const usage = `
	Usage:
	  lentils-cli parse <file>
	  lentils-cli balance <file> [--at YYYY-MM-DD]
	  lentils-cli register <file> <account> [--from YYYY-MM-DD] [--to YYYY-MM-DD]
	Commands:
	  parse    Parse the ledger file and show parsed transactions
	  balance  Compute and display account balances
	  register Show postings and running balances for an account and its descendants
	  help     Show this help message
`;

function parse_options(args, allowed) {
	if (args.length % 2) return;
	const options = Object.create(null);
	for (let i = 0; i < args.length; i += 2) {
		if (!allowed.includes(args[i]) || options[args[i]] !== undefined) return;
		options[args[i]] = args[i + 1];
	}
	return options;
}

function parse_day(value, next) {
	const iso = `${value}T00:00:00.000Z`;
	const date = new Date(iso);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || isNaN(date) || date.toISOString() !== iso) {
		throw new Error(`Invalid date: ${value}`);
	}
	if (next) date.setUTCDate(date.getUTCDate() + 1);
	return date;
}

function run(args, io = {}) {
	const log = io.log ?? runtime.log;
	const error = io.error ?? runtime.error;
	const existsSync = io.existsSync ?? runtime.exists;
	const readFileSync = io.readFileSync ?? runtime.read_text;
	const [command, filePath, accountId] = args;
	let cli_options;

	if (command === 'help' && args.length === 1) {
		log(usage);
		return 0;
	}

	if (command === 'parse' && args.length === 2) cli_options = Object.create(null);
	if (command === 'balance') cli_options = parse_options(args.slice(2), ['--at']);
	if (command === 'register' && accountId) cli_options = parse_options(args.slice(3), ['--from', '--to']);
	if (!filePath || !cli_options) {
		log(usage);
		return 1;
	}

	if (!existsSync(filePath)) {
		error(`Error: File not found: ${filePath}`);
		return 1;
	}

	try {
		const at = cli_options['--at'] && parse_day(cli_options['--at'], true);
		const from = cli_options['--from'] && parse_day(cli_options['--from']);
		const to = cli_options['--to'] && parse_day(cli_options['--to'], true);
		if (from && to && from >= to) throw new Error('--from must not be after --to');

		const parsed = load(filePath, { readFileSync });
		if (command === 'parse') {
			print_statements(parsed.options, parsed.statements, log);
			return 0;
		}

		let ledger = evaluate(parsed);
		if (at) ledger = evaluate(parsed, { before: at });
		const { accounts } = ledger;
		if (command === 'register') {
			print_register(register(ledger, accountId, from, to), log);
		} else {
			print_statements(ledger.options, ledger.statements, log);
			print_accounts(accounts, log);
		}
	} catch (caught_error) {
		error(caught_error);
		return 1;
	}

	return 0;
}

if (runtime.is_main(import.meta)) {
	runtime.exit(run(runtime.args));
}

function print_statements(options, statements, log = console.log) {
	log("Statements: ");
	for (let o = 0; o < options.length; o++) {
		log(`OPTION "${options[o].name}" "${options[o].value}"`);
	}
	for (let s = 0; s < statements.length; s++) {
		const st = statements[s];
		const iso = st.date.toISOString();
		const date = iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 19).replace('T', ' ');

		if (st.type == 'open') {
			const booking_method = st.booking_method ? ` ${st.booking_method}` : '';
			log(date, `${st.type.toUpperCase()} ${st.account}${booking_method}`);
		} else if (st.type == 'close') {
			log(date, st.type.toUpperCase(), st.account);
		} else if (st.type == 'balance') {
			log(date, st.type.toUpperCase(), st.account, st.commodity, st.amount.toString());
		} else if (st.type == 'price') {
			log(date, st.type.toUpperCase(), st.base, st.amount.toString(), st.quote);
		} else if (st.type == 'commodity') {
			log(date, st.type.toUpperCase(), st.commodity);
			for (const [key, value] of Object.entries(st.properties)) {
				log(`\t${key}: ${JSON.stringify(value)}`);
			}
		} else if (st.type == "record") {
			if (st.tags) {
				log(date, st.info, st.tags);
			} else {
				log(date, st.info);
			}
			for (let e = 0; e < st.entries.length; e++) {
				const en = st.entries[e];
				log("\t", en.account.padEnd(35, ' '), format_entry(en));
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
			date.toISOString().slice(0, 19).replace('T', ' '), info, entry.account,
			format_entry(entry), `${balance.toString()} ${entry.commodity}`,
		].join('\t'));
	}
}

export { run };
