class LentilsApp extends HTMLElement {
	connectedCallback() {
		this.render();
	}

	render() {
		this.innerHTML = `
			<div class="app-shell">
				<app-header></app-header>
				<app-sidebar></app-sidebar>
				<main class="app-main">
					<app-router></app-router>
				</main>
			</div>
		`;
	}
}

customElements.define('lentils-app', LentilsApp);
