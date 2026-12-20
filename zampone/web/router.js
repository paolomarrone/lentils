function decode(value) {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

function journal_tags(query) {
	const tags = new Set();
	for (const tag of query.getAll('tag')) {
		if (!tag || tag === '#' || tag === '^') continue;
		tags.add(tag === '!' || tag.startsWith('^') || tag.startsWith('#') ? tag : '#' + tag);
	}
	return [...tags];
}

function parse_location({ pathname, search }) {
	const parts = pathname.split('/').filter(Boolean).map(decode);
	const query = new URLSearchParams(search);
	const range = { from: query.get('from') ?? '', to: query.get('to') ?? '' };
	if (query.has('mode')) range.mode = query.get('mode');
	if (query.has('commodity')) range.commodity = query.get('commodity');
	const filters = {
		text: query.get('text') ?? '', accountId: query.get('account') ?? '', tags: journal_tags(query),
	};
	const report = query.get('report');
	if (parts[0] === 'journal') {
		return { view: 'journal', ...filters, ...range, ...(report === 'totals' && { report }) };
	}
	const context = {};
	if (filters.text || filters.accountId || filters.tags.length) context.journal = filters;
	if (parts[0] === 'accounts' && parts[1]) {
		if (query.has('unit')) context.unit = query.get('unit');
		return {
			view: 'account', accountId: parts.slice(1).join('/'), commodity: '', ...range, ...context,
		};
	}
	if (report === 'compare' || report === 'holdings') context.report = report;
	return { view: 'accounts', ...range, ...context, normalize: pathname !== '/accounts' };
}

// Keep the journal's account filter separate from the account being viewed.
function accounts_route(route, accountId) {
	const { from, to, commodity, mode } = route;
	const journal = route.view === 'journal' ? route : route.journal;
	return { view: accountId ? 'account' : 'accounts', accountId, from, to, commodity, mode, journal };
}

function journal_route(route) {
	const { from, to, commodity, mode, journal } = route;
	return { view: 'journal', ...journal, from, to, commodity, mode };
}

function location_for(route) {
	const query = new URLSearchParams();
	let path = '/accounts';
	if (route.view === 'account') path = `/accounts/${encodeURIComponent(route.accountId)}`;
	if (route.view === 'journal') path = '/journal';
	if (route.report) query.set('report', route.report);
	if (route.mode) query.set('mode', route.mode);
	if (route.commodity) query.set('commodity', route.commodity);
	if (route.unit && route.view === 'account') query.set('unit', route.unit);
	const filters = route.view === 'journal' ? route : route.journal;
	if (filters) {
		if (filters.text) query.set('text', filters.text);
		if (filters.accountId) query.set('account', filters.accountId);
		for (const tag of filters.tags ?? []) query.append('tag', tag);
	}
	if (route.from) query.set('from', route.from);
	if (route.to) query.set('to', route.to);
	const suffix = query.toString();
	return suffix ? `${path}?${suffix}` : path;
}

function record_id({ source, line }) {
	return `record-${source}:${line}`;
}

export { accounts_route, journal_route, decode, journal_tags, parse_location, location_for, record_id };
