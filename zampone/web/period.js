const day = 86400000;
const intervals = { Month: 1, Quarter: 3, Year: 12 };

function iso(date) {
	if (date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999) return date.toISOString().slice(0, 10);
}

function calendar_period(anchor, unit, step = 0) {
	const months = intervals[unit];
	const date = new Date(anchor);
	const month = (Math.floor(date.getUTCMonth() / months) + step) * months;
	date.setUTCMonth(month, 1);
	const from = iso(date);
	date.setUTCMonth(date.getUTCMonth() + months, 0);
	return { from, to: iso(date) };
}

function period_choices({ from, to }, latest, manual = false) {
	const anchor = from || to || latest;
	if (!anchor || iso(new Date(anchor)) !== anchor || (to && iso(new Date(to)) !== to)) return {};
	const choices = {};
	for (const unit of Object.keys(intervals)) {
		const range = calendar_period(anchor, unit);
		choices[unit] = range;
		if (!manual && from === range.from && to === range.to) choices.active = unit;
	}
	if (from && to && from <= to) {
		// A custom period moves by its inclusive number of days.
		const start = Date.parse(from);
		const end = Date.parse(to);
		const span = end - start + day;
		choices.Previous = choices.active ? calendar_period(anchor, choices.active, -1) :
			{ from: iso(new Date(start - span)), to: iso(new Date(start - day)) };
		choices.Next = choices.active ? calendar_period(anchor, choices.active, 1) :
			{ from: iso(new Date(end + day)), to: iso(new Date(end + span)) };
		if (!choices.Previous.from) delete choices.Previous;
		if (!choices.Next.to) delete choices.Next;
	}
	return choices;
}

// The selected interval is the rightmost column. A snapshot ends with
// the month to date, preceded by whole calendar months.
function comparison_periods({ from, to }, latest) {
	const end = to || latest || from;
	if (!end) return [];
	if (!from) {
		const periods = [-3, -2, -1, 0].map(step => calendar_period(end, 'Month', step));
		periods.at(-1).to = end;
		return periods.filter(period => period.from);
	}
	const selected = { from, to: end < from ? from : end };
	const periods = [selected];
	const custom = !period_choices(selected).active;
	while (periods.length < 4) {
		const previous = period_choices(periods[0], undefined, custom).Previous;
		if (!previous) break;
		periods.unshift(previous);
	}
	return periods;
}

export { calendar_period, period_choices, comparison_periods };
