import { appState } from '../state.js';

class JournalStatementList extends HTMLElement {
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

		if (state.error) {
			this.innerHTML = `
				<section class="panel panel--error">
					<p class="panel__label">Parse error</p>
					<h3>Ledger source is not valid</h3>
					<pre class="error-block">${escapeHtml(state.error)}</pre>
				</section>
			`;
			return;
		}

		const statements = state.ledger?.statements ?? [];

		this.innerHTML = `
			<section class="panel statement-list">
				<div class="statement-list__head">
					<div>
						<p class="panel__label">Parsed output</p>
						<h3>Statements</h3>
					</div>
					<p class="statement-list__count">${statements.length} items</p>
				</div>
				<div class="statement-list__items">
					${statements.map(statement => renderStatement(statement)).join('')}
				</div>
			</section>
		`;
	}
}

function renderStatement(statement) {
	const date = statement.date.toISOString().slice(0, 10);

	if (statement.type === 'record') {
		return `
			<article class="statement-card">
				<header class="statement-card__head">
					<div>
						<p class="statement-card__meta">${date} · record</p>
						<h4>${escapeHtml(statement.info)}</h4>
					</div>
					${statement.tags ? `<p class="statement-card__tags">${escapeHtml(statement.tags)}</p>` : ''}
				</header>
				<div class="statement-card__entries">
					${statement.entries.map(renderEntry).join('')}
				</div>
			</article>
		`;
	}

	if (statement.type === 'open') {
		return renderDirectiveCard(date, 'open', `${statement.account.id} ${statement.booking_method ?? ''}`.trim());
	}

	if (statement.type === 'close') {
		return renderDirectiveCard(date, 'close', statement.account.id);
	}

	return renderDirectiveCard(
		date,
		'balance',
		`${statement.account.id} ${statement.amount.toString()} ${statement.commodity}`
	);
}

function renderDirectiveCard(date, type, body) {
	return `
		<article class="statement-card statement-card--directive">
			<header class="statement-card__head">
				<div>
					<p class="statement-card__meta">${date} · ${type}</p>
					<h4>${escapeHtml(body)}</h4>
				</div>
			</header>
		</article>
	`;
}

function renderEntry(entry) {
	const priced = entry.cost_commodity ? ` @ ${entry.cost_amount.toString()} ${entry.cost_commodity}` : '';
	const amount = entry.commodity ? `${entry.amount.toString()} ${entry.commodity}${priced}` : '';

	return `
		<div class="entry-row">
			<span class="entry-row__account">${escapeHtml(entry.account.id)}</span>
			<span class="entry-row__amount">${escapeHtml(amount)}</span>
		</div>
	`;
}

function escapeHtml(value) {
	return String(value)
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;');
}

customElements.define('journal-statement-list', JournalStatementList);
