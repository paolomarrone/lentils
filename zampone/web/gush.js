import './vendor/d3.min.js';
import Big from '../../big.mjs';
import { el } from './components.js';

const d3 = globalThis.d3;
const day = 86400000;

// Aggregate just the visible interval, including partial weeks and months.
function periods(rows, start, end) {
	const days = (end - start) / day;
	const interval = days > 730 ? d3.utcMonth : days > 90 ? d3.utcMonday : d3.utcDay;
	const unit = interval === d3.utcMonth ? 'month' : interval === d3.utcMonday ? 'week' : 'day';
	const buckets = [];
	for (const row of rows) {
		const time = Date.parse(row.date);
		if (time < start || time >= end) continue;
		let bucket = buckets.at(-1);
		if (!bucket || time >= bucket.end) {
			const date = interval.floor(time);
			bucket = {
				start: Math.max(start, +date), end: Math.min(end, +interval.offset(date, 1)),
				incoming: new Big(0), outgoing: new Big(0), count: 0,
			};
			buckets.push(bucket);
		}
		const flow = new Big(row.flow);
		if (flow.gt(0)) bucket.incoming = bucket.incoming.plus(flow);
		if (flow.lt(0)) bucket.outgoing = bucket.outgoing.minus(flow);
		if (!flow.eq(0)) bucket.count++;
		bucket.balance = row.after;
	}
	return { unit, buckets };
}

function period_label({ start, end }) {
	if (start % day || end % day) {
		const time = d3.utcFormat('%Y-%m-%d %H:%M:%S');
		return `${time(start)} – ${time(end)} UTC`;
	}
	const first = new Date(start).toISOString().slice(0, 10);
	const last = new Date(end - 1).toISOString().slice(0, 10);
	return first === last ? first : `${first} – ${last}`;
}

function draw_gush(host, report, commodity, { from, to }) {
	host.replaceChildren();
	const width = host.clientWidth;
	const height = 280;
	const margin = { top: 44, right: 64, bottom: 38, left: 64 };
	const center = (margin.top + height - margin.bottom) / 2;
	const { rows } = report;
	const start = from ? new Date(from) : d3.utcDay.floor(new Date(rows[0].date));
	const end = d3.utcDay.offset(new Date(to || rows.at(-1).date.slice(0, 10)), 1);
	const x = d3.scaleUtc().domain([start, end]).range([margin.left, width - margin.right]);
	const points = [
		{ date: start, balance: Number(report.opening) },
		...rows.map(row => ({ date: new Date(row.date), balance: Number(row.after) })),
		{ date: end, balance: Number(report.closing) },
	];
	const maximum = d3.max(points, point => Math.abs(point.balance)) || 1;
	const balanceY = d3.scaleLinear().domain([0, maximum]).range([center, center - 80]);
	const tickAmount = value => d3.format(Math.abs(value) >= 1000 ? '.3~s' : '.3~g')(value);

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

	function label(bucket) {
		return `${period_label(bucket)}\nin  +${bucket.incoming.toFixed()} ${commodity}\nout  −${bucket.outgoing.toFixed()} ${commodity}` +
			`\nbalance  ${bucket.balance} ${commodity}\n${bucket.count} movement${bucket.count === 1 ? '' : 's'}`;
	}

	function position(event) {
		const bounds = host.getBoundingClientRect();
		const bar = event.currentTarget.getBoundingClientRect();
		const x = (event.clientX ?? bar.left + bar.width / 2) - bounds.left;
		const y = (event.clientY ?? bar.top) - bounds.top;
		const half = tooltip.offsetWidth / 2;
		tooltip.style.left = `${Math.max(half, Math.min(width - half, x))}px`;
		tooltip.style.top = `${Math.max(tooltip.offsetHeight, y - 10)}px`;
	}

	function update(transform) {
		tooltip.hidden = true;
		const scaled = transform.rescaleX(x);
		axis.call(d3.axisBottom(scaled).ticks(Math.max(2, Math.floor((width - margin.left - margin.right) / 110))).tickSizeOuter(0));
		body.attr('d', area.x(value => scaled(value.date)));
		negativeBody.attr('d', negativeArea.x(value => scaled(value.date)));

		const [start, end] = scaled.domain();
		const { unit, buckets } = periods(rows, start, end);
		const values = buckets.filter(bucket => bucket.count);
		const largest = d3.max(values, value => Math.max(value.incoming, value.outgoing)) || 1;
		const flowY = d3.scaleSqrt().domain([-largest, largest]).range([center + 60, center - 60]);
		flowAxis.call(d3.axisRight(flowY).ticks(4)
			.tickFormat(value => value > 0 ? `+${tickAmount(value)}` : tickAmount(value)).tickSizeOuter(0));
		flowUnit.text(`${commodity} / ${unit} · sqrt`);
		const flows = flowLayer.selectAll('g').data(values, value => value.start).join(enter => {
			const group = enter.append('g').attr('class', 'gush-flow').attr('tabindex', 0);
			group.append('rect').attr('class', 'gush-in');
			group.append('rect').attr('class', 'gush-out');
			return group;
		});
		flows.each(function(bucket) {
			const left = scaled(bucket.start);
			const right = scaled(bucket.end);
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
		flows.classed('dimmed', false).attr('aria-label', label)
			.on('mouseenter focus', (event, bucket) => {
				flows.classed('dimmed', other => other !== bucket);
				tooltip.textContent = label(bucket);
				tooltip.hidden = false;
				position(event);
			})
			.on('mousemove', position)
			.on('mouseleave blur', () => {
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

function mount_gush(host, report, commodity, route) {
	if (!host.isConnected) return;
	const observer = new ResizeObserver(() => {
		if (!host.isConnected) return observer.disconnect();
		draw_gush(host, report, commodity, route);
	});
	observer.observe(host);
}

export { mount_gush, periods, period_label };
