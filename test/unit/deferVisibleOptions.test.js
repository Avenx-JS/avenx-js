import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../helpers/register-happy-dom.js';

import ComponentParser from '../../lib/compiler/ComponentParser.js';
import { DeferManager } from '../../lib/core/renderer/deferManager.js';
import { TemplateRenderer } from '../../lib/core/renderer/renderTemplate.js';
import { DynamicEvaluator } from '../../lib/core/security/evaluator.js';
import { EventBinder } from '../../lib/core/events/bindEvents.js';
import { checkSource } from 'avenx-core/tooling';
import loadConfig from '../../lib/config.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { loadComponent } from '../../lib/core/tooling/loadComponent.js';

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

// A component checked the way `avenx check` checks it: through the template
// pipeline, which is where AVX_W88 used to lose its component, file and settings.
const P3_FILE = path.join(
  os.tmpdir(),
  'avenx-defer-options-does-not-exist',
  'src',
  'components',
  'p3',
  'p3.component.js',
);
const P3_ROOT = path.dirname(path.dirname(path.dirname(path.dirname(P3_FILE))));
const BAD_OPTIONS =
  '<div>\n  <@defer when="visible" root-margin="banana" threshold="7">\n    <p>content</p>\n  </@defer>\n</div>\n';

/**
 * Checks a component source in memory and returns its AVX_W88 records.
 * @param {string} source - The component file text.
 * @param {object} [warnings] - The `warnings` setting of avenx.config.json.
 * @returns {object[]} The AVX_W88 diagnostic records.
 */
function deferOptionRecords(source, warnings = {}) {
  const config = { ...loadConfig(P3_ROOT), warnings };
  return checkSource(source, { filePath: P3_FILE, rootDir: P3_ROOT, config, componentNames: ['P3'] }).filter(
    (record) => record.code === 'AVX_W88',
  );
}

test('AVX_W88 from a checked component', async (t) => {
  await t.test('is recorded once per invalid option, with the component, file and line', () => {
    const records = deferOptionRecords(BAD_OPTIONS);
    assert.deepStrictEqual(
      records.map((record) => [record.severity, record.file, record.line]),
      [
        ['warning', P3_FILE, 2],
        ['warning', P3_FILE, 2],
      ],
    );
    for (const record of records) assert.match(record.message, /in component "P3"/);
  });

  await t.test('points at the line in the file, not in the template', () => {
    const source =
      '<state n="0" />\n\n<div>\n  <@defer when="visible" root-margin="banana">\n    <p>{{ n }}</p>\n  </@defer>\n</div>\n';
    assert.deepStrictEqual(
      deferOptionRecords(source).map((record) => record.line),
      [4],
    );
  });

  await t.test('"off" in warnings silences it', () => {
    assert.strictEqual(deferOptionRecords(BAD_OPTIONS).length, 2, 'reported without the setting');
    assert.deepStrictEqual(deferOptionRecords(BAD_OPTIONS, { AVX_W88: 'off' }), []);
  });

  await t.test('"error" in warnings reports it as an error', () => {
    assert.deepStrictEqual(
      deferOptionRecords(BAD_OPTIONS, { AVX_W88: 'error' }).map((record) => record.severity),
      ['error', 'error'],
    );
  });

  await t.test('a component loaded without a config reads the setting from avenx.config.json', () => {
    const printed = (warnings) => {
      const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-defer-options-'));
      const lines = [];
      const original = logger.warn;
      try {
        fs.writeFileSync(path.join(dir, 'avenx.config.json'), JSON.stringify({ warnings }));
        fs.mkdirSync(path.join(dir, 'src'));
        fs.writeFileSync(path.join(dir, 'src', 'p3.component.js'), BAD_OPTIONS);
        logger.warn = (message) => lines.push(String(message));
        loadComponent(path.join(dir, 'src', 'p3.component.js'));
      } finally {
        logger.warn = original;
        fs.rmSync(dir, { recursive: true, force: true });
      }
      return lines.filter((line) => line.includes('AVX_W88')).length;
    };
    assert.strictEqual(printed({}), 2, 'printed without the setting');
    assert.strictEqual(printed({ AVX_W88: 'off' }), 0);
  });

  await t.test('a valid option raises nothing', () => {
    const source = '<div>\n  <@defer when="visible" root-margin="200px 0" threshold="0.25"><p>x</p></@defer>\n</div>\n';
    assert.deepStrictEqual(deferOptionRecords(source), []);
  });

  await t.test('each message has a single full stop after its detail', () => {
    const idle = '<div>\n  <@defer when="idle" threshold="0.5"><p>x</p></@defer>\n</div>\n';
    const messages = [...deferOptionRecords(BAD_OPTIONS), ...deferOptionRecords(idle)].map((record) => record.message);
    assert.strictEqual(messages.length, 3);
    for (const message of messages) {
      assert.doesNotMatch(message, /\.\./, message);
      assert.match(message, /[^.]\. The option is ignored\./, message);
    }
  });
});
