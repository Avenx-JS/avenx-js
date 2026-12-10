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

  console.log('✅ VirtualList scrollToIndex tests passed');
} catch (error) {
  console.error('❌ VirtualList scrollToIndex tests failed:', error);
  process.exit(1);
}
