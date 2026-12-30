import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../../../test/helpers/register-happy-dom.js';
import { Window } from 'happy-dom';
import AvenxCompiler from '../../../lib/compiler.js';
import { BaseChart, ChartArea, ChartBar, ChartLine, chartsPreprocessor } from '../src/index.js';

const SALES = [
  { month: 'Jan', north: 1200, south: 10 },
  { month: 'Feb', north: 2543, south: null },
  { month: 'Mar', north: 300, south: 30 },
];
const SERIES = ['north', { key: 'south', name: 'South coast' }];
const TYPES = [ChartLine, ChartBar, ChartArea, BaseChart];

/**
 * Waits until a condition holds.
 * @param {function(): boolean} condition - The condition.
 * @param {string} message - What was waited for.
 */
async function until(condition, message) {
  const end = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > end) assert.fail(`timed out waiting for: ${message}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * Mounts a chart the way the string renderer leaves its host: with the event
 * handlers as attributes.
 * @param {typeof BaseChart} ChartClass - Chart class.
 * @param {object} [props] - Props added to the two-series defaults.
 * @param {object} [hostAttributes] - Attributes of the host element.
 * @returns {object} The chart and helpers to drive and read it.
 */
function mount(ChartClass, props = {}, hostAttributes = { '@point-click': 'open()' }) {
  const host = document.createElement('div');
  // setAttribute() refuses names that start with "@"; the HTML parser does not.
  host.innerHTML = `<div data-avenx-comp="Chart" ${Object.entries(hostAttributes)
    .map(([name, value]) => `${name}='${value}'`)
    .join(' ')}></div>`;
  const target = host.firstElementChild;
  document.body.appendChild(host);
  const allProps = { data: SALES, x: 'month', y: SERIES, width: 600, height: 320, ...props };
  const chart = new ChartClass({}, allProps);
  chart.mount(target);
  const svg = target.querySelector('svg');
  svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 320 });
  const events = [];
  for (const name of ['point-click', 'click', 'hover', 'leave']) {
    target.addEventListener(name, (event) => events.push([name, event.detail, event]));
  }
  return {
    chart,
    target,
    svg,
    events,
    named: (name) => events.filter((entry) => entry[0] === name).map((entry) => entry[1]),
    /**
     * @param {string} key - Key to press.
     * @param {object} [init] - Event properties.
     * @returns {boolean} Whether the chart handled the key.
     */
    press(key, init = {}) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      svg.dispatchEvent(event);
      return event.defaultPrevented;
    },
    said: () => target.querySelector('.ax-chart-live')?.textContent,
    ring: () => target.querySelector('.ax-chart-focus rect'),
    tooltip: () => target.querySelector('.ax-chart-tooltip'),
    async setProps(changes) {
      Object.assign(allProps, changes);
      chart.setProps({ ...allProps });
      await chart.nextTick();
    },
    remove() {
      chart.unmount();
      host.remove();
    },
  };
}

console.log('🧪 Testing chart keyboard navigation...');

for (const ChartClass of TYPES) {
  const view = mount(ChartClass, { title: 'Sales by region', 'data-table': true });
  const { svg, press, said } = view;

  // One tab stop, which is not exposed as an image: that cannot be operated.
  assert.equal(svg.getAttribute('tabindex'), '0');
  assert.equal(svg.getAttribute('role'), 'application');
  assert.equal(view.target.querySelectorAll('[tabindex], a, button, input').length, 1, 'the table adds no tab stop');
  assert.ok(
    [...svg.children].every((layer) => layer.getAttribute('aria-hidden') === 'true'),
    'the axis labels stay hidden from assistive technology',
  );
  assert.ok(!view.ring(), 'no indicator without focus');
  assert.equal(said(), '');

  svg.focus();
  assert.equal(said(), 'North, Jan: 1.2k');
  const start = view.ring().getAttribute('x');

  assert.equal(press('ArrowRight'), true);
  assert.equal(said(), 'North, Feb: 2.5k');
  assert.notEqual(view.ring().getAttribute('x'), start, 'the indicator moves');
  press('ArrowRight');
  press('ArrowRight');
  assert.equal(said(), 'North, Mar: 300', 'the last point is the end');
  press('ArrowDown');
  assert.equal(said(), 'South coast, Mar: 30', 'the other series at the same index');
  press('ArrowDown');
  assert.equal(said(), 'South coast, Mar: 30');
  press('ArrowLeft');
  assert.equal(said(), 'South coast, Feb: No data', 'a missing value is a stop, not a skip');
  assert.ok(view.ring(), 'and is shown');
  press('ArrowUp');
  assert.equal(said(), 'North, Feb: 2.5k');
  press('End');
  assert.equal(said(), 'North, Mar: 300');
  press('Home');
  assert.equal(said(), 'North, Jan: 1.2k');
  press('ArrowLeft');
  assert.equal(said(), 'North, Jan: 1.2k');

  assert.equal(view.target.querySelector('.ax-chart-live').getAttribute('aria-live'), 'polite');
  assert.doesNotMatch(said(), /Sales by region/, 'the name of the chart is not repeated');

  // The keyboard remembers its place, and leaves nothing behind when it goes.
  press('End');
  svg.blur();
  assert.ok(!view.ring());
  assert.equal(said(), '');
  svg.focus();
  assert.equal(said(), 'North, Mar: 300');
  view.remove();
}
console.log('  ✅ every chart type is one tab stop with the same keys');

for (const ChartClass of TYPES) {
  for (const orientation of ['vertical', 'horizontal']) {
    const view = mount(ChartClass, { orientation });
    const { svg, chart, named, press } = view;
    svg.focus();
    for (const [index, series, key] of [
      [0, 0, 'north'],
      [2, 1, 'south'],
    ]) {
      chart.moveFocus({ index, series });
      const { x, y, width, height } = chart.getMarkBounds(index, key);
      const at = { clientX: x + width / 2, clientY: y + height / 2 };
      view.events.length = 0;
      svg.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...at }));
      assert.equal(press('Enter'), true);
      assert.equal(press(' '), true);
      assert.equal(press('Enter', { repeat: true }), true);

      const clicks = named('point-click');
      assert.equal(clicks.length, 3, 'mouse, Enter and Space; a held key does not repeat');
      const expected = { index, data: SALES[index], x: SALES[index].month, series: key, value: SALES[index][key] };
      // Rows arrive as reactive proxies, as they do in `hover`, so they are compared as text.
      const text = JSON.stringify(expected);
      for (const payload of clicks) assert.equal(JSON.stringify(payload), text, `${ChartClass.name} ${orientation}`);
      assert.equal(clicks[1].data, clicks[0].data, 'the same row object');

      // A handler on the native event, the only kind there was before, runs too.
      const natives = view.events.filter(([name]) => name === 'click').map(([, , event]) => event);
      assert.equal(natives.length, 3);
      assert.ok(Math.abs(natives[1].clientX - at.clientX) < 1e-6, 'a click at the point, not at 0, 0');
      assert.ok(Math.abs(natives[1].clientY - at.clientY) < 1e-6);
    }

    // There is nothing to click on a missing value, for the mouse or the keyboard.
    chart.moveFocus({ index: 1, series: 1 });
    view.events.length = 0;
    assert.equal(press('Enter'), true);
    assert.equal(view.events.length, 0);
    view.remove();
  }
}
console.log('  ✅ Enter and Space fire what a click fires');

{
  // Above a short grouped bar its own column decides; in a stack, the height does.
  for (const [stacked, pick] of [
    [false, (bar) => ({ clientX: bar.x + bar.width / 2, clientY: 30 })],
    [true, (bar) => ({ clientX: bar.x + 1, clientY: bar.y + bar.height / 2 })],
  ]) {
    const view = mount(ChartBar, { stacked, data: [{ month: 'Jan', north: 300, south: 60 }] });
    for (const key of ['north', 'south']) {
      const bar = view.chart.getMarkBounds(0, key);
      view.svg.dispatchEvent(new MouseEvent('click', { bubbles: true, ...pick(bar) }));
      assert.equal(view.named('point-click').at(-1).series, key);
    }
    view.remove();
  }

  // Focus by mouse draws nothing before the click: replacing the pressed element would cancel it.
  const view = mount(ChartLine, { tooltip: true });
  const before = view.svg.innerHTML;
  const { x, y } = view.chart.getMarkBounds(2, 'south');
  view.svg.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x, clientY: y }));
  view.svg.focus();
  await view.chart.nextTick();
  assert.equal(view.svg.innerHTML, before);
  assert.equal(view.said(), '', 'the point the keyboard was on is not announced');
  view.svg.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
  assert.equal(view.said(), 'South coast, Mar: 30');
  view.press('ArrowUp');
  assert.equal(view.said(), 'North, Mar: 300', 'the keyboard goes on from the clicked point');
  view.remove();
  console.log('  ✅ a click selects the closest point and moves the keyboard there');
}

for (const ChartClass of TYPES) {
  // Chrome makes an SVG element with one of these listeners focusable, tabindex or not.
  const names = [];
  const probe = mount(ChartClass, {}, {});
  probe.svg.addEventListener = (name) => names.push(name);
  probe.chart.attachEventListeners();
  assert.ok(names.includes('keydown'));
  assert.deepEqual(
    names.filter((name) => /focus|blur/.test(name)),
    [],
  );
  probe.remove();

  // Nothing to activate: the output of the accessibility work, unchanged.
  for (const attributes of [{}, { '@series-toggle': 'x()' }, { '@hover': 'x()' }, { '@click.outside': 'x()' }]) {
    const view = mount(ChartClass, {}, attributes);
    assert.equal(view.svg.hasAttribute('tabindex'), false, JSON.stringify(attributes));
    assert.equal(view.svg.getAttribute('role'), 'img');
    assert.equal(view.svg.hasAttribute('aria-describedby'), false);
    assert.ok(!view.target.querySelector('.ax-chart-live, [aria-hidden]'));
    assert.equal(view.press('ArrowRight'), false);
    assert.equal(view.press('Enter'), false);
    view.remove();
  }
  for (const [props, attributes, interactive] of [
    [{}, { 'data-ax-event': '{"click":"x()"}' }, true],
    [{}, { 'data-ax-event': 'not json' }, false],
    [{}, { '@point-click.once': 'x()' }, true],
    [{ tooltip: true }, { '@hover': 'x()' }, true],
    [{ keyboard: true }, {}, true],
    [{ keyboard: false }, { '@point-click': 'x()' }, false],
    [{ keyboard: false, tooltip: true }, { '@hover': 'x()' }, false],
    [{ data: [] }, { '@point-click': 'x()' }, false],
    [{ y: [{ key: 'north', hidden: true }], keyboard: true }, {}, true],
  ]) {
    const view = mount(ChartClass, props, attributes);
    const message = `${ChartClass.name} ${JSON.stringify([props, attributes])}`;
    assert.equal(view.svg.getAttribute('role'), interactive ? 'application' : 'img', message);
    view.remove();
  }
}
{
  // A line chart with only a tooltip stays out of the tab order; bar and area charts keep their tooltip keys.
  for (const [ChartClass, stops] of [
    [ChartLine, false],
    [ChartBar, true],
    [ChartArea, true],
  ]) {
    const view = mount(ChartClass, { tooltip: true }, {});
    assert.equal(view.svg.hasAttribute('tabindex'), stops);
    assert.equal(view.svg.getAttribute('role'), 'img');
    assert.equal(view.press('ArrowRight'), stops);
    assert.equal(view.press('Enter'), false);
    assert.equal(view.press('PageDown'), false);
    if (stops) {
      const lost = [];
      const removeAttribute = view.svg.removeAttribute.bind(view.svg);
      view.svg.removeAttribute = (name) => {
        lost.push(name);
        removeAttribute(name);
      };
      await view.setProps({ data: SALES.slice(0, 2) });
      assert.equal(lost.includes('tabindex'), false, 'new data does not drop the focus');
    }
    assert.ok(!view.target.querySelector('.ax-chart-live, .ax-chart-focus'));
    view.remove();
  }

  // With @hover alone there is no point to select, so Enter keeps its meaning and is not advertised.
  const hover = mount(ChartLine, { tooltip: true }, { '@hover': 'x()' });
  const hint = () => document.getElementById(hover.svg.getAttribute('aria-describedby')).textContent;
  hover.svg.focus();
  assert.equal(hover.press('Enter'), false);
  assert.doesNotMatch(hint(), /Enter/);
  await hover.setProps({ keyboard: true });
  assert.match(hint(), /Enter/);
  hover.remove();
  console.log('  ✅ only a chart with a point to act on is interactive');
}

{
  const view = mount(ChartLine);
  view.svg.focus();
  for (const modifier of ['ctrlKey', 'altKey', 'metaKey', 'shiftKey']) {
    for (const key of ['ArrowRight', 'ArrowDown', 'End', 'PageDown', 'Enter', ' ']) {
      assert.equal(view.press(key, { [modifier]: true }), false, `${modifier} ${key}`);
    }
  }
  for (const key of ['Tab', 'Escape', 'a']) assert.equal(view.press(key), false, key);
  assert.equal(view.said(), 'North, Jan: 1.2k');
  assert.equal(view.events.length, 0);
  view.remove();

  const single = mount(ChartLine, { y: 'north' });
  single.svg.focus();
  assert.equal(single.press('ArrowDown'), false, 'with one series Up and Down still scroll the page');
  assert.equal(single.press('ArrowRight'), true);
  single.remove();

  const horizontal = mount(ChartBar, { orientation: 'horizontal' });
  horizontal.svg.focus();
  horizontal.press('ArrowDown');
  assert.equal(horizontal.said(), 'North, Feb: 2.5k', 'categories run downwards');
  horizontal.press('ArrowRight');
  assert.equal(horizontal.said(), 'South coast, Feb: No data');
  horizontal.remove();
  console.log('  ✅ shortcuts and unused keys are left alone');
}

{
  const many = Array.from({ length: 500 }, (_, i) => ({ month: `P${i}`, north: i }));
  const dense = mount(ChartLine, { data: many, y: 'north' });
  dense.svg.focus();
  dense.press('PageDown');
  assert.equal(dense.said(), 'North, P50: 50', 'a tenth of the series');
  dense.press('End');
  dense.press('PageUp');
  assert.equal(dense.said(), 'North, P449: 449');
  dense.press('PageDown');
  dense.press('PageDown');
  assert.equal(dense.said(), 'North, P499: 499');
  dense.remove();

  const short = mount(ChartLine, { data: many.slice(0, 25), y: 'north' });
  short.svg.focus();
  short.press('PageDown');
  assert.equal(short.said(), 'North, P10: 10', 'at least ten points');
  short.remove();
  console.log('  ✅ PageUp and PageDown cross a dense series');
}

{
  // The tooltip follows the keyboard, with the event the pointer fires.
  for (const ChartClass of TYPES) {
    const view = mount(ChartClass, { tooltip: true });
    view.svg.focus();
    view.press('ArrowRight');
    view.press('ArrowRight');
    view.press('ArrowDown');
    assert.equal(
      JSON.stringify(view.named('hover')),
      JSON.stringify(SALES.map((data, index) => ({ index, data, x: data.month }))),
      'once per category',
    );
    assert.match(view.tooltip().textContent, /Mar/);
    assert.equal(view.tooltip().style.display, 'block');
    await view.chart.nextTick();
    assert.ok(view.ring(), 'the redraw after a state change keeps the indicator');
    assert.ok(document.activeElement === view.svg);

    await view.setProps({ data: SALES.map((row) => ({ ...row, north: 7 })) });
    assert.match(view.tooltip().textContent, /7/, 'the open tooltip shows the new values');
    view.svg.blur();
    assert.equal(view.tooltip().style.display, 'none');
    assert.equal(view.named('leave').length, 1);
    view.remove();
  }
  console.log('  ✅ the tooltip and hover follow the keyboard');
}

for (const ChartClass of TYPES) {
  const view = mount(ChartClass, { legend: true, tooltip: true });
  const { svg, press, said } = view;
  svg.focus();
  press('End');

  // The same point with a new value is not announced again.
  const region = view.target.querySelector('.ax-chart-live');
  await view.setProps({ data: SALES.map((row) => ({ ...row, north: 5 })) });
  assert.ok(document.activeElement === svg);
  assert.equal(svg.getAttribute('tabindex'), '0');
  assert.equal(svg.getAttribute('role'), 'application');
  assert.ok(view.ring());
  assert.ok(view.target.querySelector('.ax-chart-live') === region, 'the same live region');
  assert.ok(!view.chart.announceTimer, 'nothing is waiting to be announced');
  assert.match(said(), /^North, Mar: 300$/, 'the last announcement stands');

  // From the first new props on, every key press updates the whole template.
  // The region has to stay in the page all the time, or nothing is announced,
  // and the tabindex has to stay too: Chrome drops the focus otherwise.
  const removed = [];
  const lost = [];
  const removeAttribute = svg.removeAttribute.bind(svg);
  svg.removeAttribute = (name) => {
    if (svg.hasAttribute(name)) lost.push(name);
    removeAttribute(name);
  };
  const collect = (records) => {
    for (const record of records) removed.push(...record.removedNodes);
  };
  const observer = new document.defaultView.MutationObserver(collect);
  observer.observe(view.target, { childList: true, subtree: true });
  press('Home');
  await view.chart.nextTick();
  press('End');
  await view.chart.nextTick();
  collect(observer.takeRecords());
  observer.disconnect();
  assert.ok(removed.length > 0, 'the chart was redrawn');
  assert.equal(removed.includes(region), false);
  assert.equal(said(), 'North, Mar: 5');
  await view.setProps({ data: SALES.map((row) => ({ ...row, north: 6 })) });
  assert.deepEqual(lost, [], 'no attribute is taken off, not even for a moment');
  await view.setProps({ data: SALES.map((row) => ({ ...row, north: 5 })) });
  press('Enter');
  assert.equal(view.named('point-click').at(-1).value, 5);

  // The point disappears: the last one left takes over, and is announced.
  await view.setProps({ data: SALES.slice(0, 2) });
  assert.deepEqual(view.chart.focusPoint, { index: 1, series: 0 });
  await until(() => said() === 'North, Feb: 2.5k', 'the announcement of the new last point');
  assert.match(view.tooltip().textContent, /Feb/);
  press('Enter');
  assert.equal(view.named('point-click').at(-1).x, 'Feb');

  // The focused series is switched off in the legend, then removed.
  view.target.querySelector('.ax-chart-legend-item').click();
  await until(() => said() === 'South coast, Feb: No data', 'the other series');
  press('ArrowUp');
  assert.equal(said(), 'South coast, Feb: No data', 'a hidden series is skipped');
  view.target.querySelector('.ax-chart-legend-item').click();
  await view.setProps({ y: 'north' });
  await until(() => said() === 'North, Feb: 2.5k', 'the series that is left');

  // An empty chart keeps the focus, so that new rows continue where it was.
  await view.setProps({ data: [] });
  assert.ok(document.activeElement === svg);
  assert.equal(svg.getAttribute('tabindex'), '0');
  assert.equal(svg.getAttribute('role'), 'img');
  assert.ok(!view.ring());
  assert.equal(press('ArrowRight'), false);
  assert.equal(press('Enter'), false);
  await view.setProps({ data: SALES });
  assert.ok(view.ring());
  assert.equal(press('ArrowRight'), true);
  assert.equal(said(), 'North, Mar: 300');
  await view.setProps({ data: [] });
  svg.blur();
  assert.equal(svg.hasAttribute('tabindex'), false, 'an empty chart is not a tab stop once the focus has left');
  view.remove();
}
console.log('  ✅ focus and position survive new props and data');

{
  const view = mount(ChartLine, { tooltip: true });
  view.svg.focus();
  view.press('End');
  await view.setProps({ data: SALES.slice(0, 1) });
  assert.ok(view.chart.announceTimer, 'an announcement is waiting');
  let observing = true;
  view.chart.resizeObserver = { disconnect: () => (observing = false) };
  let moved = false;
  view.chart.moveFocus = () => (moved = true);
  const { svg, target } = view;
  view.chart.unmount();
  assert.ok(!document.querySelector('.ax-chart-live'));
  assert.ok(!view.chart.liveRegion);
  assert.equal(observing, false, 'the size is not watched any more');
  view.events.length = 0;
  for (const event of [
    new KeyboardEvent('keydown', { key: 'Home', cancelable: true }),
    new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }),
    new Event('focusin', { bubbles: true }),
    new MouseEvent('click', { clientX: 100, clientY: 100 }),
  ]) {
    svg.dispatchEvent(event);
    assert.equal(event.defaultPrevented, false, event.type);
  }
  assert.equal(view.events.length, 0);
  // Longer than the delay of an announcement, however slow the timers are.
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(moved, false, 'a waiting announcement is cancelled');
  target.parentElement.remove();
  console.log('  ✅ unmounting removes the listeners, the live region and the timer');
}

{
  const hostile = '"><img src=x onerror="window.__xss=1"><script>1</script>\'&amp;';
  const data = [
    { m: hostile, v: 1 },
    { m: 'b', v: hostile },
  ];
  for (const ChartClass of TYPES) {
    const view = mount(ChartClass, { data, x: 'm', y: [{ key: 'v', name: hostile }] });
    view.svg.focus();
    assert.equal(view.said(), `${hostile}, ${hostile}: 1`);
    assert.equal(view.target.querySelectorAll('img, script').length, 0);
    view.press('End');
    assert.equal(view.said(), `${hostile}, b: No data`);
    view.remove();
  }

  // Two system colors: a light and a dark ring on any series color, and the user's own in forced-colors mode.
  const view = mount(ChartBar);
  view.svg.focus();
  assert.deepEqual(
    [...view.target.querySelectorAll('.ax-chart-focus rect')].map((ring) => ring.getAttribute('stroke')),
    ['Canvas', 'CanvasText'],
  );
  const bar = view.chart.getMarkBounds(0, 'north');
  assert.equal(Number(view.ring().getAttribute('width')), bar.width + 6, 'the ring surrounds the bar');
  view.remove();
  console.log('  ✅ announcements are plain text and the indicator is a ring');
}

assert.equal(
  chartsPreprocessor('<chart.line data={s} @point-click="open(event.detail)" />'),
  '<div data-avenx-comp="chart.line" data-props-data="s" @point-click="open(event.detail)"></div>',
  'the shorthand passes event handlers on',
);

// The template decides whether a chart is interactive, on both render paths of
// the page. A dynamic component tag forces the string renderer.
const globalBundle = fs.readFileSync(new URL('../dist/avenx-charts.global.js', import.meta.url), 'utf8');
const exampleApp = new URL('../example/src/main.app.js', import.meta.url);
const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-charts-keyboard-'));
try {
  for (const [renderer, extra] of [
    ['compiled', ''],
    ['string', '<Component :is="kind" :data="sales" x="m" y="a" title="Dynamic" @point-click="open(event.detail)" />'],
  ]) {
    const project = path.join(root, renderer);
    fs.mkdirSync(path.join(project, 'src/pages'), { recursive: true });
    fs.copyFileSync(exampleApp, path.join(project, 'src/main.app.js'));
    fs.writeFileSync(path.join(project, 'avenx.config.json'), '{ "warnings": { "AVX_W46": "off", "AVX_W47": "off" } }');
    fs.writeFileSync(
      path.join(project, 'src/pages/dashboard.page.js'),
      `<state sales="[{ m: 'Jan', a: 1, b: 2 }, { m: 'Feb', a: 3, b: 4 }]" kind="'ChartArea'" opened="''" clicks="0" />
<action name="open">const point = args[0]; opened = [point.index, point.x, point.series, point.value].join();</action>
<action name="count">clicks = clicks + 1;</action>
<action name="cut">sales = [{ m: 'New', a: 9, b: 8 }];</action>
<div>
  <p>{{ kind }}</p><output>{{ opened }}/{{ clicks }}</output>
  <ChartLine :data="sales" x="m" :y="['a', 'b']" title="Point" @point-click="open(event.detail)" />
  <ChartBar :data="sales" x="m" y="a" title="Native" @click="count()" />
  <ChartLine :data="sales" x="m" y="a" title="Hover" tooltip @hover="count()" />
  <ChartLine :data="sales" x="m" y="a" title="Plain" tooltip />
  <ChartLine :data="sales" x="m" y="a" title="Outside" @click.outside="kind" />
  ${extra}
  <button @click="cut()">Cut</button>
</div>`,
    );
    new AvenxCompiler({ rootDir: project, srcDir: 'src', distDir: 'dist', mode: 'production' }).build();
    const window = new Window();
    const { document: page } = window;
    page.body.innerHTML = '<div id="app"></div>';
    window.eval(globalBundle);
    window.eval(fs.readFileSync(path.join(project, 'dist/bundle.js'), 'utf8'));
    const count = extra ? 6 : 5;
    await until(() => page.querySelectorAll('.ax-chart-svg[role]').length === count, 'the charts');

    const svgs = [...page.querySelectorAll('.ax-chart-svg')];
    assert.deepEqual(
      svgs.map((svg) => svg.hasAttribute('tabindex')),
      [true, true, true, false, false, true].slice(0, count),
      `${renderer}: only charts whose points the page listens to are tab stops`,
    );

    const press = (svg, key) =>
      svg.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    const output = page.querySelector('output');
    const [point, native] = svgs;
    const said = () => page.querySelector('.ax-chart-live').textContent;
    point.focus();
    press(point, 'ArrowRight');
    press(point, 'ArrowDown');
    assert.equal(said(), 'B, Feb: 4');
    press(point, 'Enter');
    await until(() => output.textContent === '1,Feb,b,4/0', `${renderer}: the point-click handler`);

    page.querySelector('button').click();
    await until(() => said() === 'B, New: 8', `${renderer}: the point that is left`);
    assert.ok(page.activeElement === point);
    press(point, ' ');
    await until(() => output.textContent === '0,New,b,8/0', `${renderer}: the new point`);

    native.focus();
    press(native, 'Enter');
    await until(() => output.textContent.endsWith('/1'), `${renderer}: the click handler`);
    await window.happyDOM.close();
    console.log(`  ✅ a page on the ${renderer} render path makes the right charts interactive`);
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log('✅ Chart keyboard tests passed!');
