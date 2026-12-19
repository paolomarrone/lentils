import { accounts_page, account_page } from './accounts.js';
import { journal_page, journal_filters } from './journal.js';
import { el, route_link } from './components.js';
import { decode, location_for, parse_location } from './router.js';
import { calendar_period, period_choices } from './period.js';

const content = document.querySelector('#content');
const form = document.querySelector('#filters');
const search = document.querySelector('#accountSearch');
const pages = {
	accounts: (route, data) => accounts_page(route, data, search),
	account: account_page, journal: journal_page,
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

function commodity_select(value, options = []) {
	const field = el('select', { name: 'commodity', 'aria-label': 'Reference commodity', title: 'Reference commodity' });
	if (value && !options.includes(value)) field.add(new Option(value, value));
	for (const item of options) field.add(new Option(item, item));
	field.value = value;
	return field;
}

function heading(route) {
	const title = document.querySelector('#context');
	title.hidden = route.view !== 'account';
	search.parentElement.hidden = route.view !== 'accounts';
	if (title.hidden) return;
	const parts = route.accountId.split(':');
	const name = parts.pop();
	title.replaceChildren();
	for (let i = 0; i < parts.length; i++) {
		const accountId = parts.slice(0, i + 1).join(':');
		title.append(route_link(parts[i], location_for({ ...route, accountId })), ':', el('wbr'));
	}
	title.append(el('span', {}, name));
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
	form.querySelector('[name=commodity]')?.remove();
	selection.replaceChildren();
	if (route.view === 'journal') {
		selection.append(...journal_filters(route, data, apply_filters));
	} else if (data.commodity || route.commodity) {
		period.before(commodity_select(data.commodity || route.commodity, data.commodities));
	}
	from.value = route.from;
	to.value = route.to;
	reset.href = location.pathname;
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
	heading(route);
	reset.hidden = !location.search;
	for (const link of document.querySelectorAll('nav a')) {
		link.href = location_for({ view: link.dataset.view, from: route.from, to: route.to });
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
		if (!keepFilters || form.dataset.error) filters(route, data);
		update_period(route, data.asOf, keepFilters);
		delete form.dataset.error;
		search.oninput = null;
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
		update_period(route, undefined, keepFilters);
		content.replaceChildren(el('p', { className: 'alert', role: 'alert' }, error.message));
	} finally {
		if (current === revision) content.removeAttribute('aria-busy');
	}
}

function apply_filters(field) {
	clearTimeout(filterTimer);
	const query = new URLSearchParams();
	for (const [name, value] of new FormData(form)) if (value) query.append(name, value);
	const url = location.pathname + (query.size ? '?' + query : '');
	if (location.pathname + location.search + location.hash === url) {
		if (field === 'to' && !query.size) render(true);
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
	if (event.key !== 'Escape') return;
	search.value = '';
	search.oninput?.();
	search.blur();
};
document.addEventListener('keydown', event => {
	if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.target.matches('input, select')) return;
	if (!search.parentElement.hidden) {
		event.preventDefault();
		search.focus();
		search.select();
	}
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
