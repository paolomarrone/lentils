import { accounts_page, account_page } from './accounts.js';
import { journal_page } from './journal.js';
import { el, date_input, route_link } from './components.js';
import { decode, location_for, parse_location } from './router.js';

const content = document.querySelector('#content');
const form = document.querySelector('#filters');
const pages = { accounts: accounts_page, account: account_page, journal: journal_page };
let revision = 0;

function select(name, label, value, options = []) {
	const field = el('select', { name, 'aria-label': label, title: label });
	if (name !== 'commodity') field.add(new Option(label, ''));
	if (value && !options.includes(value)) field.add(new Option(value, value));
	for (const item of options) field.add(new Option(item, item));
	field.value = value;
	return field;
}

function filters(route, data = {}) {
	form.replaceChildren();
	if (route.view === 'accounts') {
		form.append(date_input('at', route.at, 'As of'));
	} else {
		if (route.view === 'journal') {
			form.append(
				el('input', { type: 'search', name: 'text', value: route.text,
					placeholder: 'Search descriptions', 'aria-label': 'Search descriptions' }),
				select('account', 'All accounts', route.accountId, data.accounts),
				select('tag', 'All tags', route.tag, data.tags)
			);
		} else if (data.commodity || route.commodity) {
			form.append(select('commodity', 'Reference commodity', data.commodity || route.commodity, data.commodities));
		}
		form.append(date_input('from', route.from, 'From'), date_input('to', route.to, 'To'));
	}
	form.append(el('button', { type: 'submit' }, 'Apply'));
	if (location.search) form.append(route_link('Clear', location.pathname, 'clear'));
}

async function render() {
	const current = ++revision;
	const route = parse_location(location);
	if (route.normalize) history.replaceState(null, '', location_for(route));
	const account = route.view === 'account' ? route.accountId : '';
	document.title = `${account || (route.view === 'journal' ? 'Journal' : 'Accounts')} · zampone`;
	document.querySelector('#context').textContent = account;
	for (const link of document.querySelectorAll('nav a')) {
		link.classList.toggle('active', link.dataset.view === (account ? 'accounts' : route.view));
	}
	content.setAttribute('aria-busy', 'true');
	try {
		const path = account ? '/register/' + encodeURIComponent(account) : '/' + route.view;
		const response = await fetch('/api' + path + location.search);
		const data = await response.json();
		if (current !== revision) return;
		if (!response.ok) throw new Error(data.error);
		document.querySelector('#fileName').textContent = data.file;
		filters(route, data);
		content.replaceChildren(pages[route.view](route, data));
		if (route.view === 'journal' && location.hash) {
			const target = document.getElementById(decode(location.hash.slice(1)));
			target?.classList.add('selected');
			target?.scrollIntoView({ block: 'center' });
		}
	} catch (error) {
		if (current !== revision) return;
		filters(route);
		content.replaceChildren(el('p', { className: 'alert', role: 'alert' }, error.message));
	} finally {
		if (current === revision) content.removeAttribute('aria-busy');
	}
}

function visit(url) {
	if (location.pathname + location.search + location.hash !== url) history.pushState(null, '', url);
	window.scrollTo(0, 0);
	render();
}

form.addEventListener('submit', event => {
	event.preventDefault();
	const query = new URLSearchParams();
	for (const [name, value] of new FormData(form)) if (value) query.set(name, value);
	visit(location.pathname + (query.size ? '?' + query : ''));
});

document.addEventListener('click', event => {
	const link = event.target.closest('a[data-route]');
	if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
	event.preventDefault();
	visit(link.pathname + link.search + link.hash);
});
window.addEventListener('popstate', render);
render();
