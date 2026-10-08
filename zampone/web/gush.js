import { request } from './api.js';
import { el } from './components.js';

function draw_gush(d3, host, data, commodity, from, to) {
	host.replaceChildren();
	const width = host.clientWidth || 960;
	const height = 280;
	const margin = { top: 44, right: 64, bottom: 38, left: 64 };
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
	const balanceY = d3.scaleLinear().domain([0, maximum]).range([center, center - 80]);
	const tickAmount = value => d3.format(Math.abs(value) >= 1000 ? '.3~s' : '.3~g')(value);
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
		.attr('aria-label', `Balance and flows in ${commodity}`);
	svg.append('text').attr('class', 'axis-label').attr('x', 8).attr('y', 16).text('Balance (absolute)');
	const balanceUnit = svg.append('text').attr('class', 'axis-unit').attr('x', 8).attr('y', 32)
		.text(`${commodity} · `);
	balanceUnit.append('tspan').attr('class', 'balance-positive').text('positive');
	balanceUnit.append('tspan').text(' / ');
	balanceUnit.append('tspan').attr('class', 'balance-negative').text('negative');
	svg.append('text').attr('class', 'axis-label').attr('x', width - 8).attr('y', 16)
		.attr('text-anchor', 'end').text('Flows (+in / −out)');
	const flowUnit = svg.append('text').attr('class', 'axis-unit').attr('x', width - 8).attr('y', 32)
		.attr('text-anchor', 'end');
	svg.append('g').attr('class', 'axis balance-axis').attr('transform', `translate(${margin.left},0)`)
		.call(d3.axisLeft(balanceY).ticks(3).tickFormat(tickAmount).tickSizeOuter(0));
	const flowAxis = svg.append('g').attr('class', 'axis flow-axis')
		.attr('transform', `translate(${width - margin.right},0)`);
	svg.append('defs').append('clipPath').attr('id', 'gush-clip').append('rect')
		.attr('x', margin.left).attr('width', width - margin.left - margin.right)
		.attr('height', height - margin.bottom);
	const plot = svg.append('g').attr('clip-path', 'url(#gush-clip)');
	const axis = svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${height - margin.bottom})`);
	const area = d3.area().curve(d3.curveStepAfter)
		.y0(value => 2 * center - balanceY(Math.max(0, value.balance)))
		.y1(value => balanceY(Math.max(0, value.balance)));
	const negativeArea = d3.area().curve(d3.curveStepAfter)
		.y0(value => 2 * center - balanceY(Math.max(0, -value.balance)))
		.y1(value => balanceY(Math.max(0, -value.balance)));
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
		axis.call(d3.axisBottom(scaled).ticks(Math.max(2, Math.floor((width - margin.left - margin.right) / 110))).tickSizeOuter(0));
		body.attr('d', area.x(value => scaled(value.date)));
		negativeBody.attr('d', negativeArea.x(value => scaled(value.date)));

		const domain = scaled.domain();
		const interval = interval_for(domain);
		const values = buckets(domain, interval);
		const largest = d3.max(values, value => Math.max(value.incoming, value.outgoing)) || 1;
		const flowY = d3.scaleSqrt().domain([-largest, largest]).range([center + 60, center - 60]);
		flowAxis.call(d3.axisRight(flowY).ticks(4)
			.tickFormat(value => value > 0 ? `+${tickAmount(value)}` : tickAmount(value)).tickSizeOuter(0));
		const period = interval === d3.utcMonth ? 'month' : interval === d3.utcMonday ? 'week' : 'day';
		flowUnit.text(`${commodity} / ${period} · sqrt`);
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
			const incoming = flowY(bucket.incoming);
			const outgoing = flowY(-bucket.outgoing);
			const group = d3.select(this);
			group.select('.gush-in').attr('x', horizontal - barWidth / 2)
				.attr('y', incoming).attr('width', barWidth).attr('height', center - incoming);
			group.select('.gush-out').attr('x', horizontal - barWidth / 2)
				.attr('y', center).attr('width', barWidth).attr('height', outgoing - center);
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

async function gush_report(accountId, commodity, from, to) {
	const [valuation, d3] = await Promise.all([
		request(`/api/valuation/${encodeURIComponent(accountId)}`, { commodity, from, to }),
		import('d3'),
	]);
	const gush = {
		initial: Number(valuation.opening), incoming: Number(valuation.incoming),
		outgoing: Number(valuation.outgoing), market: Number(valuation.market), final: Number(valuation.closing),
		events: valuation.rows.map(row => ({
			date: row.date, label: row.description, amount: Number(row.flow),
			before: Number(row.before), after: Number(row.after),
		})),
	};
	const content = el('section', { className: 'chart-section', 'aria-label': 'Account valuation' }, [
		el('div', { className: 'gush-facts' }, [
			fact(amount(gush.initial, commodity), 'opening'), fact(amount(gush.incoming, commodity), 'in'),
			fact(amount(gush.outgoing, commodity), 'out'), fact(amount(gush.market, commodity), 'market'),
			fact(amount(gush.final, commodity), 'closing'),
		]),
	]);
	if (valuation.missing.length) {
		content.append(el('p', { className: 'chart-note' }, `Unpriced: ${valuation.missing.join(', ')}`));
	}
	if (valuation.at_cost.length) {
		content.append(el('p', { className: 'chart-note' }, `At cost: ${valuation.at_cost.join(', ')}`));
	}
	if (valuation.unavailable.length) {
		content.append(el('p', { className: 'chart-note' },
			`Price unavailable for part of the range: ${valuation.unavailable.join(', ')}`));
	}
	let draw = () => {};
	if (gush.events.length) {
		const chart = el('div', { className: 'chart gush' });
		content.append(chart);
		draw = () => draw_gush(d3, chart, gush, commodity, from, to);
	} else {
		content.append(el('p', { className: 'empty' }, 'No changes.'));
	}
	return {
		content,
		mount() {
			const observer = new ResizeObserver(draw);
			observer.observe(content);
			return () => observer.disconnect();
		},
	};
}

export { gush_report };
