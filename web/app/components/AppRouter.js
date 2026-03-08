const routes = {
	'#/dashboard': 'dashboard-view',
	'#/journal': 'journal-view',
	'#/accounts': 'accounts-view',
	'#/reports': 'reports-view',
	'#/settings': 'settings-view',
};

class AppRouter extends HTMLElement {
	connectedCallback() {
		this.handleRouteChange = () => this.render();
		window.addEventListener('hashchange', this.handleRouteChange);
		this.render();
	}

	disconnectedCallback() {
		window.removeEventListener('hashchange', this.handleRouteChange);
	}

	render() {
		const route = routes[window.location.hash] || routes['#/dashboard'];
		this.innerHTML = `<${route}></${route}>`;
	}
}

customElements.define('app-router', AppRouter);
