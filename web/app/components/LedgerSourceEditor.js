import { appState } from '../state.js';

class LedgerSourceEditor extends HTMLElement {
	connectedCallback() {
		this.handleStateChange = state => {
			this.state = state;
			this.render();
		};
		this.unsubscribe = appState.subscribe(this.handleStateChange);
	}

	disconnectedCallback() {
		this.unsubscribe?.();
	}

	render() {
		const state = this.state ?? appState.snapshot;

		this.innerHTML = `
			<section class="panel source-editor">
				<div class="source-editor__head">
					<div>
						<p class="panel__label">Source</p>
						<h3>Ledger input</h3>
					</div>
					<p class="source-editor__hint">Edits are parsed immediately in the browser.</p>
				</div>
				<label class="source-editor__field">
					<textarea spellcheck="false">${escapeHtml(state.source)}</textarea>
				</label>
			</section>
		`;

		const textarea = this.querySelector('textarea');
		textarea?.addEventListener('input', event => {
			appState.setSource(event.target.value);
		});
	}
}

function escapeHtml(value) {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;');
}

customElements.define('ledger-source-editor', LedgerSourceEditor);
