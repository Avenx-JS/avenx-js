/**
 * @file programBlockManagers.test.js
 * @description Direct unit tests for `IfBinding`, `ForBinding`, `normaliseList`, and the `blocks.js` export surface.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';

import * as blocks from '../../lib/core/renderer/program/blocks.js';
import { IfBinding } from '../../lib/core/renderer/program/blocks/conditional.js';
import { ForBinding, normaliseList } from '../../lib/core/renderer/program/blocks/iteration.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';

/**
 * Installs a fresh happy-dom Window on `globalThis` for the duration of `fn`
 * and restores all previous descriptors cleanly in `finally`.
 * @param {function(Document): void} fn - Test callback receiving the document.
 */
function withDom(fn) {
  const win = new Window({
    url: 'http://localhost',
    settings: {
      disableJavaScriptFileLoading: true,
      disableJavaScriptEvaluation: false,
      disableCSSFileLoading: true,
      disableIframePageLoading: true,
    },
  });
  const keys = ['window', 'document', 'Node', 'Element', 'DocumentFragment', 'Text'];
  const saved = new Map();
  for (const key of keys) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    globalThis[key] = win[key];
  }
  try {
    fn(win.document);
  } finally {
    for (const [key, desc] of saved.entries()) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
    win.close();
  }
}

/**
 * Creates a container with leading/trailing sibling markers and a text anchor between them.
 * @param {Document} doc - Active document.
 * @returns {{ container: Element, before: Element, anchor: Text, after: Element }}
 */
function createAnchoredHost(doc) {
  const container = doc.createElement('div');
  const before = doc.createElement('span');
  before.className = 'before';
  const anchor = doc.createTextNode('');
  const after = doc.createElement('span');
  after.className = 'after';
  container.appendChild(before);
  container.appendChild(anchor);
  container.appendChild(after);
  doc.body.appendChild(container);
  return { container, before, anchor, after };
}

/**
 * Builds a stub `createInstance` factory that records lifecycle calls and renders
 * one element per block using `block.render(locals)`.
 * @param {Document} doc - Active document.
 * @returns {{ createInstance: Function, created: object[] }}
 */
function createStubFactory(doc) {
  const created = [];
  const createInstance = (block, locals) => {
    const el = doc.createElement(block.tag || 'div');
    if (block.className) el.className = block.className;
    const render = () => {
      el.textContent = block.render ? block.render(instance.locals) : block.text || '';
    };
    const instance = {
      usable: true,
      disposed: false,
      locals: locals ? { ...locals } : null,
      refreshCalls: 0,
      disposeCalls: 0,
      el,
      create() {
        render();
        const frag = doc.createDocumentFragment();
        frag.appendChild(el);
        return frag;
      },
      refresh() {
        instance.refreshCalls++;
        render();
      },
      dispose() {
        instance.disposeCalls++;
        instance.disposed = true;
      },
    };
    created.push(instance);
    return instance;
  };
  return { createInstance, created };
}

test('blocks.js re-exports the exact 9 named bindings and preserves class identity', () => {
  assert.strictEqual(blocks.IfBinding, IfBinding);
  assert.strictEqual(blocks.ForBinding, ForBinding);
  assert.deepStrictEqual(Object.keys(blocks).sort(), [
    'DeadlockBinding',
    'DeferBinding',
    'ErrorBoundaryBinding',
    'ForBinding',
    'IfBinding',
    'PortalBinding',
    'RangeBinding',
    'SlotBinding',
    'SuspenseBinding',
    'SwitchBinding',
  ]);
});

test('IfBinding: mounts first truthy arm, switches arms with dispose, handles else/none, and no-ops on same arm', () => {
  withDom((doc) => {
    const { container, before, anchor, after } = createAnchoredHost(doc);
    const { createInstance, created } = createStubFactory(doc);
    let mountedCount = 0;

    const binding = new IfBinding(
      anchor,
      createInstance,
      [
        { tag: 'b', className: 'arm-a', text: 'A' },
        { tag: 'i', className: 'arm-b', text: 'B' },
        { tag: 'u', className: 'arm-else', text: 'ELSE' },
      ],
      { inherited: true },
      () => {
        mountedCount++;
      },
    );

    const arms = [
      { x: 0, b: 0 },
      { x: 1, b: 1 },
      { x: null, b: 2 },
    ];
    let mode = 'a';
    const evaluate = (idx) => (idx === 0 ? mode === 'a' : mode === 'b');

    // 1. Mounts first truthy arm right after anchor, leaving siblings untouched.
    binding.update(arms, evaluate, false);
    assert.strictEqual(mountedCount, 1);
    assert.strictEqual(created.length, 1);
    assert.deepStrictEqual(
      [...container.children].map((el) => el.className),
      ['before', 'arm-a', 'after'],
    );
    assert.strictEqual(container.firstElementChild, before);
    assert.strictEqual(container.lastElementChild, after);
    assert.deepStrictEqual(created[0].locals, { inherited: true });

    // 2. Same-arm re-entry is a no-op: preserves exact DOM node and skips refresh when refreshChildren=false.
    const armANode = container.querySelector('.arm-a');
    binding.update(arms, evaluate, false);
    assert.strictEqual(container.querySelector('.arm-a'), armANode);
    assert.strictEqual(created.length, 1);
    assert.strictEqual(created[0].disposeCalls, 0);
    assert.strictEqual(created[0].refreshCalls, 0);

    // Same-arm re-entry with refreshChildren=true refreshes without tearing down DOM.
    binding.update(arms, evaluate, true);
    assert.strictEqual(container.querySelector('.arm-a'), armANode);
    assert.strictEqual(created[0].disposeCalls, 0);
    assert.strictEqual(created[0].refreshCalls, 1);

    // 3. Switch to arm 1: disposes arm 0 and removes its node before mounting arm 1.
    mode = 'b';
    binding.update(arms, evaluate, false);
    assert.strictEqual(created[0].disposeCalls, 1);
    assert.strictEqual(mountedCount, 2);
    assert.deepStrictEqual(
      [...container.children].map((el) => el.className),
      ['before', 'arm-b', 'after'],
    );

    // 4. Switch to <@else> (x === null): disposes arm 1 and mounts else block.
    mode = 'other';
    binding.update(arms, evaluate, false);
    assert.strictEqual(created[1].disposeCalls, 1);
    assert.strictEqual(mountedCount, 3);
    assert.deepStrictEqual(
      [...container.children].map((el) => el.className),
      ['before', 'arm-else', 'after'],
    );

    // 5. Switch to no matching arm (selected === -1): disposes active arm, leaves siblings intact.
    const noElseArms = [
      { x: 0, b: 0 },
      { x: 1, b: 1 },
    ];
    binding.update(noElseArms, evaluate, false);
    assert.strictEqual(created[2].disposeCalls, 1);
    assert.strictEqual(binding.activeArm, -1);
    assert.strictEqual(binding.range, null);
    assert.deepStrictEqual(
      [...container.children].map((el) => el.className),
      ['before', 'after'],
    );

    // 6. Remount arm 0, then dispose() and verify idempotence + detached anchor safety.
    mode = 'a';
    binding.update(noElseArms, evaluate, false);
    assert.strictEqual(created.length, 4);
    binding.dispose();
    assert.strictEqual(created[3].disposeCalls, 1);
    assert.strictEqual(binding.activeArm, -1);
    assert.strictEqual(binding.range, null);
    assert.deepStrictEqual(
      [...container.children].map((el) => el.className),
      ['before', 'after'],
    );

    // Repeat dispose() and detached anchor update() do not throw.
    assert.doesNotThrow(() => binding.dispose());
    anchor.remove();
    assert.doesNotThrow(() => binding.update(noElseArms, evaluate, false));
    assert.strictEqual(created.length, 4);
  });
});

test('ForBinding: keyed mount, empty/<@empty> transitions, reorder DOM identity, and partial replacement', () => {
  withDom((doc) => {
    const { container, anchor } = createAnchoredHost(doc);
    const { createInstance, created } = createStubFactory(doc);
    let mountedCount = 0;

    const binding = new ForBinding(
      anchor,
      createInstance,
      [
        {
          tag: 'li',
          className: 'row',
          render: (locals) => `${locals.prefix}:${locals.index}:${locals.item.label}`,
        },
        {
          tag: 'li',
          className: 'empty',
          text: 'empty',
        },
      ],
      { prefix: 'P' },
      () => {
        mountedCount++;
      },
    );

    let currentList = [
      { id: 'a', label: 'Alpha' },
      { id: 'b', label: 'Beta' },
      { id: 'c', label: 'Gamma' },
    ];
    const op = { x: 0, as: 'item', key: 1, b: 0, emp: 1 };
    const evaluate = (idx, locals) => (idx === 0 ? currentList : locals.item.id);

    // 1. Initial keyed mount preserves order and merges parent locals.
    binding.update(op, evaluate);
    assert.strictEqual(mountedCount, 3);
    assert.deepStrictEqual(
      [...container.querySelectorAll('li.row')].map((el) => el.textContent),
      ['P:0:Alpha', 'P:1:Beta', 'P:2:Gamma'],
    );

    const nodeA = created[0].el;
    const nodeB = created[1].el;
    const nodeC = created[2].el;

    // 2. Keyed reorder [A, B, C] -> [C, A, B] reuses exact DOM nodes and updates index locals.
    currentList = [currentList[2], currentList[0], currentList[1]];
    binding.update(op, evaluate);
    const reorderedNodes = [...container.querySelectorAll('li.row')];
    assert.strictEqual(reorderedNodes[0], nodeC);
    assert.strictEqual(reorderedNodes[1], nodeA);
    assert.strictEqual(reorderedNodes[2], nodeB);
    assert.deepStrictEqual(
      reorderedNodes.map((el) => el.textContent),
      ['P:0:Gamma', 'P:1:Alpha', 'P:2:Beta'],
    );
    assert.strictEqual(created.length, 3);

    // Same order & same item references with refreshChildren=false skips refresh(); refreshChildren=true runs it.
    const prevRefreshA = created[0].refreshCalls;
    binding.update(op, evaluate, undefined, false);
    assert.strictEqual(created[0].refreshCalls, prevRefreshA);
    binding.update(op, evaluate, undefined, true);
    assert.strictEqual(created[0].refreshCalls, prevRefreshA + 1);

    // 3. Partial replacement [C, A, B] -> [B, D, A]: disposes C, mounts D, keeps A and B.
    const itemD = { id: 'd', label: 'Delta' };
    currentList = [currentList[2], itemD, currentList[1]];
    binding.update(op, evaluate);
    assert.strictEqual(created[2].disposeCalls, 1);
    const partialNodes = [...container.querySelectorAll('li.row')];
    assert.strictEqual(partialNodes.length, 3);
    assert.strictEqual(partialNodes[0], nodeB);
    assert.strictEqual(partialNodes[2], nodeA);
    assert.deepStrictEqual(
      partialNodes.map((el) => el.textContent),
      ['P:0:Beta', 'P:1:Delta', 'P:2:Alpha'],
    );

    // 4. Empty list transitions ([], null, undefined, 0) dispose rows and reuse <@empty>.
    for (const emptyVal of [[], null, undefined, 0]) {
      currentList = emptyVal;
      binding.update(op, evaluate, undefined, emptyVal === null);
      assert.strictEqual(container.querySelectorAll('li.row').length, 0);
      assert.strictEqual(container.querySelectorAll('li.empty').length, 1);
    }
    const emptyInstance = created.find((inst) => inst.el.className === 'empty');
    assert.ok(emptyInstance);
    // Repeated empty update with refreshChildren=true refreshed the reused emptyRange once (for `null`).
    assert.strictEqual(emptyInstance.refreshCalls, 1);
    assert.strictEqual(emptyInstance.disposeCalls, 0);

    // 5. Refilling from empty disposes emptyRange and mounts new rows.
    currentList = [{ id: 'e', label: 'Epsilon' }];
    binding.update(op, evaluate);
    assert.strictEqual(emptyInstance.disposeCalls, 1);
    assert.strictEqual(container.querySelector('li.empty'), null);
    assert.deepStrictEqual(
      [...container.querySelectorAll('li.row')].map((el) => el.textContent),
      ['P:0:Epsilon'],
    );

    binding.dispose();
    assert.strictEqual(container.querySelectorAll('li').length, 0);
    assert.strictEqual(binding.entries.length, 0);
    assert.strictEqual(binding.emptyRange, null);
  });
});

test('ForBinding: duplicate keys warn once per pass, dispose losing duplicates, and empty cleanly', () => {
  withDom((doc) => {
    const { container, anchor } = createAnchoredHost(doc);
    const { createInstance } = createStubFactory(doc);
    const binding = new ForBinding(anchor, createInstance, [
      { tag: 'li', className: 'row', render: (locals) => locals.item.label },
    ]);

    const warnings = [];
    const origWarn = logger.warn;
    logger.warn = (msg) => warnings.push(String(msg));
    try {
      let list = [
        { id: 'dup', label: 'first' },
        { id: 'dup', label: 'second' },
        { id: 'dup', label: 'third' },
      ];
      const op = { x: 0, as: 'item', key: 1, b: 0 };
      const evaluate = (idx, locals) => (idx === 0 ? list : locals.item.id);
      const describe = () => 'items';

      binding.update(op, evaluate, describe);
      assert.strictEqual(warnings.length, 1, 'duplicate key warning throttled to once per key per update');
      assert.ok(warnings[0].includes(AvenxErrorCodes.RENDER_LIST_DUPLICATE_KEY));
      assert.ok(warnings[0].includes('items'));
      assert.deepStrictEqual(
        [...container.querySelectorAll('li.row')].map((el) => el.textContent),
        ['first', 'second', 'third'],
      );

      // Re-updating must dispose losing duplicates rather than stranding orphaned DOM nodes.
      list = [
        { id: 'dup', label: 'first-2' },
        { id: 'dup', label: 'second-2' },
      ];
      binding.update(op, evaluate, describe);
      assert.deepStrictEqual(
        [...container.querySelectorAll('li.row')].map((el) => el.textContent),
        ['first-2', 'second-2'],
      );

      list = [];
      binding.update(op, evaluate, describe);
      assert.strictEqual(container.querySelectorAll('li.row').length, 0);
    } finally {
      logger.warn = origWarn;
    }
  });
});

test('ForBinding & normaliseList: unkeyed fallback, destructured Map/Set/object/non-indexable, and numeric range', () => {
  assert.deepStrictEqual(normaliseList(3), [0, 1, 2]);
  assert.deepStrictEqual(normaliseList(0), []);
  assert.deepStrictEqual(normaliseList(-2), []);
  assert.deepStrictEqual(normaliseList(1.5), []);
  assert.deepStrictEqual(normaliseList(new Set(['x', 'y'])), ['x', 'y']);
  assert.deepStrictEqual(
    normaliseList(
      new Map([
        ['k1', 10],
        ['k2', 20],
      ]),
    ),
    [
      ['k1', 10],
      ['k2', 20],
    ],
  );
  assert.deepStrictEqual(normaliseList({ a: 1, b: 2 }), [
    ['a', 1],
    ['b', 2],
  ]);
  assert.deepStrictEqual(normaliseList(null), []);
  assert.deepStrictEqual(normaliseList('abc'), []);

  withDom((doc) => {
    const { container, anchor } = createAnchoredHost(doc);
    const { createInstance, created } = createStubFactory(doc);

    // Unkeyed iteration keys by index and updates in place.
    const unkeyed = new ForBinding(anchor, createInstance, [
      { tag: 'span', className: 'u', render: (locals) => `${locals.index}:${locals.item}` },
    ]);
    let items = ['a', 'b'];
    unkeyed.update({ x: 0, as: 'item', b: 0 }, () => items);
    const firstNode = created[0].el;
    items = ['a-updated', 'b-updated'];
    unkeyed.update({ x: 0, as: 'item', b: 0 }, () => items);
    assert.strictEqual(container.querySelectorAll('span.u')[0], firstNode);
    assert.deepStrictEqual(
      [...container.querySelectorAll('span.u')].map((el) => el.textContent),
      ['0:a-updated', '1:b-updated'],
    );
    unkeyed.dispose();

    // Destructured Map entries and non-indexable element fallback.
    const destructured = new ForBinding(anchor, createInstance, [
      { tag: 'span', className: 'd', render: (locals) => `${String(locals.k)}=${String(locals.v)}` },
    ]);
    let source = new Map([
      ['x', 1],
      ['y', 2],
    ]);
    destructured.update({ x: 0, ds: ['k', 'v'], b: 0 }, () => source);
    assert.deepStrictEqual(
      [...container.querySelectorAll('span.d')].map((el) => el.textContent),
      ['x=1', 'y=2'],
    );
    source = [null];
    destructured.update({ x: 0, ds: ['k', 'v'], b: 0 }, () => source);
    assert.deepStrictEqual(
      [...container.querySelectorAll('span.d')].map((el) => el.textContent),
      ['undefined=undefined'],
    );
    destructured.dispose();
  });
});
