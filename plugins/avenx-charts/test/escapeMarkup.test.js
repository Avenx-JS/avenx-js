import assert from 'assert';
import { renderLegendHtml } from '../src/core/legend.js';
import { renderTooltipContent } from '../src/core/tooltip.js';

const PAYLOAD = '<img src=x onerror="window.__chartXss=1">';
const ESCAPED = '&lt;img src=x onerror=&quot;window.__chartXss=1&quot;&gt;';

const legend = renderLegendHtml([{ key: 'sales', name: PAYLOAD, color: '#6366f1', hidden: false }], {});
assert(!legend.includes('<img'), 'legend series name must be escaped, found raw markup');
assert(legend.includes(ESCAPED), 'legend series name must render as escaped text');

const tooltip = renderTooltipContent(
  {
    title: PAYLOAD,
    items: [{ name: PAYLOAD, value: 3, color: '#6366f1' }],
  },
  {},
);
assert(!tooltip.includes('<img'), 'tooltip title and series name must be escaped, found raw markup');
assert(tooltip.split(ESCAPED).length - 1 === 2, 'tooltip title and series name must both render as escaped text');

const ordinary = renderTooltipContent({ title: 'R&D', items: [] }, {});
assert(ordinary.includes('R&amp;D'), 'ordinary ampersand must be escaped exactly once');
assert(!ordinary.includes('&amp;amp;'), 'ordinary ampersand must not be double-escaped');

console.log('escapeMarkup: legend and tooltip escape chart text');
