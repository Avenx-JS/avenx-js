import assert from 'assert';
import '../../../test/helpers/register-happy-dom.js';
import { BaseChart } from '../src/components/BaseChart.js';
import { ChartLine } from '../src/components/ChartLine.js';
import { ChartArea } from '../src/components/ChartArea.js';
import { ChartBar } from '../src/components/ChartBar.js';
import { renderLegendHtml } from '../src/core/legend.js';
import { renderTooltipContent } from '../src/core/tooltip.js';

const PAYLOAD = '<img src=x onerror="window.__chartXss=1">';
const ESCAPED = '&lt;img src=x onerror=&quot;window.__chartXss=1&quot;&gt;';
const ATTR_BREAKOUT = '#f00" /><image href="x" onerror="alert(document.domain)';
const HOSTILE_THEME = {
  background: ATTR_BREAKOUT,
  textColor: ATTR_BREAKOUT,
  textMuted: ATTR_BREAKOUT,
  gridColor: ATTR_BREAKOUT,
  axisColor: ATTR_BREAKOUT,
  tooltipBg: ATTR_BREAKOUT,
  tooltipBorder: ATTR_BREAKOUT,
  tooltipText: ATTR_BREAKOUT,
  crosshairColor: ATTR_BREAKOUT,
  fontFamily: '"Inter" /><image href="x" onerror="alert(1)',
  fontSize: '12" /><image href="x" onerror="alert(2)',
};

/**
 * Asserts that a raw SVG/HTML string contains no unescaped injected tags or handlers.
 * @param {string} markup - Rendered markup string.
 * @param {string} label - Assertion context label.
 */
function assertNoInjectedMarkup(markup, label) {
  assert(!markup.includes('<image'), `${label}: found injected <image> element`);
  assert(!markup.includes('<img'), `${label}: found injected <img> element`);
  assert(!markup.includes('onerror="alert('), `${label}: found unescaped onerror attribute`);
  assert(!markup.includes('onerror="window.'), `${label}: found unescaped onerror attribute`);
}

/**
 * Walks every DOM element under root and verifies no injected tags or event attributes exist.
 * @param {Element} root - Container element.
 * @param {string} label - Assertion context label.
 */
function assertCleanDomTree(root, label) {
  for (const el of root.querySelectorAll('*')) {
    const tag = el.tagName.toLowerCase();
    assert(tag !== 'image' && tag !== 'img' && tag !== 'script', `${label}: unexpected <${tag}> element`);
    for (const attr of Array.from(el.attributes)) {
      assert(!attr.name.toLowerCase().startsWith('on'), `${label}: unexpected event handler ${attr.name} on <${tag}>`);
    }
  }
}

// Legend and tooltip text + theme escaping
const legend = renderLegendHtml([{ key: 'sales', name: PAYLOAD, color: ATTR_BREAKOUT, hidden: false }], HOSTILE_THEME);
assertNoInjectedMarkup(legend, 'legend');
assert(legend.includes(ESCAPED), 'legend series name must render as escaped text');

const tooltip = renderTooltipContent(
  {
    title: PAYLOAD,
    items: [{ name: PAYLOAD, value: 3, color: ATTR_BREAKOUT }],
  },
  HOSTILE_THEME,
);
assertNoInjectedMarkup(tooltip, 'tooltip');
assert(tooltip.split(ESCAPED).length - 1 === 2, 'tooltip title and series name must both render as escaped text');

const ordinary = renderTooltipContent({ title: 'R&D', items: [] }, {});
assert(ordinary.includes('R&amp;D'), 'ordinary ampersand must be escaped exactly once');
assert(!ordinary.includes('&amp;amp;'), 'ordinary ampersand must not be double-escaped');

// Issue reproduction: BaseChart#renderDefs escapes hostile series color
const defs = BaseChart.prototype.renderDefs.call({}, {}, [{ color: ATTR_BREAKOUT, key: 'a' }]);
assertNoInjectedMarkup(defs, 'BaseChart.renderDefs');
assert(defs.includes('stop-color="#f00&quot; /&gt;'), 'renderDefs must HTML-escape stop-color');

// Empty state with quoted fontFamily like `"Inter", sans-serif`
const emptyFontContainer = document.createElement('div');
document.body.appendChild(emptyFontContainer);
const emptyChart = new ChartLine(
  {},
  {
    data: [],
    x: 'month',
    y: [{ key: 'revenue', color: ATTR_BREAKOUT }],
    theme: { fontFamily: '"Inter", sans-serif', textMuted: '#64748b' },
    legend: false,
  },
);
emptyChart.mount(emptyFontContainer);
const emptyText = emptyFontContainer.querySelector('svg text');
assert(emptyText !== null, 'empty state must render a <text> element');
assert.strictEqual(
  emptyText.getAttribute('font-family'),
  '"Inter", sans-serif',
  'empty state must preserve quoted theme.fontFamily without breaking attributes',
);
emptyChart.unmount();
emptyFontContainer.remove();

// Full render of every chart type (ChartLine, ChartBar and ChartArea) with hostile color & theme values
const sampleData = [
  { month: 'Jan', revenue: 10 },
  { month: 'Feb', revenue: 20 },
];
const sampleSeries = [{ key: 'revenue', name: PAYLOAD, color: ATTR_BREAKOUT }];

for (const [name, ChartClass, extraProps] of [
  ['ChartLine', ChartLine, { dots: true, area: true }],
  ['ChartBar', ChartBar, {}],
  ['ChartArea', ChartArea, { dots: true, stacked: true }],
  ['ChartBar (horizontal)', ChartBar, { orientation: 'horizontal' }],
]) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const chart = new ChartClass(
    {},
    {
      data: sampleData,
      x: 'month',
      y: sampleSeries,
      theme: HOSTILE_THEME,
      grid: true,
      legend: true,
      tooltip: true,
      ...extraProps,
    },
  );
  chart.mount(container);
  chart.state.activePointIndex = 0;
  chart.updateInteractiveOverlay();

  // Check raw string output of each renderer method before DOM parsing
  const layout = chart.getLayout();
  assertNoInjectedMarkup(chart.renderDefs(layout, chart.seriesList), `${name} renderDefs`);
  assertNoInjectedMarkup(chart.renderInteractiveOverlayMarkup(layout), `${name} renderInteractiveOverlayMarkup`);
  assertCleanDomTree(container, `${name} rendered DOM`);
  chart.unmount();
  container.remove();

  // Also test empty state with hostile theme on each chart type
  const emptyContainer = document.createElement('div');
  document.body.appendChild(emptyContainer);
  const emptyInst = new ChartClass(
    {},
    {
      data: [],
      x: 'month',
      y: sampleSeries,
      theme: HOSTILE_THEME,
      legend: false,
      ...extraProps,
    },
  );
  emptyInst.mount(emptyContainer);
  assertCleanDomTree(emptyContainer, `${name} empty state`);
  emptyInst.unmount();
  emptyContainer.remove();
}

console.log('escapeMarkup: legend, tooltip, and all chart types escape colors, themes, and text');
