class AccountsView extends HTMLElement {
	connectedCallback() {
		this.innerHTML = `
			<section class="view">
				<div class="view__hero">
					<div>
						<p class="eyebrow">Accounts</p>
						<h2>Account tree, balances, and rollups.</h2>
					</div>
					<p class="view__lede">This space is shaped for a navigable tree on the left and selected account detail on the right.</p>
				</div>
				<div class="panel-grid panel-grid--split">
					<section class="panel">
						<p class="panel__label">Tree</p>
						<ul class="tree-list">
							<li>Assets</li>
							<li>Assets:Cash</li>
							<li>Assets:Brokerage</li>
							<li>Income</li>
						</ul>
					</section>
					<section class="panel">
						<p class="panel__label">Inspector</p>
						<h3>Account details will land here</h3>
						<p>Balances, lot inventory, rollups, metadata, and linked journal entries.</p>
					</section>
				</div>
			</section>
		`;
	}
}

customElements.define('accounts-view', AccountsView);
