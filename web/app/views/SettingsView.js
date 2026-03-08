class SettingsView extends HTMLElement {
	connectedCallback() {
		this.innerHTML = `
			<section class="view">
				<div class="view__hero">
					<div>
						<p class="eyebrow">Settings</p>
						<h2>App behavior, file hooks, and developer switches.</h2>
					</div>
					<p class="view__lede">This is where persistence, local storage, and import preferences can be introduced later.</p>
				</div>
				<section class="panel form-shell">
					<label class="form-field">
						<span>Ledger source</span>
						<input type="text" value="./tests/test.lentils" readonly>
					</label>
					<label class="form-field">
						<span>Theme direction</span>
						<select>
							<option>Paper ledger</option>
						</select>
					</label>
				</section>
			</section>
		`;
	}
}

customElements.define('settings-view', SettingsView);
