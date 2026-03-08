const menuItems = [
	{ href: '#/dashboard', label: 'Overview', note: 'At a glance' },
	{ href: '#/journal', label: 'Journal', note: 'Entries and postings' },
	{ href: '#/accounts', label: 'Accounts', note: 'Tree and balances' },
	{ href: '#/reports', label: 'Reports', note: 'Analysis and exports' },
	{ href: '#/settings', label: 'Settings', note: 'Files and preferences' },
];

class AppSidebar extends HTMLElement {
	connectedCallback() {
		this.handleRouteChange = () => this.updateActiveLink();
		window.addEventListener('hashchange', this.handleRouteChange);
		this.render();
	}

	disconnectedCallback() {
		window.removeEventListener('hashchange', this.handleRouteChange);
	}

	render() {
		this.innerHTML = `
			<aside class="sidebar">
				<div class="sidebar__section">
					<p class="eyebrow">Workspace</p>
					<div class="sidebar__card">
						<h2>Single-page app foundation</h2>
						<p>Static HTML, CSS, and JavaScript organized into components and views.</p>
					</div>
				</div>
				<nav class="sidebar__nav" aria-label="Primary">
					${menuItems.map(item => `
						<a class="sidebar__link" href="${item.href}" data-route="${item.href}">
							<span class="sidebar__label">${item.label}</span>
							<span class="sidebar__note">${item.note}</span>
						</a>
					`).join('')}
				</nav>
			</aside>
		`;

		this.updateActiveLink();
	}

	updateActiveLink() {
		const currentHash = window.location.hash || '#/dashboard';
		const links = this.querySelectorAll('[data-route]');

		for (const link of links) {
			const isActive = link.dataset.route === currentHash;
			link.classList.toggle('is-active', isActive);
			link.setAttribute('aria-current', isActive ? 'page' : 'false');
		}
	}
}

customElements.define('app-sidebar', AppSidebar);
