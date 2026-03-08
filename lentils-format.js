function format_account_inventory(account) {
	const rendered = [];
	const balance_currencies = Object.keys(account.currencies ?? {}).sort();
	const lot_currencies = new Set(Object.keys(account.lots ?? {}));

	for (let i = 0; i < balance_currencies.length; i++) {
		const currency = balance_currencies[i];
		if (lot_currencies.has(currency) || account.currencies[currency].eq(0)) {
			continue;
		}

		rendered.push(format_amount(account.currencies[currency], currency));
	}

	const commodities = Object.keys(account.lots ?? {}).sort();

	for (let i = 0; i < commodities.length; i++) {
		const lots = account.lots[commodities[i]];

		for (let l = 0; l < lots.length; l++) {
			rendered.push(format_lot(lots[l]));
		}
	}

	return rendered.join(' | ');
}

function format_lot(lot) {
	let rendered = format_amount(lot.amount, lot.currency);
	rendered += ` @ ${lot.cost_amount.toString()} ${lot.cost_currency}`;
	rendered += ` (${lot.date.toISOString().slice(0, 10)})`;
	return rendered;
}

function format_entry(entry) {
	if (!entry.currency) {
		return '';
	}

	let rendered = format_amount(entry.amount, entry.currency);

	if (entry.price_kind) {
		const price_operator = entry.price_kind == 'unit' ? '@' : '@@';
		rendered += ` ${price_operator} ${entry.price_amount.toString()} ${entry.price_currency}`;
	}

	return rendered;
}

function format_amount(amount, currency) {
	return `${amount.toString()} ${currency}`;
}

export { format_account_inventory, format_lot, format_entry };
