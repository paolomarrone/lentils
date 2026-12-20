import { accounts_route, location_for } from './router.js';

function el(tag, props = {}, content) {
	const node = document.createElement(tag);
	for (const [name, value] of Object.entries(props)) {
		if (name === 'className') node.className = value;
		else node.setAttribute(name, value);
	}
	const children = Array.isArray(content) ? content : content === undefined ? [] : [content];
	for (const child of children) node.append(child instanceof Node ? child : document.createTextNode(String(child)));
	return node;
}

function route_link(label, href, className = '') {
	return el('a', { href, 'data-route': '', className }, label);
}

function account_link(accountId, route) {
	const href = location_for(accounts_route(route, accountId));
	const parts = accountId.split(':');
	const link = route_link(parts.shift(), href);
	for (const part of parts) link.append(':', el('wbr'), part);
	return link;
}

function reference_link(reference, route) {
	// Related documents and payments can span different periods and accounts.
	const href = location_for({ view: 'journal', mode: route.mode, commodity: route.commodity, tags: [reference] });
	const link = route_link(reference, href, 'tag');
	link.title = 'Show all entries for ' + reference;
	return link;
}

function empty(message) {
	return el('p', { className: 'empty' }, message);
}

function date_text(value) {
	if (value.endsWith('T00:00:00.000Z')) return value.slice(0, 10);
	return value.slice(0, value.endsWith(':00.000Z') ? 16 : 19).replace('T', ' ');
}

export { el, route_link, account_link, reference_link, empty, date_text };
