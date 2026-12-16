import test from 'node:test';
import assert from 'node:assert';
import '../helpers/register-happy-dom.js';

import ComponentParser from '../../lib/compiler/ComponentParser.js';
import { DeferManager } from '../../lib/core/renderer/deferManager.js';
import { TemplateRenderer } from '../../lib/core/renderer/renderTemplate.js';
import { DynamicEvaluator } from '../../lib/core/security/evaluator.js';
import { EventBinder } from '../../lib/core/events/bindEvents.js';

test('<@defer when="visible"> root-margin and threshold options', async (t) => {
  const parser = new ComponentParser();

  await t.test('compiler emits root-margin and threshold on the marker', () => {
    const result = parser.processDefer(
      '<@defer when="visible" root-margin="200px" threshold="0.25"><div>Chart</div></@defer>',
    );
    assert.match(result, /data-ax-defer-root-margin="200px"/);
    assert.match(result, /data-ax-defer-threshold="0.25"/);
  });

  await t.test('compiler accepts multi-value root-margin', () => {
    const result = parser.processDefer('<@defer when="visible" root-margin="200px 0"><div>Chart</div></@defer>');
    assert.match(result, /data-ax-defer-root-margin="200px 0"/);
  });

  await t.test('compiler drops invalid root-margin and threshold values', () => {
    const badMargin = parser.processDefer('<@defer when="visible" root-margin="200"><div>Chart</div></@defer>');
    assert.doesNotMatch(badMargin, /data-ax-defer-root-margin/);
    assert.match(badMargin, /data-ax-defer-when="visible"/);
    const badThreshold = parser.processDefer('<@defer when="visible" threshold="1.5"><div>Chart</div></@defer>');
    assert.doesNotMatch(badThreshold, /data-ax-defer-threshold/);
  });

  await t.test('compiler drops the options on a non-visible trigger', () => {
    const result = parser.processDefer('<@defer when="idle" threshold="0.5"><div>Chart</div></@defer>');
    assert.doesNotMatch(result, /data-ax-defer-threshold/);
  });

  await t.test('block without options emits no option attributes', () => {
    const result = parser.processDefer('<@defer when="visible"><div>Chart</div></@defer>');
    assert.doesNotMatch(result, /data-ax-defer-(root-margin|threshold)/);
  });

  await t.test('runtime passes rootMargin and threshold to IntersectionObserver', () => {
    const seen = [];
    const original = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = window.IntersectionObserver = class {
      constructor(callback, options) {
        seen.push(options);
      }
      observe() {}
      disconnect() {}
    };
    try {
      const manager = new DeferManager(new DynamicEvaluator(), new TemplateRenderer(), new EventBinder());
      const root = document.createElement('div');
      root.innerHTML = `
        <div data-ax-defer="true" data-ax-defer-when="visible" data-ax-defer-root-margin="200px" data-ax-defer-threshold="0.25" id="a">
          <template data-ax-defer-content><span>A</span></template>
        </div>
        <div data-ax-defer="true" data-ax-defer-when="visible" id="b">
          <template data-ax-defer-content><span>B</span></template>
        </div>`.trim();
      manager.process(root, {}, {});
      assert.deepStrictEqual(seen[0], { rootMargin: '200px', threshold: 0.25 });
      assert.deepStrictEqual(seen[1], { threshold: 0.1 });
    } finally {
      globalThis.IntersectionObserver = window.IntersectionObserver = original;
    }
  });
});
