import { account_page, accounts_page } from './accounts.js';
import { analysis_page } from './analysis.js';
import { journal_page } from './journal.js';
import { el } from './components.js';
import { router } from './router.js';

const els = {
	alert: document.querySelector('#alert'),
	content: document.querySelector('#content'),
	context: document.querySelector('#context'),
	controls: document.querySelector('#controls'),
	file: document.querySelector('#fileName'),
	nav: Array.from(document.querySelectorAll('nav [data-view]')),
};

const pages = {
	account: account_page,
	accounts: accounts_page,
	analysis: analysis_page,
	journal: journal_page,
};

let renderId = 0;
let cleanup = () => {};

function show_error(error) {
	console.error(error);
	els.alert.textContent = error.message || 'Unexpected error.';
	els.alert.hidden = false;
	els.content.replaceChildren(el('p', { className: 'error' }, els.alert.textContent));
}

async function apply_route(route) {
	const current = ++renderId;
	cleanup();
	cleanup = () => {};
	els.alert.hidden = true;
	els.content.setAttribute('aria-busy', 'true');
	try {
		const page = await pages[route.view](route);
		if (current !== renderId) return;
		els.file.textContent = page.file;
		els.context.textContent = page.context ?? '';
		els.controls.replaceChildren(page.controls ?? '');
		els.content.replaceChildren(page.content);
		els.nav.forEach(link => link.classList.toggle('active', link.dataset.view === (route.view === 'account' ? 'accounts' : route.view)));
		document.title = route.view === 'account' ? `${route.accountId} · zampone` : 'zampone';
		cleanup = page.mount?.() ?? (() => {});
		if (route.normalize) router.navigate(route, { replace: true });
	} catch (error) {
		if (current === renderId) show_error(error);
	} finally {
		if (current === renderId) els.content.removeAttribute('aria-busy');
	}
}

document.addEventListener('click', event => {
	const link = event.target.closest('a[data-route]');
	if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
	event.preventDefault();
	router.visit(`${link.pathname}${link.search}`);
});

router.listen(apply_route);
apply_route(router.current());
