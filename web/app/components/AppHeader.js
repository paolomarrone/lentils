import { appState } from '../state.js';

class AppHeader extends HTMLElement {
	connectedCallback() {
		this.handleStateChange = state => {
			this.state = state;
			this.render();
		};
		this.unsubscribe = appState.subscribe(this.handleStateChange);
		this.render();
	}

	disconnectedCallback() {
		this.unsubscribe?.();
	}

	render() {
		const state = this.state ?? appState.snapshot;
		const statusText = state.error
			? 'Parse error'
			: state.ledger
				? `${state.ledger.statements.length} statements parsed`
				: 'No ledger loaded';

		this.innerHTML = `
			<header class="topbar">
				<div class="topbar__brand">
					<div class="topbar__mark">L</div>
					<div class="topbar__titles">
						<p class="eyebrow">Lentils</p>
						<h1>Ledger Workbench</h1>
					</div>
				</div>
				<div class="topbar__status">
					<div class="status-pill">
						<span class="status-pill__dot"></span>
						${statusText}
					</div>
					<label class="topbar__action">
						<span>Import Ledger</span>
						<input class="topbar__file-input" type="file" accept=".lentils,.txt,text/plain">
					</label>
				</div>
			</header>
		`;

		const input = this.querySelector('.topbar__file-input');
		input?.addEventListener('change', async event => {
			const [file] = event.target.files;
			if (!file) {
				return;
			}

			await appState.importFile(file);
			event.target.value = '';
		});
	}
}

customElements.define('app-header', AppHeader);
