function api_url(path, params = {}) {
	const url = new URL(path, window.location.origin);
	for (const [name, value] of Object.entries(params)) {
		if (value) url.searchParams.set(name, value);
	}
	return `${url.pathname}${url.search}`;
}

async function request(path, params) {
	const response = await fetch(api_url(path, params), { headers: { Accept: 'application/json' } });
	const payload = await response.json();
	if (!response.ok) {
		const error = new Error(payload.error || response.statusText || 'Richiesta fallita.');
		error.status = response.status;
		throw error;
	}
	return payload;
}

export { request };
