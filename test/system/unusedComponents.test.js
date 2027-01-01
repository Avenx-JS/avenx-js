/**
 * @file unusedComponents.test.js
 * @description AVX_W108: a component `main.app.js` registers and nothing uses.
 * What counts as a use is checked against the finder; severity, suppression,
 * partial checks, watching and output formats against the CLI.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runCheckPass } from '../../bin/commands/build.js';
import loadConfig from '../../lib/config.js';
import { findUnusedComponents } from '../../lib/compiler/atlas/unusedComponents.js';

const cli = fileURLToPath(new URL('../../bin/avenx.js', import.meta.url));
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-unused-')));
const ROUTES = "app.initRouter({ '/': 'Home' });";
const QUIET = '<p>Nothing here</p>\n';

const kebab = (name) => name.replace(/(?!^)([A-Z])/g, '-$1').toLowerCase();
const componentFile = (name) => `src/components/${kebab(name)}/${kebab(name)}.component.js`;

/**
 * Writes one file of the project.
 * @param {string} file - Path below the project root.
 * @param {string|object} content - Text, or a value written as JSON.
 */
function write(file, content) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), typeof content === 'string' ? content : JSON.stringify(content));
}

/**
 * An entry file that registers the given components.
 * @param {string[]} names - Component names.
 * @param {string} [extra] - What follows the registrations.
 * @returns {string} The source.
 */
function entry(names, extra = ROUTES) {
  return [
    "import { AvenxApp } from 'avenx-core/runtime';",
    ...names.map((name) => `import ${name} from './components/${kebab(name)}/${kebab(name)}.component.js';`),
    "const app = new AvenxApp({ target: '#app' });",
    ...names.map((name) => `app.register('${name}', ${name});`),
    extra,
    '',
  ].join('\n');
}

/**
 * Replaces the project.
 * @param {object} project - What it holds.
 * @param {Record<string, string>} project.components - Component source by name, registered in this order.
 * @param {string} [project.page] - Source of the routed page.
 * @param {string} [project.main] - What follows the registrations.
 * @param {Record<string, string>} [project.files] - Other files, written last.
 * @param {object} [project.config] - avenx.config.json.
 */
function setup({ components, page = QUIET, main = ROUTES, files = {}, config = {} }) {
  fs.rmSync(path.join(root, 'src'), { recursive: true, force: true });
  fs.rmSync(path.join(root, 'shared'), { recursive: true, force: true });
  write('package.json', { name: 'unused-app', type: 'module' });
  write('index.html', '<div id="app"></div>');
  write('avenx.config.json', config);
  write('src/main.app.js', entry(Object.keys(components), main));
  write('src/pages/home.page.js', page);
  for (const [name, source] of Object.entries(components)) write(componentFile(name), source);
  for (const [file, source] of Object.entries(files)) write(file, source);
}

/**
 * Sets a project up and returns what the finder reports.
 * @param {object} project - As for {@link setup}.
 * @returns {string[]} The reported names, in registration order.
 */
function unused(project) {
  setup(project);
  const { findings } = findUnusedComponents({
    rootDir: root,
    srcDir: path.join(root, 'src'),
    config: project.config,
    indexHtml: path.join(root, 'index.html'),
  });
  return findings.map((finding) => finding.name);
}

/**
 * Runs the CLI in the project.
 * @param {...string} args - Arguments.
 * @returns {{status: number, stdout: string, stderr: string}} The result.
 */
function run(...args) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}

/**
 * The AVX_W108 records of `avenx check --json`.
 * @param {...string} args - Further arguments.
 * @returns {object[]} The records.
 */
function checked(...args) {
  return JSON.parse(run('check', '--json', ...args).stdout).diagnostics.filter((d) => d.code === 'AVX_W108');
}

const Card = QUIET;

try {
  // ── Unused ───────────────────────────────────────────────────────────────
  assert.deepEqual(unused({ components: { Card } }), ['Card']);
  assert.deepEqual(unused({ components: { Card }, page: '<h1>Card</h1>\n<!-- <Card /> -->\n' }), ['Card'], 'text');
  assert.deepEqual(unused({ components: { Card }, main: `// app.mount('Card');\n${ROUTES}` }), ['Card'], 'JS comment');
  assert.deepEqual(unused({ components: { Card: '<div><Card /></div>\n' } }), ['Card'], 'recursion is not a use');
  assert.deepEqual(unused({ components: { Card }, page: '<UserCard />\n' }), ['Card'], 'part of a longer name');
  assert.deepEqual(
    unused({
      components: { Card },
      files: {
        'src/components/card/card.component.test.js': "import Card from './card.component.js';\nmount('Card');\n",
      },
    }),
    ['Card'],
    'test files are not references',
  );

  // ── Used from a template ─────────────────────────────────────────────────
  const templates = {
    tag: '<Card />',
    'slot content': '<Panel><Card /></Panel>',
    defer: '<@defer on="visible"><Card /></@defer>',
    suspense: '<@suspense><Card /></@suspense>',
    branch: '<@if show><Card /></@if>',
    'compiled attribute': '<div data-avenx-comp="Card"></div>',
    'literal dynamic component': `<Component :is="{{ 'Card' }}" />`,
    'name in state': `<state view="Card" />\n<p>{{ view }}</p>`,
    'import in a script': "import Card from '../components/card/card.component.js';\n<p>x</p>",
  };
  for (const [label, page] of Object.entries(templates)) {
    assert.deepEqual(unused({ components: { Card }, page }), [], label);
  }

  // ── Used from JavaScript ─────────────────────────────────────────────────
  const mains = {
    mount: "app.mount('Card');",
    'mount by class': 'show(Card);',
    layout: "app.initRouter({ '/': { page: 'Home', layout: 'Card' } });",
    'plugin option': "app.use(modals, { fallback: 'Card' });",
    'route page': "app.initRouter({ '/': 'Card' });",
  };
  for (const [label, main] of Object.entries(mains)) {
    assert.deepEqual(unused({ components: { Card }, main }), [], label);
  }
  for (const file of ['src/guards/auth.guard.js', 'src/global/view.bridge.js', 'src/lib/dialogs.js']) {
    assert.deepEqual(unused({ components: { Card }, files: { [file]: "export const view = 'Card';\n" } }), [], file);
  }
  assert.deepEqual(
    unused({
      components: { Card },
      main: `import '../shared/boot.js';\n${ROUTES}`,
      files: { 'shared/boot.js': "export const boot = (app) => app.mount('Card');\n" },
    }),
    [],
    'a helper outside srcDir',
  );

  // An unrouted page is compiled and can be opened by name, so it is a use.
  assert.deepEqual(unused({ components: { Card }, files: { 'src/pages/extra.page.js': '<Card />\n' } }), []);

  // ── Registrations ────────────────────────────────────────────────────────
  setup({ components: { Card } });
  const register = (statements) => {
    write('src/main.app.js', entry(['Card'], ROUTES).replace("app.register('Card', Card);", statements));
    return findUnusedComponents({ rootDir: root, srcDir: 'src' }).findings.map((finding) => finding.name);
  };
  assert.deepEqual(register("app.register('Tile', Card);"), ['Tile'], 'another name than the file');
  assert.deepEqual(register("app.register('Card', Card); app.register('Tile', Card);"), ['Card'], 'once per component');
  assert.deepEqual(register('for (const [n, c] of Object.entries({ Card })) app.register(n, c);'), [], 'computed name');
  assert.deepEqual(register("registry.register('Card', makeCard());"), [], 'not an app');
  assert.deepEqual(register('const ('), [], 'a syntax error is reported by the parser, not here');
  write('src/pages/home.page.js', '<Tile />\n');
  assert.deepEqual(register("app.register('Card', Card); app.register('Tile', Card);"), [], 'used by its second name');
  fs.rmSync(path.join(root, 'src/main.app.js'));
  assert.deepEqual(findUnusedComponents({ rootDir: root, srcDir: 'src' }).findings, [], 'no entry file');

  // ── Dynamic components ───────────────────────────────────────────────────
  const views = { Card, Badge: QUIET };
  for (const dynamic of [
    '<state view="" />\n<Component :is="{{ view }}" />',
    '<Component is="{{ props.view }}" />',
    `<Component :is="{{ kind + 'Card' }}" />`,
    '<div data-avenx-comp="{{ view }}"></div>',
  ]) {
    assert.deepEqual(unused({ components: views, page: dynamic }), [], dynamic);
  }
  for (const main of [
    'app.mount(name);',
    'app.mount(`${kind}Card`);',
    'app.components.get(name);',
    'const { components } = app;',
  ]) {
    assert.deepEqual(unused({ components: views, main }), [], main);
  }
  // An expression that spells every candidate out only uses those.
  assert.deepEqual(
    unused({
      components: { ...views, Tile: QUIET },
      page: `<Component :is="{{ wide ? 'Card' : 'Badge' }}" />`,
    }),
    ['Tile'],
  );
  // A dynamic tag inside an unused component could only render the others
  // once that component is used, so it alone is reported.
  assert.deepEqual(unused({ components: { ...views, Switcher: '<Component :is="{{ props.view }}" />' } }), [
    'Switcher',
  ]);

  // ── Unused subtrees ──────────────────────────────────────────────────────
  const subtree = { Icon: QUIET, Badge: '<Icon />', Panel: '<Badge />' };
  assert.deepEqual(unused({ components: subtree }), ['Panel'], 'only the root');
  assert.deepEqual(unused({ components: subtree, page: '<Badge />' }), ['Panel'], 'a used child is not dragged in');
  assert.deepEqual(unused({ components: subtree, page: '<Panel />' }), []);
  assert.deepEqual(unused({ components: { ...subtree, Other: '<Icon />' } }), ['Panel', 'Other'], 'a shared child');

  // A cycle has no root: its first registered member stands for it.
  const cycle = { Leaf: QUIET, Left: '<Right />', Right: '<Left /><Leaf />' };
  assert.deepEqual(unused({ components: cycle }), ['Left']);
  assert.deepEqual(unused({ components: { ...cycle, Top: '<Right />' } }), ['Top'], 'a root above the cycle');
  assert.deepEqual(unused({ components: cycle, page: '<Right />' }), []);

  // ── Intentional registrations ────────────────────────────────────────────
  assert.deepEqual(unused({ components: subtree, config: { publicComponents: ['Panel'] } }), [], 'and what it renders');
  assert.deepEqual(unused({ components: subtree, config: { publicComponents: ['Icon'] } }), ['Panel']);

  // A preprocessor can write tags in any syntax.
  const pug = { components: { Card }, page: 'Card(title="x")\n' };
  assert.deepEqual(unused(pug), ['Card']);
  assert.deepEqual(unused({ ...pug, config: { preprocessors: { pug: String } } }), []);

  // ── The diagnostic, through the CLI ──────────────────────────────────────
  setup({ components: { ...cycle, ...subtree } });
  const records = checked();
  assert.deepEqual(
    records.map((d) => [d.severity, d.line, d.column, d.endLine, d.endColumn]),
    [
      ['warning', 10, 1, 10, 27],
      ['warning', 14, 1, 14, 29],
    ],
  );
  for (const record of records) {
    assert.equal(path.resolve(root, record.file), path.join(root, 'src', 'main.app.js'));
  }
  assert.match(records[0].message, /"Left" is registered at src\/main\.app\.js:10 and never used/);
  assert.match(records[0].message, /It and Right only use each other\. Unused along with it: Leaf\./);
  assert.match(records[1].message, /Unused along with it: Icon, Badge\./);
  assert.match(records[1].frame, /app\.register\('Panel', Panel\);/);
  assert.equal(run('check').status, 0, 'a warning does not fail the check');

  // A partial check reads the whole project, and reports on the entry file only.
  assert.equal(checked('src/main.app.js').length, 2);
  assert.deepEqual(checked(componentFile('Panel')), []);
  write('src/pages/home.page.js', '<Left /><Panel />\n');
  assert.deepEqual(checked('src/main.app.js'), [], 'the page is not among the checked files, and still counts');

  setup({ components: { Card } });
  const sarif = JSON.parse(run('check', '--sarif').stdout);
  assert.ok(sarif.runs[0].results.some((result) => result.ruleId === 'AVX_W108'));
  // A build stays silent, or every component would warn until it is placed.
  const build = run('build');
  assert.equal(build.status, 0, build.stdout + build.stderr);
  assert.doesNotMatch(build.stdout + build.stderr, /AVX_W108/);
  assert.match(run('explain', 'AVX_W108').stdout, /publicComponents/);

  // `warnings` turns it off or into an error; `publicComponents` marks one.
  write('avenx.config.json', { warnings: { AVX_W108: 'off' } });
  assert.deepEqual(checked(), []);
  write('avenx.config.json', { warnings: { AVX_W108: 'error' } });
  assert.deepEqual(
    checked().map((d) => d.severity),
    ['error'],
  );
  assert.equal(run('check').status, 1);
  write('avenx.config.json', { publicComponents: ['Card'] });
  assert.deepEqual(checked(), []);
  write('avenx.config.json', { publicComponents: 'Card' });
  assert.match(run('check').stderr + run('check').stdout, /publicComponents must be an array/);
  write('avenx.config.json', {});

  // `check --watch` runs this pass again in one process after each change.
  const pass = () =>
    runCheckPass({ baseDir: root, config: loadConfig(root) }, ['--json'], { watch: true }).diagnostics.filter(
      (d) => d.code === 'AVX_W108',
    ).length;
  assert.equal(pass(), 1);
  write('src/pages/home.page.js', '<Card />\n');
  assert.equal(pass(), 0, 'placed');
  write('src/pages/home.page.js', QUIET);
  assert.equal(pass(), 1, 'and removed again');

  console.log('✅ unusedComponents: all assertions passed');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
