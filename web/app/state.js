import { parse } from '../../lentils.js';

const fallbackSource = `
2000-01-01 open Assets:Cash
2000-01-01 open Equity:Opening
2000-01-01 open Expenses:Supplies

2000-01-02 "Example opening balance"
    Equity:Opening -1000 EUR
    Assets:Cash 1000 EUR

2000-01-03 "Example supplies"
    Assets:Cash -25 EUR
    Expenses:Supplies 25 EUR
`.trim();

class AppState extends EventTarget {
	constructor() {
		super();
		this.source = '';
		this.ledger = null;
		this.error = '';
		this.ready = false;
	}

	get snapshot() {
		return {
			source: this.source,
			ledger: this.ledger,
			error: this.error,
			ready: this.ready,
		};
	}

	async bootstrap() {
		const source = await this.loadInitialSource();
		this.setSource(source);
		this.ready = true;
		this.notify();
	}

	async loadInitialSource() {
		try {
			const response = await fetch('../tests/test.lentils');
			if (!response.ok) {
				return fallbackSource;
			}

			return (await response.text()).trim();
		} catch {
			return fallbackSource;
		}
	}

	setSource(source) {
		this.source = source;

		try {
			this.ledger = parse(source);
			this.error = '';
		} catch (error) {
			this.ledger = null;
			this.error = error.message;
		}

		this.notify();
	}

	async importFile(file) {
		const source = await file.text();
		this.setSource(source);
	}

	subscribe(listener) {
		const handler = event => listener(event.detail);
		this.addEventListener('statechange', handler);
		listener(this.snapshot);
		return () => this.removeEventListener('statechange', handler);
	}

	notify() {
		this.dispatchEvent(new CustomEvent('statechange', {
			detail: this.snapshot,
		}));
	}
}

const appState = new AppState();

export { appState };
