import { request } from './api.js';
import { date_input, el, empty, route_link } from './components.js';
import { router } from './router.js';

function controls(route) {
	const form = el('form', { className: 'filters' }, [
		date_input('from', route.from, 'dal'), date_input('to', route.to, 'al'), el('button', {}, 'mostra'),
	]);
	if (route.from || route.to) form.append(route_link('×', router.href({ view: 'analysis' }), 'clear'));
	form.addEventListener('submit', event => {
		event.preventDefault();
		const data = new FormData(form);
		router.navigate({ view: 'analysis', from: data.get('from'), to: data.get('to') });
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
		.attr('aria-label', 'Transazioni per giorno');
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

async function analysis_page(route) {
	const [payload, d3] = await Promise.all([
		request('/api/journal', { from: route.from, to: route.to }),
		import('d3'),
	]);
	if (!payload.records.length) {
		return { file: payload.file, controls: controls(route), content: empty('Nessuna transazione.') };
	}
	const postings = payload.records.reduce((total, record) => total + record.entries.length, 0);
	const days = new Set(payload.records.map(record => record.date.slice(0, 10))).size;
	const chart = el('div', { className: 'chart' });
	const content = el('div', { className: 'analysis' }, [
		el('div', { className: 'facts' }, [
			el('div', {}, [el('strong', {}, payload.records.length), el('span', {}, 'transazioni')]),
			el('div', {}, [el('strong', {}, postings), el('span', {}, 'movimenti')]),
			el('div', {}, [el('strong', {}, days), el('span', {}, 'giorni attivi')]),
		]),
		el('section', { className: 'chart-section' }, [el('h2', {}, 'Attività'), chart]),
	]);
	return {
		file: payload.file,
		controls: controls(route),
		content,
		mount() {
			const draw = () => draw_activity(d3, chart, payload.records);
			const observer = new ResizeObserver(draw);
			observer.observe(chart);
			draw();
			return () => observer.disconnect();
		},
	};
}

export { analysis_page };
