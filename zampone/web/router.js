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
		if (tag && tag !== '#') tags.add(tag.startsWith('#') ? tag : '#' + tag);
	}
	return [...tags];
}

function parse_location({ pathname, search }) {
	const parts = pathname.split('/').filter(Boolean).map(decode);
	const query = new URLSearchParams(search);
	const range = { from: query.get('from') ?? '', to: query.get('to') ?? '' };
	if (parts[0] === 'accounts' && parts[1]) {
		return {
			view: 'account', accountId: parts.slice(1).join('/'), commodity: query.get('commodity') ?? '', ...range,
		};
	}
	if (parts[0] === 'journal') {
		return {
			view: 'journal', text: query.get('text') ?? '', accountId: query.get('account') ?? '',
			tags: journal_tags(query), ...range,
		};
	}
	return { view: 'accounts', ...range, normalize: pathname !== '/accounts' };
}

function location_for(route) {
	const query = new URLSearchParams();
	let path = '/accounts';
	if (route.view === 'account') {
		path = `/accounts/${encodeURIComponent(route.accountId)}`;
		if (route.commodity) query.set('commodity', route.commodity);
	} else if (route.view === 'journal') {
		path = '/journal';
		if (route.text) query.set('text', route.text);
		if (route.accountId) query.set('account', route.accountId);
		for (const tag of route.tags ?? []) query.append('tag', tag);
	}
	if (route.from) query.set('from', route.from);
	if (route.to) query.set('to', route.to);
	const suffix = query.toString();
	return suffix ? `${path}?${suffix}` : path;
}

function record_id({ source, line }) {
	return `record-${source}:${line}`;
}

export { decode, journal_tags, parse_location, location_for, record_id };
