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

/**
 * Mounts a 1,000-row list of 40px rows. With no scroll and the 400px fallback viewport,
 * the visible window is rows 0-9, so the rendered count is 10 + overscan.
 */
function renderedRowCount(props) {
  const list = new VirtualList(
    {},
    {
      items: Array.from({ length: 1000 }, (_, i) => ({ id: i, name: `R${i}` })),
      itemHeight: 40,
      ...props,
    },
  );
  const templateEl = document.createElement('template');
  templateEl.setAttribute('data-ax-as', 'item');
  templateEl.innerHTML = '<div class="r">{{ item.name }}</div>';
  list.templateNode = templateEl;

  const root = document.createElement('div');
  root.style.height = '400px';
  document.body.appendChild(root);
  list.mount(root);
  const count = root.querySelectorAll('.r').length;
  list.unmount?.();
  root.remove();
  return count;
}

async function runTests() {
  try {
    console.log('🧪 Testing VirtualList overscan prop...');

    assert.strictEqual(renderedRowCount({}), 15, 'omitting overscan renders five rows beyond the window');
    assert.strictEqual(renderedRowCount({ overscan: 12 }), 22, 'overscan 12 renders twelve rows beyond the window');
    assert.strictEqual(renderedRowCount({ 'over-scan': 3 }), 13, 'kebab-case over-scan is honoured');
    assert.strictEqual(renderedRowCount({ overscan: 0 }), 10, 'overscan 0 renders only the window');
    assert.strictEqual(renderedRowCount({ overscan: -4 }), 15, 'a negative overscan falls back to the default');
    assert.strictEqual(renderedRowCount({ overscan: 'abc' }), 15, 'a non-numeric overscan falls back to the default');
    assert.strictEqual(renderedRowCount({ overscan: 5000 }), 110, 'an excessive overscan is clamped to 100');

    console.log('✅ VirtualList overscan prop tests passed!');
  } catch (error) {
    console.error('❌ VirtualList overscan prop tests failed:', error);
    process.exitCode = 1;
  }
}

runTests();
