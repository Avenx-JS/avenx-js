/**
 * @file vite.test.js
 * @description Unit tests for the @avenx/vite plugin. The plugin object is
 * called directly, so no Vite install or dev server is needed.
 */

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { Window } from 'happy-dom';
import AvenxCompiler from '../../../lib/compiler.js';
import { avenxPlugin } from '../src/index.js';
import { isComponentFile, isPageFile } from '../src/utils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const exampleDir = path.resolve(__dirname, '../example');

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-vite-test-'));
let dirCounter = 0;

const COMPONENT = `<state count="0" />

<div>
  <@css card />
  <p @css label>Count: {{ count }}</p>
  <button @click="count++">Add</button>
</div>
`;

const COMPONENT_CSS = `<@css>
  card { padding: 1rem; }
  label { color: red; }
</@css>
`;

const PAGE = `<state title="Home" />

<div>
  <h1>{{ title }}</h1>
</div>
`;

/**
 * Writes fixture files into a fresh directory. The plugin compiles from disk,
 * so every fixture has to exist as a real file.
 * @param {Record<string, string>} files - File name to contents.
 * @returns {string} The directory the files were written to.
 */
function writeFixture(files) {
  dirCounter += 1;
  const dir = path.join(workDir, String(dirCounter));
  fs.mkdirSync(dir);
  for (const [name, contents] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), contents);
  }
  return dir;
}

/**
 * Reads the render program the compiler embedded in a module.
 * @param {string} code - Compiled module source.
 * @returns {object|null} The parsed `__axProgram`, or null when absent.
 */
function readProgram(code) {
  const match = code.match(/\.__axProgram = (\{.*\});\n/);
  return match ? JSON.parse(match[1]) : null;
}

/**
 * A component compiles to a module carrying the render program tables.
 * @returns {Promise<void>}
 */
async function testComponentTransform() {
  console.log('  1. Testing component transform...');
  const dir = writeFixture({
    'Counter.component.js': COMPONENT,
    'Counter.component.css': COMPONENT_CSS,
  });
  const id = path.join(dir, 'Counter.component.js');

  const result = avenxPlugin().transform(COMPONENT, id);

  assert.ok(result, 'a .component.js file should be transformed');
  assert.match(result.code, /\.__axProgram = \{/, 'output carries __axProgram');
  assert.match(result.code, /\.__axProgramExprs = /, 'output carries __axProgramExprs');
  assert.match(result.code, /export default Counter;/, 'output default-exports the component class');
  assert.match(result.code, /AvenxComponent/, 'output imports AvenxComponent');
  assert.ok(result.map, 'a source map is returned');
  console.log('  ✅ Component transform passed!');
}

/**
 * A page goes through wrapPage and imports AvenxPage instead.
 * @returns {Promise<void>}
 */
async function testPageTransform() {
  console.log('  2. Testing page transform...');
  const dir = writeFixture({ 'Home.page.js': PAGE });
  const id = path.join(dir, 'Home.page.js');

  const result = avenxPlugin().transform(PAGE, id);

  assert.ok(result, 'a .page.js file should be transformed');
  assert.match(result.code, /AvenxPage/, 'pages import AvenxPage');
  assert.doesNotMatch(result.code, /AvenxComponent/, 'pages do not import AvenxComponent');
  assert.match(result.code, /export default Home;/, 'output default-exports the page class');
  assert.match(result.code, /\.__axProgram = \{/, 'output carries __axProgram');
  console.log('  ✅ Page transform passed!');
}

/**
 * A co-located stylesheet is imported, and loads as scoped CSS.
 * @returns {Promise<void>}
 */
async function testCssExtraction() {
  console.log('  3. Testing CSS extraction...');
  const dir = writeFixture({
    'Counter.component.js': COMPONENT,
    'Counter.component.css': COMPONENT_CSS,
  });
  const id = path.join(dir, 'Counter.component.js');
  const cssId = path.join(dir, 'Counter.component.css');
  const plugin = avenxPlugin();

  const { code } = plugin.transform(COMPONENT, id);
  assert.ok(
    code.includes(`import ${JSON.stringify(cssId)};`),
    'the co-located stylesheet becomes a side-effect import',
  );
  assert.doesNotMatch(code, /<@css>/, 'no @css block is left in the module');

  const css = plugin.load(cssId);
  assert.equal(typeof css, 'string', 'the stylesheet loads as CSS');
  assert.doesNotMatch(css, /<\/?@css>/, 'block markers are stripped');
  assert.doesNotMatch(css, /(^|\s)card\s*\{/m, 'block names are rewritten into scoped classes');
  assert.match(css, /padding: 1rem/, 'declarations are kept');
  console.log('  ✅ CSS extraction passed!');
}

/**
 * Files the plugin does not own are not transformed or loaded.
 * @returns {Promise<void>}
 */
async function testPassThrough() {
  console.log('  4. Testing pass-through for files the plugin does not own...');
  const plugin = avenxPlugin();

  for (const id of [
    '/src/main.js',
    '/src/style.css',
    '/index.html',
    '/src/util.ts',
    '/about.html',
    '/partials/footer.html',
    '/about.html?html-proxy&index=0.js',
    '/legacy.avx',
  ]) {
    assert.equal(plugin.transform('export const x = 1;\n', id), null, `${id} is left alone`);
  }
  for (const id of ['/about.html', '/partials/footer.html', '/about.html?html-proxy&index=0.js', '/legacy.avx']) {
    assert.equal(isComponentFile(id), false, `${id} is not a component`);
  }
  for (const id of ['Hello.component.js', 'Hello.component.html', 'Hello.component.avx']) {
    assert.equal(isComponentFile(id), true, `${id} is a component`);
  }
  assert.equal(isPageFile('Home.page.html'), true, 'page detection is unchanged');
  assert.equal(plugin.load('/src/main.js'), null, 'plain modules are not loaded by the plugin');
  console.log('  ✅ Pass-through passed!');
}

/**
 * A template error keeps the file and position for the dev server overlay.
 * @returns {Promise<void>}
 */
async function testCompileErrorNamesTheFile() {
  console.log('  5. Testing compile errors...');
  const source = '<state count="0" />\n\n<div>\n  <p>{{ count + }}</p>\n</div>\n';
  const dir = writeFixture({ 'Broken.component.js': source });
  const id = path.join(dir, 'Broken.component.js');

  assert.throws(
    () => avenxPlugin().transform(source, id),
    (err) =>
      err instanceof Error &&
      err.code === 'AVX_R32' &&
      err.filename.endsWith('Broken.component.js') &&
      err.line === 4 &&
      typeof err.column === 'number' &&
      err.message.includes('{{ count + }}'),
    'a template error carries the file, line, column and a code frame',
  );
  console.log('  ✅ Compile errors passed!');
}

/**
 * The plugin and lib/compiler.js emit the same program for one fixture.
 * @returns {Promise<void>}
 */
async function testParityWithCliCompiler() {
  console.log('  6. Testing parity with lib/compiler.js...');
  const dir = writeFixture({
    'Counter.component.js': COMPONENT,
    'Counter.component.css': COMPONENT_CSS,
  });
  const id = path.join(dir, 'Counter.component.js');

  const viaPlugin = readProgram(avenxPlugin().transform(COMPONENT, id).code);
  const viaCli = readProgram(new AvenxCompiler({ rootDir: dir, dev: true }).compileComponent(id));

  assert.ok(viaPlugin, 'the plugin output has a program');
  assert.deepStrictEqual(viaPlugin, viaCli, 'the plugin and the CLI compiler emit the same development program');

  const viaPluginProd = readProgram(avenxPlugin({ mode: 'production' }).transform(COMPONENT, id).code);
  const viaCliProd = readProgram(new AvenxCompiler({ rootDir: dir }).compileComponent(id));

  assert.ok(viaPluginProd, 'the production plugin output has a program');
  assert.deepStrictEqual(viaPluginProd, viaCliProd, 'the plugin and the CLI compiler emit the same production program');
  console.log('  ✅ Parity with lib/compiler.js passed!');
}

/**
 * With debug off the plugin writes nothing to the terminal: no version banner
 * and no hot-update line. Hot updates still reload the client.
 * @returns {Promise<void>}
 */
async function testSilentWhenDebugOff() {
  console.log('  7. Testing silence with debug off...');
  const printed = [];
  const originalLog = console.log;
  console.log = (...args) => {
    printed.push(args);
  };
  try {
    const plugin = avenxPlugin({ debug: false });
    plugin.configResolved({ mode: 'development' });

    const sent = [];
    const result = plugin.handleHotUpdate({
      file: path.join(workDir, 'Counter.component.js'),
      server: { ws: { send: (message) => sent.push(message) } },
    });

    assert.deepStrictEqual(result, [], 'hot updates still return an empty module list');
    assert.deepStrictEqual(sent, [{ type: 'full-reload' }], 'hot updates still send a full reload');
  } finally {
    console.log = originalLog;
  }
  assert.deepStrictEqual(printed, [], 'debug off prints nothing from the plugin');
  console.log('  ✅ Silence with debug off passed!');
}

/**
 * Builds and runs plugins/avenx-vite/example end-to-end with Vite and happy-dom.
 * @returns {Promise<void>}
 */
async function testExampleBuildAndRuntime() {
  console.log('  8. Testing example build, scoped CSS, and runtime interactivity...');

  // Vite 8 requires Node ^20.19.0 || >=22.12.0 (Rolldown imports node:util styleText).
  const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
  const supportsVite8 =
    (nodeMajor === 20 && nodeMinor >= 19) || (nodeMajor === 22 && nodeMinor >= 12) || nodeMajor >= 23;
  if (!supportsVite8) {
    console.log(`  ⏭️  Skipping Vite build test: Vite 8 does not support Node ${process.versions.node}`);
    return;
  }
  const { build } = await import('vite');

  // AC #5: Source hygiene (no stray src/Hello.component.css, no manual CSS import in main.js)
  assert.equal(
    fs.existsSync(path.join(exampleDir, 'src', 'Hello.component.css')),
    false,
    'broken src/Hello.component.css should not exist',
  );
  const mainSource = fs.readFileSync(path.join(exampleDir, 'src', 'main.js'), 'utf8');
  assert.doesNotMatch(mainSource, /\.css['"]/, 'src/main.js should not import CSS files manually');

  // AC #6: Example README exists and documents the app and commands
  const readmePath = path.join(exampleDir, 'README.md');
  assert.equal(fs.existsSync(readmePath), true, 'example/README.md should exist');
  const readme = fs.readFileSync(readmePath, 'utf8');
  assert.match(readme, /AvenxApp/, 'README should describe the AvenxApp setup');
  assert.match(readme, /\b(dev|build)\b/, 'README should document how to run the example');

  // AC #1: Real vite build with zero AVX_* diagnostics into a temporary outDir
  const outDir = path.join(workDir, 'example-dist');
  const capturedLogs = [];
  const origWarn = console.warn;
  const origError = console.error;
  console.warn = (...args) => capturedLogs.push(args.join(' '));
  console.error = (...args) => capturedLogs.push(args.join(' '));
  try {
    await build({
      configFile: path.join(exampleDir, 'vite.config.js'),
      root: exampleDir,
      logLevel: 'warn',
      customLogger: {
        info: (msg) => capturedLogs.push(msg),
        warn: (msg) => capturedLogs.push(msg),
        warnOnce: (msg) => capturedLogs.push(msg),
        error: (msg) => capturedLogs.push(msg),
        clearScreen: () => {},
        hasErrorLogged: () => false,
        hasWarned: false,
      },
      build: {
        outDir,
        emptyOutDir: true,
      },
    });
  } finally {
    console.warn = origWarn;
    console.error = origError;
  }

  const diagnostics = capturedLogs.join('\n').match(/AVX_[WCER]\d+/g) || [];
  assert.deepStrictEqual(diagnostics, [], `expected zero AVX_* diagnostics, got: ${diagnostics.join(', ')}`);

  // AC #2 & #4: Inspect emitted JS and CSS bundles
  const assetsDir = path.join(outDir, 'assets');
  const assets = fs.readdirSync(assetsDir);
  const jsFile = assets.find((file) => file.endsWith('.js'));
  const cssFile = assets.find((file) => file.endsWith('.css'));
  assert.ok(jsFile, 'Vite build should emit a JS asset');
  assert.ok(cssFile, 'Vite build should emit a CSS asset');

  const jsCode = fs.readFileSync(path.join(assetsDir, jsFile), 'utf8');
  const cssCode = fs.readFileSync(path.join(assetsDir, cssFile), 'utf8');
  assert.ok(
    jsCode.includes('initRouter') && jsCode.includes('registerPage'),
    'built JS bundle should retain AvenxApp router and page registration',
  );

  // AC #2 & #3: Execute built JS bundle in happy-dom and verify routing + Increment/Reset reactivity
  const win = new Window({ url: 'http://localhost/' });
  try {
    win.document.body.innerHTML = '<div id="app"></div>';
    win.eval(jsCode);
    await new Promise((resolve) => setTimeout(resolve, 50));

    const appRoot = win.document.querySelector('#app');
    assert.ok(appRoot, '#app mount target should exist');

    const pageHeading = appRoot.querySelector('h1');
    assert.ok(pageHeading, 'Home page heading should render');
    assert.strictEqual(pageHeading.textContent.trim(), 'Home');

    const helloHost = appRoot.querySelector('[data-avenx-comp="Hello"]');
    assert.ok(helloHost, 'Home page should mount Hello component');

    const helloHeading = helloHost.querySelector('h1');
    const countText = helloHost.querySelector('p');
    assert.ok(helloHeading, 'Hello component heading should render');
    assert.strictEqual(helloHeading.textContent.trim(), 'Hello Component');
    assert.ok(countText, 'Hello component count paragraph should render');
    assert.strictEqual(countText.textContent.trim(), 'Current count: 0');

    const buttons = Array.from(helloHost.querySelectorAll('button'));
    const incrementBtn = buttons.find((btn) => btn.textContent.trim() === 'Increment');
    const resetBtn = buttons.find((btn) => btn.textContent.trim() === 'Reset');
    assert.ok(incrementBtn, 'Increment button should render');
    assert.ok(resetBtn, 'Reset button should render');

    incrementBtn.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.strictEqual(countText.textContent.trim(), 'Current count: 1');

    incrementBtn.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.strictEqual(countText.textContent.trim(), 'Current count: 2');

    resetBtn.click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.strictEqual(countText.textContent.trim(), 'Current count: 0');

    // AC #4: Verify rendered elements carry scoped .avenx-* classes matching emitted CSS
    const scopedElements = [helloHost.firstElementChild, helloHeading, countText, incrementBtn];
    const domScopeClasses = new Set();
    for (const el of scopedElements) {
      assert.ok(el, 'scoped element should exist');
      const match = Array.from(el.classList).find((cls) => /^avenx-[0-9a-f]+$/.test(cls));
      assert.ok(match, `element <${el.tagName.toLowerCase()}> should carry a scoped .avenx-* class`);
      domScopeClasses.add(match);
    }
    assert.strictEqual(domScopeClasses.size, 4, 'container, title, text, and button should each have a scope class');

    for (const cls of domScopeClasses) {
      assert.ok(cssCode.includes(`.${cls}`), `emitted CSS should contain selector .${cls}`);
    }
    assert.match(cssCode, /padding:\s*20px/, 'emitted CSS should contain container padding');
    assert.match(cssCode, /color:\s*red/, 'emitted CSS should contain title color');
    assert.match(cssCode, /font-size:\s*28px/, 'emitted CSS should contain title font-size');
    assert.match(cssCode, /margin-bottom:\s*12px/, 'emitted CSS should contain text/title margin-bottom');
    assert.match(cssCode, /background:\s*(#000|black)/, 'emitted CSS should contain button background');
  } finally {
    await win.close();
  }

  console.log('  ✅ Example build, scoped CSS, and runtime interactivity passed!');
}

/**
 * Runs every case in order and cleans up the fixture directory.
 * @returns {Promise<void>}
 */
async function runTests() {
  console.log('Running @avenx/vite plugin tests...');
  try {
    await testComponentTransform();
    await testPageTransform();
    await testCssExtraction();
    await testPassThrough();
    await testCompileErrorNamesTheFile();
    await testParityWithCliCompiler();
    await testSilentWhenDebugOff();
    await testExampleBuildAndRuntime();
    console.log('All @avenx/vite tests passed!');
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
