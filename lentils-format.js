function inventory_lines({ commodities, lots }) {
	const rendered = [];
	for (const commodity of Object.keys(commodities).sort()) {
		let uncosted = commodities[commodity];
		for (const lot of lots[commodity] ?? []) uncosted = uncosted.minus(lot.amount);
		if (!uncosted.eq(0)) rendered.push(format_amount(uncosted, commodity));
	}
	for (const commodity of Object.keys(lots).sort()) {
		for (const lot of lots[commodity]) rendered.push(format_lot(lot));
	}
	return rendered;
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
	return `${amount.toFixed()} ${commodity}`;
}

export { inventory_lines, format_entry };
