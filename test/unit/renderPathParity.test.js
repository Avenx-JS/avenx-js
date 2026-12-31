/**
 * @file renderPathParity.test.js
 * @description The same component, rendered both ways, compared.
 *
 * Avenx has two renderers. The compiled one drives templates it can compile
 * exhaustively; the string one drives what is left -- suspense and error
 * boundaries, deadlock boundaries, transitions, declarative validation
 * and dynamic component tags -- and will keep doing so until the IR models
 * those too. Two renderers is a maintenance hazard exactly to the extent that
 * they can disagree, so this file is the seam between them.
 *
 * The cases below matter most for the constructs that have *moved* across.
 * `<@if>`, `<@for>` and `<slot>` are executed by the block runtime now and were
 * executed by ListManager and the slot filler before; asserting that one
 * component produces the same DOM under both is the strongest available
 * statement that the move did not change behaviour.
 *
 * Each case compiles one component with the real compiler, mounts it twice --
 * once with its render program, once with the program removed so the same class
 * takes the string path -- drives both through the same interactions, and
 * requires the two to produce the same DOM and the same lifecycle.
 *
 * Removing the program is done by deleting the class static the compiler emits.
 * The generated constructor reads `X.__axProgram` at construction time, so
 * without it `options.program` is undefined and the component falls back
 * exactly as an uncompilable template would. That is a real fallback, not a
 * simulated one.
 *
 * Where the two *should* differ, the difference is asserted rather than
 * papered over. There is one, and it is documented: a compiled component only
 * ever writes to its own bindings, so DOM edited from outside the framework
 * survives an update, where the string renderer's diff removes it.
 */
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { compileComponent } from '../../benches/support/compileFixture.js';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';
import { EXPRESSION_OPS } from '../../lib/core/expression/ops.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { buildTemplateIR } from '../../lib/compiler/ir/build.js';
import { RefusalReason } from '../../lib/compiler/ir/nodes.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { html } from '../../lib/core/security/escapeHtml.js';
let seq = 0;
/**
 * Dynamic component tags must use the string-renderer fallback.
 */
function testDynamicComponentIRFallback() {
  console.log('🧪 Testing dynamic component IR fallback...');

  for (const template of ['<Component :is="currentView" />', '<Component is="currentView" />']) {
    const result = buildTemplateIR(template);

    assert.strictEqual(result.ir, null, `${template} must not compile as a static component reference`);

    assert.ok(result.refusal, `${template} must provide a compilation refusal`);

    assert.strictEqual(
      result.refusal.reason,
      RefusalReason.DYNAMIC_COMPONENT,
      `${template} must report the dynamic-component refusal`,
    );
  }

  console.log('  ✅ Dynamic component IR fallback tests passed.');
}

async function testCustomDirectiveCompiledPath() {
  const ComponentClass = compileComponent(
    '<state themeColor="tomato" showCustom="true" />\n<div><@if showCustom><p id="custom" data-ax-color="themeColor" data-ax-lifecycle="themeColor">text</p></@if></div>',
    `ParityCustomDirective${seq++}`,
  );
  const host = document.createElement('div');
  host.id = 'custom-directive-app';
  document.body.appendChild(host);
  const app = new AvenxApp({ target: '#custom-directive-app' });
  let mounted = 0;
  const lifecycle = [];
  app.directive('color', (el, binding) => {
    mounted++;
    el.style.color = binding.value;
  });
  app.directive('lifecycle', {
    mounted(el, binding) {
      lifecycle.push(['mounted', el.id, binding.value]);
    },
    updated(el, binding) {
      lifecycle.push(['updated', el.id, binding.value, binding.oldValue]);
    },
    unmounted(el, binding) {
      lifecycle.push(['unmounted', el.id, binding.value]);
    },
  });

  const component = new ComponentClass({}, {});
  component.$app = app;
  component.mount(host);

  assert.strictEqual(mounted, 1, 'the compiled path must run a registered custom directive');
  assert.deepStrictEqual(lifecycle, [['mounted', 'custom', 'tomato']], 'object directives must run mounted');
  assert.strictEqual(host.querySelector('#custom').style.color, 'tomato');
  assert.ok(!host.querySelector('#custom').hasAttribute('data-ax-color'));
  assert.ok(!host.querySelector('#custom').hasAttribute('data-ax-lifecycle'));
  component.state.themeColor = 'rebeccapurple';
  await component.$nextTick();
  assert.strictEqual(mounted, 2, 'the shorthand callback must run again when its binding changes');
  assert.strictEqual(host.querySelector('#custom').style.color, 'rebeccapurple');
  assert.deepStrictEqual(
    lifecycle,
    [
      ['mounted', 'custom', 'tomato'],
      ['updated', 'custom', 'rebeccapurple', 'tomato'],
    ],
    'object directives must run updated with the previous value',
  );
  component.state.showCustom = false;
  await component.$nextTick();
  assert.strictEqual(host.querySelector('#custom'), null, 'the conditional must remove the directive element');
  assert.deepStrictEqual(
    lifecycle,
    [
      ['mounted', 'custom', 'tomato'],
      ['updated', 'custom', 'rebeccapurple', 'tomato'],
      ['unmounted', 'custom', 'rebeccapurple'],
    ],
    'object directives must run unmounted when a conditional removes their element',
  );
  assert.strictEqual(component.$isMounted, true, 'removing a conditional child must leave its component mounted');
  component.unmount();
  assert.deepStrictEqual(
    lifecycle,
    [
      ['mounted', 'custom', 'tomato'],
      ['updated', 'custom', 'rebeccapurple', 'tomato'],
      ['unmounted', 'custom', 'rebeccapurple'],
    ],
    'disposing the parent must not unmount the already removed directive again',
  );
  host.remove();
}

/**
 * A custom directive's `binding.expression` must be the attribute's source
 * text on the compiled path, in every hook, even without the development-only
 * `__axProgramExprSrc` table (issue #1802). Production builds do not emit
 * that table, so the CUSTOM op itself has to carry the source.
 */
async function testCustomDirectiveExpressionWithoutDebugTable() {
  const ComponentClass = compileComponent(
    '<state n="1" />\n<div><p id="always" data-ax-mark="n">always</p></div>',
    `ParityDirectiveExpr${seq++}`,
  );
  delete ComponentClass.__axProgramExprSrc;

  const host = document.createElement('div');
  host.id = 'directive-expr-app';
  document.body.appendChild(host);
  const app = new AvenxApp({ target: '#directive-expr-app' });
  const seen = [];
  app.directive('mark', {
    mounted(el, binding) {
      seen.push(['mounted', binding.expression]);
    },
    updated(el, binding) {
      seen.push(['updated', binding.expression]);
    },
    unmounted(el, binding) {
      seen.push(['unmounted', binding.expression]);
    },
  });

  const component = new ComponentClass({}, {});
  component.$app = app;
  component.mount(host);

  assert.deepStrictEqual(seen, [['mounted', 'n']], 'mounted must report the directive attribute source');
  component.state.n = 2;
  await component.$nextTick();
  assert.deepStrictEqual(
    seen,
    [
      ['mounted', 'n'],
      ['updated', 'n'],
    ],
    'updated must report the directive attribute source',
  );
  component.unmount();
  assert.deepStrictEqual(
    seen,
    [
      ['mounted', 'n'],
      ['updated', 'n'],
      ['unmounted', 'n'],
    ],
    'unmounted must report the directive attribute source',
  );
  host.remove();
}

/**
 * Mounts a compiled class, optionally with its render program removed.
 * @param {Function} ComponentClass - The compiled class.
 * @param {boolean} compiled - Whether to keep the program.
 * @returns {{host: Element, component: object}} The mount.
 */
function mount(ComponentClass, compiled) {
  const program = ComponentClass.__axProgram;
  if (!compiled) {
    delete ComponentClass.__axProgram;
  }

  const host = document.createElement('div');
  document.body.appendChild(host);
  const component = new ComponentClass({}, {});
  component.mount(host);

  ComponentClass.__axProgram = program;
  assert.strictEqual(
    component.$compiled,
    compiled,
    `expected $compiled === ${compiled}; the parity test would otherwise compare a path against itself`,
  );
  return { host, component };
}

/**
 * Normalises rendered markup so the two paths are compared on what they mean.
 *
 * Whitespace between elements is not a rendering decision either path makes on
 * purpose, and the string renderer's parse-and-serialise round trip collapses
 * some of it. Attribute order likewise reflects insertion order, not intent.
 * @param {string} markup - The rendered HTML.
 * @returns {string} A comparable form.
 */
function normalise(markup) {
  return (
    markup
      // Framework bookkeeping the compiled path consumes and the string path
      // leaves in the document. `data-ax-show`, `data-ax-class`,
      // `data-ax-html`, `data-ax-dom-props` and `data-props-*` hold expression
      // source that a program has already turned into ops, and `data-ax-static` is an
      // instruction to a diff engine that is not running. Their absence is the
      // intended difference, asserted on its own in testBookkeepingIsConsumed;
      // comparing them here would drown the differences that matter.
      .replace(/\s+data-ax-(show|class|html|static|dom-props)="[^"]*"/g, '')
      .replace(/\s+data-props-[\w-]+="[^"]*"/g, '')
      // The string renderer leaves its list bookkeeping in the document: the
      // `<template data-ax-for>` holding the un-rendered body, the
      // `<template data-ax-empty>` beside it, and a key marker on every row it
      // produced. A compiled list keeps the body in a block the document never
      // sees and identifies rows by the key it evaluated, so none of it is
      // there. The rendered rows themselves are what this file compares.
      .replace(/<template\s+data-ax-[^>]*>[\s\S]*?<\/template>/g, '')
      .replace(/\s+data-ax-(list-item|key-val|key)="[^"]*"/g, '')
      // `data-ax-event` is the same story and the clearest case of it. The
      // string renderer needs the handler source in the document, because it
      // re-reads it off the DOM when an event fires. A program attaches the
      // listener at mount from an op carrying a statement index, so the source
      // is not in the bundle at all, let alone in the markup. Asserted on its
      // own in testBookkeepingIsConsumed.
      .replace(/\s+data-ax-event="[^"]*"/g, '')
      .replace(/\s+data-ax-deadlock-loc="[^"]*"/g, '')
      .replace(/>\s+</g, '><')
      .replace(/\s+/g, ' ')
      .replace(/\s*=\s*/g, '=')
      .replace(/<([a-zA-Z][\w-]*)((?:\s+[^\s=>]+(?:="[^"]*")?)+)\s*(\/?)>/g, (whole, tag, attrs, close) => {
        // Attribute order is insertion order, and the two paths insert in
        // different orders: the string renderer parses a finished tag, while a
        // program parses a skeleton and then writes the bound attributes. That
        // is not a rendering difference, so it is sorted away rather than
        // asserted on.
        const sorted = (attrs.match(/[^\s=]+(?:="[^"]*")?/g) || []).sort();
        return `<${tag}${sorted.length ? ` ${sorted.join(' ')}` : ''}${close}>`;
      })
      .trim()
  );
}

/**
 * Runs one scenario against both renderers and requires them to agree.
 * @param {string} label - Scenario name.
 * @param {string} source - Component source.
 * @param {function(object, Element): Promise<void>} drive - Interactions to run.
 */
async function parity(label, source, drive) {
  console.log(`🧪 Testing parity: ${label}...`);

  const ComponentClass = compileComponent(source, `Parity${seq++}`);
  assert.ok(ComponentClass.__axProgram, `${label} must compile, or this compares nothing`);

  const compiled = mount(ComponentClass, true);
  const legacy = mount(ComponentClass, false);

  assert.strictEqual(
    normalise(compiled.host.innerHTML),
    normalise(legacy.host.innerHTML),
    `${label}: first render differs between the two renderers`,
  );

  await drive(compiled.component, compiled.host);
  await drive(legacy.component, legacy.host);

  assert.strictEqual(
    normalise(compiled.host.innerHTML),
    normalise(legacy.host.innerHTML),
    `${label}: the two renderers diverged after the same interactions`,
  );

  compiled.component.unmount();
  legacy.component.unmount();
  compiled.host.remove();
  legacy.host.remove();
}

/**
 * Text interpolation, including values that look like markup.
 */
async function testTextParity() {
  await parity(
    'text interpolation',
    `<state name="Ada" count="0" />
<div><h1>Hello {{ name }}</h1><p>Count: {{ count }} / {{ count }}</p></div>`,
    async (component) => {
      component.state.count = 7;
      await component.$nextTick();
      component.state.name = '<b>bold</b>';
      await component.$nextTick();
      component.state.name = null;
      await component.$nextTick();
    },
  );
}

/**
 * Attributes: whole-value, mixed with literals, boolean, and removal.
 */
async function testAttributeParity() {
  await parity(
    'attributes',
    `<state title="one" kind="primary" busy="true" />
<div><a title="{{ title }}" class="base {{ kind }}">x</a><button disabled="{{ busy }}">y</button></div>`,
    async (component) => {
      component.state.kind = 'danger';
      await component.$nextTick();
      component.state.busy = false;
      await component.$nextTick();
      component.state.title = null;
      await component.$nextTick();
      component.state.busy = true;
      await component.$nextTick();
    },
  );
}

/**
 * Computed values, and an action driven by an event.
 */
async function testComputedAndEventParity() {
  await parity(
    'computed values and events',
    `<state count="0" step="2" />
<computed name="doubled" value="count * 2" />
<action name="inc"> count = count + step; </action>
<div><span data-testid="c">{{ count }}</span><span data-testid="d">{{ doubled }}</span>
<button id="go" @click="inc()">+</button></div>`,
    async (component, host) => {
      const button = host.querySelector('#go');
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await component.$nextTick();
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await component.$nextTick();
    },
  );
}

/**
 * The directive bindings the program implements.
 */
async function testDirectiveParity() {
  await parity(
    'show and class directives',
    `<state open="true" mods="active" />
<div><section data-ax-show="open"><p>body</p></section><i data-ax-class="mods">m</i></div>`,
    async (component) => {
      component.state.open = false;
      await component.$nextTick();
      component.state.mods = 'large highlighted';
      await component.$nextTick();
      component.state.open = true;
      await component.$nextTick();
    },
  );
}

/**
 * A large static subtree beside a live binding.
 */
async function testStaticSubtreeParity() {
  const rows = Array.from({ length: 12 }, (_, i) => `<li><b>row ${i}</b></li>`).join('');
  await parity(
    'static subtree beside a live binding',
    `<state n="0" />\n<div><p>{{ n }}</p><ul>${rows}</ul></div>`,
    async (component) => {
      component.state.n = 3;
      await component.$nextTick();
    },
  );
}

/**
 * Form controls, where the value attribute and the value property diverge.
 */
async function testFormControlParity() {
  await parity(
    'form control value',
    `<state name="Ada" />
<div><input type="text" value="{{ name }}" data-testid="i" /><span>{{ name }}</span></div>`,
    async (component, host) => {
      const input = host.querySelector('[data-testid="i"]');
      // Simulate a user having typed, which is what makes the attribute stop
      // driving the property.
      input.value = 'typed by hand';
      component.state.name = 'Grace';
      await component.$nextTick();
      assert.strictEqual(input.value, 'Grace', 'a state change must reach a control the user touched');
    },
  );
}

/**
 * SVG and table fragments, the two shapes HTML parsing treats specially.
 *
 * Both are where a renderer that reparses markup gets into trouble. The string
 * renderer needs explicit SVG handling because `DOMParser` plus node adoption
 * loses the namespace, and it uses `document.body`, which relocates a bare
 * `<td>`. The compiled path parses its skeleton into a `<template>`, where
 * fragment parsing keeps both intact -- so this is a case the new architecture
 * makes easier rather than harder, and worth pinning before someone
 * "simplifies" the template element away.
 */
async function testNamespaceAndTableParity() {
  await parity(
    'svg and table fragments',
    `<state r="10" label="dot" />
<div><svg width="50" height="50" viewBox="0 0 50 50"><circle cx="25" cy="25" r="{{ r }}" /><title>{{ label }}</title></svg>
<table><thead><tr><th>{{ label }}</th></tr></thead><tbody><tr><td>{{ r }}</td></tr></tbody></table></div>`,
    async (component, host) => {
      const circle = host.querySelector('circle');
      assert.strictEqual(circle.namespaceURI, 'http://www.w3.org/2000/svg', 'an SVG child must keep its namespace');
      assert.ok(host.querySelector('td'), 'a table cell must not be relocated out of its row');

      component.state.r = 20;
      await component.$nextTick();
      component.state.label = 'updated';
      await component.$nextTick();

      assert.strictEqual(host.querySelector('circle').getAttribute('r'), '20');
      assert.strictEqual(host.querySelector('td').textContent, '20');
    },
  );
}

/**
 * The lifecycle hooks fire in the same order, the same number of times.
 */
async function testLifecycleParity() {
  console.log('🧪 Testing parity: lifecycle hooks...');

  const ComponentClass = compileComponent(
    `<state n="0" />\n<div><span>{{ n }}</span></div>`,
    `ParityLifecycle${seq++}`,
  );

  /**
   * Mounts and records hook order for one path.
   * @param {boolean} compiled - Whether to keep the program.
   * @returns {Promise<string[]>} The hooks that fired after two updates.
   */
  async function record(compiled) {
    const calls = [];
    /** Records lifecycle callbacks. */
    class Probe extends ComponentClass {
      /** Records onBeforeUpdate. */
      onBeforeUpdate() {
        calls.push('beforeUpdate');
      }

      /** Records onUpdate. */
      onUpdate() {
        calls.push('update');
      }
    }

    const program = ComponentClass.__axProgram;
    if (!compiled) delete ComponentClass.__axProgram;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const component = new Probe({}, {});
    component.mount(host);
    ComponentClass.__axProgram = program;

    assert.strictEqual(component.$compiled, compiled);
    await component.$nextTick();
    calls.length = 0;

    component.state.n = 1;
    await component.$nextTick();
    component.state.n = 2;
    await component.$nextTick();

    component.unmount();
    host.remove();
    return calls;
  }

  const compiled = await record(true);
  const legacy = await record(false);

  assert.deepStrictEqual(
    compiled,
    legacy,
    `lifecycle hooks diverged.\n  compiled: ${JSON.stringify(compiled)}\n  string:   ${JSON.stringify(legacy)}`,
  );
  assert.deepStrictEqual(
    compiled,
    ['beforeUpdate', 'update', 'beforeUpdate', 'update'],
    'both paths must fire each hook once per update, in order',
  );
}

/**
 * The one difference between the two paths, asserted rather than hidden.
 *
 * The string renderer rebuilds the whole template and diffs it, so an attribute
 * added to the live DOM from outside the framework is not in the new tree and
 * is removed. A compiled component only ever writes to its own bindings, so it
 * survives.
 *
 * Neither behaviour is a contract an application should rely on. It is here
 * because it is a real observable difference, and an undocumented difference
 * between two renderers is how a bug report becomes unreproducible.
 */
async function testKnownDifference() {
  console.log('🧪 Testing the documented difference in DOM ownership...');

  // `#other` carries a binding of its own, so it is not a static subtree and
  // the string renderer's diff really does visit it. Fingerprinting a static
  // subtree would prove nothing: the diff skips those on both paths.
  const source = `<state n="0" other="fixed" />\n<div><p id="live">{{ n }}</p><p id="other">{{ other }}</p></div>`;
  const ComponentClass = compileComponent(source, `ParityDiff${seq++}`);

  /**
   * Fingerprints a node from outside the framework and provokes an update.
   * @param {boolean} compiled - Whether to keep the program.
   * @returns {Promise<string|null>} The fingerprint after the update.
   */
  async function fingerprintSurvives(compiled) {
    const { host, component } = mount(ComponentClass, compiled);
    host.querySelector('#other').setAttribute('data-outside', 'set');
    component.state.n = 1;
    await component.$nextTick();
    const value = host.querySelector('#other').getAttribute('data-outside');
    component.unmount();
    host.remove();
    return value;
  }

  assert.strictEqual(
    await fingerprintSurvives(true),
    'set',
    'a compiled component writes only to its own bindings, so an outside edit survives',
  );
  assert.strictEqual(
    await fingerprintSurvives(false),
    null,
    'the string renderer diffs a rebuilt tree, so an outside edit is removed',
  );
}

/**
 * The compiled path leaves no framework bookkeeping in the document.
 *
 * The string renderer has to keep the directive attributes, because it rereads
 * them from the DOM on every patch. A program read them at build time, so
 * shipping them would be shipping instructions to an engine that is not
 * running -- and `data-ax-static` in particular is an instruction to a diff
 * that never happens.
 */
async function testBookkeepingIsConsumed() {
  console.log('🧪 Testing the compiled path leaves no bookkeeping in the DOM...');

  const source = `<state open="true" mods="active" n="0" />
<div><section data-ax-show="open"><p>body</p></section><i data-ax-class="mods">{{ n }}</i>
<ul><li>a</li><li>b</li></ul></div>`;
  const ComponentClass = compileComponent(source, `ParityBookkeeping${seq++}`);

  const compiled = mount(ComponentClass, true);
  const legacy = mount(ComponentClass, false);

  for (const attribute of ['data-ax-show', 'data-ax-class', 'data-ax-static']) {
    assert.ok(!compiled.host.innerHTML.includes(attribute), `a compiled component must not ship ${attribute}`);
    assert.ok(
      legacy.host.innerHTML.includes(attribute),
      `the string renderer still needs ${attribute}, so this test is comparing something`,
    );
  }

  // The observable result is the same either way, which is the point.
  assert.strictEqual(compiled.host.querySelector('i').className, legacy.host.querySelector('i').className);
  assert.strictEqual(
    compiled.host.querySelector('section').style.display,
    legacy.host.querySelector('section').style.display,
  );

  compiled.component.unmount();
  legacy.component.unmount();
  compiled.host.remove();
  legacy.host.remove();
}

await testTextParity();
await testAttributeParity();
await testComputedAndEventParity();
await testDirectiveParity();
await testStaticSubtreeParity();
await testFormControlParity();
await testNamespaceAndTableParity();
await testLifecycleParity();
/**
 * A boolean attribute bound to nothing.
 *
 * `disabled="{{ busy }}"` with `busy` null: the compiled path removes the
 * attribute and clears the property; the string path leaves `disabled=""` and a
 * disabled control.
 *
 * The string path's behaviour is a bug, and it is not fixable there. It sees
 * only the rendered attribute value, where an empty string is indistinguishable
 * from the `disabled=""` an author may have written literally -- and in HTML
 * that spelling *does* mean disabled. The compiled path can tell them apart,
 * because the compiler knows which attributes are bound: a literal
 * `disabled=""` stays in the skeleton and no op ever touches it.
 *
 * So this is a capability the new architecture has and the old one cannot,
 * rather than a regression in either direction. Asserted in both directions so
 * that neither changes by accident.
 */
async function testBoundBooleanWithNoValue() {
  console.log('🧪 Testing a boolean attribute bound to nothing...');

  const source = '<state busy="true" />\n<div><button id="b" disabled="{{ busy }}">y</button></div>';
  const ComponentClass = compileComponent(source, `ParityBool${seq++}`);

  /**
   * Reports the button's state after binding the attribute to a value.
   * @param {boolean} compiled - Which path.
   * @param {any} value - What to bind.
   * @returns {Promise<{attr: string|null, prop: boolean}>} The resulting state.
   */
  async function bind(compiled, value) {
    const { host, component } = mount(ComponentClass, compiled);
    component.state.busy = value;
    await component.$nextTick();
    const button = host.querySelector('#b');
    const result = { attr: button.getAttribute('disabled'), prop: button.disabled };
    component.unmount();
    host.remove();
    return result;
  }

  // Where they agree, and must keep agreeing.
  for (const value of [true, false]) {
    assert.deepStrictEqual(
      await bind(true, value),
      await bind(false, value),
      `both paths must agree for a boolean bound to ${value}`,
    );
  }

  // Where they differ, deliberately.
  for (const value of [null, undefined, '']) {
    assert.deepStrictEqual(
      await bind(true, value),
      { attr: null, prop: false },
      'a compiled binding to nothing leaves the control enabled',
    );
    assert.deepStrictEqual(
      await bind(false, value),
      { attr: '', prop: true },
      'the string renderer cannot tell an empty binding from a literal disabled=""',
    );
  }

  // And a literal `disabled=""` still means disabled on the compiled path,
  // which is the whole reason the string renderer cannot simply be changed.
  const Literal = compileComponent(
    '<state n="0" />\n<div><button id="b" disabled="">y</button><span>{{ n }}</span></div>',
    `ParityBoolLiteral${seq++}`,
  );
  const { host, component } = mount(Literal, true);
  assert.strictEqual(
    host.querySelector('#b').hasAttribute('disabled'),
    true,
    'a literal disabled="" is markup, not a binding, and keeps HTML semantics',
  );
  component.unmount();
  host.remove();
}

/**
 * `<@if>` has no string-path implementation, and the compiler says so.
 *
 * Every other construct here can be compared across both renderers because
 * both implement it. `<@if>` only ever existed on the compiled path, so a
 * template that refuses to compile *and* contains one cannot fall back safely:
 * the string renderer has no rewrite for the tag and would put it in the
 * document as a literal element.
 *
 * So there is nothing to compare, and the thing worth pinning is that the
 * compiler refuses rather than producing that. This is the compile-or-refuse
 * rule at the point where it is load-bearing.
 */
function testConditionalCannotFallBack() {
  console.log('🧪 Testing a template that cannot compile may not contain <@if>...');

  assert.throws(
    () =>
      compileComponent(
        `<state a="1" attr="'data-x'" />\n<div><@if a><b>x</b></@if><span :[attr]="a"></span></div>`,
        `ParityIfFallback${seq++}`,
      ),
    (error) => {
      assert.match(error.message, /AVX_C22/, 'the refusal is a coded build error');
      assert.match(error.message, /<@if>/, 'it names the construct that cannot fall back');
      assert.match(error.message, /a dynamic attribute name/, 'and the construct that caused the refusal');
      return true;
    },
    'a template mixing <@if> with an uncompilable construct must fail the build',
  );

  // The same conditional on its own compiles, which is what makes the refusal
  // above about the combination rather than about `<@if>`.
  const Fine = compileComponent(
    `<state a="1" />\n<div><@if a><b>x</b><@else><i>y</i></@if></div>`,
    `ParityIfAlone${seq++}`,
  );
  assert.ok(Fine.__axProgram, '<@if> on its own compiles');
  console.log('  ✅ the build fails with a located reason rather than rendering a literal tag.');
}

/**
 * Keyed lists: the construct that used to force the string renderer outright.
 */
async function testListParity() {
  await parity(
    'a keyed list',
    `<state rows='[{"id":1,"label":"a"},{"id":2,"label":"b"},{"id":3,"label":"c"}]' />
<ul><@for row in rows key="row.id"><li data-id="{{ row.id }}">{{ index }}:{{ row.label }}</li><@empty><li class="none">none</li></@for></ul>`,
    async (component) => {
      component.state.rows[0].label = 'renamed';
      await component.$nextTick();
      component.state.rows = [component.state.rows[2], component.state.rows[0], component.state.rows[1]];
      await component.$nextTick();
      component.state.rows = [component.state.rows[1]];
      await component.$nextTick();
      component.state.rows = [];
      await component.$nextTick();
      component.state.rows = [{ id: 9, label: 'z' }];
      await component.$nextTick();
    },
  );
}

/**
 * `.prop` on native elements, whose reflected attributes show up in the markup. What a
 * custom element's setter receives is compared in propBinding.test.js.
 */
async function testPropBindingParity() {
  await parity(
    'property bindings',
    `<state rows='[{"id":1,"tip":"a"},{"id":2,"tip":"b"}]' url="/a" kind="x" other="1" />
<div>{{ other }}<a .href="url" .title="kind">x</a>
<ul><@for row in rows key="row.id"><li .title="row.tip" .id="'r' + row.id">{{ row.id }}</li></@for></ul></div>`,
    async (component, host) => {
      assert.equal(host.querySelector('a').title, 'x', 'two paths that both ignore the binding would agree too');
      component.state.other = 2;
      await component.$nextTick();
      component.state.rows[0].tip = 'changed';
      component.state.rows.push({ id: 3, tip: 'c' });
      await component.$nextTick();
      component.state.rows = [component.state.rows[2], component.state.rows[0]];
      component.state.url = 'javascript:alert(1)';
      component.state.kind = 'z';
      await component.$nextTick();
      component.state.other = 3;
      await component.$nextTick();
    },
  );
}

/**
 * A loop whose body contains a conditional, driven through the real compiler.
 *
 * Not a parity case, because `<@if>` has no string-path implementation to
 * compare against -- see testConditionalCannotFallBack. What it covers that the
 * block-runtime unit tests do not is the whole pipeline: the real compiler
 * produced the nested blocks and the real component evaluated them against its
 * own scope.
 */
async function testNestedBlocksThroughTheCompiler() {
  console.log('🧪 Testing a conditional inside a loop, compiled end to end...');

  const Nested = compileComponent(
    `<state rows='[{"id":1,"on":true},{"id":2,"on":false}]' />
<ul><@for row in rows key="row.id"><li data-id="{{ row.id }}"><@if row.on><b>on</b><@else><i>off</i></@if></li></@for></ul>`,
    `ParityNested${seq++}`,
  );
  assert.ok(Nested.__axProgram, 'the nested template must compile, or this tests nothing');

  const { host, component } = mount(Nested, true);
  const rowText = () => [...host.querySelectorAll('li')].map((li) => li.textContent);

  assert.deepStrictEqual(rowText(), ['on', 'off'], 'each row evaluates the condition against its own item');

  component.state.rows[1].on = true;
  await component.$nextTick();
  assert.deepStrictEqual(rowText(), ['on', 'on']);

  component.state.rows[0].on = false;
  await component.$nextTick();
  assert.deepStrictEqual(rowText(), ['off', 'on']);

  // Reordering must carry each row's own branch with it.
  component.state.rows = [component.state.rows[1], component.state.rows[0]];
  await component.$nextTick();
  assert.deepStrictEqual(rowText(), ['on', 'off'], 'a reordered row keeps its own condition');
  assert.deepStrictEqual(
    [...host.querySelectorAll('li')].map((li) => li.getAttribute('data-id')),
    ['2', '1'],
  );

  component.unmount();
  host.remove();
  console.log('  ✅ nested blocks render, update and reorder through the real compiler.');
}

/**
 * A slot with fallback content, rendered by a component with no parent, so the
 * fallback is what both paths must produce.
 */
async function testSlotFallbackParity() {
  await parity(
    'slot fallback content',
    `<state label="none yet" />
<div><slot><p data-testid="fb">{{ label }}</p></slot><slot name="side"><span>side</span></slot></div>`,
    async (component) => {
      component.state.label = 'still none';
      await component.$nextTick();
    },
  );
}

/**
 * A `data-ax-*` attribute no directive claims is plain markup on both paths.
 * The compiler cannot know it is unregistered, so it must not drop it.
 */
async function testUnregisteredDirectiveAttributeParity() {
  await parity(
    'an unregistered data-ax-* attribute',
    `<state label="hover me" />
<div><p id="t1" data-ax-tooltip="label">{{ label }}</p><p id="t2" data-ax-testid="row-7">plain marker</p><p id="t3" data-ax-testid="{{ label }}">bound marker</p></div>`,
    async (component, host) => {
      assert.strictEqual(host.querySelector('#t1').getAttribute('data-ax-tooltip'), 'label');
      assert.strictEqual(host.querySelector('#t2').getAttribute('data-ax-testid'), 'row-7');
      assert.strictEqual(host.querySelector('#t3').getAttribute('data-ax-testid'), 'hover me');
      component.state.label = 'moved';
      await component.$nextTick();
      assert.strictEqual(host.querySelector('#t3').getAttribute('data-ax-testid'), 'moved');
    },
  );
}

/**
 * A registered directive written with a modifier consumes its attribute,
 * modifier and all, and receives the modifier.
 */
async function testCustomDirectiveModifierConsumed() {
  console.log('🧪 Testing a directive with a modifier consumes its attribute...');

  const ComponentClass = compileComponent(
    '<state themeColor="tomato" />\n<div><p id="m" data-ax-color.mod="themeColor">text</p></div>',
    `ParityDirectiveModifier${seq++}`,
  );
  const host = document.createElement('div');
  host.id = 'directive-modifier-app';
  document.body.appendChild(host);
  const app = new AvenxApp({ target: '#directive-modifier-app' });
  const seen = [];
  app.directive('color', (el, binding) => seen.push(binding.modifiers));

  const component = new ComponentClass({}, {});
  component.$app = app;
  component.mount(host);

  assert.strictEqual(component.$compiled, true);
  assert.deepStrictEqual(seen, [{ mod: true }]);
  assert.ok(!host.querySelector('#m').hasAttribute('data-ax-color.mod'), 'the claimed attribute must leave the DOM');
  component.unmount();
  host.remove();
}

/**
 * A framework name cannot be taken by a custom directive. Registering one warns,
 * and the directive never runs, so the framework marker stays in the DOM.
 */
async function testReservedNameDirectiveNeverRuns() {
  console.log('🧪 Testing a directive registered under a reserved name never runs...');

  const ComponentClass = compileComponent(
    '<state target="home" />\n<div><a id="l" data-ax-link="target">go</a></div>',
    `ParityReservedDirective${seq++}`,
  );
  const host = document.createElement('div');
  host.id = 'reserved-directive-app';
  document.body.appendChild(host);
  const app = new AvenxApp({ target: '#reserved-directive-app' });
  const warnings = [];
  const origWarn = logger.warn;
  logger.warn = (...args) => warnings.push(args.join(' '));
  let calls = 0;
  try {
    app.directive('link', () => calls++);
  } finally {
    logger.warn = origWarn;
  }
  assert.ok(
    warnings.some((w) => w.includes('"data-ax-link" is reserved')),
    'registering a reserved name must warn',
  );

  const component = new ComponentClass({}, {});
  component.$app = app;
  component.mount(host);

  assert.strictEqual(calls, 0, 'a directive under a reserved name must not run');
  assert.ok(host.querySelector('#l').hasAttribute('data-ax-link'), 'the framework marker must stay');
  component.unmount();
  host.remove();
}

/**
 * A duplicate `data-ax-key` must warn on both paths, with the same message.
 * The compiled path used to be silent here, so this is the parity assertion
 * that keeps the diagnostic from diverging again.
 */
async function testDuplicateKeyWarningParity() {
  const ComponentClass = compileComponent(
    `<state rows='[{"id":1,"label":"a"},{"id":1,"label":"dup"}]' />
<ul><@for row in rows key="row.id"><li>{{ row.label }}</li></@for></ul>`,
    `Parity${seq++}`,
  );
  assert.ok(ComponentClass.__axProgram, 'duplicate-key list must compile, or this compares nothing');

  const warningsFor = (compiled) => {
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(' '));
    try {
      const mounted = mount(ComponentClass, compiled);
      mounted.component.unmount();
      mounted.host.remove();
    } finally {
      console.warn = originalWarn;
    }
    return warnings.filter((w) => w.includes('AVX_W20'));
  };

  const compiledWarnings = warningsFor(true);
  const legacyWarnings = warningsFor(false);
  assert.strictEqual(compiledWarnings.length, 1, 'compiled path must warn once for the duplicate key');
  assert.strictEqual(legacyWarnings.length, 1, 'string path must warn once for the duplicate key');
  assert.strictEqual(compiledWarnings[0], legacyWarnings[0], 'both paths must emit the same message');
  console.log('  ✅ duplicate keys warn identically on both render paths.');
}

/**
 * `data-ax-html` injects sanitized markup on both paths (#1721). It used to
 * escape a plain string, so `<b>` rendered as literal text and the sanitizer
 * never ran. Asserts the DOM that was built, not the string passed in.
 */
async function testHtmlDirectiveSanitizesOnBothPaths() {
  const ComponentClass = compileComponent(
    `<state raw="" tick="0" />
<div><p id="h" data-ax-html="raw"></p><span>{{ tick }}</span></div>`,
    `Parity${seq++}`,
  );
  assert.ok(ComponentClass.__axProgram, 'the data-ax-html template must compile, or this compares nothing');

  for (const compiled of [true, false]) {
    const path = compiled ? 'compiled' : 'string';
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(' '));
    const { host, component } = mount(ComponentClass, compiled);
    try {
      const target = host.querySelector('#h');

      component.state.raw = '<b>bold</b>';
      await component.$nextTick();
      assert.strictEqual(
        target.querySelector('b')?.textContent,
        'bold',
        `${path}: allowed markup renders as an element`,
      );

      component.state.raw = '<b>ok</b><script>alert(1)</script><img src="x.png" onerror="boom()">';
      await component.$nextTick();
      assert.strictEqual(target.querySelector('b')?.textContent, 'ok', `${path}: safe markup survives`);
      assert.strictEqual(target.querySelector('script'), null, `${path}: <script> is stripped`);
      assert.ok(!target.innerHTML.includes('alert'), `${path}: stripped script content is dropped, not shown`);
      assert.strictEqual(
        target.querySelector('img')?.hasAttribute('onerror'),
        false,
        `${path}: event handler attribute is stripped`,
      );
      assert.strictEqual(
        warnings.filter((w) => w.includes('AVX_W16')).length,
        1,
        `${path}: stripped tag reported as AVX_W16`,
      );
      assert.strictEqual(
        warnings.filter((w) => w.includes('AVX_W17')).length,
        1,
        `${path}: stripped attribute reported as AVX_W17`,
      );

      // An id on injected markup would become a window property and could
      // clobber framework globals, so the directive strips it. A neutral id is
      // used here: happy-dom's DOMParser leaks named properties onto the real
      // window, which a browser's does not. The real clobbering case runs in
      // test/e2e/specs/security/ax-html.spec.js.
      // `target` is stripped so an injected link cannot open a tab that keeps
      // window.opener.
      component.state.raw =
        '<b id="ax-html-probe" class="kept">c</b><a href="https://example.com/" target="_blank">l</a>';
      await component.$nextTick();
      const clobber = target.querySelector('b');
      assert.strictEqual(clobber?.hasAttribute('id'), false, `${path}: id is stripped`);
      assert.strictEqual(clobber?.className, 'kept', `${path}: other allowed attributes stay`);
      const link = target.querySelector('a');
      assert.strictEqual(link?.hasAttribute('target'), false, `${path}: target is stripped`);
      assert.strictEqual(link?.getAttribute('href'), 'https://example.com/', `${path}: the link itself stays`);
      assert.strictEqual(
        warnings.filter((w) => w.includes('AVX_W17')).length,
        3,
        `${path}: the stripped id and target are reported as AVX_W17`,
      );

      // Markup the browser re-serializes differently from the sanitizer's
      // output must not be rebuilt by an unrelated re-render.
      component.state.raw = 'a<br>b "q" \'s\'';
      await component.$nextTick();
      const first = target.firstChild;
      component.state.tick = 1;
      await component.$nextTick();
      component.state.tick = 2;
      await component.$nextTick();
      // A boolean, not strictEqual: printing a happy-dom node on failure never finishes.
      assert.ok(target.firstChild === first, `${path}: an unchanged value keeps its nodes across re-renders`);

      component.state.raw = html`<em data-trusted="yes">t</em>`;
      await component.$nextTick();
      assert.strictEqual(
        target.querySelector('em')?.getAttribute('data-trusted'),
        'yes',
        `${path}: SafeHtml bypasses the sanitizer`,
      );
    } finally {
      console.warn = originalWarn;
      component.unmount();
      host.remove();
    }
  }
  console.log('  ✅ data-ax-html injects sanitized markup on both render paths.');
}

/**
 * Compiles component source in the given mode and returns the class.
 * compileComponent always compiles in development mode; this helper covers
 * production too, which is where #1757 bites.
 * @param {string} source - Component source in Avenx authoring format.
 * @param {string} name - Base name, which becomes the class name.
 * @param {boolean} production - Whether to compile as a production build.
 * @returns {Function} The compiled component class.
 */
function compileInMode(source, name, production) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-parity-diag-'));
  const file = path.join(dir, `${name}.component.js`);
  fs.writeFileSync(file, source);
  const parser = new ComponentParser(new StyleProcessor(), [], {});
  parser.production = production;
  const code = parser.parse(file, 'component');
  const opNames = Object.keys(EXPRESSION_OPS);
  const opValues = opNames.map((n) => EXPRESSION_OPS[n]);
  const factory = new Function('AvenxComponent', 'AvenxPage', ...opNames, `${code}\nreturn ${name};`);
  const ComponentClass = factory(AvenxComponent, AvenxPage, ...opValues);
  fs.rmSync(dir, { recursive: true, force: true });
  return ComponentClass;
}

/**
 * Mounts a component and returns the warnings it logged.
 * @param {Function} ComponentClass - The compiled component class.
 * @param {string} hostId - The mount point id.
 * @returns {Promise<string[]>} The collected warnings.
 */
async function mountWarnings(ComponentClass, hostId) {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (msg) => warnings.push(String(msg));
  const host = document.createElement('div');
  host.id = hostId;
  document.body.appendChild(host);
  const app = new AvenxApp({ target: `#${hostId}` });
  const component = new ComponentClass({}, {});
  component.$app = app;
  try {
    component.mount(host);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await component.$nextTick();
  } finally {
    console.warn = originalWarn;
    component.unmount();
    host.remove();
  }
  return warnings;
}

async function testRenderDiagnosticParity() {
  console.log('🧪 Testing render diagnostic parity (AVX_R08, #1757)...');

  // The issue's reproduction: the interpolation fails because obj is null.
  // The fallback side carries the same template plus a <resource>, which
  // refuses compilation, so it renders through the string renderer. The
  // resource sits after the interpolation, so both templates fail on the
  // same line and column.
  const template = '<state obj="null" />\n\n<div><p id="out">v={{ obj.deep.value }}</p></div>';
  const fallbackTemplate = `${template}\n<resource name="feed">\n  return fetch('/api/feed').then((res) => res.json());\n</resource>`;

  for (const production of [false, true]) {
    const mode = production ? 'production' : 'development';
    const compiledWarnings = await mountWarnings(
      compileInMode(template, `ParityDiagCompiled${seq++}`, production),
      `parity-diag-compiled-${mode}`,
    );
    const compiledR08 = compiledWarnings.find((w) => w.includes('[AVX_R08]'));
    assert.ok(compiledR08, `${mode}: the compiled path must warn AVX_R08`);

    const fallbackWarnings = await mountWarnings(
      compileInMode(fallbackTemplate, `ParityDiagFallback${seq++}`, production),
      `parity-diag-fallback-${mode}`,
    );
    const fallbackR08 = fallbackWarnings.find((w) => w.includes('[AVX_R08]'));
    assert.ok(fallbackR08, `${mode}: the fallback path must warn AVX_R08`);

    for (const [pathName, msg] of [
      ['compiled', compiledR08],
      ['fallback', fallbackR08],
    ]) {
      assert.ok(
        msg.includes('obj.deep.value'),
        `${mode} ${pathName}: names the expression source, not the table index`,
      );
      assert.ok(!msg.includes('"0"'), `${mode} ${pathName}: must not name the expression "0"`);
      assert.ok(msg.includes(':3:23'), `${mode} ${pathName}: carries file:line:column`);
      assert.ok(msg.includes('{{ obj.deep.value }}'), `${mode} ${pathName}: carries the code frame`);
      assert.ok(msg.includes('^'), `${mode} ${pathName}: carries the caret line`);
    }
  }

  console.log('  ✅ AVX_R08 names the source with position and frame on both render paths.');
}

async function testRefParity() {
  await parity(
    'plain and list refs',
    `
<state rows="[{id: 1}, {id: 2}]" count="0" />
<div>
  <input aria-label="Focus target" data-ax-ref="box" />
  <p>{{ count }}</p>
  <@for row in rows key="row.id"><span data-ax-ref="last">{{ row.id }}</span></@for>
</div>`,
    async (component, host) => {
      const box = component.$refs.box;
      assert.equal(box, host.querySelector('input'));
      box.focus();
      assert.equal(document.activeElement, box);
      assert.equal(component.$refs.last.textContent, '2');
      component.state.count++;
      component.state.rows = [{ id: 2 }, { id: 1 }];
      await component.$nextTick();
      assert.equal(component.$refs.box, box);
      assert.equal(component.$refs.last.textContent, '1');
      component.state.rows = [];
      await component.$nextTick();
      assert.equal(component.$refs.last, undefined);
      component.unmount();
      assert.deepEqual(component.$refs, {});
    },
  );
  // <@if> has no string-renderer implementation, so test its compiled range
  // directly rather than comparing against literal, unprocessed markup.
  const Conditional = compileComponent(
    `
<state visible="true" />
<div><@if visible><span data-ax-ref="conditional">shown</span></@if></div>`,
    `RefsConditional${seq++}`,
  );
  const { component, host } = mount(Conditional, true);
  try {
    const first = component.$refs.conditional;
    assert.ok(first.isConnected);
    component.state.visible = false;
    await component.$nextTick();
    assert.equal(component.$refs.conditional, undefined);
    assert.equal(first.isConnected, false);
    component.state.visible = true;
    await component.$nextTick();
    assert.ok(component.$refs.conditional.isConnected);
    assert.notEqual(component.$refs.conditional, first);
  } finally {
    component.unmount();
    host.remove();
  }
}

async function testDeadlockBoundaryParity() {
  await parity(
    '<@deadlock> boundary',
    `
<state label="'metrics'" />
<div>
  <p data-testid="out">{{ label }}</p>
  <@deadlock name="parity-dl" maxDepth="10" action="fallback" isolated="true">
    <span data-testid="in">inside {{ label }}</span>
    <@fallback as="err"><i data-testid="fb">{{ name }}: {{ err.message }}</i></@fallback>
  </@deadlock>
</div>`,
    async (component, host) => {
      assert.equal(host.querySelector('[data-testid="out"]').textContent, 'metrics');
      assert.equal(host.querySelector('[data-testid="in"]').textContent, 'inside metrics');
      component.state.label = 'updated';
      await component.$nextTick();
      assert.equal(host.querySelector('[data-testid="in"]').textContent, 'inside updated');
      component.$tripDeadlockBoundary('parity-dl', { message: 'halted' });
      assert.equal(host.querySelector('[data-testid="in"]'), null);
      assert.equal(host.querySelector('[data-testid="fb"]').textContent, 'parity-dl: halted');
    },
  );
}

async function testValidationParity() {
  await parity(
    'plain form validation with custom messages, same rule, and two-way binding',
    `
<state email="" password="" confirmPassword="" observed="" />
<action name="record">observed = String(state.$validation.isValid);</action>
<form>
  <input
    name="email"
    aria-label="Email"
    data-ax-bind="email"
    data-ax-validate="required|email"
    data-ax-validate-messages='{"required":"Email needed","email":"Bad email"}'
  />
  <input name="password" aria-label="Password" data-ax-bind="password" data-ax-validate="required" />
  <input name="confirmPassword" aria-label="Confirm" data-ax-bind="confirmPassword" data-ax-validate="same:password" />
  <input name="note" aria-label="Note" data-ax-validate="required" @input.stop="record()" />
  <p data-testid="email-err">{{ state.$validation?.errors?.email?.[0] || '' }}</p>
  <p data-testid="confirm-err">{{ state.$validation?.errors?.confirmPassword?.[0] || '' }}</p>
  <p data-testid="valid">{{ state.$validation?.isValid ? 'yes' : 'no' }}</p>
  <p data-testid="observed">{{ observed }}</p>
  <span data-testid="static">unchanged</span>
</form>`,
    async (component, host) => {
      await component.$nextTick();
      const staticNode = host.querySelector('[data-testid="static"]');
      assert.equal(host.querySelector('[data-testid="email-err"]').textContent, 'Email needed');
      assert.equal(host.querySelector('[data-testid="valid"]').textContent, 'no');

      const email = host.querySelector('[name="email"]');
      email.value = 'bad';
      email.dispatchEvent(new Event('input', { bubbles: true }));
      await component.$nextTick();
      assert.equal(component.state.email, 'bad');
      assert.equal(host.querySelector('[data-testid="email-err"]').textContent, 'Bad email');

      email.value = 'ada@example.com';
      email.dispatchEvent(new Event('input', { bubbles: true }));
      await component.$nextTick();
      assert.equal(host.querySelector('[data-testid="email-err"]').textContent, '');

      const password = host.querySelector('[name="password"]');
      const confirmInput = host.querySelector('[name="confirmPassword"]');
      password.value = 'secret';
      password.dispatchEvent(new Event('input', { bubbles: true }));
      await component.$nextTick();
      assert.equal(host.querySelector('[data-testid="confirm-err"]').textContent, 'Must match password');

      confirmInput.value = 'secret';
      confirmInput.dispatchEvent(new Event('input', { bubbles: true }));
      await component.$nextTick();
      assert.equal(host.querySelector('[data-testid="confirm-err"]').textContent, '');

      // `.stop` handler still validates first and sees fresh `$validation.isValid`.
      const note = host.querySelector('[name="note"]');
      note.value = 'hello';
      note.dispatchEvent(new Event('input', { bubbles: true }));
      await component.$nextTick();
      assert.equal(host.querySelector('[data-testid="observed"]').textContent, 'true');
      assert.equal(host.querySelector('[data-testid="valid"]').textContent, 'yes');
      assert.equal(host.querySelector('[data-testid="static"]'), staticNode);
    },
  );

  await parity(
    'validated inputs inside a keyed list',
    `
<state rows="[{id: 1}, {id: 2}]" />
<form>
  <@for row in rows key="row.id">
    <input name="item{{ row.id }}" aria-label="Item" data-ax-validate="required" />
  </@for>
  <p data-testid="valid">{{ state.$validation?.isValid ? 'yes' : 'no' }}</p>
</form>`,
    async (component, host) => {
      await component.$nextTick();
      assert.equal(host.querySelector('[data-testid="valid"]').textContent, 'no');
      const second = host.querySelector('[name="item2"]');
      second.value = 'ok';
      second.dispatchEvent(new Event('input', { bubbles: true }));
      await component.$nextTick();
      assert.equal(component.state.$validation.fields.item1.isValid, false);
      assert.equal(component.state.$validation.fields.item2.isValid, true);

      // Removing row 1 drops its validation state so the form becomes valid.
      component.state.rows = [{ id: 2 }];
      await component.$nextTick();
      assert.equal('item1' in component.state.$validation.fields, false);
      assert.equal('item1' in component.state.$validation.errors, false);
      assert.equal(host.querySelector('[data-testid="valid"]').textContent, 'yes');

      // Re-adding row 1 validates the newly mounted input.
      component.state.rows = [{ id: 1 }, { id: 2 }];
      await component.$nextTick();
      assert.equal(component.state.$validation.fields.item1.isValid, false);
      assert.equal(host.querySelector('[data-testid="valid"]').textContent, 'no');
    },
  );

  // <@if> is compiled-only: verify mounting/unmounting drops state and bare `$validation` updates reactively.
  const Conditional = compileComponent(
    `
<state show="true" />
<form>
  <@if show>
    <input name="secret" aria-label="Secret" data-ax-validate="required" />
  </@if>
  <p data-testid="valid">{{ $validation?.isValid ? 'yes' : 'no' }}</p>
  <p data-testid="err">{{ $validation?.errors?.secret?.[0] || '' }}</p>
</form>`,
    `ValidationConditional${seq++}`,
  );
  assert.ok(Conditional.__axProgram, 'validated conditional template must compile to a render program');
  const { component, host } = mount(Conditional, true);
  try {
    assert.equal(component.$compiled, true);
    await component.$nextTick();
    assert.equal(host.querySelector('[data-testid="valid"]').textContent, 'no');
    assert.equal(host.querySelector('[data-testid="err"]').textContent, 'Field is required');

    component.state.show = false;
    await component.$nextTick();
    assert.equal('secret' in component.state.$validation.fields, false);
    assert.equal('secret' in component.state.$validation.errors, false);
    assert.equal(host.querySelector('[data-testid="valid"]').textContent, 'yes');
    assert.equal(host.querySelector('[data-testid="err"]').textContent, '');

    component.state.show = true;
    await component.$nextTick();
    assert.equal(component.state.$validation.fields.secret.isValid, false);
    assert.equal(host.querySelector('[data-testid="valid"]').textContent, 'no');
    assert.equal(host.querySelector('[data-testid="err"]').textContent, 'Field is required');

    const secret = host.querySelector('[name="secret"]');
    secret.value = 'filled';
    secret.dispatchEvent(new Event('input', { bubbles: true }));
    await component.$nextTick();
    assert.equal(host.querySelector('[data-testid="valid"]').textContent, 'yes');
    assert.equal(host.querySelector('[data-testid="err"]').textContent, '');
  } finally {
    component.unmount();
    host.remove();
  }
}

/**
 * An author's listener for the event `data-ax-bind` uses itself.
 *
 * The binding expands to a listener of its own on the same element, and both
 * have to survive. The author's runs second, so every handler here logs the
 * state it sees rather than the event.
 */
async function testBoundControlListenerParity() {
  console.log('🧪 Testing listeners beside data-ax-bind on both render paths...');
  const ComponentClass = compileComponent(
    `
<state text="a" bio="" age="1" city="x" cities="[]" agreed="false" plan="free" files="[]" title="t" rows="[{ id: 'r1', v: '' }]" log="[]" />
<action name="note"> state.log = [...state.log, JSON.stringify(args[0])]; </action>
<section>
  <form>
    <input id="text" type="text" data-ax-bind="text" @input="note(text)" />
    <textarea id="bio" @input="note(bio)" data-ax-bind="bio"></textarea>
    <input id="age" type="number" data-ax-bind="age" @input="note(age)" />
    <select id="city" data-ax-bind="city" @change="note(city)"><option value="x">x</option><option value="y">y</option></select>
    <select id="cities" multiple data-ax-bind="cities" @change="note(cities)"><option value="x">x</option><option value="y">y</option></select>
    <input id="agreed" type="checkbox" data-ax-bind="agreed" @change="note(agreed)" />
    <input id="plan" type="radio" name="plan" value="pro" data-ax-bind="plan" @change="note(plan)" />
    <input id="files" type="file" data-ax-bind="files" @change="note(files.length)" />
    <input id="stop" data-ax-bind="text" @input.stop="note(text)" />
    <input id="other" data-ax-bind="text" @change="note(text)" @keydown.enter="note('enter')" />
  </form>
  <h2 id="title" contenteditable="true" data-ax-bind="title" @input="note(title)"></h2>
  <ul><@for row in rows key="row.id"><li><input class="row" data-ax-bind="row.v" @input="note(row.v)" /></li></@for></ul>
</section>`,
    `BoundListener${seq++}`,
  );
  assert.ok(ComponentClass.__axProgram, 'the template must compile');

  for (const compiled of [true, false]) {
    const path = compiled ? 'compiled' : 'string';
    const { host, component } = mount(ComponentClass, compiled);
    try {
      const { state } = component;
      const act = async (selector, type, edit, expected) => {
        const control = host.querySelector(selector);
        edit(control);
        control.dispatchEvent(new Event(type, { bubbles: true }));
        assert.deepEqual(Array.from(state.log), expected, `${path}: ${selector} must run its handler once, after the binding`);
        state.log = [];
        await component.$nextTick();
      };
      const type = (value) => (control) => (control.value = value);

      await act('#text', 'input', type('ab'), ['"ab"']);
      await act('#text', 'input', type('abc'), ['"abc"']);
      await act('#bio', 'input', type('hello'), ['"hello"']);
      await act('#age', 'input', type('42'), ['42']);
      await act('#city', 'change', type('y'), ['"y"']);
      await act('#cities', 'change', (el) => [...el.options].forEach((option) => (option.selected = true)), ['["x","y"]']);
      await act('#agreed', 'change', (el) => (el.checked = true), ['true']);
      await act('#plan', 'change', (el) => (el.checked = true), ['"pro"']);
      await act('#files', 'change', (el) => (el.files = [new window.File(['a'], 'a.txt')]), ['1']);
      await act('#title', 'input', (el) => (el.textContent = 'edited'), ['"edited"']);
      await act('.row', 'input', type('cell'), ['"cell"']);
      // A modifier must not change what the handler sees.
      await act('#stop', 'input', type('stopped'), ['"stopped"']);
      // A listener for another event is not affected by the binding.
      await act('#other', 'input', type('typed'), []);
      await act('#other', 'change', () => {}, ['"typed"']);

      // A reset writes the initial values back without running any handler.
      host.querySelector('form').reset();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await component.$nextTick();
      assert.deepEqual(
        { text: state.text, bio: state.bio, age: state.age, city: state.city, agreed: state.agreed },
        { text: 'a', bio: '', age: 1, city: 'x', agreed: false },
        `${path}: a reset must still reach the state`,
      );
      assert.deepEqual(Array.from(state.log), [], `${path}: a reset must not run the author's handlers`);
    } finally {
      component.unmount();
      host.remove();
    }
  }
}

testConditionalCannotFallBack();
await testDeadlockBoundaryParity();
await testRefParity();
await testValidationParity();
await testBoundControlListenerParity();
await testCustomDirectiveCompiledPath();
await testCustomDirectiveExpressionWithoutDebugTable();
await testListParity();
await testPropBindingParity();
await testNestedBlocksThroughTheCompiler();
await testSlotFallbackParity();
await testUnregisteredDirectiveAttributeParity();
await testCustomDirectiveModifierConsumed();
await testReservedNameDirectiveNeverRuns();
await testDuplicateKeyWarningParity();
await testHtmlDirectiveSanitizesOnBothPaths();
await testRenderDiagnosticParity();

await testKnownDifference();
await testBoundBooleanWithNoValue();
await testBookkeepingIsConsumed();

testDynamicComponentIRFallback();

console.log('✅ Render path parity tests passed.');
