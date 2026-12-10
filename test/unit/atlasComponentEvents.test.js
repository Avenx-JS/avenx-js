/**
 * AVX_W82: a listener on a component tag names an event the component never
 * emits. Covers the helpers, the finding, every case where the check must stay
 * quiet, and the route through the warning machinery.
 */
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import AvenxCompiler from '../../lib/compiler.js';
import { clearAtlasCache } from '../../lib/compiler/atlas/cache.js';
import { findUnknownComponentEvents, reportAtlasDiagnostics } from '../../lib/compiler/atlas/diagnostics.js';
import { collectEmittedEvents, collectTagListeners } from '../../lib/compiler/atlas/events.js';
import { UnresolvedReason } from '../../lib/compiler/atlas/AppModel.js';
import { getDiagnostic } from '../../lib/core/diagnostics/catalogue.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';

console.log('🧪 Testing AVX_W82 (listener for an event the component never emits)...');

/**
 * Analyses an in-memory project.
 * @param {Record<string, string>} files - Relative paths to contents.
 * @returns {object} The model.
 */
function analyze(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-atlas-events-'));
  for (const [relative, contents] of Object.entries({
    'avenx.config.json': JSON.stringify({ srcDir: 'src', distDir: 'dist' }),
    ...files,
  })) {
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents);
  }
  clearAtlasCache();
  const compiler = new AvenxCompiler({ rootDir: root, srcDir: 'src', distDir: 'dist', logging: { silent: true } });
  const model = compiler.analyze();
  fs.rmSync(root, { recursive: true, force: true });
  return model;
}

const CHILD_EMITS_SAVED = `<action name="fire">
  this.$emit('saved', { ok: true });
</action>

<div><button @click="fire()">save</button></div>
`;

const events = (model) => findUnknownComponentEvents(model).map((finding) => finding.event);

try {
  // ── Helpers ───────────────────────────────────────────────────────────────
  {
    const emitted = collectEmittedEvents(`<action name="a">
  this.$emit('saved');
  this.emit("closed", {});
  this.$emit(\`opened\`);
</action>
<div @click="$emit('picked')"></div>`);
    assert.deepStrictEqual(emitted.events, ['closed', 'opened', 'picked', 'saved']);
    assert.strictEqual(emitted.dynamic, null);

    const variable = collectEmittedEvents(`<action name="a">this.$emit(eventName);</action>`);
    assert.deepStrictEqual(variable.events, []);
    assert.ok(variable.dynamic && variable.dynamic.includes('$emit(eventName'), variable.dynamic);
    assert.ok(variable.dynamicIndex > 0);

    const template = collectEmittedEvents('<action name="a">this.$emit(`row-${id}`);</action>');
    assert.ok(template.dynamic, 'a template literal with a substitution is not a literal name');

    const dispatch = collectEmittedEvents(
      `<action name="a">this.$element.dispatchEvent(new CustomEvent('x'));</action>`,
    );
    assert.strictEqual(dispatch.dynamic, 'dispatchEvent(…)');

    const lookalikes = collectEmittedEvents(`<action name="a">form.submit(); reemit('x');</action>`);
    assert.deepStrictEqual(lookalikes, { events: [], dynamic: null, dynamicIndex: -1 });

    const source = '<div><Child @saved.once="a()" title="t" @closed="b()" /></div>';
    assert.deepStrictEqual(collectTagListeners(source, 5), [
      { event: 'saved', offset: source.indexOf('@saved') },
      { event: 'closed', offset: source.indexOf('@closed') },
    ]);
  }

  // ── A matching event stays quiet; a misspelled one is reported ────────────
  {
    const model = analyze({
      'src/components/child/child.component.js': CHILD_EMITS_SAVED,
      'src/pages/home.page.js': `<action name="onSaved">  console.log('saved');  </action>
<action name="onNope">   console.log('nope');   </action>

<div>
  <Child @saved="onSaved()" />
  <Child @totallyNotAnEvent="onNope()" />
</div>
`,
    });

    const findings = findUnknownComponentEvents(model);
    assert.strictEqual(findings.length, 1, `exactly one finding, got ${JSON.stringify(events(model))}`);
    const [finding] = findings;
    assert.strictEqual(finding.event, 'totallyNotAnEvent');
    assert.strictEqual(finding.callee.name, 'Child');
    assert.strictEqual(finding.renderer.name, 'Home');
    assert.deepStrictEqual(finding.emitted, ['saved']);
    assert.strictEqual(finding.suggestion, null, 'nothing emitted is close to totallyNotAnEvent');
    assert.deepStrictEqual(finding.loc, { file: 'src/pages/home.page.js', line: 6, column: 10 });
  }

  // ── Closest emitted name is suggested; modifiers are not part of the name ─
  {
    const model = analyze({
      'src/components/child/child.component.js': CHILD_EMITS_SAVED,
      'src/pages/home.page.js': `<div><Child @savd.once="x()" @saved.once="y()" /></div>`,
    });
    const findings = findUnknownComponentEvents(model);
    assert.deepStrictEqual(
      findings.map((finding) => [finding.event, finding.suggestion]),
      [['savd', 'saved']],
    );
  }

  // ── Native DOM events are never reported ──────────────────────────────────
  {
    const model = analyze({
      'src/components/child/child.component.js': CHILD_EMITS_SAVED,
      'src/pages/home.page.js': `<div><Child @click="a()" @keydown.enter="a()" @input="a()" @focusout="a()" /></div>`,
    });
    assert.deepStrictEqual(events(model), []);
  }

  // ── An emitter whose names cannot all be read is exempt and recorded ──────
  for (const body of ['this.$emit(this.eventName);', "this.$element.dispatchEvent(new CustomEvent('x'));"]) {
    const model = analyze({
      'src/components/child/child.component.js': `<state eventName="saved" />
<action name="fire">
  this.$emit('saved');
  ${body}
</action>
<div><button @click="fire()">go</button></div>
`,
      'src/pages/home.page.js': `<div><Child @nope="x()" /></div>`,
    });
    assert.deepStrictEqual(events(model), [], `no warning when the child does: ${body}`);
    const entry = model.unresolved.find((item) => item.reason === UnresolvedReason.DYNAMIC_EMIT);
    assert.ok(entry, `a dynamic-emit unresolved entry is recorded for: ${body}`);
    assert.strictEqual(entry.owner, 'component:Child');
    assert.strictEqual(entry.loc.file, 'src/components/child/child.component.js');
    assert.strictEqual(entry.loc.line, 4);
  }

  // ── Events emitted further down bubble up to the listener ─────────────────
  {
    const model = analyze({
      'src/components/picker/picker.component.js': `<action name="pick">this.$emit('picked');</action>
<button @click="pick()">pick</button>`,
      'src/components/panel/panel.component.js': `<div><Picker /></div>`,
      'src/components/shell/shell.component.js': `<section><Panel /></section>`,
      'src/pages/home.page.js': `<div><Shell @picked="x()" @pickd="x()" /></div>`,
    });
    assert.deepStrictEqual(events(model), ['pickd'], 'a grandchild emit counts, a typo still does not');
  }

  // ── Events emitted by slotted components bubble up to the listener ────────
  {
    const model = analyze({
      'src/components/picker/picker.component.js': `<action name="pick">this.$emit('picked');</action>
<button @click="pick()">pick</button>`,
      'src/components/card/card.component.js': `<div><slot></slot></div>`,
      'src/pages/home.page.js': `<div>
  <Card @picked="x()">
    <Picker />
  </Card>
</div>`,
    });
    assert.deepStrictEqual(events(model), []);
  }

  // ── A component rendering something Atlas cannot resolve is exempt ────────
  {
    const model = analyze({
      'src/components/child/child.component.js': `<div><SomethingExternal /></div>`,
      'src/pages/home.page.js': `<div><Child @whatever="x()" /></div>`,
    });
    assert.deepStrictEqual(events(model), []);
  }

  // ── An unknown component tag is left to AVX_W46 ───────────────────────────
  {
    const model = analyze({
      'src/pages/home.page.js': `<div><Missing @nope="x()" /></div>`,
    });
    assert.deepStrictEqual(events(model), []);
  }

  // ── A component the application never registers is left to AVX_W56 ──────
  {
    const files = {
      'src/components/child/child.component.js': CHILD_EMITS_SAVED,
      'src/pages/home.page.js': `<div><Child @nope="x()" /></div>`,
      'src/main.app.js': `import { AvenxApp } from 'avenx-core/runtime';
const app = new AvenxApp({ target: '#app' });
app.initRouter({ '/': 'Home' });
app.start();
`,
    };
    assert.deepStrictEqual(events(analyze(files)), [], 'unregistered: only AVX_W56');

    files['src/main.app.js'] = `import { AvenxApp } from 'avenx-core/runtime';
import Child from './components/child/child.component.js';
const app = new AvenxApp({ target: '#app' });
app.register('Child', Child);
app.initRouter({ '/': 'Home' });
app.start();
`;
    assert.deepStrictEqual(events(analyze(files)), ['nope'], 'once registered, the listener is checked');
  }

  // ── Two tags of one component on one line keep both sets of listeners ─────
  {
    const model = analyze({
      'src/components/child/child.component.js': CHILD_EMITS_SAVED,
      'src/pages/home.page.js': `<div><Child @saved="x()" /><Child @svaed="x()" /></div>`,
    });
    assert.deepStrictEqual(events(model), ['svaed']);
  }

  // ── AVX_W82 routes through the warning machinery ──────────────────────────
  {
    const model = analyze({
      'src/components/child/child.component.js': CHILD_EMITS_SAVED,
      'src/pages/home.page.js': `<div>
  <Child @savd="x()" />
</div>`,
    });

    logger.configure({ level: 'warn', silent: false, formatter: (level, args) => args });
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(' '));
    let summary;
    try {
      summary = reportAtlasDiagnostics(model, {});
    } finally {
      console.warn = originalWarn;
    }

    assert.strictEqual(summary.unknownComponentEvents, 1);
    const message = warnings.find((item) => item.includes('AVX_W82'));
    assert.ok(message, `expected AVX_W82, got:\n${warnings.join('\n')}`);
    assert.ok(message.includes('<Home> listens for "savd" on <Child>'), message);
    assert.ok(message.includes('src/pages/home.page.js:2'), message);
    assert.ok(message.includes('Did you mean "saved"?'), message);
    assert.ok(message.includes('<Child> emits: saved.'), message);
    assert.ok(!/\{\d\}/.test(message), `no placeholder survived into: ${message}`);

    const silenced = [];
    console.warn = (...args) => silenced.push(args.join(' '));
    try {
      reportAtlasDiagnostics(model, { warnings: { AVX_W82: 'off' } });
    } finally {
      console.warn = originalWarn;
    }
    assert.ok(
      silenced.every((item) => !item.includes('AVX_W82')),
      'AVX_W82 honours the warnings setting',
    );

    assert.throws(
      () => reportAtlasDiagnostics(model, { warnings: { AVX_W82: 'error' } }),
      /AVX_W82/,
      'escalation works',
    );

    const entry = getDiagnostic('AVX_W82');
    assert.ok(entry, 'AVX_W82 is registered in the catalogue');
    assert.ok(entry.summary && entry.causes.length > 0 && entry.remedies.length > 0);
    assert.strictEqual(AvenxErrorCodes.COMPILER_COMPONENT_UNKNOWN_EVENT, 'AVX_W82');
    assert.strictEqual(getDiagnostic('W82').code, 'AVX_W82', 'the short form resolves too');
  }

  // ── Event details are useful and bounded, even for a large component ────
  {
    const declarations = (names) => `<action name="fire">
${names.map((name) => `  this.$emit('${name}');`).join('\n')}
</action>
<div>child</div>`;

    const cases = [
      {
        child: declarations(['saved', 'closed']),
        listener: 'totallyNotAnEvent',
        detail: '<Child> emits: closed, saved.',
        suggestion: false,
      },
      {
        child: '<div>child</div>',
        listener: 'totallyNotAnEvent',
        detail: '<Child> emits no events of its own.',
        suggestion: false,
      },
      {
        child: declarations(['item-e', 'item-d', 'item-c', 'item-b', 'item-a']),
        listener: 'totallyNotAnEvent',
        detail: '<Child> emits: item-a, item-b, item-c, item-d, item-e.',
        suggestion: false,
      },
      {
        child: declarations(['saved', 'item-f', 'item-e', 'item-d', 'item-c', 'item-b', 'item-a']),
        listener: 'savd',
        detail: '<Child> emits: item-a, item-b, item-c, item-d, item-e (+2 more).',
        suggestion: true,
      },
    ];

    const actual = cases.map(({ child, listener }) => {
      const model = analyze({
        'src/components/child/child.component.js': child,
        'src/pages/home.page.js': `<div><Child @${listener}="x()" /></div>`,
      });
      logger.configure({ level: 'warn', silent: false, formatter: (level, args) => args });
      const warnings = [];
      const originalWarn = console.warn;
      console.warn = (...args) => warnings.push(args.join(' '));
      try {
        assert.strictEqual(reportAtlasDiagnostics(model, {}).unknownComponentEvents, 1);
      } finally {
        console.warn = originalWarn;
      }

      const message = warnings.find((item) => item.includes('AVX_W82'));
      assert.ok(message, `expected AVX_W82, got:\n${warnings.join('\n')}`);
      assert.ok(message.includes('Silence this class with "warnings": { "AVX_W82": "off" }'), message);
      return {
        detail: message.split('\n').find((line) => line.startsWith('<Child> emits')),
        suggestion: message.includes('Did you mean "saved"?'),
      };
    });

    assert.deepStrictEqual(actual, cases.map(({ detail, suggestion }) => ({ detail, suggestion })));
  }

  console.log('✅ AVX_W82 tests passed.');
} catch (err) {
  console.error('❌ AVX_W82 test failed:', err);
  process.exit(1);
}
