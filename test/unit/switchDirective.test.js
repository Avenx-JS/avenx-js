/**
 * @file switchDirective.test.js
 * @description Tests for `<@switch>` / `<@case>` / `<@default>` across both
 * the compiled render-program path and the string-renderer fallback path, plus
 * build-time diagnostics (`AVX_C38`, `AVX_C39`, `AVX_W93`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import { compileComponent, cleanup } from '../../benches/support/compileFixture.js';
import { validateSwitchBlocks } from '../../lib/compiler/parser/validate/structure.js';
import { nextTick } from '../../lib/core/reactive/scheduler.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';

function mount(source, name, useStringPath) {
  const Cls = compileComponent(source, name);
  if (useStringPath) delete Cls.__axProgram;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const instance = new Cls({});
  assert.strictEqual(instance.$compiled, !useStringPath);
  instance.mount(host);
  return {
    instance,
    host,
    unmount() {
      instance.unmount();
      host.remove();
    },
  };
}

for (const useStringPath of [false, true]) {
  const label = useStringPath ? 'string-renderer path' : 'compiled program path';

  test(`<@switch> matches strictly, supports multi-value cases, no fall-through, and empty fallback on ${label}`, async () => {
    const src = `
      <state status="1" />
      <div id="wrap">
        <@switch status>
          <@case '1'><span class="b">str-one</span></@case>
          <@case 1, 2><span class="b">num-1-or-2</span></@case>
          <@case 3><span class="b">three</span></@case>
          <@default><span class="b">other</span></@default>
        </@switch>
        <div id="nodefault">
          <@switch status>
            <@case 'only'><span>only</span></@case>
          </@switch>
        </div>
      </div>
    `;
    const { instance, host, unmount } = mount(src, `SwitchBasic${useStringPath ? 'Str' : 'Cmp'}`, useStringPath);
    try {
      const read = () => Array.from(host.querySelectorAll('.b')).map((el) => el.textContent);
      // Strict equality: 1 matches `1, 2`, not `'1'`. No fall-through.
      assert.deepStrictEqual(read(), ['num-1-or-2']);
      assert.strictEqual(host.querySelector('#nodefault').textContent.trim(), '');

      const keptNode = host.querySelector('.b');
      instance.state.status = 2;
      await nextTick();
      assert.deepStrictEqual(read(), ['num-1-or-2']);
      assert.strictEqual(host.querySelector('.b'), keptNode);

      instance.state.status = '1';
      await nextTick();
      assert.deepStrictEqual(read(), ['str-one']);

      instance.state.status = 'unknown';
      await nextTick();
      assert.deepStrictEqual(read(), ['other']);

      instance.state.status = 'only';
      await nextTick();
      assert.strictEqual(host.querySelector('#nodefault').textContent.trim(), 'only');
    } finally {
      unmount();
    }
  });

  test(`<@switch> evaluates subject exactly once per render on ${label}`, () => {
    let calls = 0;
    const Cls = compileComponent(
      `
      <state value="'b'" />
      <action name="readSubject">return probe.read(value);</action>
      <div id="out">
        <@switch readSubject()>
          <@case 'a'><span>A</span></@case>
          <@case 'b'><span>B</span></@case>
          <@case 'c'><span>C</span></@case>
          <@default><span>D</span></@default>
        </@switch>
      </div>
    `,
      `SwitchOnce${useStringPath ? 'Str' : 'Cmp'}`,
    );
    if (useStringPath) delete Cls.__axProgram;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const instance = new Cls({
      probe: {
        read(val) {
          calls++;
          return val;
        },
      },
    });
    assert.strictEqual(instance.$compiled, !useStringPath);
    instance.mount(host);
    try {
      assert.strictEqual(host.querySelector('#out').textContent.trim(), 'B');
      assert.strictEqual(calls, 1);
    } finally {
      instance.unmount();
      host.remove();
    }
  });

  test(`<@switch> works inside <@for> and nested inside <@switch> on ${label}`, () => {
    const src = `
      <state outer="'x'" inner="2" items="[{ id: 1, kind: 'a' }, { id: 2, kind: 'b' }]" />
      <div id="nested">
        <@switch outer>
          <@case 'x'>
            <@switch inner>
              <@case 1><span>x1</span></@case>
              <@case 2><span>x2</span></@case>
            </@switch>
          </@case>
          <@default><span>other</span></@default>
        </@switch>
      </div>
      <ul id="list">
        <@for item in items key="item.id">
          <li>
            <@switch item.kind>
              <@case 'a'><span>alpha</span></@case>
              <@case 'b'><span>beta</span></@case>
            </@switch>
          </li>
        </@for>
      </ul>
    `;
    const { host, unmount } = mount(src, `SwitchNested${useStringPath ? 'Str' : 'Cmp'}`, useStringPath);
    try {
      assert.strictEqual(host.querySelector('#nested').textContent.trim(), 'x2');
      const labels = Array.from(host.querySelectorAll('#list li')).map((li) => li.textContent.trim());
      assert.deepStrictEqual(labels, ['alpha', 'beta']);
    } finally {
      unmount();
    }
  });
}

test('<@switch> build-time diagnostics: AVX_C38, AVX_C39, and AVX_W93', (t) => {
  const warnings = [];
  t.mock.method(logger, 'warn', (msg) => warnings.push(String(msg)));

  // Duplicate case warns with AVX_W93 (including matching single/double quotes)
  validateSwitchBlocks(
    `<@switch status><@case 'done'><a>1</a></@case><@case "done"><a>2</a></@case></@switch>`,
    'Dup.component.js',
    'Dup',
    {},
  );
  assert.ok(warnings.some((w) => w.includes('AVX_W93')), `expected AVX_W93, got ${warnings}`);

  // <@default> not last throws AVX_C38
  assert.throws(
    () =>
      validateSwitchBlocks(
        `<@switch status><@default><a>1</a></@default><@case 'done'><a>2</a></@case></@switch>`,
        'Order.component.js',
        'Order',
        {},
      ),
    (err) => err && String(err.message).includes('AVX_C38'),
  );

  // Duplicate <@default> throws AVX_C38
  assert.throws(
    () =>
      validateSwitchBlocks(
        `<@switch status><@default><a>1</a></@default><@default><a>2</a></@default></@switch>`,
        'TwoDefault.component.js',
        'TwoDefault',
        {},
      ),
    (err) => err && String(err.message).includes('AVX_C38'),
  );

  // <@case> outside <@switch> throws AVX_C39
  assert.throws(
    () => validateSwitchBlocks(`<@case 'done'><a>1</a></@case>`, 'OrphanCase.component.js', 'OrphanCase', {}),
    (err) => err && String(err.message).includes('AVX_C39'),
  );

  // <@default> outside <@switch> throws AVX_C39
  assert.throws(
    () => validateSwitchBlocks(`<@default><a>1</a></@default>`, 'OrphanDef.component.js', 'OrphanDef', {}),
    (err) => err && String(err.message).includes('AVX_C39'),
  );
});

test.after(() => {
  cleanup();
});
