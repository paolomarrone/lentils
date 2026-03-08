class DashboardView extends HTMLElement {
	connectedCallback() {
		this.innerHTML = `
			<section class="view">
				<div class="view__hero">
					<div>
						<p class="eyebrow">Overview</p>
						<h2>Ledger state, recent movement, and workflow entry points.</h2>
					</div>
					<p class="view__lede">
						This shell gives us the permanent layout and routing foundation. Real data panels can now replace these placeholders without changing the app frame.
					</p>
				</div>
				<div class="panel-grid">
					<section class="panel panel--accent">
						<p class="panel__label">Current File</p>
						<h3>No ledger loaded</h3>
						<p>Next step: connect file loading and parse output into the shell state.</p>
					</section>
					<section class="panel">
						<p class="panel__label">Navigation</p>
						<ul class="plain-list">
							<li>Overview for health and workflow summaries</li>
							<li>Journal for source entries and posting inspection</li>
							<li>Accounts for balances, rollups, and lots</li>
						</ul>
					</section>
					<section class="panel">
						<p class="panel__label">Architecture</p>
						<p>Views are routed through hash URLs and rendered as custom elements inside a fixed app shell.</p>
					</section>
				</div>
			</section>
		`;
	}
}

customElements.define('dashboard-view', DashboardView);
