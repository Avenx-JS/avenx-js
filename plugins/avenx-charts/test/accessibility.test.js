import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import '../../../test/helpers/register-happy-dom.js';
import { Window } from 'happy-dom';
import AvenxCompiler from '../../../lib/compiler.js';
import { BaseChart, ChartArea, ChartBar, ChartLine, chartsPreprocessor, formatValue } from '../src/index.js';

const SALES = [
  { month: 'Jan', north: 1200, south: 0 },
  { month: 'Feb', north: 2543, south: null },
  { month: 'Mar', north: '310.25', south: 'N/A' },
];
const SERIES = ['north', { key: 'south', name: 'South coast' }];

/**
 * Mounts a chart and collects the parts the tests read.
 * @param {typeof BaseChart} ChartClass - Chart class.
 * @param {object} [props] - Props added to the two-series defaults.
 * @param {object} [hostAttributes] - Attributes of the host element.
 * @returns {object} The chart, its host and readers for the rendered ARIA.
 */
function mount(ChartClass, props = {}, hostAttributes = {}) {
  const host = document.createElement('div');
  for (const [name, value] of Object.entries(hostAttributes)) host.setAttribute(name, value);
  document.body.appendChild(host);
  const chart = new ChartClass({}, { data: SALES, x: 'month', y: SERIES, ...props });
  chart.mount(host);
  const svg = host.querySelector('svg');
  return {
    chart,
    host,
    svg,
    aria: (name) => svg.getAttribute(`aria-${name}`),
    // Resolves an idref list the way a browser does.
    textOf: (name) =>
      (svg.getAttribute(`aria-${name}`) || '')
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent)
        .join(' '),
    table: () => host.querySelector('table'),
    rows: () => [...host.querySelectorAll('table tr')].map((tr) => [...tr.children].map((cell) => cell.textContent)),
    remove() {
      chart.unmount();
      host.remove();
    },
  };
}

console.log('🧪 Testing chart accessibility...');

for (const [ChartClass, fallback] of [
  [ChartLine, 'Line chart'],
  [ChartBar, 'Bar chart'],
  [ChartArea, 'Area chart'],
  [BaseChart, 'Chart'],
]) {
  // ARIA wiring and table contents of a two-series chart.
  const full = mount(ChartClass, { title: 'Sales by region', summary: 'North doubled.', 'data-table': true });
  assert.equal(full.svg.getAttribute('role'), 'img');
  assert.equal(full.textOf('labelledby'), 'Sales by region');
  assert.equal(full.textOf('describedby'), 'North doubled.');
  assert.equal(full.aria('label'), null, 'one name only');
  assert.equal(full.svg.hasAttribute('title'), false);
  assert.ok(document.getElementById(full.aria('labelledby')).hidden, 'the name is not read a second time as text');
  assert.ok(document.getElementById(full.aria('describedby')).hidden);

  const table = full.table();
  assert.equal(document.getElementById(full.aria('details')), table, 'the table belongs to the chart');
  assert.equal(full.svg.contains(table), false, 'role="img" would hide a table inside it');
  assert.equal(table.querySelector('caption').textContent, 'Sales by region');
  assert.deepEqual(full.rows(), [
    ['', 'Jan', 'Feb', 'Mar'],
    ['North', '1.2k', '2.5k', '310.3'],
    ['South coast', '0', 'No data', 'No data'],
  ]);
  assert.equal(full.rows()[1][2], formatValue(2543), 'cells are formatted like the axis labels');
  assert.equal(table.querySelectorAll('thead th[scope="col"]').length, 3);
  assert.equal(table.querySelectorAll('tbody th[scope="row"]').length, 2);

  // Hidden without display:none, taken out of the layout, inside the positioned wrapper.
  const box = table.parentElement;
  assert.notEqual(box.style.display, 'none');
  assert.equal(box.style.position, 'absolute');
  assert.equal(box.style.top, '0px');
  assert.equal(box.style.overflow, 'hidden');
  assert.equal(box.closest('.ax-chart-wrapper').style.position, 'relative');
  full.remove();

  // A chart without the new props renders no extra elements.
  const plain = mount(ChartClass);
  assert.equal(plain.svg.getAttribute('role'), 'img');
  assert.equal(plain.aria('label'), fallback);
  for (const name of ['labelledby', 'describedby', 'details']) assert.equal(plain.aria(name), null);
  assert.equal(plain.host.querySelector('.ax-chart-a11y').childNodes.length, 0);
  plain.remove();

  // An empty chart: role="img" hides the drawn message, so it is described.
  const empty = mount(ChartClass, { data: [], title: 'Sales', summary: 'Weekly.', 'data-table': true });
  assert.equal(empty.textOf('labelledby'), 'Sales');
  assert.equal(empty.textOf('describedby'), 'Weekly. No data available');
  assert.equal(empty.table(), null);
  assert.equal(empty.aria('details'), null);
  empty.remove();
}
console.log('  ✅ every chart type has a name, a description and a table');

{
  const labelled = mount(ChartBar, { 'aria-label': 'Label', title: 'Title', 'data-table': '' });
  assert.equal(labelled.aria('label'), 'Label');
  assert.equal(labelled.aria('labelledby'), null, 'aria-label and title are not both used');
  assert.equal(labelled.host.querySelectorAll('[hidden]').length, 0);
  labelled.remove();

  const heading = mount(ChartLine, {
    'aria-labelledby': 'heading',
    'aria-describedby': 'note',
    'aria-label': 'Label',
    title: '',
    summary: 'Summary',
    'data-table': true,
  });
  assert.equal(heading.aria('labelledby'), 'heading');
  assert.equal(heading.aria('label'), null);
  assert.match(heading.aria('describedby'), /^note ax-chart-\d+-summary$/);
  heading.remove();

  const byHeading = mount(ChartLine, { 'aria-labelledby': 'heading', 'data-table': true });
  assert.equal(byHeading.table().getAttribute('aria-labelledby'), 'heading', 'the table shares the name');
  byHeading.remove();

  // A bare attribute, null and blank text are not names.
  for (const title of [true, null, undefined, '', '   ']) {
    const unnamed = mount(ChartLine, { title });
    assert.equal(unnamed.aria('label'), 'Line chart', `title: ${JSON.stringify(title)}`);
    unnamed.remove();
  }
  const numeric = mount(ChartLine, { title: 2026 });
  assert.equal(numeric.textOf('labelledby'), '2026');
  numeric.remove();
  console.log('  ✅ a chart has one name, in the order aria-labelledby, aria-label, title');
}

{
  for (const [props, attributes, expected] of [
    [{}, { 'data-table': '' }, true],
    [{}, { 'data-table': 'true' }, true],
    [{}, { 'data-table': 'false' }, false],
    [{ 'data-table': false }, { 'data-table': '' }, false],
    [{ dataTable: true }, {}, true],
    [{}, {}, false],
  ]) {
    const view = mount(ChartLine, props, attributes);
    assert.equal(view.table() !== null, expected, JSON.stringify([props, attributes]));
    view.remove();
  }
  assert.ok(chartsPreprocessor('<chart.bar data={s} data-table />').includes('data-props-data-table="true"'));
  console.log('  ✅ data-table works as an attribute and as a prop');
}

{
  const first = mount(ChartBar, { title: 'First', summary: 'One', 'data-table': true, tooltip: true, legend: true });
  const second = mount(ChartBar, { title: 'Second', summary: 'Two', 'data-table': true });
  const ids = [...document.querySelectorAll('.ax-chart-a11y [id]')].map((el) => el.id);
  assert.equal(ids.length, 6);
  assert.equal(new Set(ids).size, 6, 'ids are unique with several charts on the page');
  assert.equal(second.textOf('labelledby'), 'Second');

  // Hovering still works, and leaves the table and the reading position alone.
  const table = first.table();
  const hovered = [];
  first.host.addEventListener('hover', (event) => hovered.push(event.detail));
  first.svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 320 });
  first.svg.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 590, clientY: 100 }));
  await first.chart.nextTick();
  assert.equal(first.chart.state.activePointIndex, 2);
  assert.deepEqual(
    hovered.map(({ index, x }) => [index, x]),
    [[2, 'Mar']],
    'role="img" does not stop pointer events',
  );
  assert.match(first.host.querySelector('.ax-chart-tooltip').textContent, /Mar/);
  assert.equal(first.table(), table, 'an unchanged table is not replaced');
  assert.equal(table.isConnected, true);

  // New data and a new title update the table; the ids stay.
  first.chart.setProps({ ...first.chart.props, title: 'Changed', data: [...SALES, { month: 'Apr', north: 9 }] });
  await first.chart.nextTick();
  assert.equal(first.textOf('labelledby'), 'Changed');
  assert.deepEqual(first.rows()[0], ['', 'Jan', 'Feb', 'Mar', 'Apr']);
  assert.equal(first.rows()[2][4], 'No data', 'a value absent from the row is missing, not 0');
  assert.deepEqual(
    [...document.querySelectorAll('.ax-chart-a11y [id]')].map((el) => el.id),
    ids,
  );
  assert.equal(first.table().parentElement.style.position, 'absolute');

  // The table lists what is drawn.
  first.host.querySelector('.ax-chart-legend-item').click();
  await first.chart.nextTick();
  assert.deepEqual(
    first.rows().map((row) => row[0]),
    ['', 'South coast'],
  );
  first.remove();
  second.remove();
  console.log('  ✅ ids are unique and stable, and redrawing keeps the table in step');
}

{
  const stacked = mount(ChartArea, {
    data: [{ month: 'Jan', north: 100, south: 50 }],
    stacked: true,
    'data-table': true,
  });
  assert.deepEqual(stacked.rows()[2], ['South coast', '50'], 'a stacked series lists its own value, not the total');
  stacked.remove();

  const many = Array.from({ length: 5000 }, (_, i) => ({ month: `P${i}`, north: i }));
  const long = mount(ChartLine, { data: many, y: 'north', title: 'Load', 'data-table': true });
  assert.equal(long.table().querySelectorAll('td').length, 101, '100 cells and the empty corner');
  assert.equal(long.table().querySelector('caption').textContent, 'Load (first 100 of 5000 points)');
  long.remove();

  const keys = Array.from({ length: 30 }, (_, i) => `s${i}`);
  const wide = mount(ChartLine, { y: keys, title: 'Load', 'data-table': true });
  assert.equal(wide.table().querySelectorAll('tbody tr').length, 20);
  assert.equal(wide.table().querySelector('caption').textContent, 'Load (first 20 of 30 series)');
  wide.remove();

  const exact = mount(ChartLine, { data: many.slice(0, 100), y: keys.slice(0, 20), title: 'Load', 'data-table': true });
  assert.equal(exact.table().querySelector('caption').textContent, 'Load');
  exact.remove();
  console.log('  ✅ a large table is capped and says so');
}

{
  const hostile = '"><img src=x onerror="window.__xss=1"><script>1</script>\'&amp;';
  const props = {
    data: [{ [hostile]: hostile, v: hostile }],
    x: hostile,
    y: [{ key: 'v', name: hostile }],
    summary: hostile,
    'data-table': true,
  };
  for (const name of ['title', 'aria-label', 'aria-labelledby', 'aria-describedby']) {
    const view = mount(ChartBar, { ...props, [name]: hostile });
    assert.equal(view.host.querySelectorAll('img, script').length, 0, name);
    for (const el of view.host.querySelectorAll('*')) {
      assert.equal(
        [...el.attributes].some((attr) => attr.name.startsWith('on')),
        false,
      );
    }
    assert.equal(view.table().querySelector('thead th').textContent, hostile);
    assert.equal(view.table().querySelector('tbody th').textContent, hostile);
    assert.equal(view.table().querySelector('td + td, tbody td').textContent, 'No data');
    if (name === 'title') {
      assert.equal(view.textOf('labelledby'), hostile);
      assert.equal(view.textOf('describedby'), hostile);
      assert.equal(view.table().querySelector('caption').textContent, hostile);
    }
    view.remove();
  }
  console.log('  ✅ title, summary and data are escaped');
}

// The compiler routes a plain data-* attribute to the host element, on both
// render paths of the page. A dynamic component tag forces the string renderer.
const globalBundle = fs.readFileSync(new URL('../dist/avenx-charts.global.js', import.meta.url), 'utf8');
const exampleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../example');
const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-charts-a11y-'));
try {
  for (const [renderer, extra] of [
    ['compiled', ''],
    ['string', '<Component :is="kind" :data="sales" x="m" y="a" title="Dynamic" />'],
  ]) {
    const project = path.join(root, renderer);
    fs.cpSync(path.join(exampleDir, 'src'), path.join(project, 'src'), { recursive: true });
    fs.writeFileSync(path.join(project, 'avenx.config.json'), '{ "warnings": { "AVX_W46": "off", "AVX_W47": "off" } }');
    fs.writeFileSync(path.join(project, 'src/pages/dashboard.page.css'), '');
    fs.writeFileSync(
      path.join(project, 'src/pages/dashboard.page.js'),
      `<state sales="[{ m: 'Jan', a: 1200, b: null }]" show="true" kind="'ChartArea'" heading="'Bound'" />
<action name="flip">show = !show; heading = 'Changed';</action>
<div>
  <p>{{ kind }}</p>
  <ChartLine :data="sales" x="m" :y="['a', 'b']" title="Plain" summary="Text" data-table />
  <ChartBar :data="sales" x="m" y="a" :title="heading" :data-table="show" />
  ${extra}
  <button @click="flip()">Flip</button>
</div>`,
    );
    new AvenxCompiler({ rootDir: project, srcDir: 'src', distDir: 'dist', mode: 'production' }).build();
    const window = new Window();
    window.document.body.innerHTML = '<div id="app"></div>';
    window.eval(globalBundle);
    window.eval(fs.readFileSync(path.join(project, 'dist/bundle.js'), 'utf8'));
    await new Promise((resolve) => setTimeout(resolve, 50));

    const [line, bar] = window.document.querySelectorAll('.ax-chart-wrapper');
    const nameOf = (chart) =>
      window.document.getElementById(chart.querySelector('svg').getAttribute('aria-labelledby')).textContent;
    assert.equal(nameOf(line), 'Plain', renderer);
    assert.deepEqual(
      [...line.querySelectorAll('tbody tr')].map((tr) => tr.textContent),
      ['A1.2k', 'BNo data'],
    );
    assert.equal(nameOf(bar), 'Bound');
    assert.ok(bar.querySelector('table'));

    window.document.querySelector('button').click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(nameOf(bar), 'Changed');
    assert.equal(bar.querySelector('table'), null, 'a bound data-table switches the table off');
    assert.ok(line.querySelector('table'));
    await window.happyDOM.close();
    console.log(`  ✅ a page on the ${renderer} render path passes title and data-table`);
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log('✅ Chart accessibility tests passed!');
