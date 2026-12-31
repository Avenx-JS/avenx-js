/**
 * @file propBinding.test.js
 * @description `.prop="expr"` assigns a DOM property (#2672).
 *
 * Whatever reaches an element is checked on both render paths, by comparing what the
 * element's setter was called with. Comparing the DOM would miss both of the ways this
 * can fail: a value that arrives as text, and a setter that is called for nothing.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import '../helpers/register-happy-dom.js';
import { cleanup, compileComponent } from '../../benches/support/compileFixture.js';
import AvenxCompiler from '../../lib/compiler.js';
import { findUnreadState } from '../../lib/compiler/atlas/diagnostics.js';
import { checkSource } from '../../lib/compiler/checkSource.js';
import { extractTemplateLocations } from '../../lib/compiler/templateLocations.js';
import { waiting } from '../../lib/core/renderer/domProperty.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { findAccessibilityIssues } from '../../lib/compiler/rules/accessibility.js';

// The registry of the page, which the runtime reads from the global scope.
globalThis.customElements = window.customElements;
after(cleanup);

let sequence = 0;

/** @returns {string} A custom element name that was never defined. */
const newTag = () => `x-prop-${sequence++}`;

/**
 * An element class that records every value its `data` setter receives.
 * @returns {Function} The class.
 */
function recorder() {
  return class extends HTMLElement {
    calls = [];

    /** @param {any} value - The value. */
    set data(value) {
      this.calls.push(value);
      this.current = value;
    }

    /** @returns {any} The last value. */
    get data() {
      return this.current;
    }
  };
}

customElements.define('x-rec', recorder());

/**
 * Mounts a component on one render path.
 * @param {string} source - Component source.
 * @param {boolean} compiled - Whether to keep the render program.
 * @returns {object} The component, its state and helpers.
 */
function mount(source, compiled) {
  const ComponentClass = compileComponent(source, `PropBinding${sequence++}`);
  assert.ok(ComponentClass.__axProgram, 'the template must compile');
  if (!compiled) delete ComponentClass.__axProgram;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const component = new ComponentClass({}, {});
  component.mount(host);
  assert.equal(component.$compiled, compiled);
  return {
    component,
    host,
    state: component.state,
    async settle() {
      await component.$nextTick();
      // `whenDefined` and the choice of a select's option are settled in microtasks.
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
    find: (selector) => host.querySelector(selector),
    all: (selector) => [...host.querySelectorAll(selector)].filter((element) => !element.closest('template')),
    unmount() {
      component.unmount();
      host.remove();
    },
  };
}

/**
 * Runs one test on both render paths.
 * @param {string} name - The test name.
 * @param {string} source - Component source.
 * @param {function(object): Promise<void>} check - Receives the mount.
 */
function onBothPaths(name, source, check) {
  for (const compiled of [true, false]) {
    test(`${name} (${compiled ? 'compiled' : 'string renderer'})`, async () => {
      const app = mount(source, compiled);
      try {
        await app.settle();
        await check(app);
      } finally {
        app.unmount();
      }
    });
  }
}

/**
 * Collects what the logger is given while a function runs.
 * @param {function(): Promise<void>} run - The function.
 * @returns {Promise<string[]>} The messages.
 */
async function logged(run) {
  const messages = [];
  const original = { warn: logger.warn, error: logger.error };
  logger.warn = logger.error = (message) => messages.push(String(message));
  try {
    await run();
  } finally {
    Object.assign(logger, original);
  }
  return messages;
}

/** @param {any} value - A value. @returns {any} A plain copy. */
const plain = (value) => JSON.parse(JSON.stringify(value));

// ---- Values -----------------------------------------------------------------

onBothPaths(
  'state arrives as the reactive object itself, once',
  `<state rows="[{ id: 1 }]" other="0" /><div>{{ other }}<x-rec .data="state.rows"></x-rec></div>`,
  async ({ state, settle, find }) => {
    const element = find('x-rec');
    assert.equal(element.calls.length, 1);
    assert.equal(element.data, state.rows, 'the object an action would see');
    assert.ok(!Object.hasOwn(element, 'data'), 'no own property hides the accessor');
    state.other = 1;
    await settle();
    assert.equal(element.calls.length, 1, 'an unrelated render assigns nothing');
    state.rows = [{ id: 2 }];
    await settle();
    assert.equal(element.calls.length, 2);
    assert.equal(element.data, state.rows);
  },
);

onBothPaths(
  'state changed in place is assigned again, at any depth',
  `<state rows="[{ id: 1, tags: ['a'] }]" /><div><x-rec .data="rows"></x-rec></div>`,
  async ({ state, settle, find }) => {
    const { calls } = find('x-rec');
    state.rows.push({ id: 2, tags: [] });
    await settle();
    assert.equal(calls.length, 2, 'push');
    state.rows[0].tags.push('b');
    await settle();
    assert.equal(calls.length, 3, 'a nested push');
    state.rows[0].id = 1;
    await settle();
    assert.equal(calls.length, 3, 'a write that changes nothing');
  },
);

for (const key of ['', ' key="row.id"']) {
  onBothPaths(
    `the rows of a ${key ? 'keyed' : 'plain'} loop follow their own item`,
    `<state rows="[{ id: 1, n: 1 }, { id: 2, n: 1 }]" other="1" /><div><@for row in rows${key}><x-rec .data="row" .title="other"></x-rec></@for></div>`,
    async ({ state, settle, all }) => {
      const counts = () => all('x-rec').map((element) => element.calls.length);
      state.rows[0].n = 2;
      await settle();
      assert.deepEqual(counts(), [2, 1], 'only the row whose item changed');
      state.rows = [state.rows[1], state.rows[0]];
      await settle();
      assert.deepEqual(
        all('x-rec').map((element) => element.data.id),
        [2, 1],
      );
      state.rows.push({ id: 3, n: 1 });
      state.other = 2;
      await settle();
      assert.deepEqual(
        all('x-rec').map((element) => element.data.id),
        [2, 1, 3],
      );
      assert.deepEqual(
        all('x-rec').map((element) => element.title),
        ['2', '2', '2'],
      );
      state.rows.shift();
      await settle();
      assert.deepEqual(
        all('x-rec').map((element) => element.data.id),
        [1, 3],
      );
    },
  );
}

onBothPaths(
  'the rows of a loop over plain values follow other state',
  `<state rows="[1, 2]" other="{ a: 1 }" /><div><@for row in rows><x-rec .data="other"></x-rec></@for></div>`,
  async ({ state, settle, all }) => {
    state.other.a = 2;
    await settle();
    assert.deepEqual(
      all('x-rec').map((element) => element.calls.length),
      [2, 2],
    );
  },
);

onBothPaths(
  'a literal and a computed array count as changed by their contents',
  `<state n="1" other="0" rows="[1, 2, 3]" /><computed name="big" value="rows.filter((row) => row > n)" />
<div>{{ other }}<x-rec class="a" .data="{ list: rows, size: { n: n } }"></x-rec><x-rec class="b" .data="big"></x-rec></div>`,
  async ({ state, settle, find }) => {
    const counts = () => [find('.a').calls.length, find('.b').calls.length];
    assert.deepEqual(plain(find('.a').data), { list: [1, 2, 3], size: { n: 1 } });
    assert.equal(find('.a').data.list, state.rows);
    state.other = 1;
    await settle();
    assert.deepEqual(counts(), [1, 1]);
    state.rows.push(0);
    await settle();
    assert.deepEqual(counts(), [2, 1], 'the filtered array has the same contents');
    state.n = 2;
    await settle();
    assert.deepEqual(counts(), [3, 2]);
  },
);

onBothPaths(
  'an element may change a copy, and an action keeps its identity',
  `<state rows="[3, 1]" other="0" /><action name="pick">other = 5;</action>
<div>{{ other }}<x-sorts .items="[...rows]"></x-sorts><x-rec .data="pick"></x-rec></div>`,
  async ({ state, settle, find }) => {
    state.other = 1;
    await settle();
    assert.equal(find('x-sorts').count, 1, 'sorting its copy does not make the value a new one');
    assert.deepEqual(plain(state.rows), [3, 1]);
    assert.equal(find('x-rec').calls.length, 1);
    find('x-rec').data();
    await settle();
    assert.equal(state.other, 5);
  },
);
customElements.define(
  'x-sorts',
  class extends HTMLElement {
    count = 0;

    /** @param {any[]} value - The items. */
    set items(value) {
      this.count++;
      value.sort();
    }
  },
);

onBothPaths(
  'undefined keeps the default until there was a value; null is assigned',
  `<state box="{}" /><div><x-rec .data="box.value"></x-rec></div>`,
  async ({ state, settle, find }) => {
    const { calls } = find('x-rec');
    assert.deepEqual(calls, []);
    for (const value of [null, 1, undefined]) {
      state.box.value = value;
      await settle();
    }
    assert.deepEqual(calls, [null, 1, undefined]);
  },
);

onBothPaths(
  'names, entities and braces',
  `<state n="1" /><div><x-rec class="a" .rowData="n" .row-count="n + 1" .data="'a &amp;amp; &quot;b&quot;'"></x-rec><x-rec class="b" .data="{{ { a: { b: { c: n } } } }}"></x-rec></div>`,
  async ({ find, host }) => {
    assert.equal(find('.a').rowData, 1);
    assert.equal(find('.a').rowCount, 2);
    assert.equal(find('.a').data, 'a &amp; "b"');
    assert.deepEqual(plain(find('.b').data), { a: { b: { c: 1 } } });
    assert.ok(!/ \.|rowData=/i.test(host.innerHTML), 'the binding does not become an attribute');
  },
);

// ---- Constructs -------------------------------------------------------------

onBothPaths(
  '<@switch>',
  `<state kind="a" rows="[1]" /><div><@switch kind><@case "a"><x-rec .data="rows"></x-rec></@case><@default><x-rec .data="kind"></x-rec></@default></@switch></div>`,
  async ({ state, settle, find }) => {
    state.rows.push(2);
    await settle();
    assert.equal(find('x-rec').calls.length, 2);
    state.kind = 'b';
    await settle();
    state.kind = 'c';
    await settle();
    assert.deepEqual(find('x-rec').calls, ['b', 'c']);
  },
);

onBothPaths(
  '<@portal> and contracts',
  `<state rows="[1]" /><div><@portal to="body"><x-rec id="portalled" .data="rows"></x-rec></@portal><p @static>text</p><p @pure @deterministic><x-rec .data="rows"></x-rec></p></div>`,
  async ({ state, settle, find }) => {
    state.rows.push(2);
    await settle();
    assert.equal(document.querySelector('#portalled').calls.length, 2);
    assert.equal(find('x-rec').calls.length, 2, 'the memo of a pure subtree cannot see a change in place');
  },
);

for (const [name, body] of [
  ['an element', '<x-rec .data="user"></x-rec>'],
  ['a loop', '<@for n in [1]><x-rec .data="user"></x-rec></@for>'],
  ['a switch', '<@switch 1><@case 1><x-rec .data="user"></x-rec></@case></@switch>'],
]) {
  onBothPaths(
    `<@suspense> waits for a resource bound in ${name}`,
    `<resource name="user">return new Promise((resolve) => { globalThis.__resolveUser = resolve; });</resource>
<div><@suspense><@fallback><i>loading</i></@fallback>${body}</@suspense></div>`,
    async ({ settle, find, all }) => {
      assert.equal(find('i')?.textContent, 'loading');
      assert.equal(all('x-rec').filter((element) => element.calls.length).length, 0);
      globalThis.__resolveUser({ id: 1 });
      await settle();
      await settle();
      assert.equal(all('i').length, 0);
      assert.deepEqual(plain(find('x-rec').data), { id: 1 });
    },
  );
}

onBothPaths(
  '<@errorBoundary> shows its fallback for a failing expression',
  `<state box="{ user: { id: 1 } }" /><div><@errorBoundary><@fallback><i>failed</i></@fallback><section><x-rec .data="box.user.id"></x-rec></section></@errorBoundary></div>`,
  async ({ state, settle, all }) => {
    assert.equal(all('i').length, 0);
    state.box = {};
    await settle();
    assert.equal(all('i').length, 1);
    assert.equal(all('x-rec').length, 0);
  },
);

test('a failing expression is reported without a boundary (both paths)', async () => {
  for (const compiled of [true, false]) {
    const messages = await logged(async () => {
      const app = mount('<state box="null" /><div><x-rec .data="box.user"></x-rec><b>rest</b></div>', compiled);
      await app.settle();
      assert.equal(app.find('b').textContent, 'rest');
      app.unmount();
    });
    assert.equal(messages.filter((message) => message.includes('AVX_R08') && message.includes('box.user')).length, 1);
  }
});

test('<@if> and <@defer>, which only compile', async () => {
  const app = mount(
    `<state on="true" ready="false" rows="[1]" /><div><@if on><x-rec class="if" .data="rows"></x-rec></@if><@defer when="ready"><x-rec class="defer" .data="rows"></x-rec></@defer></div>`,
    true,
  );
  await app.settle();
  app.state.ready = true;
  await app.settle();
  app.state.rows.push(2);
  await app.settle();
  assert.equal(app.find('.if').calls.length, 2);
  assert.equal(app.find('.defer').calls.length, 2);
  app.state.on = false;
  await app.settle();
  app.state.on = true;
  await app.settle();
  assert.equal(app.find('.if').calls.length, 1, 'a new element');
  app.unmount();
});

customElements.define(
  'x-own',
  class extends HTMLElement {
    /** @param {number} value - The value. */
    set level(value) {
      this.setAttribute('role', `level-${value}`);
      this.innerHTML = `<b>${value}</b>`;
    }
  },
);
onBothPaths(
  'what an element adds to itself survives a render',
  `<state n="1" label="a" other="0" /><div>{{ other }}<x-own .level="n" title="{{ label }}"></x-own></div>`,
  async ({ state, settle, find }) => {
    const own = find('x-own').firstChild;
    state.other = 1;
    state.label = 'b';
    await settle();
    assert.equal(find('x-own').getAttribute('role'), 'level-1');
    assert.equal(find('x-own').title, 'b', 'its own attributes do not stop those of the template');
    assert.equal(find('x-own').firstChild, own);
  },
);

// ---- Elements defined later --------------------------------------------------

for (const compiled of [true, false]) {
  const pathName = compiled ? 'compiled' : 'string renderer';

  test(`an element defined after rendering gets the latest value once (${pathName})`, async () => {
    const tag = newTag();
    const app = mount(`<state rows="[1]" /><div><${tag} .data="rows"></${tag}></div>`, compiled);
    await app.settle();
    app.state.rows = [2];
    await app.settle();
    customElements.define(tag, recorder());
    await app.settle();
    const element = app.find(tag);
    assert.ok(!Object.hasOwn(element, 'data'), 'the value set before must not hide the accessor');
    assert.deepEqual(element.calls.map(plain), [[2]]);
    assert.equal(element.data, app.state.rows);
    app.state.rows.push(3);
    await app.settle();
    assert.equal(element.calls.length, 2);
    assert.equal(waiting.has(tag), false);
    app.unmount();
  });

  test(`an element that adopts early properties itself is not assigned twice (${pathName})`, async () => {
    const tag = newTag();
    const app = mount(`<state rows="[1]" /><div><${tag} .data="rows"></${tag}></div>`, compiled);
    await app.settle();
    const Recorder = recorder();
    customElements.define(
      tag,
      class extends Recorder {
        /** The pattern of the custom elements best practices. */
        connectedCallback() {
          if (!Object.hasOwn(this, 'data')) return;
          const early = this.data;
          delete this.data;
          this.data = early;
        }
      },
    );
    await app.settle();
    // An environment that upgrades in place may not call connectedCallback again;
    // either way the value arrives exactly once.
    assert.equal(app.find(tag).calls.length, 1);
    app.unmount();
  });

  test(`a class field does not reset the value (${pathName})`, async () => {
    const tag = newTag();
    const app = mount(`<state rows="[1]" /><div><${tag} .data="rows"></${tag}></div>`, compiled);
    await app.settle();
    customElements.define(
      tag,
      class extends HTMLElement {
        data = 'default';
      },
    );
    await app.settle();
    assert.equal(app.find(tag).data, app.state.rows);
    app.unmount();
  });

  test(`one failing setter does not keep the others from their value (${pathName})`, async () => {
    const tag = newTag();
    const app = mount(`<state n="1" /><div><${tag} .bad="n" .data="n"></${tag}></div>`, compiled);
    await app.settle();
    const messages = await logged(async () => {
      const Recorder = recorder();
      customElements.define(
        tag,
        class extends Recorder {
          /** @param {any} value - Refused. */
          set bad(value) {
            throw new Error(`refused ${value}`);
          }
        },
      );
      await app.settle();
    });
    assert.deepEqual(app.find(tag).calls, [1]);
    assert.ok(messages.some((message) => message.includes('AVX_R08') && message.includes('refused 1')));
    app.unmount();
  });

  test(`nothing waits for an element that was removed (${pathName})`, async () => {
    const tag = newTag();
    const app = mount(
      `<state rows="[{ id: 1 }, { id: 2 }]" kind="a" /><div><${tag} .data="kind"></${tag}>
<@for row in rows key="row.id"><p><${tag} .data="row"></${tag}></p></@for>
<@switch kind><@case "a"><${tag} .data="kind"></${tag}></@case></@switch></div>`,
      compiled,
    );
    await app.settle();
    const count = () => waiting.get(tag).size;
    assert.equal(count(), 4);
    app.state.rows.pop();
    await app.settle();
    assert.equal(count(), 3, 'a removed row');
    app.state.kind = 'b';
    await app.settle();
    assert.equal(count(), 2, 'a removed branch');
    app.state.rows.push({ id: 3 });
    await app.settle();
    assert.equal(count(), 3, 'a new row, which may reuse the element of the old one');
    const element = app.find(tag);
    app.unmount();
    assert.equal(count(), 0, 'unmounted');
    customElements.define(tag, recorder());
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(!(element.calls?.length > 0), 'an unmounted element is left alone');
  });
}

// ---- Native elements and security -------------------------------------------

onBothPaths(
  'native elements',
  `<state text="null" partial="true" city="b" cities="['a', 'b']" link="javascript:alert(1)" other="0" />
<div>{{ other }}<input class="text" .value="text"><input class="box" type="checkbox" .indeterminate="partial"><a .href="link" .title="text">x</a>
<select .value="city"><@for item in cities><option value="{{ item }}">{{ item }}</option></@for></select></div>`,
  async ({ state, settle, find }) => {
    assert.equal(find('.text').value, '');
    assert.equal(find('.box').indeterminate, true);
    assert.equal(find('select').value, 'b', 'chosen although the options are rendered later');
    assert.ok(!/javascript/i.test(find('a').href), 'the URL policy applies');
    assert.equal(find('a').title, '');
    state.link = '/safe';
    state.text = 'now';
    await settle();
    find('.text').value = 'typed';
    state.other = 1;
    await settle();
    assert.equal(find('a').getAttribute('href'), '/safe', 'a reflected attribute survives the next render');
    assert.equal(find('a').title, 'now');
    assert.equal(find('.text').value, 'typed', 'an unrelated render keeps what the user typed');
    state.text = null;
    await settle();
    assert.equal(find('.text').value, '');
    assert.equal(find('a').title, '');
  },
);

onBothPaths(
  'URL properties of a custom element',
  `<state value="javascript:alert(1)" /><div><x-rec .data="value" .src="{ a: 1 }"></x-rec></div>`,
  async ({ state, settle, find }) => {
    assert.ok(!/javascript/i.test(find('x-rec').data));
    assert.deepEqual(find('x-rec').src, { a: 1 }, 'an object is not a URL');
    state.value = 5;
    await settle();
    assert.equal(find('x-rec').data, 5, 'nor is a number');
  },
);

/**
 * Checks a page in memory.
 * @param {string} source - The source.
 * @param {object} [config] - The project configuration.
 * @returns {object[]} The diagnostics.
 */
function check(source, config = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-prop-'));
  try {
    fs.mkdirSync(path.join(directory, 'src/pages'), { recursive: true });
    fs.writeFileSync(path.join(directory, 'avenx.config.json'), JSON.stringify(config));
    return checkSource(source, { filePath: path.join(directory, 'src/pages/home.page.js'), rootDir: directory });
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test('refused bindings fail the build with a location and an alternative', () => {
  const page = (attribute, tag = 'x-a') =>
    `<state v="1" />\n<main>\n  <h1>x</h1>\n  <${tag} ${attribute}></${tag}>\n</main>`;
  for (const [attribute, expected, tag] of [
    ['.innerHTML="v"', /data-ax-html/],
    ['.inner-h-t-m-l="v"', /data-ax-html/],
    ['.outerHTML="v"', /cannot be bound/],
    ['.textContent="v"', /between the tags/],
    ['.srcdoc="v"', /srcdoc="\{\{/, 'iframe'],
    ['.onclick="v"', /@click="handler"/, 'button'],
    ['.onerror="v"', /@error="handler"/, 'img'],
    ['.__proto__="v"', /cannot be bound, [^[]*$/m],
    ['.constructor="v"', /cannot be bound/],
    ['.prototype="v"', /cannot be bound/],
    ['.text="v"', /would run its value/, 'script'],
    ['.rows.once="v"', /no modifiers/],
    ['.rows', /no expression/],
    ['.rows="a {{ v }}"', /takes one expression/],
    ['.value="v" data-ax-bind="v"', /data-ax-bind would both write/, 'input'],
    ['.checked="v" data-ax-bind="v" type="checkbox"', /data-ax-bind would both write/, 'input'],
  ]) {
    const found = check(page(attribute, tag)).filter(
      (item) => item.code === AvenxErrorCodes.COMPILER_MALFORMED_TEMPLATE,
    );
    assert.equal(found.length, 1, attribute);
    assert.match(found[0].message, expected, attribute);
    assert.equal(found[0].line, 4, attribute);
  }
  for (const attribute of ['.onSelect="v"', '.text="v"', '.label="v"']) {
    assert.deepEqual(
      check(page(attribute)).filter((item) => item.severity === 'error'),
      [],
      attribute,
    );
  }
});

test('the string renderer refuses a property that did not come through the compiler', async () => {
  const ComponentClass = compileComponent(
    '<state v="1" /><div><x-rec .data="v"></x-rec></div>',
    `PropBinding${sequence++}`,
  );
  delete ComponentClass.__axProgram;
  const host = document.createElement('div');
  const messages = await logged(async () => {
    const component = new ComponentClass({}, {});
    const render = component.render.bind(component);
    component.render = () => render().replace(/&quot;data&quot;|"data"/, (name) => name.replace('data', 'innerHTML'));
    component.mount(host);
    await component.$nextTick();
    component.unmount();
  });
  assert.ok(
    messages.some((message) => message.includes('innerHTML')),
    messages.join('\n'),
  );
});

// ---- Components --------------------------------------------------------------

test('on a component tag and a slot, `.x` is `:x`', () => {
  const template = (prefix) =>
    `<state user="{ a: 1 }" /><div><UserCard ${prefix}user="user"></UserCard><slot name="s" ${prefix}item="user"></slot></div>`;
  const [dot, colon] = ['.', ':'].map((prefix) => compileComponent(template(prefix), 'PropBindingAlias'));
  assert.equal(new dot({}, {}).render(), new colon({}, {}).render());
  assert.match(new dot({}, {}).render(), /user/);
});

// ---- AVX_W109 ----------------------------------------------------------------

/**
 * The warnings about object attributes in a template.
 * @param {string} markup - Markup using the state below.
 * @param {object} [config] - The project configuration.
 * @returns {string[]} The messages.
 */
const attributeWarnings = (markup, config) =>
  check(
    `<state rows="[1]" box="{ a: 1 }" text="'t'" n="1" later="null" />
<computed name="big" value="rows.filter((row) => row > 1)" /><computed name="count" value="rows.length" />
<main><h1>x</h1>${markup}</main>`,
    config,
  )
    .filter((item) => item.code === AvenxErrorCodes.COMPILER_OBJECT_ATTRIBUTE)
    .map((item) => item.message);

test('AVX_W109 reports an attribute that is certainly given an object', () => {
  for (const expression of [
    'rows',
    'state.rows',
    'box',
    'big',
    '[n]',
    '{ a: n }',
    '(x) => x',
    'n ? rows : [2]',
    'rows && [1]',
    'rows ?? []',
    'rows.map((row) => row + 1).slice(1)',
  ]) {
    const [message, ...more] = attributeWarnings(`<data-grid :row-data="${expression}"></data-grid>`);
    assert.ok(message, expression);
    assert.deepEqual(more, []);
    assert.ok(message.includes(`.rowData="${expression}"`), message);
  }
});

test('AVX_W109 stays silent when the type is not certain, or the value is text', () => {
  for (const markup of [
    ...[
      'text',
      'n',
      'later',
      'count',
      'rows.length',
      'rows[0]',
      'box.a',
      'rows.join()',
      'JSON.stringify(rows)',
      'props.rows',
    ]
      .concat(['later || rows', 'n ? rows : text', 'missing', 'rows.find((row) => row)', '`${rows}`', 'state[text]'])
      .map((expression) => `<data-grid :rows="${expression}"></data-grid>`),
    '<@for rows in [1]><data-grid :rows="rows"></data-grid></@for>',
    '<data-grid :class="box" :style="box" :key="box" :data-x="box" :aria-x="box"></data-grid>',
    '<data-grid .rows="rows"></data-grid>',
    '<data-grid rows="{{ rows }}"></data-grid>',
    '<div :rows="rows"></div>',
    '<Data-Grid :rows="rows"></Data-Grid>',
  ]) {
    assert.deepEqual(attributeWarnings(markup), [], markup);
  }
});

test('AVX_W109 can be configured', () => {
  const markup = '<data-grid :rows="rows"></data-grid>';
  assert.equal(attributeWarnings(markup).length, 1);
  assert.deepEqual(attributeWarnings(markup, { warnings: { AVX_W109: 'off' } }), []);
});

test('`:attr` still sets an attribute', async () => {
  const app = mount(`<state rows="[1, 2]" /><div><x-rec :rows="rows"></x-rec></div>`, true);
  assert.equal(app.find('x-rec').getAttribute('rows'), '1,2');
  assert.equal(app.find('x-rec').rows, undefined);
  app.unmount();
});

// ---- Tools --------------------------------------------------------------------

test('an undeclared name in a binding is reported where it is written', () => {
  const [found, ...more] = check('<state a="1" />\n<main><h1>x</h1>\n<x-a .rows="missing" .n="a"></x-a></main>');
  assert.equal(found.code, 'AVX_W03');
  assert.equal(found.line, 3);
  assert.deepEqual(more, []);
});

test('the location of a binding points at its expression', () => {
  const source = '<state a="1" />\n<div>\n  <x-a .rowData=" a + 1 "></x-a><x-a .b="{{ a }}"></x-a>\n</div>';
  const found = extractTemplateLocations(source, 'x.component.js').locations.filter((item) => item.type === 'dom_prop');
  assert.deepEqual(
    found.map((item) => [item.expr, item.line, source.slice(item.offset, item.offset + item.expr.length)]),
    [
      ['a + 1', 3, 'a + 1'],
      ['a', 3, 'a'],
    ],
  );
});

test('Atlas records a binding as a read of the state', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-prop-atlas-'));
  try {
    const file = path.join(directory, 'src/pages/home.page.js');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '<state rows="[1]" dead="1" />\n<main><x-a .rows="rows"></x-a></main>');
    const compiler = new AvenxCompiler({
      rootDir: directory,
      srcDir: 'src',
      distDir: 'dist',
      logging: { silent: true },
    });
    const unread = findUnreadState(compiler.analyze()).map((finding) => finding.node.id);
    assert.equal(unread.length, 1, unread.join());
    assert.match(unread[0], /dead/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a property that reflects an attribute counts for the accessibility rules', () => {
  const codes = (markup) => findAccessibilityIssues(markup).map((issue) => issue.code);
  assert.deepEqual(codes('<img .alt="text" src="/a.png">'), []);
  assert.deepEqual(codes('<button .ariaLabel="text"></button>'), []);
  assert.deepEqual(codes('<label .htmlFor="id">a</label>'), codes('<label :for="id">a</label>'));
  assert.equal(codes('<img .title="text" src="/a.png">').length, codes('<img :title="text" src="/a.png">').length);
  assert.ok(codes('<img src="/a.png">').length > 0);
});
