#!/usr/bin/env node

import * as runtime from './lentils-runtime.js';
import pkg from './package.json' with { type: 'json' };
import { evaluate, parseDay } from './lentils.js';
import { inventory_lines, format_entry } from './lentils-format.js';
import { load } from './lentils-load.js';
import { register } from './lentils-register.js';

const usage = `
	Usage:
	  lentils parse <file>
	  lentils balance <file> [--at YYYY-MM-DD]
	  lentils register <file> <account> [--from YYYY-MM-DD] [--to YYYY-MM-DD]
	  lentils --version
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

function run(args, io = {}) {
	const log = io.log ?? runtime.log;
	const error = io.error ?? runtime.error;
	const existsSync = io.existsSync ?? runtime.exists;
	const readFileSync = io.readFileSync ?? runtime.read_text;
	const [command, filePath, accountId] = args;
	let cli_options;

	if (command === '--version' && args.length === 1) {
		log(`lentils ${pkg.version}`);
		return 0;
	}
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
		const at = cli_options['--at'] && parseDay(cli_options['--at'], true);
		const from = cli_options['--from'] && parseDay(cli_options['--from']);
		const to = cli_options['--to'] && parseDay(cli_options['--to'], true);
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
	for (const option of options) {
		log(`OPTION "${option.name}" "${option.value}"`);
	}
	for (const st of statements) {
		const iso = st.date.toISOString();
		const date = iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : iso.slice(0, 19).replace('T', ' ');

		if (st.type == 'open') {
			const booking_method = st.booking_method ? ` ${st.booking_method}` : '';
			log(date, `${st.type.toUpperCase()} ${st.account}${booking_method}`);
		} else if (st.type == 'close') {
			log(date, st.type.toUpperCase(), st.account);
		} else if (st.type == 'balance') {
			const tolerance = st.tolerance ? ` ~ ${st.tolerance.toFixed()}` : '';
			log(date, st.type.toUpperCase(), st.account, st.commodity, st.amount.toFixed() + tolerance);
		} else if (st.type == 'price') {
			log(date, st.type.toUpperCase(), st.base, st.amount.toFixed(), st.quote);
		} else if (st.type == 'commodity') {
			log(date, st.type.toUpperCase(), st.commodity);
			for (const [key, value] of Object.entries(st.properties)) {
				log(`\t${key}: ${JSON.stringify(value)}`);
			}
		} else if (st.type == 'document') {
			log(date, 'DOCUMENT', st.account, `"${st.path}"`, ...st.tags, ...st.links);
		} else if (st.type == "record") {
			log(date, [st.flag, st.info, ...st.tags, ...st.links].filter(Boolean).join(' '));
			for (const entry of st.entries) {
				log("\t", entry.account.padEnd(35, ' '), format_entry(entry));
			}
		}
	}
}

function print_accounts(accounts, log = console.log) {
	log('Accounts:');
	for (const account of accounts) {
		log(account.id.padEnd(35, ' '), inventory_lines(account.rolled).join(' | '));
	}
}

function print_register(rows, log) {
	log('Date\tDescription\tAccount\tPosting\tBalance');
	for (const { date, info, flag, links, entry, balance } of rows) {
		const description = [flag, info, ...links].filter(Boolean).join(' ');
		log([
			date.toISOString().slice(0, 19).replace('T', ' '), description, entry.account,
			format_entry(entry), `${balance.toFixed()} ${entry.commodity}`,
		].join('\t'));
	}
}

export { run };
