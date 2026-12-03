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

function mountList(props) {
  const list = new VirtualList({}, {
    items: Array.from({ length: 95 }, (_, i) => ({ id: i, name: `P${i}` })),
    pageSize: 10,
    itemHeight: 30,
    ...props,
  });
  const templateEl = document.createElement('template');
  templateEl.setAttribute('data-ax-as', 'item');
  templateEl.innerHTML = '<div class="r">{{ item.name }}</div>';
  list.templateNode = templateEl;

  const root = document.createElement('div');
  root.style.height = '300px';
  document.body.appendChild(root);
  list.mount(root);

  const events = [];
  root.addEventListener('page-change', (e) => events.push(e.detail));
  return { list, root, events };
}

function firstRow(root) {
  const row = root.querySelector('.r');
  return row ? row.textContent.trim() : null;
}

async function runTests() {
  try {
    console.log('🧪 Testing VirtualList page prop vs. built-in controls (#2131)...');

    // A static `page` prop must not pin the list: Next moves it.
    const { list, root, events } = mountList({ page: 1 });
    const prevBtn = root.querySelector('.prev-btn');
    const nextBtn = root.querySelector('.next-btn');
    assert.strictEqual(list.currentPage, 1);
    assert.strictEqual(firstRow(root), 'P0');
    assert.strictEqual(prevBtn.disabled, true, 'Prev is disabled on page 1');

    nextBtn.click();
    assert.strictEqual(list.currentPage, 2, 'Next moves past a static page prop');
    assert.strictEqual(firstRow(root), 'P10', 'rows show page 2');
    assert.strictEqual(events.length, 1, 'page-change fires once per navigation');
    assert.strictEqual(events[0].page, 2);
    assert.strictEqual(events[0].startIndex, 10);
    assert.strictEqual(events[0].endIndex, 20);

    // A re-render with the same prop keeps the page the user moved to.
    list.onUpdate();
    assert.strictEqual(list.currentPage, 2, 're-render keeps the navigated page');
    assert.strictEqual(firstRow(root), 'P10');

    list.goToPage(10);
    assert.strictEqual(list.currentPage, 10);
    assert.strictEqual(nextBtn.disabled, true, 'Next is disabled on the last page');
    assert.strictEqual(firstRow(root), 'P90');

    // The parent changing the prop still moves the list.
    list.setProps({ ...list.props, page: 4 });
    list.onUpdate();
    assert.strictEqual(list.currentPage, 4, 'a changed page prop moves the list');
    assert.strictEqual(firstRow(root), 'P30');

    // A parent mirroring page-change into the prop does not fight the controls.
    list.nextPage();
    list.setProps({ ...list.props, page: events[events.length - 1].page });
    list.onUpdate();
    assert.strictEqual(list.currentPage, 5);

    // An out-of-range prop is still clamped, on the first layout and later.
    const high = mountList({ 'current-page': 99 });
    assert.strictEqual(high.list.currentPage, 10, 'page prop above range is clamped');
    assert.strictEqual(firstRow(high.root), 'P90');
    high.list.setProps({ ...high.list.props, 'current-page': -3 });
    high.list.onUpdate();
    assert.strictEqual(high.list.currentPage, 1, 'page prop below range is clamped');

    console.log('  ✅ VirtualList page prop tests passed successfully!');
    process.exit(0);
  } catch (err) {
    console.error('❌ VirtualList page prop tests failed!');
    console.error(err);
    process.exit(1);
  }
}

runTests();
