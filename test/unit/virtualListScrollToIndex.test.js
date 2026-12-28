import assert from 'assert';
import '../helpers/register-happy-dom.js';
import { VirtualList } from '../../lib/core/runtime/VirtualList.js';

if (typeof global.ResizeObserver === 'undefined') {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// happy-dom reports no layout, so the list uses its 400px viewport fallback: 10 rows of 40px.
function makeList(props, beforeMount) {
  const list = new VirtualList({}, { itemHeight: 40, ...props });
  const template = document.createElement('template');
  template.setAttribute('data-ax-as', 'item');
  template.innerHTML = '<div class="row">{{ item }}</div>';
  list.templateNode = template;
  const root = document.createElement('div');
  document.body.appendChild(root);
  beforeMount?.(list);
  list.mount(root);
  return { list, root, viewport: root.querySelector('.virtual-list-viewport') };
}

const items = Array.from({ length: 100 }, (_, i) => i);
const rendered = (root, index) => Boolean(root.querySelector(`[data-index="${index}"]`));

try {
  const { list, root, viewport } = makeList({ items });
  for (const [index, align, expected] of [
    [50, 'start', 2000],
    [50, 'end', 1640],
    [50, 'center', 1820],
    [99, 'start', 3960],
    [0, 'start', 0],
    [-5, 'start', 0],
    [5000, 'end', 3600],
  ]) {
    list.scrollToIndex(index, { align });
    assert.strictEqual(viewport.scrollTop, expected, `${index} ${align}`);
  }
  assert.ok(rendered(root, 99), 'the target row is rendered');

  viewport.scrollTop = 1000;
  list.scrollToIndex(30, { align: 'nearest' });
  assert.strictEqual(viewport.scrollTop, 1000, 'a visible row does not scroll');
  list.scrollToIndex(10, { align: 'nearest' });
  assert.strictEqual(viewport.scrollTop, 400, 'a row above lands at the start');
  list.scrollToIndex(40, { align: 'nearest' });
  assert.strictEqual(viewport.scrollTop, 1240, 'a row below lands at the end');

  const paged = makeList({ items, pageSize: 20 });
  paged.list.scrollToIndex(55);
  assert.strictEqual(paged.list.currentPage, 3);
  assert.strictEqual(paged.viewport.scrollTop, 600);
  assert.ok(rendered(paged.root, 55));

  const early = makeList({ items }, (l) => l.scrollToIndex(50));
  assert.strictEqual(early.viewport.scrollTop, 2000, 'a call before mount is applied after layout');
  assert.ok(rendered(early.root, 50));

  function makeHorizontalList(props, { rtl = false, beforeMount } = {}) {
    const list = new VirtualList({}, { orientation: 'horizontal', itemWidth: 100, ...props });
    const template = document.createElement('template');
    template.setAttribute('data-ax-as', 'item');
    template.innerHTML = '<div class="col">{{ item }}</div>';
    list.templateNode = template;
    const root = document.createElement('div');
    if (rtl) root.style.direction = 'rtl';
    document.body.appendChild(root);
    beforeMount?.(list);
    list.mount(root);
    return { list, root, viewport: root.querySelector('.virtual-list-viewport') };
  }

  // Horizontal LTR: 400px fallback clientWidth fits 4 columns of 100px.
  const hLtr = makeHorizontalList({ items });
  for (const [index, align, expected] of [
    [50, 'start', 5000],
    [50, 'end', 4700],
    [50, 'center', 4850],
    [99, 'start', 9900],
    [0, 'start', 0],
    [-5, 'start', 0],
    [5000, 'end', 9600],
  ]) {
    hLtr.list.scrollToIndex(index, { align });
    assert.strictEqual(hLtr.viewport.scrollLeft, expected, `horizontal LTR ${index} ${align}`);
  }
  assert.ok(rendered(hLtr.root, 99), 'the horizontal target column is rendered');

  hLtr.viewport.scrollLeft = 2000;
  hLtr.list.scrollToIndex(22, { align: 'nearest' });
  assert.strictEqual(hLtr.viewport.scrollLeft, 2000, 'a visible column does not scroll');
  hLtr.list.scrollToIndex(10, { align: 'nearest' });
  assert.strictEqual(hLtr.viewport.scrollLeft, 1000, 'a column before the start aligns to start');
  hLtr.list.scrollToIndex(30, { align: 'nearest' });
  assert.strictEqual(hLtr.viewport.scrollLeft, 2700, 'a column past the end aligns to end');

  // Horizontal RTL: scrollLeft is 0 or negative in modern browsers.
  const hRtl = makeHorizontalList({ items }, { rtl: true });
  for (const [index, align, expected] of [
    [50, 'start', -5000],
    [50, 'end', -4700],
    [50, 'center', -4850],
    [0, 'start', 0],
    [-5, 'start', 0],
    [5000, 'end', -9600],
  ]) {
    hRtl.list.scrollToIndex(index, { align });
    assert.strictEqual(hRtl.viewport.scrollLeft + 0, expected, `horizontal RTL ${index} ${align}`);
  }
  assert.ok(rendered(hRtl.root, 99), 'the RTL target column is rendered');

  hRtl.viewport.scrollLeft = -2000;
  hRtl.list.scrollToIndex(22, { align: 'nearest' });
  assert.strictEqual(hRtl.viewport.scrollLeft, -2000, 'a visible RTL column does not scroll');
  hRtl.list.scrollToIndex(10, { align: 'nearest' });
  assert.strictEqual(hRtl.viewport.scrollLeft, -1000, 'an RTL column before start aligns to right edge');
  hRtl.list.scrollToIndex(30, { align: 'nearest' });
  assert.strictEqual(hRtl.viewport.scrollLeft, -2700, 'an RTL column past end aligns to left edge');

  const hPaged = makeHorizontalList({ items, pageSize: 20 });
  hPaged.list.scrollToIndex(55);
  assert.strictEqual(hPaged.list.currentPage, 3);
  assert.strictEqual(hPaged.viewport.scrollLeft, 1500);
  assert.ok(rendered(hPaged.root, 55));

  const hEarly = makeHorizontalList({ items }, { beforeMount: (l) => l.scrollToIndex(50) });
  assert.strictEqual(hEarly.viewport.scrollLeft, 5000, 'horizontal scrollToIndex before mount applies after layout');
  assert.ok(rendered(hEarly.root, 50));

  console.log('✅ VirtualList scrollToIndex tests passed');
} catch (error) {
  console.error('❌ VirtualList scrollToIndex tests failed:', error);
  process.exit(1);
}
