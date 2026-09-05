function format_account_inventory(account) {
	const rendered = [];
	const balance_commodities = Object.keys(account.commodities ?? {}).sort();

	for (let i = 0; i < balance_commodities.length; i++) {
		const commodity = balance_commodities[i];
		const amount = (account.lots?.[commodity] ?? []).reduce(
			(remaining, lot) => remaining.minus(lot.amount), account.commodities[commodity]
		);
		if (amount.eq(0)) {
			continue;
		}

		rendered.push(format_amount(amount, commodity));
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
	rendered += ` ${format_valuation(lot.amount, {
		amount: lot.cost_amount, total_amount: lot.total_cost_amount, commodity: lot.cost_commodity,
	}, true)}`;
	rendered += ` (${lot.date.toISOString().slice(0, 10)})`;
	return rendered;
}

function format_entry(entry) {
	if (!entry.commodity) {
		return '';
	}

	let rendered = format_amount(entry.amount, entry.commodity);

	if (entry.cost) rendered += ` ${entry.cost.commodity ? format_valuation(entry.amount, entry.cost, true) : '{}'}`;
	if (entry.price) rendered += ` ${format_valuation(entry.amount, entry.price, false)}`;

	return rendered;
}

function format_valuation(quantity, value, cost) {
	const total = !value.amount.times(quantity.abs()).eq(value.total_amount);
	const rendered = format_amount(total ? value.total_amount : value.amount, value.commodity);
	return cost ? (total ? `{{${rendered}}}` : `{${rendered}}`) : `${total ? '@@' : '@'} ${rendered}`;
}

function format_amount(amount, commodity) {
	return `${amount.toString()} ${commodity}`;
}

export { format_account_inventory, format_lot, format_entry };
