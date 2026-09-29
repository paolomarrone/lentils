import Big from './big.mjs';

// Build a register from an evaluated ledger.
function register({ accounts, statements }, accountId, from, to) {
	if (!accounts.some(account => account.id === accountId)) {
		throw new Error(`Unknown account: ${accountId}`);
	}

	const totals = Object.create(null);
	const rows = [];
	for (const statement of statements) {
		if (to && statement.date >= to) break;
		if (statement.type !== 'record') continue;
		for (const entry of statement.entries) {
			if (entry.account !== accountId && !entry.account.startsWith(`${accountId}:`)) continue;
			totals[entry.commodity] = (totals[entry.commodity] ?? new Big(0)).plus(entry.amount);
			if (from && statement.date < from) continue;
			rows.push({
				source: statement.source,
				line: statement.line,
				date: statement.date,
				info: statement.info,
				entry,
				balance: totals[entry.commodity],
			});
		}
	}
	return rows;
}

export { register };
