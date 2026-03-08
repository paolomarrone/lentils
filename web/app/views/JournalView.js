class JournalView extends HTMLElement {
	connectedCallback() {
		this.innerHTML = `
			<section class="view">
				<div class="view__hero">
					<div>
						<p class="eyebrow">Journal</p>
						<h2>Parsed statements from live ledger source.</h2>
					</div>
					<p class="view__lede">Edit the source on the left and inspect the parsed statement stream on the right. This is the first step toward a full browser workbench.</p>
				</div>
				<div class="panel-grid panel-grid--split journal-layout">
					<ledger-source-editor></ledger-source-editor>
					<journal-statement-list></journal-statement-list>
				</div>
			</section>
		`;
	}
}

customElements.define('journal-view', JournalView);
