/**
 * @file editableStringRenderer.test.js
 * @description Regression tests for issue #2459: bound `contenteditable` elements
 * must render their state value on first render on the string-renderer fallback path
 * (both empty and interpolated forms), preserve matching text nodes, and emit an
 * `editable` IR binding rather than a static `data-avenx-editable` attribute.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import { compileComponent, cleanup } from '../../benches/support/compileFixture.js';
import { buildTemplateIR } from '../../lib/compiler/ir/build.js';
import { BindingKind } from '../../lib/compiler/ir/nodes.js';
import { nextTick } from '../../lib/core/reactive/scheduler.js';

const SOURCE = `
<state title="Draft" text="Ada" />
<section>
  <h1 id="empty" contenteditable="true" data-ax-bind="title"></h1>
  <h2 id="interpolated" contenteditable="true" data-ax-bind="text">{{ text }}</h2>
</section>
`;

/**
 * Mounts a compiled component either on the compiled program path or on the
 * string-renderer fallback path by clearing `__axProgram`.
 * @param {string} name - Unique fixture class name.
 * @param {boolean} useStringPath - True to force the string-renderer fallback.
 * @returns {{ instance: object, host: Element, unmount: Function }}
 */
function mountFixture(name, useStringPath) {
  const ComponentClass = compileComponent(SOURCE, name);
  if (useStringPath) {
    delete ComponentClass.__axProgram;
  }
  const host = document.createElement('div');
  document.body.appendChild(host);
  const instance = new ComponentClass({});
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

test('IR emits an editable binding instead of a static data-avenx-editable attribute', () => {
  const { ir, refusal } = buildTemplateIR(
    '<h2 contenteditable="true" data-avenx-editable="text"></h2>',
  );
  assert.strictEqual(refusal, null);
  const heading = ir.children.find((node) => node.tag === 'h2');
  assert.ok(heading, 'expected h2 element in IR');
  assert.strictEqual(heading.attrs['data-avenx-editable'], undefined);
  assert.ok(
    heading.bindings.some((binding) => binding.type === BindingKind.EDITABLE && binding.expr === 'text'),
    'expected BindingKind.EDITABLE binding for text',
  );
  assert.deepStrictEqual(heading.children, []);
});

for (const useStringPath of [true, false]) {
  const pathLabel = useStringPath ? 'string-renderer fallback path' : 'compiled program path';

  test(`contenteditable data-ax-bind renders, syncs, and preserves matching text node on ${pathLabel}`, async () => {
    const { instance, host, unmount } = mountFixture(
      useStringPath ? 'EditableFallbackPath' : 'EditableCompiledPath',
      useStringPath,
    );
    try {
      const empty = host.querySelector('#empty');
      const interpolated = host.querySelector('#interpolated');

      assert.strictEqual(empty.textContent, 'Draft');
      assert.strictEqual(interpolated.textContent, 'Ada');

      // Matching state value keeps the existing text node intact (caret stability).
      const initialEmptyNode = empty.firstChild;
      const initialInterpNode = interpolated.firstChild;
      instance.state.title = 'Draft';
      instance.state.text = 'Ada';
      await nextTick();
      assert.strictEqual(empty.firstChild, initialEmptyNode);
      assert.strictEqual(interpolated.firstChild, initialInterpNode);

      // External state update reaches both hosts.
      instance.state.title = 'Published';
      instance.state.text = '<b>Grace</b>';
      await nextTick();
      assert.strictEqual(empty.textContent, 'Published');
      assert.strictEqual(interpolated.textContent, '<b>Grace</b>');
      assert.strictEqual(interpolated.querySelector('b'), null);

      // Input writes textContent back to state.
      empty.textContent = 'Edited Draft';
      empty.dispatchEvent(new Event('input', { bubbles: true }));
      interpolated.textContent = 'Edited Ada';
      interpolated.dispatchEvent(new Event('input', { bubbles: true }));
      await nextTick();
      assert.strictEqual(instance.state.title, 'Edited Draft');
      assert.strictEqual(instance.state.text, 'Edited Ada');
    } finally {
      unmount();
    }
  });
}

test.after(() => {
  cleanup();
});
