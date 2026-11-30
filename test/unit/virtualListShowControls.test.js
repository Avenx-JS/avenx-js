/**
 * @file virtualListShowControls.test.js
 * @description `<VirtualList show-controls="false">` hides the pagination bar.
 *
 * Template attributes reach `this.props` as strings, and the prop was read with
 * `Boolean()`. `Boolean("false")` is true, so neither `show-controls="false"`
 * nor `:show-controls="false"` could turn the bar off while `pageSize > 0`.
 */

import assert from 'assert';
import '../helpers/register-happy-dom.js';
import { VirtualList } from '../../lib/core/runtime/VirtualList.js';

if (typeof global.ResizeObserver === 'undefined') {
  global.ResizeObserver = class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const items = Array.from({ length: 50 }, (_, i) => ({ id: i + 1, name: `Item ${i + 1}` }));

/**
 * Mounts a paginated VirtualList with the given extra props.
 * @param {object} extraProps - Props merged over a paginated base.
 * @returns {HTMLElement} The mounted root.
 */
function mountList(extraProps) {
  const list = new VirtualList({}, { items, pageSize: 10, itemHeight: 30, ...extraProps });

  const templateEl = document.createElement('template');
  templateEl.setAttribute('data-ax-as', 'item');
  templateEl.innerHTML = '<div class="row">{{ item.name }}</div>';
  list.templateNode = templateEl;

  const root = document.createElement('div');
  root.style.height = '300px';
  document.body.appendChild(root);
  list.mount(root);
  return root;
}

/**
 * Reads the display style of the pagination bar for a given set of props.
 * @param {object} extraProps - Props merged over a paginated base.
 * @returns {string} The pagination element's `style.display`.
 */
function paginationDisplay(extraProps) {
  const root = mountList(extraProps);
  const pagination = root.querySelector('.virtual-list-pagination');
  assert.ok(pagination, 'the pagination element should exist');
  return pagination.style.display;
}

try {
  console.log('🧪 Testing VirtualList showControls / show-controls...');

  // --- string values that mean off hide the bar, in both spellings -------
  for (const key of ['show-controls', 'showControls']) {
    for (const value of ['false', 'FALSE', ' false ', '0', false, 0]) {
      assert.strictEqual(
        paginationDisplay({ [key]: value }),
        'none',
        `${key}=${JSON.stringify(value)} should hide the pagination bar`,
      );
    }
  }
  console.log('  ✅ "false", "0" and false hide the bar for both spellings');

  // --- values that mean on, and an absent prop, keep it visible ----------
  for (const key of ['show-controls', 'showControls']) {
    for (const value of ['', 'true', '1', true, 1]) {
      assert.strictEqual(
        paginationDisplay({ [key]: value }),
        'flex',
        `${key}=${JSON.stringify(value)} should show the pagination bar`,
      );
    }
  }
  assert.strictEqual(paginationDisplay({}), 'flex', 'no prop should keep the documented default (shown)');
  console.log('  ✅ a bare attribute, "true" and no prop keep the bar visible');

  // --- an unrecognised value falls back to the default -------------------
  assert.strictEqual(
    paginationDisplay({ 'show-controls': 'maybe' }),
    'flex',
    'an unrecognised value should fall back to the default instead of flipping',
  );
  console.log('  ✅ an unrecognised value falls back to the default');

  // --- camelCase takes precedence over the kebab-case spelling ------------
  assert.strictEqual(
    paginationDisplay({ showControls: 'false', 'show-controls': 'true' }),
    'none',
    'showControls should be read before show-controls, as before',
  );
  console.log('  ✅ showControls is read before show-controls');

  // --- hiding the bar does not turn pagination off ------------------------
  {
    const root = mountList({ 'show-controls': 'false' });
    const rows = [...root.querySelectorAll('.row')].map((row) => row.textContent);
    assert.ok(rows.length > 0, 'the list should still render rows');
    assert.ok(rows.length <= 10, `only the current page should render, got ${rows.length} rows`);
    assert.ok(!rows.includes('Item 11'), 'items from the next page should not render');
  }
  console.log('  ✅ hiding the controls still renders only the current page');

  console.log('✅ VirtualList showControls tests passed!');
  process.exit(0);
} catch (err) {
  console.error('❌ VirtualList showControls tests failed!');
  console.error(err);
  process.exit(1);
}
