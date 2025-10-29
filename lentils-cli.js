#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import { parse, balance } from './lentils.js';

const usage = `
	Usage: lentils-cli [file] <command>
	Commands:
	  parse   Parse the ledger file and show parsed transactions
	  balance Compute and display account balances
	  help	  Show this help message
`;

const args = process.argv.slice(2);
if (args.length < 2) {
    console.log(usage);
	process.exit(1);
}

const filePath = args[0];
const command  = args[1];

if (!fs.existsSync(filePath)) {
	console.error(`Error: File not found: ${filePath}`);
	process.exit(1);
}

const input = fs.readFileSync(filePath, 'utf-8');

try {
	const { statements, accounts } = parse(input);
	
	if (command === 'parse') {
		console.log("Accounts:");
		for (let a in accounts)
			console.log(a, ":", accounts[a]);
		console.log('Statements:');
		statements.forEach(s => console.log(s));
	} else if (command === 'balance') {
		balance(statements);
		console.log('Statements:');
		statements.forEach(s => console.log(s));
		console.log('Account Balances:');
		console.log(accounts);
	} else {
		console.log(usage);
		process.exit(1);
	}
} catch (error) {
	console.error(`Error processing ledger file: ${error}`);
	process.exit(1);
}
