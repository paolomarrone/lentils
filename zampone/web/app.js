import { accounts_page, account_page, totals_table } from './accounts.js';
import { combobox, journal_page, journal_filters } from './journal.js';
import { el, route_link } from './components.js';
import { accounts_route, decode, journal_route, location_for, parse_location } from './router.js';
import { calendar_period, period_choices } from './period.js';
import { fill_table, scroll_to_row } from './table.js';

const content = document.querySelector('#content');
const form = document.querySelector('#filters');
const search = document.querySelector('#accountSearch');
const accountSearch = document.querySelector('.account-search');
const reports = document.querySelector('#reports');
const pages = {
	accounts: (route, data) => accounts_page(route, data, search),
	account: account_page,
	journal: (route, data) => data.totals ? totals_table(route, data.totals, [{}]) : journal_page(route, data),
};
const period = document.querySelector('#period');
const selection = document.querySelector('#selection');
const reset = period.querySelector('.clear');
const dates = period.querySelector('.range');
const calendar = period.querySelector('.calendar');
const part = calendar.querySelector('select');
const year = calendar.querySelector('input');
const { from, to } = form.elements;
let revision = 0;
let filterTimer;
let editing;

function valuation_controls(route, data) {
	const { mode, commodity, commodities } = data;
	const group = el('div', { className: 'valuation-controls', role: 'group', 'aria-label': 'Valuation' });
	const holdings = route.report === 'holdings';
	if (!holdings) {
		for (const label of ['Units', 'Cost', 'Market']) {
			const value = label.toLowerCase();
			const button = el('button', { type: 'button', 'aria-pressed': value === mode }, label);
			button.onclick = () => navigate(location_for({ ...route, mode: value, commodity }));
			group.append(button);
		}
	}
	const native = mode === 'units' && route.view === 'account';
	const label = native ? 'Chart unit' : 'Reference currency';
	const field = el('select', { name: native ? 'unit' : 'commodity', 'aria-label': label, title: label });
	const options = native ? data.units : commodities;
	for (const item of options) field.add(new Option(item, item));
	field.value = native ? data.quote : commodity;
	field.disabled = !options.length || (!native && !holdings && mode === 'units');
	field.onchange = () => navigate(location_for({ ...route, mode, [field.name]: field.value }));
	group.append(field);
	return group;
}

function heading(route) {
	const title = el('h1', { id: 'context' });
	const parts = route.accountId.split(':');
	const name = parts.pop();
	for (let i = 0; i < parts.length; i++) {
		const accountId = parts.slice(0, i + 1).join(':');
		title.append(route_link(parts[i], location_for({ ...route, accountId })), ':', el('wbr'));
	}
	title.append(el('span', {}, name));
	return title;
}

function report_links(route, data) {
	const choices = route.view === 'accounts' ? { '': 'Balances', compare: 'Compare', holdings: 'Holdings' }
		: route.view === 'journal' ? { '': 'Transactions', totals: 'By account' } : {};
	reports.replaceChildren();
	if (route.view === 'account') reports.append(heading(route));
	for (const [report, label] of Object.entries(choices)) {
		const link = route_link(label, location_for({ ...route, report }));
		if ((route.report || '') === report) link.setAttribute('aria-current', 'page');
		reports.append(link);
	}
	if (route.report === 'holdings') reports.append(el('span', {}, 'Open lots · ' + (route.to || data.asOf || 'Latest')));
	if (route.report === 'compare') reports.append(el('span', {}, 'Net changes'));
	if (route.journal) {
		const { text, accountId, tags } = route.journal;
		const label = ['Journal', accountId, text, ...tags].filter(Boolean).join(' · ');
		const clear = route_link('×', location_for({ ...route, journal: undefined }));
		clear.setAttribute('aria-label', 'Clear journal filters');
		reports.append(el('span', { className: 'context' }, [
			route_link(label, location_for(journal_route(route))), clear,
		]));
	}
	if (data.commodity && (route.view !== 'journal' || route.report === 'totals')) {
		reports.append(valuation_controls(route, data));
	}
}

function set_period(range) {
	from.value = range.from;
	to.value = range.to;
	apply_filters();
}

function show_period(unit) {
	for (const button of period.querySelectorAll('.shortcuts button')) {
		button.setAttribute('aria-pressed', button.value === unit);
	}
	dates.hidden = unit !== 'Dates';
	calendar.hidden = !dates.hidden;
	if (calendar.hidden) return;

	part.hidden = unit === 'Year';
	if (!part.hidden && part.getAttribute('aria-label') !== unit) {
		part.setAttribute('aria-label', unit);
		part.replaceChildren();
		const step = unit === 'Quarter' ? 3 : 1;
		for (let month = 0; month < 12; month += step) {
			const label = unit === 'Quarter' ? 'Q' + (month / 3 + 1) :
				new Date(2000, month).toLocaleString('en', { month: 'long' });
			part.add(new Option(label, String(month + 1).padStart(2, '0')));
		}
	}
	year.value = from.value.slice(0, 4);
	part.value = from.value.slice(5, 7);
	year.onchange = part.onchange = () => {
		if (!year.value || !year.validity.valid) year.value = from.value.slice(0, 4);
		const anchor = `${String(year.valueAsNumber).padStart(4, '0')}-${part.value || '01'}-01`;
		set_period(calendar_period(anchor, unit));
	};
}

function update_period(route, latest, keepFilters) {
	if (route.view === 'accounts' && !route.from && !route.to && !to.value && !to.validity.badInput) {
		to.value = latest ?? '';
	}
	const choices = period_choices(route, latest, keepFilters && !dates.hidden);
	show_period(choices.active || 'Dates');
	for (const button of period.querySelectorAll('button')) {
		const unit = button.value;
		const range = choices[unit];
		button.disabled = unit !== 'Dates' && !range;
		button.title = range ? `${range.from} – ${range.to}` : '';
	}
	period.onclick = event => {
		const button = event.target.closest('button');
		if (!button) return;
		const unit = button.value;
		if (unit === 'Dates') return show_period(unit);
		// Read both inputs in case a date edit is still waiting for its timer.
		const range = period_choices({ from: from.value, to: to.value }, latest, !dates.hidden)[unit];
		if (!range) return;
		set_period(range);
		if (unit !== 'Previous' && unit !== 'Next') show_period(unit);
	};
}

function filters(route, data = {}) {
	const tree = route.view === 'accounts' && route.report !== 'holdings';
	const field = tree ? search : combobox('jump', 'Go to account', data.accounts, [], id => {
		navigate(location_for(accounts_route(parse_location(location), id)));
	});
	accountSearch.firstElementChild.replaceWith(field);
	selection.replaceChildren();
	if (route.view === 'journal') {
		selection.append(...journal_filters(route, data, apply_filters));
	}
	from.value = route.from;
	to.value = route.to;
	reset.href = location_for({ ...route, from: '', to: '', text: '', tags: [], journal: undefined,
		accountId: route.view === 'account' ? route.accountId : '' });
	reset.textContent = route.view === 'accounts' ? 'Latest' : 'Clear';
}

async function render(keepFilters = false) {
	clearTimeout(filterTimer);
	if (!keepFilters) editing = undefined;
	const current = ++revision;
	const route = parse_location(location);
	if (route.normalize) history.replaceState(null, '', location_for(route));
	const account = route.view === 'account' ? route.accountId : '';
	document.title = `${account || (route.view === 'journal' ? 'Journal' : 'Accounts')} · zampone`;
	reset.hidden = ![...new URLSearchParams(location.search).keys()].some(key => ['from', 'to', 'text', 'account', 'tag'].includes(key));
	for (const link of document.querySelectorAll('nav a')) {
		link.href = location_for(link.dataset.view === 'journal' ? journal_route(route) : accounts_route(route));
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
		document.querySelector('.brand').href = location_for({ view: 'accounts', mode: route.mode, commodity: route.commodity });
		if (!keepFilters || form.dataset.error) filters(route, data);
		report_links(route, data);
		update_period(route, data.asOf, keepFilters);
		delete form.dataset.error;
		search.oninput = null;
		content.replaceChildren(pages[route.view](route, data));
		if (route.report === 'compare') {
			const scroll = content.firstElementChild;
			scroll.scrollLeft = scroll.scrollWidth;
		}
		if (route.view === 'journal' && location.hash) {
			const target = document.getElementById(decode(location.hash.slice(1)));
			target?.classList.add('selected');
			scroll_to_row(target, 'center');
		}
	} catch (error) {
		if (current !== revision) return;
		reports.replaceChildren();
		if (!keepFilters) {
			filters(route);
			form.dataset.error = 'true';
		}
		update_period(route, undefined, keepFilters);
		content.replaceChildren(el('p', { className: 'alert', role: 'alert' }, error.message));
	} finally {
		if (current === revision) content.removeAttribute('aria-busy');
	}
}

function apply_filters(field) {
	clearTimeout(filterTimer);
	const query = new URLSearchParams(location.search);
	for (const key of ['from', 'to']) query.delete(key);
	if (location.pathname === '/journal') {
		for (const key of ['text', 'account', 'tag']) query.delete(key);
	}
	for (const [name, value] of new FormData(form)) if (value) query.append(name, value);
	const url = location.pathname + (query.size ? '?' + query : '');
	if (location.pathname + location.search + location.hash === url) {
		if (field === 'to') render(true);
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
	if (!target.name) return;
	clearTimeout(filterTimer);
	if (target.validity.badInput) return;
	if (target.tagName === 'SELECT') apply_filters();
	else filterTimer = setTimeout(() => apply_filters(target.name), 200);
});
form.addEventListener('focusin', () => { editing = undefined; });
form.addEventListener('submit', event => {
	event.preventDefault();
	if (document.activeElement === search) return;
	if (document.activeElement === year) return year.blur();
	apply_filters(document.activeElement.name);
});

search.onkeydown = event => {
	if (event.key === 'Enter') {
		event.preventDefault();
		const text = search.value.trim().toLowerCase();
		if (!text) return;
		const match = [...content.querySelectorAll('[data-account]')].find(row => row.dataset.account.toLowerCase().includes(text));
		match?.querySelector('.account-name a').click();
		return;
	}
	if (event.key !== 'Escape') return;
	search.value = '';
	search.oninput?.();
	search.blur();
};
window.addEventListener('beforeprint', fill_table);
document.addEventListener('keydown', event => {
	if ((event.ctrlKey || event.metaKey) && event.key === 'f') fill_table();
	if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.target.matches('input, select')) return;
	event.preventDefault();
	const input = accountSearch.querySelector('input');
	input.focus();
	input.select();
});

function navigate(url) {
	if (new URL(url, location.href).href !== location.href) history.pushState(null, '', url);
	window.scrollTo(0, 0);
	render();
}

document.addEventListener('click', event => {
	const link = event.target.closest('a[data-route]');
	if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
	event.preventDefault();
	navigate(link.href);
});
window.addEventListener('popstate', () => render());
render();
