import { request } from './api.js';
import { date_input, el, route_link } from './components.js';
import { router } from './router.js';

function option(value, selected) {
	return el('option', { value, ...(selected ? { selected: '' } : {}) }, value);
}

function controls(route, accounts, commodities, accountId, commodity) {
	const account = el('select', { name: 'account', 'aria-label': 'Account', title: 'Account' },
		accounts.map(value => option(value.id, value.id === accountId)));
	const currency = el('select', { name: 'commodity', 'aria-label': 'Reference commodity', title: 'Reference commodity' },
		commodities.map(value => option(value, value === commodity)));

	const form = el('form', { className: 'filters' }, [
		account, currency, date_input('from', route.from, 'from'), date_input('to', route.to, 'to'),
		el('button', {}, 'show'),
	]);
	if (route.from || route.to) {
		form.append(route_link('×', router.href({ view: 'analysis', accountId, commodity }), 'clear'));
	}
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

function draw_activity(d3, host, records) {
	const data = Array.from(d3.rollup(records, values => values.length, record => record.date.slice(0, 10)),
		([date, count]) => ({ date, count })).sort((left, right) => left.date.localeCompare(right.date));
	const width = Math.max(360, host.clientWidth || 960);
	const height = 320;
	const margin = { top: 18, right: 16, bottom: 38, left: 42 };
	const maxCount = d3.max(data, value => value.count) || 1;
	const tickCount = Math.min(4, maxCount);
	const x = d3.scaleBand().domain(data.map(value => value.date))
		.range([margin.left, width - margin.right]).padding(.2);
	const y = d3.scaleLinear().domain([0, maxCount]).nice()
		.range([height - margin.bottom, margin.top]);
	const step = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(width / 95))));
	const ticks = data.filter((_, index) => index % step === 0).map(value => value.date);
	const svg = d3.create('svg').attr('viewBox', `0 0 ${width} ${height}`).attr('role', 'img')
		.attr('aria-label', 'Transactions per day');
	svg.append('g').attr('class', 'grid').attr('transform', `translate(${margin.left},0)`)
		.call(d3.axisLeft(y).ticks(tickCount).tickSize(-(width - margin.left - margin.right)).tickFormat(''));
	svg.append('g').selectAll('rect').data(data).join('rect')
		.attr('x', value => x(value.date)).attr('y', value => y(value.count))
		.attr('width', x.bandwidth()).attr('height', value => y(0) - y(value.count))
		.append('title').text(value => `${value.date}: ${value.count}`);
	svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${height - margin.bottom})`)
		.call(d3.axisBottom(x).tickValues(ticks).tickSizeOuter(0));
	svg.append('g').attr('class', 'axis').attr('transform', `translate(${margin.left},0)`)
		.call(d3.axisLeft(y).ticks(tickCount).tickFormat(d3.format('d')));
	host.replaceChildren(svg.node());
}

function draw_gush(d3, host, data, commodity) {
	host.replaceChildren();
	const width = Math.max(360, host.clientWidth || 960);
	const height = 380;
	const margin = { top: 44, right: 18, bottom: 38, left: 18 };
	const center = (margin.top + height - margin.bottom) / 2;
	const dates = data.events.map(event => new Date(event.date));
	let [start, end] = d3.extent(dates);
	if (+start === +end) {
		start = new Date(+start - 86400000);
		end = new Date(+end + 86400000);
	}
	const x = d3.scaleUtc().domain([start, end]).range([margin.left, width - margin.right]);
	const maximum = d3.max([
		Math.abs(data.initial), Math.abs(data.final),
		...data.events.flatMap(event => [Math.abs(event.before), Math.abs(event.after), Math.abs(event.amount)]),
	]) || 1;
	const thickness = d3.scaleLinear().domain([0, maximum]).range([0, 92]);
	const flow_width = value => Math.max(1, thickness(Math.abs(value)) * 2);
	const half = balance => thickness(Math.abs(balance));
	const points = [
		{ date: start, balance: data.initial },
		...data.events.flatMap(event => [
			{ date: new Date(event.date), balance: event.before },
			{ date: new Date(event.date), balance: event.after },
		]),
		{ date: end, balance: data.final },
	];

	const svg = d3.create('svg').attr('viewBox', `0 0 ${width} ${height}`).attr('role', 'img')
		.attr('aria-label', `Gush for ${commodity}`);
	svg.append('defs').append('clipPath').attr('id', 'gush-clip').append('rect')
		.attr('x', margin.left).attr('width', width - margin.left - margin.right)
		.attr('height', height - margin.bottom);
	const plot = svg.append('g').attr('clip-path', 'url(#gush-clip)');
	const axis = svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${height - margin.bottom})`);
	const area = d3.area().curve(d3.curveStepAfter)
		.y0(value => center + half(value.balance)).y1(value => center - half(value.balance));
	const body = plot.append('path').datum(points).attr('class', 'gush-body');
	plot.append('line').attr('class', 'gush-center').attr('x1', margin.left).attr('x2', width - margin.right)
		.attr('y1', center).attr('y2', center);
	const flowEvents = data.events.filter(event => Math.abs(event.amount) >= 1e-10);
	const flows = plot.append('g').selectAll('g').data(flowEvents).join('g').attr('class', 'gush-flow');
	const visible = flows.append('path').attr('class', event => event.amount > 0 ? 'gush-in' : 'gush-out')
		.attr('stroke-width', event => flow_width(event.amount));
	const hit = flows.append('path').attr('class', 'gush-hit')
		.attr('stroke-width', event => Math.max(10, flow_width(event.amount)));
	const tooltip = el('div', { className: 'gush-tooltip', hidden: '' });
	host.append(svg.node(), tooltip);

	function path(event, scale) {
		const horizontal = scale(new Date(event.date));
		const edge = event.amount > 0 ? center - half(event.before) : center + half(event.before);
		const outer = event.amount > 0 ? margin.top - 20 : height - margin.bottom + 20;
		const curve = d3.path();
		curve.moveTo(horizontal, outer);
		curve.bezierCurveTo(horizontal, (outer + edge) / 2, horizontal, (outer + edge) / 2, horizontal, edge);
		return curve.toString();
	}

	function update(transform) {
		const scaled = transform.rescaleX(x);
		axis.call(d3.axisBottom(scaled).ticks(Math.max(2, Math.floor(width / 110))).tickSizeOuter(0));
		body.attr('d', area.x(value => scaled(value.date)));
		visible.attr('d', event => path(event, scaled));
		hit.attr('d', event => path(event, scaled));
	}

	flows.on('mouseenter', (mouse, event) => {
		flows.classed('dimmed', other => other.label !== event.label);
		tooltip.hidden = false;
		tooltip.textContent = `${event.label}\n${event.date.slice(0, 10)}  ${event.amount > 0 ? '+' : ''}${event.amount.toLocaleString()} ${commodity}`;
		const bounds = host.getBoundingClientRect();
		tooltip.style.left = `${mouse.clientX - bounds.left}px`;
		tooltip.style.top = `${mouse.clientY - bounds.top - 10}px`;
	}).on('mouseleave', () => {
		flows.classed('dimmed', false);
		tooltip.hidden = true;
	});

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
	const mounts = [];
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
			const chart = el('div', { className: 'chart gush' });
			section.append(chart);
			mounts.push(() => draw_gush(d3, chart, gush, commodity));
		} else {
			section.append(el('p', { className: 'empty' }, 'No changes.'));
		}
		content.append(section);
	}
	if (payload.records.length) {
		const chart = el('div', { className: 'chart' });
		content.append(el('section', { className: 'chart-section' }, [el('h2', {}, 'Activity'), chart]));
		mounts.push(() => draw_activity(d3, chart, payload.records));
	}
	return {
		file: payload.file,
		controls: controls(route, account_payload.accounts, commodities, account?.id, commodity),
		content,
		mount() {
			const draw = () => mounts.forEach(mount => mount());
			const observer = new ResizeObserver(draw);
			observer.observe(content);
			draw();
			return () => observer.disconnect();
		},
	};
}

export { analysis_page };
