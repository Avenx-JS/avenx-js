import assert from 'assert';
import '../helpers/register-happy-dom.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { VirtualList } from '../../lib/core/runtime/VirtualList.js';

// Setup Mock ResizeObserver if not natively present in happy-dom environment
if (typeof global.ResizeObserver === 'undefined') {
  global.ResizeObserver = class MockResizeObserver {
    constructor(callback) {
      this.callback = callback;
      this.observedTargets = new Set();
      MockResizeObserver.instances.push(this);
    }
    observe(target) {
      this.observedTargets.add(target);
    }
    unobserve(target) {
      this.observedTargets.delete(target);
    }
    disconnect() {
      this.observedTargets.clear();
      this.isDisconnected = true;
    }
    trigger(entry) {
      this.callback(Array.isArray(entry) ? entry : [entry]);
    }
  };
  global.ResizeObserver.instances = [];
}

async function runTests() {
  try {
    console.log('🧪 Testing VirtualList built-in component...');

    // 1. Setup host component (AvenxPage) and compile-simulate template
    class TestPage extends AvenxPage {
      constructor() {
        super(
          {
            items: Array.from({ length: 10000 }, (_, i) => ({ id: i, name: `Item ${i}` })),
            height: 30,
          },
          {},
          {},
          `
          <div class="host">
            <div data-avenx-comp="VirtualList" data-props-items="state.items" data-props-item-height="state.height">
              <template data-ax-as="item">
                <div class="row">Item: {% item.name %}</div>
              </template>
            </div>
          </div>
          `,
          {},
          new Map([['VirtualList', VirtualList]])
        );
      }
    }

    const testRoot = document.createElement('div');
    document.body.appendChild(testRoot);

    const page = new TestPage();
    page.mount(testRoot);
    page.update();

    await new Promise((resolve) => setTimeout(resolve, 0));

    // Verify mount successfully
    const virtualListEl = testRoot.querySelector('[data-avenx-comp="VirtualList"]');
    assert.ok(virtualListEl, 'VirtualList component should mount to DOM.');

    const virtualListInstance = virtualListEl.__avenx_comp_instance;
    assert.ok(virtualListInstance, 'VirtualList instance should be attached to element.');

    const spacer = virtualListInstance.$refs.spacer;
    assert.ok(spacer, 'Spacer ref should exist.');

    const viewport = virtualListInstance.$refs.viewport;
    assert.ok(viewport, 'Viewport ref should exist.');

    // 2. Validate initial render with DOM footprint constraints
    const initialChildrenCount = spacer.childNodes.length;
    console.log(`  Initial visible elements count: ${initialChildrenCount}`);
    
    assert.ok(initialChildrenCount > 0, 'Should render some visible elements.');
    assert.ok(initialChildrenCount < 50, 'Should render under 50 elements for DOM footprint constraints.');

    // Verify content of first item
    assert.strictEqual(
      spacer.childNodes[0].textContent.trim(),
      'Item: Item 0',
      'First visible element should render Item 0 content.'
    );

    // 3. Test Scroll and recycled node updates
    console.log('  Simulating scroll to index 100...');
    
    // Scroll past 100 items (100 * 30px = 3000px)
    viewport.scrollTop = 3000;
    virtualListInstance.onScroll();
    await new Promise((resolve) => setTimeout(resolve, 50));

    const scrolledChildrenCount = spacer.childNodes.length;
    console.log(`  Scrolled visible elements count: ${scrolledChildrenCount}`);
    assert.ok(scrolledChildrenCount < 50, 'Scrolled DOM footprint must remain under 50 elements.');

    const firstChildIndex = parseInt(spacer.childNodes[0].getAttribute('data-index'), 10);
    console.log(`  First visible element index after scroll: ${firstChildIndex}`);
    assert.ok(firstChildIndex > 90 && firstChildIndex < 100, 'First visible index should align with scroll offset and buffer.');

    assert.strictEqual(
      spacer.childNodes[0].textContent.trim(),
      `Item: Item ${firstChildIndex}`,
      `First visible element should render Item ${firstChildIndex} after scroll.`
    );

    // Test scroll throttling: firing multiple scroll events synchronously
    console.log('  Testing scroll event throttling and requestAnimationFrame sync...');
    let layoutCalls = 0;
    const originalLayout = virtualListInstance.layout.bind(virtualListInstance);
    virtualListInstance.layout = () => {
      layoutCalls++;
      originalLayout();
    };

    virtualListInstance.onScroll();
    virtualListInstance.onScroll();
    virtualListInstance.onScroll();

    assert.ok(virtualListInstance.scrollRafId !== null, 'scrollRafId should be set during scroll animation frame.');
    await new Promise((resolve) => setTimeout(resolve, 50));

    assert.strictEqual(layoutCalls, 1, 'Multiple rapid scroll events must be throttled to 1 layout call per frame.');
    assert.strictEqual(virtualListInstance.scrollRafId, null, 'scrollRafId should reset after animation frame completes.');

    // 4. Verify spacer paddings update correctly to maintain scroll position
    const spacerPaddingTop = parseFloat(spacer.style.paddingTop);
    const spacerPaddingBottom = parseFloat(spacer.style.paddingBottom);
    assert.ok(spacerPaddingTop > 0, 'padding-top should represent scrolled-out content height.');
    assert.ok(spacerPaddingBottom > 0, 'padding-bottom should represent remaining bottom content height.');
    assert.strictEqual(
      spacerPaddingTop + spacerPaddingBottom + (scrolledChildrenCount * 30),
      300000,
      'Total height represented by padding + elements height should match 10,000 items * 30px.'
    );

    // 5. Test dynamic item resizing via ResizeObserver
    console.log('  Testing dynamic item resizing via ResizeObserver...');
    if (global.ResizeObserver.instances.length > 0) {
      const firstRow = spacer.childNodes[0];
      const observerInstance = global.ResizeObserver.instances[0];

      // Simulate first row height resizing to 100px
      Object.defineProperty(firstRow, 'offsetHeight', {
        value: 100,
        configurable: true
      });

      observerInstance.trigger({
        target: firstRow
      });

      // Wait for layout update requestAnimationFrame
      await new Promise((resolve) => setTimeout(resolve, 50));

      const updatedTotalHeight = parseFloat(spacer.style.minHeight);
      
      console.log(`  Total height after resizing one item: ${updatedTotalHeight}`);
      assert.strictEqual(
        updatedTotalHeight,
        300070, // original 300,000 + 70px difference (100px - 30px)
        'Total spacer height should reactively update to account for resized item.'
      );

      // 6. Test viewport container resizing via ResizeObserver
      console.log('  Testing viewport container resizing via ResizeObserver...');
      const countBeforeViewportResize = spacer.childNodes.length;
      
      // Simulate viewport clientHeight changing from 400px to 800px
      Object.defineProperty(viewport, 'clientHeight', {
        value: 800,
        configurable: true
      });

      observerInstance.trigger({
        target: viewport
      });

      await new Promise((resolve) => setTimeout(resolve, 50));

      const countAfterViewportResize = spacer.childNodes.length;
      console.log(`  Visible elements count after viewport expansion (400px -> 800px): ${countAfterViewportResize}`);
      assert.ok(
        countAfterViewportResize > countBeforeViewportResize,
        'Expanding viewport height should trigger recalculation and increase visible rows count.'
      );
    } else {
      console.log('  ⚠️ ResizeObserver mock not registered or observed.');
    }

    // 7. Test observer cleanup on unmount
    console.log('  Testing unmount cleanup...');
    const observerInstance = virtualListInstance.resizeObserver;
    page.unmount();

    assert.strictEqual(virtualListInstance.resizeObserver, null, 'resizeObserver reference should be null after unmount.');
    assert.strictEqual(virtualListInstance.rafId, null, 'rafId handle should be reset after unmount.');
    assert.strictEqual(virtualListInstance.scrollRafId, null, 'scrollRafId handle should be reset after unmount.');
    if (observerInstance) {
      assert.strictEqual(observerInstance.isDisconnected, true, 'ResizeObserver should be disconnected on unmount.');
    }

    // Clean up DOM
    document.body.removeChild(testRoot);

    // 8. Test vertical output remains unchanged with or without explicit orientation
    console.log('  Testing vertical output unchanged...');
    function mountStandalone(props) {
      const list = new VirtualList({}, props);
      const template = document.createElement('template');
      template.setAttribute('data-ax-as', 'item');
      template.innerHTML = '<div class="cell">{{ item.name }}</div>';
      list.templateNode = template;
      const root = document.createElement('div');
      document.body.appendChild(root);
      list.mount(root);
      return { list, root };
    }

    const sampleItems = Array.from({ length: 100 }, (_, i) => ({ id: i, name: `Item ${i}` }));
    const defaultVertical = mountStandalone({ items: sampleItems, itemHeight: 40 });
    const explicitVertical = mountStandalone({ items: sampleItems, orientation: 'vertical', itemHeight: 40 });
    assert.strictEqual(
      explicitVertical.root.innerHTML,
      defaultVertical.root.innerHTML,
      'Explicit orientation="vertical" should produce byte-for-byte identical markup and styles.'
    );
    const defaultViewport = defaultVertical.list.$refs.viewport;
    const defaultSpacer = defaultVertical.list.$refs.spacer;
    assert.strictEqual(defaultViewport.style.overflowY, 'auto', 'Vertical viewport keeps overflow-y: auto.');
    assert.strictEqual(defaultViewport.style.overflowX, '', 'Vertical viewport does not set overflow-x.');
    assert.strictEqual(defaultSpacer.style.display, '', 'Vertical spacer does not set display.');
    assert.strictEqual(defaultSpacer.style.paddingInlineStart, '', 'Vertical spacer does not set padding-inline-start.');
    assert.strictEqual(defaultSpacer.style.paddingInlineEnd, '', 'Vertical spacer does not set padding-inline-end.');
    assert.strictEqual(defaultSpacer.style.minInlineSize, '', 'Vertical spacer does not set min-inline-size.');
    defaultVertical.list.unmount();
    explicitVertical.list.unmount();
    defaultVertical.root.remove();
    explicitVertical.root.remove();

    // 9. Test horizontal windowing, recycling, logical spacer padding, and dynamic width measurement
    console.log('  Testing horizontal windowing and width measurement...');
    const hList = mountStandalone({
      items: Array.from({ length: 1000 }, (_, i) => ({ id: i, name: `Col ${i}` })),
      orientation: 'horizontal',
      itemWidth: 50,
    });
    const hViewport = hList.list.$refs.viewport;
    const hSpacer = hList.list.$refs.spacer;

    assert.strictEqual(hViewport.style.overflowX, 'auto', 'Horizontal viewport sets overflow-x: auto.');
    assert.strictEqual(hViewport.style.overflowY, 'hidden', 'Horizontal viewport sets overflow-y: hidden.');
    assert.strictEqual(hSpacer.style.display, 'flex', 'Horizontal spacer uses flex row layout.');
    assert.strictEqual(hSpacer.style.paddingTop, '', 'Horizontal spacer does not set padding-top.');
    assert.strictEqual(hSpacer.style.paddingBottom, '', 'Horizontal spacer does not set padding-bottom.');
    assert.strictEqual(hSpacer.style.minHeight, '', 'Horizontal spacer does not set min-height.');
    assert.ok(hSpacer.childNodes.length > 0 && hSpacer.childNodes.length < 50, 'Horizontal list windows visible items.');
    assert.strictEqual(hSpacer.childNodes[0].textContent.trim(), 'Col 0', 'First horizontal item is Col 0.');
    assert.strictEqual(parseFloat(hSpacer.style.minInlineSize), 50000, 'Spacer min-inline-size matches total width.');

    // Scroll horizontally to item 100 (100 * 50px = 5000px)
    hViewport.scrollLeft = 5000;
    hList.list.onScroll();
    await new Promise((resolve) => setTimeout(resolve, 50));

    const hFirstIndex = parseInt(hSpacer.childNodes[0].getAttribute('data-index'), 10);
    assert.ok(hFirstIndex >= 95 && hFirstIndex < 100, 'Horizontal scrollLeft updates visible window start.');
    assert.strictEqual(hSpacer.childNodes[0].textContent.trim(), `Col ${hFirstIndex}`);
    const hPadStart = parseFloat(hSpacer.style.paddingInlineStart);
    const hPadEnd = parseFloat(hSpacer.style.paddingInlineEnd);
    assert.ok(hPadStart > 0 && hPadEnd > 0, 'Logical inline paddings track scrolled-out items.');
    assert.strictEqual(
      hPadStart + hPadEnd + hSpacer.childNodes.length * 50,
      50000,
      'Inline paddings plus visible items match total horizontal width.'
    );

    // Dynamic width resize via ResizeObserver
    const hObserver = hList.list.resizeObserver;
    if (hObserver) {
      const firstCell = hSpacer.childNodes[0];
      Object.defineProperty(firstCell, 'offsetWidth', { value: 120, configurable: true });
      hObserver.trigger({ target: firstCell });
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.strictEqual(
        parseFloat(hSpacer.style.minInlineSize),
        50070,
        'Total min-inline-size updates when an item offsetWidth changes.'
      );

      const countBeforeWidthExpand = hSpacer.childNodes.length;
      Object.defineProperty(hViewport, 'clientWidth', { value: 800, configurable: true });
      hObserver.trigger({ target: hViewport });
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.ok(
        hSpacer.childNodes.length > countBeforeWidthExpand,
        'Expanding viewport clientWidth increases rendered horizontal items.'
      );
    }

    hList.list.unmount();
    hList.root.remove();

    // 10. Test RTL horizontal windowing with negative scrollLeft
    console.log('  Testing horizontal RTL windowing...');
    const rtlList = new VirtualList(
      {},
      {
        items: Array.from({ length: 100 }, (_, i) => ({ id: i, name: `RTL ${i}` })),
        orientation: 'horizontal',
        'item-width': 100,
      }
    );
    const rtlTemplate = document.createElement('template');
    rtlTemplate.setAttribute('data-ax-as', 'item');
    rtlTemplate.innerHTML = '<div class="cell">{{ item.name }}</div>';
    rtlList.templateNode = rtlTemplate;
    const rtlRoot = document.createElement('div');
    rtlRoot.style.direction = 'rtl';
    document.body.appendChild(rtlRoot);
    rtlList.mount(rtlRoot);
    rtlList.$refs.viewport.scrollLeft = -2000;
    rtlList.layout();
    const rtlFirstIndex = parseInt(rtlList.$refs.spacer.childNodes[0].getAttribute('data-index'), 10);
    assert.strictEqual(rtlFirstIndex, 15, 'Negative scrollLeft windows forward items in RTL.');
    assert.strictEqual(parseFloat(rtlList.$refs.spacer.style.paddingInlineStart), 1500);
    rtlList.unmount();
    rtlRoot.remove();

    // 11. Test horizontal pagination resets scrollLeft on page change
    console.log('  Testing horizontal pagination reset...');
    const pagedH = mountStandalone({
      items: Array.from({ length: 40 }, (_, i) => ({ id: i, name: `P ${i}` })),
      orientation: 'horizontal',
      itemWidth: 100,
      pageSize: 10,
    });
    pagedH.list.$refs.viewport.scrollLeft = 300;
    pagedH.list.nextPage();
    assert.strictEqual(pagedH.list.$refs.viewport.scrollLeft, 0, 'Changing page resets horizontal scrollLeft.');
    pagedH.list.unmount();
    pagedH.root.remove();

    // 12. Test invalid props emit AVX_R42 and fall back safely
    console.log('  Testing AVX_R42 diagnostics for both sizes and unknown orientation...');
    const warnings = [];
    const originalWarn = logger.warn;
    logger.warn = (...args) => warnings.push(String(args[0]));
    try {
      const bothVertical = mountStandalone({ items: sampleItems, itemHeight: 50, itemWidth: 120 });
      assert.strictEqual(
        parseFloat(bothVertical.list.$refs.spacer.style.minHeight),
        5000,
        'When both sizes are given on a vertical list, itemHeight is used.'
      );
      assert.ok(
        warnings.some((msg) => msg.includes(AvenxErrorCodes.VIRTUAL_LIST_INVALID_PROPS)),
        'Giving both itemHeight and itemWidth emits AVX_R42.'
      );
      const countAfterMount = warnings.length;
      bothVertical.list.layout();
      assert.strictEqual(warnings.length, countAfterMount, 'Repeated layout does not duplicate AVX_R42.');
      bothVertical.list.unmount();
      bothVertical.root.remove();

      warnings.length = 0;
      const bothHorizontal = mountStandalone({
        items: sampleItems,
        orientation: 'horizontal',
        itemHeight: 50,
        'item-width': 80,
      });
      assert.strictEqual(
        parseFloat(bothHorizontal.list.$refs.spacer.style.minInlineSize),
        8000,
        'When both sizes are given on a horizontal list, itemWidth is used.'
      );
      assert.ok(
        warnings.some((msg) => msg.includes(AvenxErrorCodes.VIRTUAL_LIST_INVALID_PROPS)),
        'Giving both itemHeight and item-width on horizontal emits AVX_R42.'
      );
      bothHorizontal.list.unmount();
      bothHorizontal.root.remove();

      warnings.length = 0;
      const unknownOrientation = mountStandalone({
        items: sampleItems,
        orientation: 'diagonal',
        itemWidth: 120,
      });
      assert.strictEqual(
        parseFloat(unknownOrientation.list.$refs.spacer.style.minHeight),
        4000,
        'Unknown orientation falls back to vertical and ignores itemWidth.'
      );
      assert.strictEqual(unknownOrientation.list.$refs.viewport.style.overflowX, '');
      assert.ok(
        warnings.some((msg) => msg.includes(AvenxErrorCodes.VIRTUAL_LIST_INVALID_PROPS) && msg.includes('diagonal')),
        'Unknown orientation emits AVX_R42.'
      );
      unknownOrientation.list.unmount();
      unknownOrientation.root.remove();

      // Single mismatched size prop is ignored rather than used on the wrong axis
      warnings.length = 0;
      const widthOnlyVertical = mountStandalone({ items: sampleItems, itemWidth: 120 });
      assert.strictEqual(
        parseFloat(widthOnlyVertical.list.$refs.spacer.style.minHeight),
        4000,
        'itemWidth is ignored when vertical (uses default 40).'
      );
      const heightOnlyHorizontal = mountStandalone({
        items: sampleItems,
        orientation: 'horizontal',
        itemHeight: 120,
      });
      assert.strictEqual(
        parseFloat(heightOnlyHorizontal.list.$refs.spacer.style.minInlineSize),
        4000,
        'itemHeight is ignored when horizontal (uses default 40).'
      );
      assert.strictEqual(warnings.length, 0, 'A single mismatched size prop does not emit AVX_R42.');
      widthOnlyVertical.list.unmount();
      widthOnlyVertical.root.remove();
      heightOnlyHorizontal.list.unmount();
      heightOnlyHorizontal.root.remove();
    } finally {
      logger.warn = originalWarn;
    }

    console.log('  ✅ VirtualList unit tests passed successfully!');
  } catch (error) {
    console.error('❌ VirtualList unit tests failed!');
    console.error(error);
    process.exit(1);
  }
}

runTests();
