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

function empty(message) {
	return el('p', { className: 'empty' }, message);
}

function date_input(name, value, label) {
	return el('label', {}, [label, el('input', { type: 'date', name, value, title: label })]);
}

function date_text(value) {
	return value.endsWith('T00:00:00.000Z') ? value.slice(0, 10) : value.slice(0, 16).replace('T', ' ');
}

export { el, route_link, empty, date_input, date_text };
