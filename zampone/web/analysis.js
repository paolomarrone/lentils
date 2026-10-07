import { request } from './api.js';
import { date_input, el, route_link } from './components.js';
import { router } from './router.js';

function option(value, selected) {
	return el('option', { value, ...(selected ? { selected: '' } : {}) }, value);
}

function controls(route, accounts, commodities, accountId, commodity) {
	const account = el('select', { name: 'account', 'aria-label': 'Account', title: 'Account' },
		[...accounts].sort((left, right) => left.id.localeCompare(right.id, 'en'))
			.map(value => option(value.id, value.id === accountId)));
	const currency = el('select', { name: 'commodity', 'aria-label': 'Reference commodity', title: 'Reference commodity' },
		commodities.map(value => option(value, value === commodity)));

	const form = el('form', { className: 'filters' }, [
		account, currency, date_input('from', route.from, 'from'), date_input('to', route.to, 'to'),
	]);
	if (route.from || route.to) {
		form.append(route_link('×', router.href({ view: 'analysis', accountId, commodity }), 'clear'));
	}
	form.addEventListener('change', () => form.requestSubmit());
	form.addEventListener('submit', event => {
		event.preventDefault();
		const data = new FormData(form);
		router.navigate({
			view: 'analysis', accountId: data.get('account'), commodity: data.get('commodity'),
			from: data.get('from'), to: data.get('to'),
		});
	});
	return form;
}

function draw_gush(d3, host, data, commodity, from, to) {
	host.replaceChildren();
	const width = Math.max(360, host.clientWidth || 960);
	const height = 380;
	const margin = { top: 44, right: 18, bottom: 38, left: 18 };
	const center = (margin.top + height - margin.bottom) / 2;
	const events = data.events.map(event => ({ ...event, time: new Date(event.date) }));
	const dates = d3.extent(events, event => event.time);
	const start = from ? new Date(from) : d3.utcDay.floor(dates[0]);
	const end = d3.utcDay.offset(to ? new Date(to) : d3.utcDay.floor(dates[1]), 1);
	const x = d3.scaleUtc().domain([start, end]).range([margin.left, width - margin.right]);
	const maximum = d3.max([
		Math.abs(data.initial), Math.abs(data.final),
		...events.flatMap(event => [Math.abs(event.before), Math.abs(event.after)]),
	]) || 1;
	const thickness = d3.scaleLinear().domain([0, maximum]).range([0, 80]);
	const points = [
		{ date: start, balance: data.initial },
		...events.flatMap(event => [
			{ date: event.time, balance: event.before },
			{ date: event.time, balance: event.after },
		]),
		{ date: end, balance: data.final },
	];
	const flowEvents = events.filter(event => event.amount !== 0);

	function interval_for(domain) {
		const days = (domain[1] - domain[0]) / 86400000;
		return days > 730 ? d3.utcMonth : days > 90 ? d3.utcMonday : d3.utcDay;
	}

	function buckets(domain, interval) {
		const values = new Map();
		for (const event of flowEvents) {
			if (event.time < domain[0] || event.time > domain[1]) continue;
			const date = interval.floor(event.time);
			const key = +date;
			const bucket = values.get(key) ?? { date, incoming: 0, outgoing: 0, count: 0 };
			if (event.amount > 0) bucket.incoming += event.amount;
			else bucket.outgoing -= event.amount;
			bucket.count++;
			values.set(key, bucket);
		}
		return [...values.values()];
	}

	const svg = d3.create('svg').attr('viewBox', `0 0 ${width} ${height}`).attr('role', 'img')
		.attr('aria-label', `Gush for ${commodity}`);
	svg.append('defs').append('clipPath').attr('id', 'gush-clip').append('rect')
		.attr('x', margin.left).attr('width', width - margin.left - margin.right)
		.attr('height', height - margin.bottom);
	const plot = svg.append('g').attr('clip-path', 'url(#gush-clip)');
	const axis = svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${height - margin.bottom})`);
	const area = d3.area().curve(d3.curveStepAfter)
		.y0(value => center + thickness(Math.max(0, value.balance)))
		.y1(value => center - thickness(Math.max(0, value.balance)));
	const negativeArea = d3.area().curve(d3.curveStepAfter)
		.y0(value => center + thickness(Math.max(0, -value.balance)))
		.y1(value => center - thickness(Math.max(0, -value.balance)));
	const body = plot.append('path').datum(points).attr('class', 'gush-body');
	const negativeBody = plot.append('path').datum(points).attr('class', 'gush-body negative');
	plot.append('line').attr('class', 'gush-center').attr('x1', margin.left).attr('x2', width - margin.right)
		.attr('y1', center).attr('y2', center);
	const flowLayer = plot.append('g');
	const tooltip = el('div', { className: 'gush-tooltip', hidden: '' });
	host.append(svg.node(), tooltip);

	function show_tooltip(mouse, bucket, interval, flows) {
		flows.classed('dimmed', other => other !== bucket);
		const until = new Date(+interval.offset(bucket.date, 1) - 1);
		const first = bucket.date.toISOString().slice(0, 10);
		const last = until.toISOString().slice(0, 10);
		const period = first === last ? first : `${first} – ${last}`;
		tooltip.hidden = false;
		tooltip.textContent = `${period}\nin  +${amount(bucket.incoming, commodity)}\nout  −${amount(bucket.outgoing, commodity)}\n${bucket.count} movement${bucket.count === 1 ? '' : 's'}`;
		const bounds = host.getBoundingClientRect();
		tooltip.style.left = `${mouse.clientX - bounds.left}px`;
		tooltip.style.top = `${mouse.clientY - bounds.top - 10}px`;
	}

	function update(transform) {
		const scaled = transform.rescaleX(x);
		axis.call(d3.axisBottom(scaled).ticks(Math.max(2, Math.floor(width / 110))).tickSizeOuter(0));
		body.attr('d', area.x(value => scaled(value.date)));
		negativeBody.attr('d', negativeArea.x(value => scaled(value.date)));

		const domain = scaled.domain();
		const interval = interval_for(domain);
		const values = buckets(domain, interval);
		const largest = d3.max(values, value => Math.max(value.incoming, value.outgoing)) || 1;
		const flowHeight = d3.scaleSqrt().domain([0, largest]).range([0, 60]);
		const flows = flowLayer.selectAll('g').data(values, value => +value.date).join(enter => {
			const group = enter.append('g').attr('class', 'gush-flow');
			group.append('rect').attr('class', 'gush-in');
			group.append('rect').attr('class', 'gush-out');
			return group;
		});
		flows.each(function(bucket) {
			const next = interval.offset(bucket.date, 1);
			const left = Math.max(margin.left, scaled(bucket.date));
			const right = Math.min(width - margin.right, scaled(next));
			const horizontal = (left + right) / 2;
			const barWidth = Math.min(18, Math.max(1, right - left - 2));
			const incoming = flowHeight(bucket.incoming);
			const outgoing = flowHeight(bucket.outgoing);
			const group = d3.select(this);
			group.select('.gush-in').attr('x', horizontal - barWidth / 2)
				.attr('y', center - incoming).attr('width', barWidth).attr('height', incoming);
			group.select('.gush-out').attr('x', horizontal - barWidth / 2)
				.attr('y', center).attr('width', barWidth).attr('height', outgoing);
		});
		flows.selectAll('rect').on('mouseenter', (mouse, bucket) => show_tooltip(mouse, bucket, interval, flows))
			.on('mousemove', mouse => {
				const bounds = host.getBoundingClientRect();
				tooltip.style.left = `${mouse.clientX - bounds.left}px`;
				tooltip.style.top = `${mouse.clientY - bounds.top - 10}px`;
			})
			.on('mouseleave', () => {
				flows.classed('dimmed', false);
				tooltip.hidden = true;
			});
	}

	const zoom = d3.zoom().scaleExtent([1, 32])
		.translateExtent([[margin.left, 0], [width - margin.right, height]])
		.extent([[margin.left, 0], [width - margin.right, height]])
		.on('zoom', event => update(event.transform));
	svg.call(zoom).on('dblclick.zoom', null);
	update(d3.zoomIdentity);
}

function fact(value, label) {
	return el('div', {}, [el('strong', {}, value), el('span', {}, label)]);
}

function amount(value, commodity) {
	return `${value.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${commodity}`;
}

async function analysis_page(route) {
	const [payload, account_payload, d3] = await Promise.all([
		request('/api/journal', { from: route.from, to: route.to }),
		request('/api/accounts'),
		import('d3'),
	]);
	const account = account_payload.accounts.find(value => value.id === route.accountId)
		?? account_payload.accounts.find(value => !value.parent)
		?? account_payload.accounts[0];
	const commodities = account_payload.commodities;
	const commodity = commodities.includes(route.commodity) ? route.commodity : commodities[0];
	const valuation = account && commodity
		? await request(`/api/valuation/${encodeURIComponent(account.id)}`, {
			commodity, from: route.from, to: route.to,
		})
		: { opening: '0', incoming: '0', outgoing: '0', market: '0', closing: '0', rows: [], missing: [], at_cost: [], unavailable: [] };
	const gush = {
		initial: Number(valuation.opening), incoming: Number(valuation.incoming),
		outgoing: Number(valuation.outgoing), market: Number(valuation.market), final: Number(valuation.closing),
		events: valuation.rows.map(row => ({
			date: row.date, label: row.description, amount: Number(row.flow),
			before: Number(row.before), after: Number(row.after),
		})),
	};
	const postings = payload.records.reduce((total, record) => total + record.entries.length, 0);
	const days = new Set(payload.records.map(record => record.date.slice(0, 10))).size;
	const content = el('div', { className: 'analysis' }, [
		el('div', { className: 'facts' }, [
			fact(payload.records.length, 'transactions'), fact(postings, 'postings'), fact(days, 'active days'),
		]),
	]);
	let draw = () => {};
	if (account && commodity) {
		const section = el('section', { className: 'chart-section' }, [
			el('h2', {}, `Gush · ${account.id}`),
			el('div', { className: 'gush-facts' }, [
				fact(amount(gush.initial, commodity), 'opening'), fact(amount(gush.incoming, commodity), 'in'),
				fact(amount(gush.outgoing, commodity), 'out'), fact(amount(gush.market, commodity), 'market'),
				fact(amount(gush.final, commodity), 'closing'),
			]),
		]);
		if (valuation.missing.length) {
			section.append(el('p', { className: 'chart-note' }, `Unpriced: ${valuation.missing.join(', ')}`));
		}
		if (valuation.at_cost.length) {
			section.append(el('p', { className: 'chart-note' }, `At cost: ${valuation.at_cost.join(', ')}`));
		}
		if (valuation.unavailable.length) {
			section.append(el('p', { className: 'chart-note' },
				`Price unavailable for part of the range: ${valuation.unavailable.join(', ')}`));
		}
		if (gush.events.length) {
			if (gush.initial < 0 || gush.events.some(event => event.before < 0 || event.after < 0)) {
				section.append(el('p', { className: 'chart-note' }, 'Negative balances are shown in red.'));
			}
			const chart = el('div', { className: 'chart gush' });
			section.append(chart);
			draw = () => draw_gush(d3, chart, gush, commodity, route.from, route.to);
		} else {
			section.append(el('p', { className: 'empty' }, 'No changes.'));
		}
		content.append(section);
	}
	return {
		file: payload.file,
		controls: controls(route, account_payload.accounts, commodities, account?.id, commodity),
		content,
		mount() {
			const observer = new ResizeObserver(draw);
			observer.observe(content);
			return () => observer.disconnect();
		},
	};
}

export { analysis_page };
