class ReportsView extends HTMLElement {
	connectedCallback() {
		this.innerHTML = `
			<section class="view">
				<div class="view__hero">
					<div>
						<p class="eyebrow">Reports</p>
						<h2>Read models and analytical outputs.</h2>
					</div>
					<p class="view__lede">Cash flow, holdings, gains, and custom summaries can all sit on top of the same shell.</p>
				</div>
				<div class="panel-grid">
					<section class="panel">
						<p class="panel__label">Planned</p>
						<ul class="plain-list">
							<li>Income statement</li>
							<li>Balance sheet</li>
							<li>Holdings and lots</li>
							<li>Capital gains</li>
						</ul>
					</section>
					<section class="panel panel--muted">
						<p class="panel__label">Exports</p>
						<p>CSV, JSON, and printable views can attach here without changing the navigation frame.</p>
					</section>
				</div>
			</section>
		`;
	}
}

customElements.define('reports-view', ReportsView);
