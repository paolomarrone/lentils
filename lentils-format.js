function format_account_inventory(account) {
	const rendered = [];
	const balance_commodities = Object.keys(account.commodities ?? {}).sort();
	const lot_commodities = new Set(Object.keys(account.lots ?? {}));

	for (let i = 0; i < balance_commodities.length; i++) {
		const commodity = balance_commodities[i];
		if (lot_commodities.has(commodity) || account.commodities[commodity].eq(0)) {
			continue;
		}

		rendered.push(format_amount(account.commodities[commodity], commodity));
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
	let rendered = format_amount(lot.amount, lot.commodity);
	rendered += ` @ ${lot.cost_amount.toString()} ${lot.cost_commodity}`;
	rendered += ` (${lot.date.toISOString().slice(0, 10)})`;
	return rendered;
}

function format_entry(entry) {
	if (!entry.commodity) {
		return '';
	}

	let rendered = format_amount(entry.amount, entry.commodity);

	if (entry.cost_commodity) {
		rendered += ` @ ${entry.cost_amount.toString()} ${entry.cost_commodity}`;
	}

	return rendered;
}

function format_amount(amount, commodity) {
	return `${amount.toString()} ${commodity}`;
}

export { format_account_inventory, format_lot, format_entry };
