/**
 * Text alternatives for charts: names, descriptions and the data table
 * @module plugins/avenx-charts/src/core/accessibility
 */

import { escapeHtml } from './escape.js';
import { toChartNumber } from './scales.js';
import { formatValue } from './theme.js';

/** The most points a data table lists, so a long series does not flood the page. */
export const MAX_TABLE_POINTS = 100;

/** The most series a data table lists. */
export const MAX_TABLE_SERIES = 20;

/**
 * Hides the table visually but not from assistive technology. It is placed at
 * the corner of the positioned chart wrapper, so it takes no space and cannot
 * make the page scroll. Applied through the CSSOM, which a Content Security
 * Policy without `unsafe-inline` allows, unlike a style attribute in markup.
 */
export const VISUALLY_HIDDEN =
  'position:absolute;top:0;left:0;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap';

let chartCount = 0;

/**
 * Returns an id prefix no other chart on the page has.
 * @returns {string} The prefix.
 */
export function createChartId() {
  chartCount += 1;
  return `ax-chart-${chartCount}`;
}

/** Read after the summary of a chart whose points can be reached from the keyboard. */
export const MOVE_HINT = 'Use the arrow keys to move between points.';

/** The same for a chart whose points can be selected as well. */
export const SELECT_HINT = 'Use the arrow keys to move between points and Enter to select one.';

/**
 * Finds out whether the template that uses a component listens for an event on
 * it. The string renderer leaves the handlers on the host as attributes, and
 * the compiled renderer records their names in `__axEvents`. Listeners added
 * with `addEventListener` cannot be found.
 * @param {Element|null} host - The element the component is mounted on.
 * @param {string} eventName - Event to look for.
 * @returns {boolean} Whether there is a handler.
 */
export function hasListener(host, eventName) {
  if (!host) return false;
  if (host.__axEvents?.has(eventName)) return true;
  const names = [...host.attributes].filter(({ name }) => name.startsWith('@')).map(({ name }) => name.slice(1));
  try {
    names.push(...Object.keys(JSON.parse(host.getAttribute('data-ax-event') || '{}')));
  } catch {
    // Not written by the compiler, so it binds nothing.
  }
  return names.some((name) => {
    const [base, ...modifiers] = name.split('.');
    // These listen elsewhere on the page, not on the chart.
    return base === eventName && !modifiers.some((m) => m === 'outside' || m === 'window' || m === 'document');
  });
}

/**
 * Describes one point the way it is announced.
 * @param {string} series - Name of the series.
 * @param {string} label - Label of the point.
 * @param {number|null} value - Its value, null when missing.
 * @returns {string} Plain text, not escaped.
 */
export function describePoint(series, label, value) {
  return `${series}, ${label}: ${value === null ? 'No data' : formatValue(value)}`;
}

/**
 * Reads a prop that holds text. A bare attribute arrives as `true`, which is
 * not a name.
 * @param {unknown} value - The prop value.
 * @returns {string} The trimmed text, empty when there is none.
 */
export function toText(value) {
  return value === null || value === undefined || typeof value === 'boolean' ? '' : String(value).trim();
}

/**
 * Renders the data of a chart as a table with one row per series.
 * @param {object} options
 * @param {string} options.id - Id of the table.
 * @param {string} options.caption - Caption text.
 * @param {string} [options.labelledBy] - Ids that name the table instead of its caption.
 * @param {Array<{key: string, name: string}>} options.series - The series to list.
 * @param {Array<{raw: object, xVal: string}>} options.points - The plotted points.
 * @returns {string} HTML markup.
 */
export function renderDataTable({ id, caption, labelledBy, series, points }) {
  const rows = series.slice(0, MAX_TABLE_SERIES);
  const columns = points.slice(0, MAX_TABLE_POINTS);
  const cuts = [];
  if (columns.length < points.length) cuts.push(`first ${columns.length} of ${points.length} points`);
  if (rows.length < series.length) cuts.push(`first ${rows.length} of ${series.length} series`);
  const note = cuts.length > 0 ? ` (${cuts.join(', ')})` : '';

  const head = columns.map(({ xVal }) => `<th scope="col">${escapeHtml(xVal)}</th>`).join('');
  const body = rows
    .map(({ key, name }) => {
      const cells = columns.map(({ raw }) => {
        const value = toChartNumber(raw?.[key]);
        // Screen readers often skip the dash formatValue gives a missing value.
        return `<td>${value === null ? 'No data' : escapeHtml(formatValue(value))}</td>`;
      });
      return `<tr><th scope="row">${escapeHtml(name)}</th>${cells.join('')}</tr>`;
    })
    .join('');
  const label = labelledBy ? ` aria-labelledby="${escapeHtml(labelledBy)}"` : '';

  return (
    `<table id="${escapeHtml(id)}"${label}><caption>${escapeHtml(caption + note)}</caption>` +
    `<thead><tr><td></td>${head}</tr></thead><tbody>${body}</tbody></table>`
  );
}
