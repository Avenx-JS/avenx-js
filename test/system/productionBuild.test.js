import assert from 'assert';
import { DIAGNOSTIC_CATALOGUE } from '../../lib/core/diagnostics/catalogue.js';
import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { Window } from 'happy-dom';
import AvenxCompiler from '../../lib/compiler.js';
import { PUBLIC_GLOBALS, NAMESPACE_GLOBAL, NAMESPACE_MEMBERS } from '../../lib/core/globals.js';

/**
 * Ceiling for a Hello World production bundle, in KB.
 *
 * This is a regression guard, not a target. It caught 438 KB of testing and
 * lint infrastructure once; its job is to catch the next module that gets
 * pulled into the graph by accident. Raise it only with a reason, and never to
 * accommodate development-only code.
 *
 * Raised from 230 to 430 when the concatenator was replaced by the Avenx
 * bundler, and the reason is the minifier rather than the graph. The old
 * number measured `dist/runtime.min.js`, produced by esbuild with identifier
 * mangling. Avenx now minifies its own output and deliberately does not
 * mangle: that needs a real ECMAScript parser, and a minifier that guesses
 * produces a bundle that is smaller and wrong. The uncompressed figure is
 * therefore larger and the *transferred* figure much closer, which is why
 * GZIPPED_CEILING_KB below is the number that actually matters. Tree shaking
 * moved the other way and now removes what the blob could not: the trace
 * recorder no longer ships to an application that never records, and neither
 * does the string renderer when every template compiled.
 *
 * Ratcheted from 430 when that became true. A ceiling well above the measured
 * size is a ceiling nothing can hit, and the point of one is to catch the
 * change that puts the weight back.
 *
 * Raised from 350 to 360 because 350 left 3.4 KB over a 346.6 KB bundle --
 * under 1%, which is less than a single accidental import costs and less than
 * the spread between two platforms' output. A ceiling that tight stops
 * reporting regressions and starts reporting ordinary bug fixes; see
 * GZIPPED_CEILING_KB for the failure that made the point.
 *
 * Raised from 360 to 375 for route-level code splitting (#132) and AVX_R37 (#1617):
 * the diagnostic a compiled component raises when its environment has no usable
 * DOM is production runtime code -- a message template, the two skeleton-failure
 * sentences and the plumbing that carries the reason into the fallback -- and it
 * took the bundle from 359.7 to 361.1 KB. 375 provides sufficient headroom alongside
 * router lazy loading additions.
 *
 * Raised from 375 to 385 for nested component mounting under app.mount() (#1641)
 * and DeferManager unmount teardown (#1642), which took the raw bundle to ~371 KB.
 * 385 restores adequate headroom.
 *
 * Raised from 385 to 400 for typed `data-ax-bind` write-back (#1724), AVX_R08 runtime
 * render diagnostics with template position and code frame (#1178), and DevTools
 * inspector component tree and bounded update timeline (#1181): the runtime additions
 * took the raw bundle to ~389.3 KB. 400 restores adequate headroom.
 *
 * Raised from 400 to 450 for compiled `<@suspense>` / `<@errorBoundary>` (#2200),
 * `<VirtualList>` (#2133), `<@deadlock>` (#2210), `<transition>` on `data-ax-show`,
 * and runtime collaborator splits (#2144, #2104), which took the raw bundle to ~436.0 KB.
 * 450 restores ~3% headroom without masking accidental compiler or test imports.
 *
 * Raised from 450 to 495 for compiled `<@portal>` (#2408), `<@suspense delay/min-duration>`
 * (#2409), `<transition appear>` (#2404), `prefers-reduced-motion` (#2428), `out-in` router
 * page transitions (#2435), `<@defer media(...)>` (#2438), and accessible router focus
 * management (#2449), which took the raw bundle to ~475 KB. 495 restores ~4% headroom.
 *
 * Raised from 495 to 505 for `<@portal trap-focus>` (#2584), which added the shared
 * focus-trap stack imported by `PortalBinding` and took the raw bundle to ~496.7 KB.
 *
 * Raised from 505 to 525 for custom and asynchronous validation rules (#2586), which
 * add ~9.2 KB raw and took the raw bundle to ~510.8 KB. 525 restores ~2.8% headroom.
 *
 * Raised from 525 to 535 for `$validation` interaction state (`touched`, `dirty`,
 * `submitted`, and `$resetValidation()`, #2659), which took the raw bundle to ~527.8 KB.
 *
 * Raised from 535 to 550 for nested route layouts (#2661), which landed together with
 * #2659 and took the raw bundle to ~532.5 KB. 550 restores ~3% headroom.
 * @type {number}
 */
const PRODUCTION_SIZE_CEILING_KB = 550;

/**
 * Ceiling for the same bundle over the wire, in KB.
 *
 * Comments and indentation are what gzip compresses best, so this is where the
 * gap between a conservative minifier and a mangling one nearly closes -- and
 * it is what a browser actually downloads. A regression here is a real one.
 *
 * Ratcheted from 100 alongside the raw ceiling.
 *
 * Raised from 80 to 84 after it failed on a commit that changed no runtime
 * code at all. Two runtime fixes -- component error capture and SFC
 * transition hooks -- had taken the bundle from 79.73 to 79.86 KB, some 130
 * bytes between them, and the next push tripped the ceiling: 79.9 KB measured
 * on macOS against 80.0 KB on the Linux runner, the same bundle either side.
 * zlib does not promise byte-identical output across versions, so a ceiling
 * inside that margin fails by platform rather than by regression. 84 KB keeps
 * about 5% headroom -- comfortably inside the kilobytes an accidental import
 * costs, which is what this guard is for, and no longer inside the noise.
 *
 * Raised from 84 to 86 for route-level code splitting (#132) and AVX_R37 (#1617),
 * the same change as the raw ceiling above: it took the gzipped bundle from
 * 83.3 to 83.8 KB, and router lazy loading additions brought transferred size to ~84.5 KB.
 * 86 restores headroom comfortably inside the kilobytes an accidental import costs.
 *
 * Raised from 86 to 88 for nested component mounting under app.mount() (#1641)
 * and DeferManager unmount teardown (#1642): the runtime additions took the
 * gzipped bundle to ~86.1 KB, tripping the ceiling. 88 restores headroom
 * comfortably inside the kilobytes an accidental import costs.
 *
 * Raised from 88 to 90 for typed `data-ax-bind` write-back (#1724): number and
 * range inputs write a number, a multiple select writes an array, and both
 * renderers apply a multiple select's value per option. The runtime additions
 * took the gzipped bundle from 87.7 to ~88.0 KB, tripping the ceiling. 90
 * restores headroom comfortably inside the kilobytes an accidental import costs.
 *
 * Raised from 90 to 93 for AVX_R08 runtime render diagnostics with code frames (#1178)
 * and DevTools inspector component tree and bounded update timeline (#1181): the additions
 * brought the gzipped bundle to ~90.4 KB. 93 restores headroom comfortably inside
 * the kilobytes an accidental import costs.
 *
 * Raised from 93 to 105 alongside the raw ceiling for compiled `<@suspense>`,
 * `<@errorBoundary>`, `<VirtualList>`, `<@deadlock>`, `<transition>` on `data-ax-show`,
 * and runtime collaborator splits, which brought the gzipped bundle to ~100.3 KB.
 * 105 restores ~4.5% headroom.
 *
 * Raised from 105 to 115 alongside the raw ceiling for `<@portal>` (#2408),
 * `<@suspense delay/min-duration>` (#2409), `<transition appear>` (#2404),
 * `prefers-reduced-motion` (#2428), `out-in` router transitions (#2435),
 * `<@defer media(...)>` (#2438), and router focus management (#2449), which brought
 * the gzipped bundle to ~109 KB. 115 restores ~5% headroom.
 *
 * Raised from 115 to 122 for `<@portal trap-focus>` (#2584) and custom/asynchronous
 * validation rules (#2586), which brought the gzipped bundle to ~117.1 KB.
 * 122 restores ~4% headroom across zlib versions.
 *
 * Raised from 122 to 127 for `$validation` interaction state (#2659) and nested route
 * layouts (#2661), which together brought the gzipped bundle to ~123.1 KB.
 * 127 restores ~3% headroom across zlib versions.
 * @type {number}
 */
const GZIPPED_CEILING_KB = 127;

/**
 * Source that must never appear in a production bundle.
 *
 * Each marker is an export name or a string literal, both of which survive
 * minification — internal class and variable names do not, so matching those
 * would make this test pass for the wrong reason.
 * @type {Array<{label: string, marker: string}>}
 */
const FORBIDDEN = [
  { label: 'test mock: mountTestComponent', marker: 'mountTestComponent' },
  { label: 'test mock: flushPromises', marker: 'flushPromises' },
  { label: 'test mock: createMockBridge', marker: 'createMockBridge' },
  { label: 'ESLint tooling: extractLintableTemplate', marker: 'extractLintableTemplate' },
  { label: 'ESLint tooling: findInvalidComponentTags', marker: 'findInvalidComponentTags' },
  { label: 'build tooling: findRegisteredComponents', marker: 'findRegisteredComponents' },
  { label: 'Node fs shim', marker: 'readdirSync' },
  { label: 'Node fs shim', marker: 'existsSync' },
  { label: 'Node path shim', marker: 'isAbsolute' },
];

/**
 * Writes a minimal Hello World project into a temporary directory.
 * @returns {string} The project root.
 */
function makeHelloWorld() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-prod-'));
  const write = (relative, contents) => {
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents);
  };

  write(
    'src/components/hello/hello.component.js',
    `<state message="Hello World" count="0" untrusted="&lt;script&gt;alert(1)&lt;/script&gt;" />

<action name="increment"> count++; </action>

<action name="tallyUp">
  let running = 0;
  for (const step of [1, 2, 3]) { running += step; }
  count = running;
</action>

<div>
  <h1>{{ message }}</h1>
  <p class="count">Count: {{ count }}</p>
  <p class="untrusted">{{ untrusted }}</p>
  <button @click="increment()">+</button>
</div>`,
  );
  write(
    'src/main.app.js',
    `import { AvenxApp } from 'avenx-core/runtime';
import Hello from './components/hello/hello.component.js';

const app = new AvenxApp({ target: '#app' });
app.register('Hello', Hello);
app.mount('Hello');`,
  );
  write('avenx.config.json', '{}');
  return root;
}

/**
 * Builds a project and returns the bundle.
 * @param {string} root - Project root.
 * @param {'production'|'development'} mode - Build mode.
 * @returns {string} The bundle source.
 */
function buildBundle(root, mode) {
  const original = { log: console.log, info: console.info, warn: console.warn };
  console.log = () => {};
  console.info = () => {};
  console.warn = () => {};
  try {
    new AvenxCompiler({ rootDir: root, srcDir: 'src', distDir: 'dist', mode }).build();
  } finally {
    Object.assign(console, original);
  }
  return fs.readFileSync(path.join(root, 'dist', 'bundle.js'), 'utf-8');
}

/**
 * A Hello World project builds and produces a bundle.
 * @param {string} bundle - The production bundle.
 */
function testBuildsSuccessfully(bundle) {
  console.log('🧪 Testing a Hello World production build...');

  assert.ok(bundle.length > 0, 'the build produces a bundle');
  assert.ok(bundle.includes('AvenxComponent'), 'the runtime is included');
  assert.ok(bundle.includes('Hello World'), 'the application template is included');

  console.log('  ✅ Hello World builds in production mode.');
}

/**
 * Development infrastructure never reaches production output.
 * @param {string} bundle - The production bundle.
 */
function testNoDevelopmentCode(bundle) {
  console.log('🧪 Testing that development code is excluded...');

  const found = FORBIDDEN.filter((entry) => bundle.includes(entry.marker));
  assert.deepStrictEqual(
    found.map((entry) => entry.label),
    [],
    'production bundles must not carry testing, lint or Node-shim code',
  );

  console.log(`  ✅ None of the ${FORBIDDEN.length} development markers are present.`);
}

/**
 * An action body reaches production as a compiled function and not as text.
 *
 * The body used to travel as source and run through `new Function("with(this)
 * { … }")`, which is what made `'unsafe-eval'` a requirement. It is compiled
 * now, and reached by name, so the text has no job left in a production bundle:
 * nothing there can start a recording, which is the only thing that read it.
 * A development build still carries it, because `avenx trace view` prints it.
 * @param {string} production - The production bundle.
 * @param {string} development - The development bundle.
 */
function testActionBodiesAreCompiled(production, development) {
  console.log('🧪 Testing action bodies ship compiled, not as source...');

  // The marker has to be a fragment the generator *rewrites*, so that finding
  // it can only mean the body is present as written. Most of a compiled body is
  // copied through verbatim -- that is the point of the design -- so a line
  // containing no free identifiers would match both forms and prove nothing.
  // `count` is state, so this line survives only as source.
  const asWritten = 'count = running;';

  assert.ok(!production.includes(asWritten), 'the production bundle still carries an action body as source text');
  assert.ok(development.includes(asWritten), 'the development bundle dropped the body text that Trace reports');

  // The compiled form is there, reached by name rather than by source.
  assert.ok(/__axActions\s*=\s*\{/.test(production), 'the production bundle has no compiled action table');
  assert.ok(/"tallyUp":\s*\(\$s\)\s*=>/.test(production), 'the statement-bodied action was not compiled to a function');

  console.log('  ✅ Bodies compile to functions; the text stays in development.');
}

/**
 * A production bundle contains no way to evaluate source at run time.
 *
 * This is the property the whole compile-the-expressions exercise exists to
 * establish, so it is asserted on the emitted bundle rather than argued for in
 * a comment. Every expression, handler and action body is a closure the engine
 * compiled when it compiled the bundle; the parser, the tree-walking evaluator
 * and the source-text sandbox that used to back them are unreachable from a
 * production entry, so the bundler drops them.
 *
 * A development build still has them, and must: an expression the generator
 * could not compile is reported as AVX_W48 and interpreted, so a template being
 * edited keeps rendering.
 * @param {string} production - The production bundle.
 * @param {string} development - The development bundle.
 */
function testProductionNeedsNoUnsafeEval(production, development) {
  console.log('🧪 Testing production carries no expression interpreter...');

  assert.ok(
    !/\bnew\s+Function\s*\(/.test(production),
    'the production bundle can still construct a function from a string',
  );
  assert.ok(!/\bwith\s*\(/.test(production), 'the production bundle still contains a with-statement');

  for (const marker of ['AvenxSandbox', 'ExpressionParseError', 'parseExpressionProgram', 'function evalNode']) {
    assert.ok(!production.includes(marker), `the production bundle still carries the interpreter (found ${marker})`);
  }

  // The development build keeps all of it, which is what makes the difference a
  // matter of reachability rather than of a runtime flag.
  assert.ok(development.includes('AvenxSandbox'), 'the development build lost the interpreter');
  assert.ok(
    /\bnew\s+Function\s*\(/.test(development),
    'the development build lost the statement fallback it is meant to keep',
  );

  console.log('  ✅ No eval, no new Function, no parser; development keeps them.');
}

/**
 * Production output is minified, and materially smaller than development.
 * @param {string} bundle - The production bundle.
 * @param {string} devBundle - The development bundle.
 */
function testMinified(bundle, devBundle) {
  console.log('🧪 Testing that production output is minified...');

  // Measured by what the minifier removes, rather than by characters per line.
  // Avenx's minifier is deliberately conservative: it strips comments and
  // margins and does not rename identifiers or join statements, because those
  // need a real ECMAScript parser to do safely. It buys one property with the
  // bytes it leaves behind, and that property is asserted here too.
  assert.ok(!/\/\*\*/.test(bundle), 'JSDoc blocks are gone from production output');
  assert.ok(!/^\s+\/\//m.test(bundle), 'indented line comments are gone');

  const lines = bundle.split('\n');
  const indented = lines.filter((line) => /^[ \t]+\S/.test(line)).length;
  assert.ok(
    indented / lines.length < 0.1,
    `indentation is gone from all but the multi-line template literals that carry it as data (${indented}/${lines.length})`,
  );

  assert.ok(devBundle.includes('/**'), 'the development build keeps its comments');
  assert.ok(
    bundle.length < devBundle.length * 0.75,
    `production should be well under the development build (${bundle.length} vs ${devBundle.length})`,
  );

  console.log('  ✅ Production is minified; development stays readable.');
}

/**
 * The bundle stays within the size ceiling.
 * @param {string} bundle - The production bundle.
 */
function testSizeCeiling(bundle) {
  console.log('🧪 Testing the bundle size ceiling...');

  const kb = Buffer.byteLength(bundle, 'utf8') / 1024;
  assert.ok(
    kb < PRODUCTION_SIZE_CEILING_KB,
    `Hello World production bundle is ${kb.toFixed(1)} KB, over the ${PRODUCTION_SIZE_CEILING_KB} KB ceiling. ` +
      'Something large joined the module graph — check what the application imports, and what lib/core/index.js re-exports.',
  );

  const gzipKb = zlib.gzipSync(Buffer.from(bundle, 'utf8')).length / 1024;
  assert.ok(
    gzipKb < GZIPPED_CEILING_KB,
    `Hello World transfers ${gzipKb.toFixed(1)} KB gzipped, over the ${GZIPPED_CEILING_KB} KB ceiling.`,
  );

  console.log(
    `  ✅ ${kb.toFixed(1)} KB raw / ${gzipKb.toFixed(1)} KB gzipped, under the ` +
      `${PRODUCTION_SIZE_CEILING_KB} / ${GZIPPED_CEILING_KB} KB ceilings.`,
  );
}

/**
 * A build where every template compiled does not carry the string renderer.
 *
 * This is the property the whole conditional-linking arrangement exists for,
 * and it is asserted on an emitted bundle rather than by reasoning about
 * imports -- reachability is exactly the thing that was wrong before, when the
 * four classes were behind lazy getters and still in every bundle because
 * AvenxComponent named them at the top of the file.
 * @param {string} bundle - The production bundle source.
 */
function testStringRendererIsAbsent(bundle) {
  console.log('🧪 Testing a fully compiled build leaves the string renderer out...');

  for (const marker of ['class DomPatcher', 'class ListManager', 'class DeferManager', 'class TemplateRenderer']) {
    assert.ok(
      !bundle.includes(marker),
      `${marker} is in a bundle whose every template compiled; something still reaches it`,
    );
  }

  // The seam itself is tiny and may well be present; what must not be present
  // is anything it would have pulled in.
  console.log('  ✅ the patcher, the list manager, the defer manager and the template renderer are all gone.');
}

/**
 * A built-in nobody referenced is not in the bundle either.
 * @param {string} bundle - The production bundle source.
 */
function testUnusedBuiltinIsAbsent(bundle) {
  console.log('🧪 Testing an unreferenced built-in component is not linked...');

  assert.ok(!bundle.includes('class VirtualList'), 'VirtualList is in a bundle whose templates never mention it');
  console.log('  ✅ <VirtualList> is linked by use, not by default.');
}

/**
 * No op in any emitted program carries expression source text.
 *
 * The addressing invariant. A program that carried source would mean the
 * compiler and the runtime were agreeing by string identity again, which is
 * unverifiable, and it would mean every expression shipped twice.
 * @param {string} bundle - The production bundle source.
 */
function testProgramsAddressExpressionsByIndex(bundle) {
  console.log('🧪 Testing render programs address expressions by index...');

  const programs = [...bundle.matchAll(/__axProgram = (\{.*?\});\n/g)].map((match) => JSON.parse(match[1]));
  assert.ok(programs.length > 0, 'the fixture must produce at least one program, or this checks nothing');

  /**
   * @param {object[]} ops - Ops to check.
   * @param {string} where - A label for the failure message.
   */
  const check = (ops, where) => {
    for (const op of ops) {
      if (op.x !== undefined && op.x !== null) {
        assert.strictEqual(typeof op.x, 'number', `${where}: op ${op.k} carries expression source`);
      }
      for (const part of op.p || []) {
        if (typeof part !== 'string') {
          assert.strictEqual(typeof part.x, 'number', `${where}: an attribute part carries expression source`);
        }
      }
      for (const arm of op.arms || []) {
        assert.ok(arm.x === null || typeof arm.x === 'number', `${where}: an arm carries expression source`);
      }
    }
  };

  for (const program of programs) {
    assert.strictEqual(program.v, 2, 'programs are emitted at the current format version');
    check(program.ops, 'root');
    for (const [index, block] of (program.blocks || []).entries()) {
      check(block.ops, `block ${index}`);
    }
  }

  console.log(`  ✅ ${programs.length} program(s), every expression addressed by index.`);
}

/**
 * The production bundle runs in a browser-like environment: it mounts the
 * application, and installs the documented global surface and only that.
 * @param {string} bundle - The production bundle.
 * @returns {object} The window the bundle ran in.
 */
function testExecutesInBrowser(bundle) {
  console.log('🧪 Testing that the production bundle runs in a browser...');

  const window = new Window({ url: 'http://localhost' });
  window.document.body.innerHTML = '<div id="app"></div>';

  // Snapshot after the mount point exists: the DOM publishes a named global
  // for every element id, so an id in the fixture would look like a leak.

  const before = new Set(Object.keys(window));
  window.eval(bundle);

  const heading = window.document.querySelector('h1');
  assert.ok(heading, 'the application mounted and rendered');
  assert.strictEqual(heading.textContent.trim(), 'Hello World', 'the component rendered its state');

  const namespace = window[NAMESPACE_GLOBAL];
  assert.ok(namespace, `the bundle publishes window.${NAMESPACE_GLOBAL}`);
  assert.strictEqual(typeof namespace.AvenxComponent, 'function', 'the namespace carries the runtime');

  for (const name of PUBLIC_GLOBALS) {
    assert.ok(window[name] !== undefined, `${name} is published as a bare global`);
    assert.strictEqual(window[name], namespace[name], `${name} is the same object as on the namespace`);
  }

  for (const name of NAMESPACE_MEMBERS) {
    assert.ok(namespace[name] !== undefined, `${name} is published on window.${NAMESPACE_GLOBAL}`);
  }
  assert.strictEqual(
    typeof namespace.styleMountManager.setCspNonce,
    'function',
    'window.Avenx.styleMountManager.setCspNonce is callable',
  );

  // Only the namespace and the declared globals may be added. Anything else is
  // the 67-name dump creeping back.
  const added = Object.keys(window).filter((key) => !before.has(key));
  const expected = [NAMESPACE_GLOBAL, ...PUBLIC_GLOBALS].sort();
  assert.deepStrictEqual(
    added.sort(),
    expected,
    'the runtime installs the namespace and the declared globals, and nothing else',
  );

  console.log(`  ✅ Mounts in a DOM and installs exactly ${expected.length} globals.`);
  return window;
}

/**
 * The runtime still works after minification.
 * @param {object} window - The window the bundle was evaluated in.
 */
function testRuntimeStillWorks(window) {
  console.log('🧪 Testing runtime behaviour in the minified bundle...');

  const { bridge } = window;

  const counter = bridge({
    state: { count: 0 },
    get doubled() {
      return this.count * 2;
    },
    increment() {
      this.count += 1;
      this.emit('changed', this.count);
    },
  });

  assert.strictEqual(counter.count, 0, 'bridge state reads');
  assert.strictEqual(counter.doubled, 0, 'bridge getters evaluate');

  let seen = null;
  counter.on('changed', (value) => {
    seen = value;
  });
  counter.increment();

  assert.strictEqual(counter.count, 1, 'actions mutate state');
  assert.strictEqual(counter.doubled, 2, 'getters recompute');
  assert.strictEqual(seen, 1, 'events reach subscribers');

  assert.throws(() => {
    counter.count = 99;
  }, 'state stays read-only for consumers');

  // Escaping is security-relevant, so confirm it survived minification. Checked
  // through what the application rendered rather than by calling HtmlEscaper on
  // the namespace: the namespace now carries the documented globals and nothing
  // else, and rendered output is the stronger assertion anyway.
  const untrusted = window.document.querySelector('.untrusted');
  assert.ok(untrusted, 'the component rendered the untrusted value');
  assert.ok(untrusted.textContent.includes('script'), 'the value reaches the DOM as text');
  assert.strictEqual(
    untrusted.querySelector('script'),
    null,
    'and never as markup: HTML escaping still works after minification',
  );
  assert.strictEqual(untrusted.children.length, 0, 'the interpolation produced no elements at all');

  console.log('  ✅ Reactivity, events, read-only state and escaping all work.');
}

/**
 * A development build keeps the readable runtime.
 * @param {string} devBundle - The development bundle.
 */
function testDevelopmentBuild(devBundle) {
  console.log('🧪 Testing the development build...');

  assert.ok(devBundle.includes('AvenxComponent'), 'the development build includes the runtime');
  assert.ok(
    !FORBIDDEN.some((entry) => devBundle.includes(entry.marker)),
    'development builds exclude testing and lint code too — the split is in the graph, not the mode',
  );

  console.log('  ✅ Development output is readable and equally free of dev tooling.');
}

/**
 * Calling `Avenx.styleMountManager.setCspNonce(nonce)` before mounting in a
 * built bundle attaches the `nonce` attribute to mounted `<style>` elements.
 */
function testStyleMountManagerCspNonce() {
  console.log('🧪 Testing Avenx.styleMountManager.setCspNonce in a built bundle...');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-csp-nonce-'));
  try {
    const write = (relative, contents) => {
      const full = path.join(root, relative);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, contents);
    };

    write(
      'src/Styled.js',
      `import { AvenxComponent } from 'avenx-core/runtime';

export default class Styled extends AvenxComponent {
  static styles = '.styled-box { color: red; }';
  template() {
    return '<div class="styled-box">Styled</div>';
  }
}`,
    );
    write(
      'src/main.app.js',
      `import { AvenxApp } from 'avenx-core/runtime';
import Styled from './Styled.js';

Avenx.styleMountManager.setCspNonce('test-nonce-2055');
const app = new AvenxApp({ target: '#app' });
app.register('Styled', Styled);
app.mount('Styled');`,
    );
    write('avenx.config.json', '{}');

    const bundle = buildBundle(root, 'production');
    const window = new Window({ url: 'http://localhost' });
    window.document.body.innerHTML = '<div id="app"></div>';
    window.eval(bundle);

    const styleEl = window.document.head.querySelector('style[data-avenx-style]');
    assert.ok(styleEl, 'a component <style> element was mounted in document.head');
    assert.strictEqual(
      styleEl.getAttribute('nonce'),
      'test-nonce-2055',
      'the mounted <style> element carries the configured CSP nonce',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  console.log('  ✅ Avenx.styleMountManager.setCspNonce applies nonce to mounted <style> elements.');
}

/**
 * Runs the suite.
 */
function run() {
  const root = makeHelloWorld();

  try {
    const bundle = buildBundle(root, 'production');
    const devBundle = buildBundle(root, 'development');

    testBuildsSuccessfully(bundle);
    // Runtime messages can mention related compiler codes in prose.
    const bundledCodes = new Set(Array.from(bundle.matchAll(/["'](AVX_[A-Z]\d+)["']/g), (match) => match[1]));
    for (const [code, diagnostic] of Object.entries(DIAGNOSTIC_CATALOGUE)) {
      const shared = diagnostic.runtime || ['runtime', 'routing', 'environment'].includes(diagnostic.category);
      assert.strictEqual(bundledCodes.has(code), shared, code);
    }
    testNoDevelopmentCode(bundle);
    testActionBodiesAreCompiled(bundle, devBundle);
    testProductionNeedsNoUnsafeEval(bundle, devBundle);
    testMinified(bundle, devBundle);
    testSizeCeiling(bundle);
    testStringRendererIsAbsent(bundle);
    testUnusedBuiltinIsAbsent(bundle);
    testProgramsAddressExpressionsByIndex(bundle);
    const window = testExecutesInBrowser(bundle);
    testRuntimeStillWorks(window);
    testDevelopmentBuild(devBundle);
    testStyleMountManagerCspNonce();

    console.log('\n✅ All production build tests passed!');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

try {
  run();
} catch (error) {
  console.error('❌ Production build tests failed:', error);
  process.exit(1);
}
