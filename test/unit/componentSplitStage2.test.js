/**
 * @file componentSplitStage2.test.js
 * @description Direct tests for the component event and update collaborators.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';

import { emitEvent } from '../../lib/core/runtime/component/emit.js';
import { applyComponentProps, queueFallbackRetry } from '../../lib/core/runtime/component/updateScheduling.js';
import { nextTick } from '../../lib/core/reactive/scheduler.js';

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
  const keys = ['window', 'document', 'Node', 'Element', 'HTMLElement', 'CustomEvent', 'Event'];
  const saved = new Map();
  for (const key of keys) saved.set(key, Object.getOwnPropertyDescriptor(global, key));

  global.window = win;
  global.document = win.document;
  global.Node = win.Node;
  global.Element = win.Element;
  global.HTMLElement = win.HTMLElement;
  global.CustomEvent = win.CustomEvent;
  global.Event = win.Event;

  return () => {
    for (const [key, desc] of saved.entries()) {
      if (desc) Object.defineProperty(global, key, desc);
      else delete global[key];
    }
    win.close();
  };
}

test('emit.js: dispatches CustomEvent with bubbling/cancelable defaults and overrides', () => {
  const teardownDom = setupDom();
  try {
    const el = document.createElement('div');
    const seen = [];
    el.addEventListener('ping', (event) => seen.push(event));

    emitEvent(() => el, 'ping', { n: 1 });
    emitEvent(() => el, 'ping', { n: 2 }, { bubbles: false, cancelable: false, composed: true });
    emitEvent(() => null, 'ping', { n: 3 });

    assert.strictEqual(seen.length, 2);
    assert.deepStrictEqual(seen[0].detail, { n: 1 });
    assert.strictEqual(seen[0].bubbles, true);
    assert.strictEqual(seen[0].cancelable, true);
    assert.deepStrictEqual(seen[1].detail, { n: 2 });
    assert.strictEqual(seen[1].bubbles, false);
    assert.strictEqual(seen[1].cancelable, false);
    assert.strictEqual(seen[1].composed, true);
  } finally {
    teardownDom();
  }
});

test('updateScheduling.js: applyComponentProps syncs additions, changes, and deletions', () => {
  const current = { a: 1, b: 2, removed: 3 };
  applyComponentProps(current, { a: 1, b: 20, added: 4 });
  assert.deepStrictEqual(current, { a: 1, b: 20, added: 4 });
});

test('updateScheduling.js: retries current fallback boundaries only while the program is mounted', async () => {
  const refreshed = [];
  const staleBoundary = { refresh: () => refreshed.push('stale') };
  const currentBoundary = { refresh: () => refreshed.push('current') };
  const boundaries = new Set([staleBoundary]);

  queueFallbackRetry(boundaries, () => true);
  boundaries.delete(staleBoundary);
  boundaries.add(currentBoundary);
  await nextTick();
  assert.deepStrictEqual(refreshed, ['current']);

  queueFallbackRetry(boundaries, () => false);
  await nextTick();
  assert.deepStrictEqual(refreshed, ['current']);
});
