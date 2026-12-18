import { accounts_page, account_page } from './accounts.js';
import { journal_page } from './journal.js';
import { el, date_input, route_link } from './components.js';
import { decode, location_for, parse_location } from './router.js';

const content = document.querySelector('#content');
const form = document.querySelector('#filters');
const pages = { accounts: accounts_page, account: account_page, journal: journal_page };
const period = document.querySelector('#period');
const selection = document.querySelector('#selection');
const reset = route_link('Clear', '/accounts', 'clear');
let revision = 0;
let filterTimer;
let editing;

function select(name, label, value, options = []) {
	const field = el('select', { name, 'aria-label': label, title: label });
	if (name !== 'commodity') field.add(new Option(label, ''));
	if (value && !options.includes(value)) field.add(new Option(value, value));
	for (const item of options) field.add(new Option(item, item));
	field.value = value;
	return field;
}

function heading(route) {
	const title = document.querySelector('#context');
	if (route.view !== 'account') {
		title.textContent = route.view === 'accounts' ? 'Balances' : 'Journal';
		return;
	}
	const parts = route.accountId.split(':');
	const name = parts.pop();
	title.replaceChildren();
	for (let i = 0; i < parts.length; i++) {
		const accountId = parts.slice(0, i + 1).join(':');
		title.append(route_link(parts[i], location_for({ ...route, accountId })), ':', el('wbr'));
	}
	title.append(el('span', {}, name));
}

function filters(route, data = {}) {
	period.replaceChildren();
	selection.replaceChildren();
	if (route.view === 'accounts') {
		period.append(date_input('at', route.at || data.asOf || '', 'As of'));
	} else {
		if (route.view === 'journal') {
			selection.append(
				el('input', { type: 'search', name: 'text', value: route.text,
					placeholder: 'Search descriptions', 'aria-label': 'Search descriptions' }),
				select('account', 'All accounts', route.accountId, data.accounts),
				select('tag', 'All tags', route.tag, data.tags)
			);
		} else if (data.commodity || route.commodity) {
			period.append(select('commodity', 'Reference commodity', data.commodity || route.commodity, data.commodities));
		}
		period.append(el('div', { className: 'range' }, [
			date_input('from', route.from, 'From'), date_input('to', route.to, 'To'),
		]));
	}
	reset.href = location.pathname;
	reset.textContent = route.view === 'accounts' ? 'Latest' : 'Clear';
	period.append(reset);
}

async function render(keepFilters = false) {
	clearTimeout(filterTimer);
	if (!keepFilters) editing = undefined;
	const current = ++revision;
	const route = parse_location(location);
	if (route.normalize) history.replaceState(null, '', location_for(route));
	const account = route.view === 'account' ? route.accountId : '';
	document.title = `${account || (route.view === 'journal' ? 'Journal' : 'Accounts')} · zampone`;
	heading(route);
	reset.hidden = !location.search;
	for (const link of document.querySelectorAll('nav a')) {
		if (link.dataset.view === (account ? 'accounts' : route.view)) link.setAttribute('aria-current', 'page');
		else link.removeAttribute('aria-current');
	}
	content.setAttribute('aria-busy', 'true');
	try {
		const path = account ? '/register/' + encodeURIComponent(account) : '/' + route.view;
		const response = await fetch('/api' + path + location.search);
		const data = await response.json();
		if (current !== revision) return;
		if (!response.ok) throw new Error(data.error);
		document.querySelector('#fileName').textContent = data.file;
		if (!keepFilters || form.dataset.error) filters(route, data);
		else if (route.view === 'accounts' && !route.at) {
			// A new date may already be in progress when the latest balances arrive.
			const at = form.elements.namedItem('at');
			if (!at.value && !at.validity.badInput) at.value = data.asOf ?? '';
		}
		delete form.dataset.error;
		content.replaceChildren(pages[route.view](route, data));
		if (route.view === 'journal' && location.hash) {
			const target = document.getElementById(decode(location.hash.slice(1)));
			target?.classList.add('selected');
			target?.scrollIntoView({ block: 'center' });
		}
	} catch (error) {
		if (current !== revision) return;
		if (!keepFilters) {
			filters(route);
			form.dataset.error = 'true';
		}
		content.replaceChildren(el('p', { className: 'alert', role: 'alert' }, error.message));
	} finally {
		if (current === revision) content.removeAttribute('aria-busy');
	}
}

function apply_filters(field) {
	clearTimeout(filterTimer);
	const query = new URLSearchParams();
	for (const [name, value] of new FormData(form)) if (value) query.set(name, value);
	const url = location.pathname + (query.size ? '?' + query : '');
	if (location.pathname + location.search + location.hash === url) {
		if (field === 'at' && !query.has('at')) render(true);
		return;
	}
	// A single edit can produce several valid dates or search strings.
	if (field && editing === field) history.replaceState(null, '', url);
	else history.pushState(null, '', url);
	editing = field;
	// Leave the active input in place while the user is typing.
	render(true);
}

form.addEventListener('input', ({ target }) => {
	clearTimeout(filterTimer);
	if (target.validity.badInput) return;
	if (target.tagName === 'SELECT') apply_filters();
	else filterTimer = setTimeout(() => apply_filters(target.name), 200);
});
form.addEventListener('focusin', () => { editing = undefined; });
form.addEventListener('submit', event => {
	event.preventDefault();
	apply_filters(document.activeElement.name);
});

document.addEventListener('click', event => {
	const link = event.target.closest('a[data-route]');
	if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
	event.preventDefault();
	if (link.href !== location.href) history.pushState(null, '', link.href);
	window.scrollTo(0, 0);
	render();
});
window.addEventListener('popstate', () => render());
render();
