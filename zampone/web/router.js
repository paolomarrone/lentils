function decode(value) {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

function parse_location({ pathname, search }) {
	const parts = pathname.split('/').filter(Boolean).map(decode);
	const query = new URLSearchParams(search);
	if (parts[0] === 'accounts' && parts[1]) {
		return {
			view: 'account', accountId: parts.slice(1).join('/'), commodity: query.get('commodity') ?? '',
			from: query.get('from') ?? '', to: query.get('to') ?? '',
		};
	}
	if (parts[0] === 'journal') {
		return {
			view: 'journal', text: query.get('text') ?? '', accountId: query.get('account') ?? '', tag: query.get('tag') ?? '',
			from: query.get('from') ?? '', to: query.get('to') ?? '',
		};
	}
	if (parts[0] === 'analysis') {
		if (!query.get('account')) return { view: 'accounts', at: query.get('to') ?? '', normalize: true };
		return {
			view: 'account', accountId: query.get('account'), commodity: query.get('commodity') ?? '',
			from: query.get('from') ?? '', to: query.get('to') ?? '', normalize: true,
		};
	}
	return { view: 'accounts', at: query.get('at') ?? '', normalize: pathname !== '/accounts' };
}

function location_for(route) {
	const query = new URLSearchParams();
	let path = '/accounts';
	if (route.view === 'account') {
		path = `/accounts/${encodeURIComponent(route.accountId)}`;
		if (route.commodity) query.set('commodity', route.commodity);
		if (route.from) query.set('from', route.from);
		if (route.to) query.set('to', route.to);
	} else if (route.view === 'journal') {
		path = '/journal';
		if (route.text) query.set('text', route.text);
		if (route.accountId) query.set('account', route.accountId);
		if (route.tag) query.set('tag', route.tag);
		if (route.from) query.set('from', route.from);
		if (route.to) query.set('to', route.to);
	} else if (route.at) {
		query.set('at', route.at);
	}
	const suffix = query.toString();
	return suffix ? `${path}?${suffix}` : path;
}

function create_router() {
	let listener = () => {};
	return {
		current: () => parse_location(window.location),
		href: location_for,
		navigate(route, { replace = false } = {}) {
			const next = location_for(route);
			if (`${location.pathname}${location.search}` !== next) {
				history[replace ? 'replaceState' : 'pushState'](null, '', next);
			}
			listener(parse_location(window.location));
		},
		visit(url) {
			history.pushState(null, '', url);
			listener(parse_location(window.location));
		},
		listen(handler) {
			listener = handler;
			window.addEventListener('popstate', () => listener(parse_location(window.location)));
		},
	};
}

export const router = create_router();
export { parse_location, location_for };
