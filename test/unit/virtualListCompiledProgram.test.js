// @avenx-no-dev-runtime
/**
 * @file virtualListCompiledProgram.test.js
 * @description Verifies compiled `<VirtualList>` execution without the string renderer installed.
 */
import assert from 'assert';
import vm from 'vm';
import { Window } from 'happy-dom';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import { hasStringRenderer } from '../../lib/core/renderer/stringRenderer.js';
import * as AvenxRuntime from '../../lib/core/index.js';
import { nextTick } from '../../lib/core/reactive/scheduler.js';
import { VirtualList } from '../../lib/core/runtime/VirtualList.js';

/**
 * Installs a happy-dom Window on `global` and returns a restore callback.
 * @returns {Function} Restores previous globals and closes the window.
 */
function setupDom() {
  const win = new Window({
    url: 'http://localhost',
    settings: {
      disableJavaScriptFileLoading: true,
      disableJavaScriptEvaluation: false,
      disableCSSFileLoading: true,
      disableIframePageLoading: true,
    },
  });
  const saved = new Map();
  const keys = [
    'window',
    'document',
    'Node',
    'HTMLElement',
    'HTMLTemplateElement',
    'SVGElement',
    'DocumentFragment',
    'CustomEvent',
    'Event',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'ResizeObserver',
  ];
  for (const key of keys) {
    saved.set(key, Object.getOwnPropertyDescriptor(global, key));
  }

  global.window = win;
  global.document = win.document;
  global.Node = win.Node;
  global.HTMLElement = win.HTMLElement;
  global.HTMLTemplateElement = win.HTMLTemplateElement;
  global.SVGElement = win.SVGElement;
  global.DocumentFragment = win.DocumentFragment;
  global.CustomEvent = win.CustomEvent;
  global.Event = win.Event;
  global.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  global.cancelAnimationFrame = (id) => clearTimeout(id);

  const observerInstances = [];
  global.ResizeObserver = class MockResizeObserver {
    /**
     * @param {Function} callback - Resize callback.
     */
    constructor(callback) {
      this.callback = callback;
      this.observedTargets = new Set();
      this.disconnected = false;
      observerInstances.push(this);
    }
    /**
     * @param {Element} target - Element to observe.
     */
    observe(target) {
      this.observedTargets.add(target);
    }
    /**
     * @param {Element} target - Element to unobserve.
     */
    unobserve(target) {
      this.observedTargets.delete(target);
    }
    /**
     * Disconnects the observer.
     */
    disconnect() {
      this.disconnected = true;
      this.observedTargets.clear();
    }
    /**
     * Triggers resize entries manually.
     * @param {object|object[]} entries - Resize entries.
     */
    trigger(entries) {
      this.callback(Array.isArray(entries) ? entries : [entries]);
    }
  };

  return {
    observerInstances,
    cleanup() {
      for (const [key, desc] of saved.entries()) {
        if (desc) Object.defineProperty(global, key, desc);
        else delete global[key];
      }
      win.close?.();
    },
  };
}

/**
 * Compiles a single-file `.page.js` source in production mode and instantiates its page class.
 * @param {string} source - Avenx page source.
 * @param {string} [filePath] - Virtual file path.
 * @returns {{PageClass: Function, parser: ComponentParser, code: string}} Compiled page class and parser diagnostics.
 */
function compilePage(source, filePath = '/tmp/virtual-list-repro.page.js') {
  const parser = new ComponentParser(new StyleProcessor(), [], { production: true, warnings: {} }, process.cwd());
  parser.production = true;
  const raw = parser.compileFromText(source, {
    filePath,
    type: 'page',
    rootDir: '/tmp',
    config: { production: true, warnings: {} },
  });

  const match = raw.match(/(?:export default )?class\s+(\w+)\s+extends\s+(?:AvenxPage|AvenxComponent)/);
  const className = match ? match[1] : 'Repro';
  const rewritten = raw
    .replace(/import\s*\{([^}]+)\}\s*from\s*['"]avenx-core\/runtime['"];?/, '')
    .replace(/export default class\s+/, 'class ');

  const runtimeKeys = Object.keys(AvenxRuntime).filter((k) => /^[A-Za-z_$][\w$]*$/.test(k));
  const factory = new vm.Script(
    `(function(__AvenxRuntime) {\nconst { ${runtimeKeys.join(', ')} } = __AvenxRuntime;\n${rewritten}\nreturn ${className};\n})`,
  ).runInThisContext();
  const PageClass = factory(AvenxRuntime);
  return { PageClass, parser, code: raw };
}

/**
 * Instantiates a compiled page with `VirtualList` registered and mounts it to `root`.
 * @param {Function} PageClass - Compiled page class.
 * @param {Element} root - Mount container element.
 * @returns {object} Mounted page instance.
 */
function mountPage(PageClass, root) {
  const page = new PageClass();
  page._getComponentRegistry().set('VirtualList', VirtualList);
  page.mount(root);
  return page;
}

/**
 * Waits for queued microtasks and rAF timers.
 * @returns {Promise<void>}
 */
async function flushAll() {
  await nextTick();
  await new Promise((resolve) => setTimeout(resolve, 25));
}

async function runTests() {
  console.log('🧪 Testing compiled <VirtualList> without string renderer...');
  assert.strictEqual(hasStringRenderer(), false, 'string renderer must NOT be installed in this process');

  const dom = setupDom();

  try {
    // 1–5. Core compilation, initial window, scroll recycling, ResizeObserver, aliases, @click, and reactivity
    const pageSource = `<state rows="[]" itemHeight="40" title="'Initial'" selectedId="-1" clickedInfo="''" />
<main>
  <h1 data-testid="heading">{{ title }}</h1>
  <p data-testid="clicked">{{ clickedInfo }}</p>
  <div style="height: 400px;">
    <VirtualList :item-height="itemHeight" :items="rows">
      <template data-ax-as="row">
        <button
          type="button"
          class="r"
          :data-selected="row.id === selectedId ? 'yes' : 'no'"
          @click="selectedId = row.id; clickedInfo = index + ':' + row.label"
        >#{{ index }} {{ row.label }}</button>
      </template>
    </VirtualList>
  </div>
</main>`;

    const { PageClass, parser } = compilePage(pageSource, '/tmp/repro.page.js');
    assert.deepStrictEqual(parser.renderFallbacks, [], 'repro page must compile with zero renderFallbacks');
    assert.ok(parser.referencedComponents.has('VirtualList'), 'VirtualList must be marked as referenced');
    assert.ok(PageClass.__axProgram, 'compiled page must attach __axProgram');

    const root = document.createElement('div');
    document.body.appendChild(root);

    const items = Array.from({ length: 200 }, (_, i) => ({ id: i, label: `Row ${i}` }));
    const page = mountPage(PageClass, root);
    page.state.rows = items;
    await flushAll();

    assert.strictEqual(hasStringRenderer(), false, 'mounting compiled VirtualList must not install string renderer');

    const viewport = root.querySelector('.virtual-list-viewport');
    const spacer = root.querySelector('.virtual-list-spacer');
    assert.ok(viewport && spacer, 'compiled VirtualList shell refs must mount');
    assert.strictEqual(spacer.children[0].textContent.trim(), '#0 Row 0');
    assert.strictEqual(spacer.children[0].getAttribute('data-index'), '0');
    assert.ok(spacer.children.length > 0 && spacer.children.length < 30, 'renders windowed rows plus 5-row buffer');
    assert.ok(/min-height:\s*8000px/.test(spacer.getAttribute('style') || ''), '200 * 40px = 8000px');

    // Scroll recycling check: reuse the exact DOM Element node in place
    const reusedFirstEl = spacer.children[0];
    viewport.scrollTop = 1600;
    viewport.dispatchEvent(new Event('scroll'));
    await flushAll();

    assert.strictEqual(spacer.children[0], reusedFirstEl, 'scrolling must recycle pooled row Elements in place');
    assert.strictEqual(spacer.children[0].getAttribute('data-index'), '35');
    assert.strictEqual(spacer.children[0].textContent.trim(), '#35 Row 35');

    // @click handler inside recycled row reads updated row & index
    spacer.children[0].dispatchEvent(new Event('click', { bubbles: true }));
    await flushAll();
    assert.strictEqual(root.querySelector('[data-testid="clicked"]').textContent.trim(), '35:Row 35');
    assert.strictEqual(spacer.children[0].getAttribute('data-selected'), 'yes');

    // Host state change preserves scrollTop and updates only affected bindings
    const scrollBefore = viewport.scrollTop;
    page.state.title = 'Updated Heading';
    await flushAll();
    assert.strictEqual(root.querySelector('[data-testid="heading"]').textContent.trim(), 'Updated Heading');
    assert.strictEqual(viewport.scrollTop, scrollBefore, 'unrelated host update must preserve scrollTop');

    // Reactive :items and :item-height update
    page.state.itemHeight = 50;
    page.state.rows = Array.from({ length: 50 }, (_, i) => ({ id: i + 1000, label: `Next ${i}` }));
    viewport.scrollTop = 0;
    viewport.dispatchEvent(new Event('scroll'));
    await flushAll();
    assert.strictEqual(spacer.children[0].textContent.trim(), '#0 Next 0');
    assert.ok(/min-height:\s*2500px/.test(spacer.getAttribute('style') || ''), '50 * 50px = 2500px');

    // Dynamic height ResizeObserver adjustment
    const observer = dom.observerInstances[dom.observerInstances.length - 1];
    const rowZero = spacer.children[0];
    Object.defineProperty(rowZero, 'offsetHeight', { value: 90, configurable: true });
    observer.trigger({ target: rowZero });
    await flushAll();
    assert.ok(
      /min-height:\s*2540px/.test(spacer.getAttribute('style') || ''),
      'ResizeObserver delta (+40px) updates minHeight',
    );

    page.unmount();

    // 6. Pagination mode (:page, :page-size, :show-controls, Prev/Next, @page-change)
    const paginatedSource = `<state rows="[]" page="1" showControls="true" lastEventPage="0" />
<div style="height: 400px;">
  <VirtualList :items="rows" :page="page" :page-size="10" :item-height="40" :show-controls="showControls" @page-change="lastEventPage = event.detail.page; page = event.detail.page">
    <template data-ax-as="row">
      <div class="pg-row">#{{ index }} {{ row.name }}</div>
    </template>
  </VirtualList>
  <span data-testid="last-page">{{ lastEventPage }}</span>
</div>`;
    const { PageClass: PagedPage } = compilePage(paginatedSource, '/tmp/virtual-list-page.page.js');
    const pagedRoot = document.createElement('div');
    document.body.appendChild(pagedRoot);
    const paged = mountPage(PagedPage, pagedRoot);
    paged.state.rows = Array.from({ length: 25 }, (_, i) => ({ name: `Item ${i}` }));
    await flushAll();

    assert.strictEqual(pagedRoot.querySelector('.virtual-list-pagination').style.display, 'flex');
    assert.strictEqual(pagedRoot.querySelector('.pg-row').textContent.trim(), '#0 Item 0');
    pagedRoot.querySelector('.next-btn').click();
    await flushAll();
    assert.strictEqual(pagedRoot.querySelector('[data-testid="last-page"]').textContent.trim(), '2');
    assert.strictEqual(pagedRoot.querySelector('.pg-row').textContent.trim(), '#10 Item 10');
    pagedRoot.querySelector('.prev-btn').click();
    await flushAll();
    assert.strictEqual(pagedRoot.querySelector('.pg-row').textContent.trim(), '#0 Item 0');
    paged.state.showControls = false;
    await flushAll();
    assert.strictEqual(pagedRoot.querySelector('.virtual-list-pagination').style.display, 'none');
    paged.unmount();

    // 7. Unmounting via <@if> clears __axVirtualList, disposes row pool, and disconnects ResizeObserver
    const toggleSource = `<state showList="true" rows="[{ label: 'A' }, { label: 'B' }]" />
<div>
  <@if showList>
    <VirtualList :item-height="40" :items="rows">
      <template data-ax-as="row"><div class="tg-row">{{ row.label }}</div></template>
    </VirtualList>
  </@if>
</div>`;
    const { PageClass: TogglePage } = compilePage(toggleSource, '/tmp/virtual-list-page.page.js');
    const toggleRoot = document.createElement('div');
    document.body.appendChild(toggleRoot);
    const toggled = mountPage(TogglePage, toggleRoot);
    await flushAll();

    const vlEl = toggleRoot.querySelector('[data-avenx-comp="VirtualList"]');
    const vlComp = vlEl.__avenx_comp_instance;
    const poolEntries = [...vlComp.__rowPool];
    const toggleObserver = dom.observerInstances[dom.observerInstances.length - 1];
    assert.strictEqual(poolEntries.length, 2);

    toggled.state.showList = false;
    await flushAll();
    assert.strictEqual(vlEl.__axVirtualList, null, 'dispose clears __axVirtualList');
    assert.strictEqual(vlEl.__axVirtualListRefresh, null, 'dispose clears __axVirtualListRefresh');
    assert.strictEqual(toggleObserver.disconnected, true, 'ResizeObserver disconnects on unmount');
    for (const entry of poolEntries) {
      assert.strictEqual(entry.instance.disposed, true, 'every pooled row TemplateInstance is disposed');
    }
    toggled.unmount();

    // 8. Fallback propagation when row template contains an unmodelled construct
    const validationFallback = compilePage(
      `<state rows="['a']" />
<VirtualList :items="rows">
  <template data-ax-as="row"><input aria-label="Row" data-ax-validate="required" /></template>
</VirtualList>`,
      '/tmp/repro.page.js',
    );
    assert.strictEqual(validationFallback.parser.renderFallbacks.length, 1);
    assert.strictEqual(validationFallback.parser.renderFallbacks[0].reason, 'declarative form validation');

    const dynAttrFallback = compilePage(
      `<state rows="['a']" attr="'x'" />
<VirtualList :items="rows">
  <template data-ax-as="row"><div :[attr]="row"></div></template>
</VirtualList>`,
      '/tmp/repro.page.js',
    );
    assert.strictEqual(dynAttrFallback.parser.renderFallbacks.length, 1);
    assert.strictEqual(dynAttrFallback.parser.renderFallbacks[0].reason, 'a dynamic attribute name');

    console.log('✅ All compiled <VirtualList> runtime tests passed without string renderer!');
  } finally {
    dom.cleanup();
  }
}

runTests().catch((error) => {
  console.error('❌ Compiled <VirtualList> runtime test failed:', error);
  process.exit(1);
});
