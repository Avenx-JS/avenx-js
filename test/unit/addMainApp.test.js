/**
 * @file addMainApp.test.js
 * @description How `avenx add` edits main.app.js, and when it refuses to.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mainAppSnippet, planMainApp } from '../../bin/plugins/mainApp.js';
import { readPluginManifest } from '../../bin/plugins/manifest.js';

const wiringOf = (id) =>
  readPluginManifest(
    JSON.parse(fs.readFileSync(new URL(`../../plugins/avenx-${id}/package.json`, import.meta.url), 'utf8')),
  ).wiring;

const persistence = wiringOf('persistence');
const charts = wiringOf('charts');
const i18n = wiringOf('i18n');
const lines = (...items) => `${items.join('\n')}\n`;
const RUNTIME = "import { AvenxApp } from 'avenx-core/runtime';";
const APP = "const app = new AvenxApp({ target: '#app' });";

/**
 * Asserts an edit, and that running again finds nothing to do.
 * @param {string} name - The case.
 * @param {string} source - The file.
 * @param {string} expected - The edited file.
 * @param {object} [plugin] - The plugin.
 */
function edits(name, source, expected, plugin = persistence) {
  const plan = planMainApp(source, plugin);
  assert.equal(plan.status, 'edit', `${name}: ${plan.reason}`);
  assert.equal(plan.after, expected, name);
  assert.equal(planMainApp(plan.after, plugin).status, 'registered', `${name}: a second run`);
}

/**
 * Asserts that the file is left to the author.
 * @param {string} name - The case.
 * @param {string} source - The file.
 * @param {RegExp} reason - The reason given.
 */
function refuses(name, source, reason) {
  const plan = planMainApp(source, persistence);
  assert.equal(plan.status, 'manual', name);
  assert.match(plan.reason, reason, name);
  assert.equal(plan.after, undefined, name);
}

console.log('Testing avenx add edits to main.app.js...');

const IMPORT = "import { avenxPersistence } from '@avenx/persistence';";
const USE = 'app.use(avenxPersistence);';

edits('scaffold', lines(RUNTIME, '', APP), lines(RUNTIME, IMPORT, '', APP, '', USE));
edits(
  'charts also import the string renderer',
  lines(RUNTIME, '', APP),
  lines(
    RUNTIME,
    "import { avenxCharts } from '@avenx/charts';",
    "import 'avenx-core/runtime/string-renderer';",
    '',
    APP,
    '',
    'app.use(avenxCharts);',
  ),
  charts,
);
edits(
  'i18n starts with options',
  lines(RUNTIME, '', APP),
  lines(
    RUNTIME,
    "import { avenxI18n } from '@avenx/i18n';",
    '',
    APP,
    '',
    'app.use(avenxI18n, {',
    "  locale: 'en',",
    "  fallbackLocale: 'en',",
    '  messages: { en: {} },',
    '});',
  ),
  i18n,
);
edits(
  'behind the plugins already there, before anything else',
  lines(
    RUNTIME,
    "import Card from './card.js';",
    '',
    APP,
    'app.use(first);',
    'await app.use(second);',
    '',
    "app.register('Card', Card);",
    "app.mount('Card');",
  ),
  lines(
    RUNTIME,
    "import Card from './card.js';",
    IMPORT,
    '',
    APP,
    'app.use(first);',
    'await app.use(second);',
    USE,
    '',
    "app.register('Card', Card);",
    "app.mount('Card');",
  ),
);
edits(
  'renamed class and variable, double quotes, no semicolons, no final line break',
  'import { AvenxApp as App } from "avenx-core/runtime"\nexport const shop = new App({ target: "#app" })',
  'import { AvenxApp as App } from "avenx-core/runtime"\nimport { avenxPersistence } from "@avenx/persistence"\nexport const shop = new App({ target: "#app" })\n\nshop.use(avenxPersistence)',
);
edits(
  'namespace import of the runtime',
  lines("import * as Avenx from 'avenx-core/runtime';", 'const app = new Avenx.AvenxApp();'),
  lines("import * as Avenx from 'avenx-core/runtime';", IMPORT, 'const app = new Avenx.AvenxApp();', '', USE),
);
const crlf = (source) => source.replace(/\n/g, '\r\n');
edits('CRLF', crlf(lines(RUNTIME, '', APP)), crlf(lines(RUNTIME, IMPORT, '', APP, '', USE)));
edits(
  'look-alikes in comments, strings and templates',
  lines(
    `// ${IMPORT}`,
    RUNTIME + ' // the runtime',
    '/* const app = new AvenxApp();',
    `   ${USE} */`,
    `const text = "${USE}";`,
    'const more = `',
    IMPORT,
    'app.use(avenxPersistence);',
    '`;',
    APP + ' /* the app */',
    `// ${USE}`,
  ),
  lines(
    `// ${IMPORT}`,
    RUNTIME + ' // the runtime',
    IMPORT,
    '/* const app = new AvenxApp();',
    `   ${USE} */`,
    `const text = "${USE}";`,
    'const more = `',
    IMPORT,
    'app.use(avenxPersistence);',
    '`;',
    APP + ' /* the app */',
    '',
    USE,
    `// ${USE}`,
  ),
);
edits(
  'imported under another name, never registered',
  lines(RUNTIME, "import { avenxPersistence as store } from '@avenx/persistence';", APP),
  lines(RUNTIME, "import { avenxPersistence as store } from '@avenx/persistence';", APP, '', 'app.use(store);'),
);
edits(
  'only another export imported',
  lines(RUNTIME, "import { persist } from '@avenx/persistence';", APP),
  lines(RUNTIME, "import { persist } from '@avenx/persistence';", IMPORT, APP, '', USE),
);

for (const [name, ...source] of [
  ['plain', IMPORT, APP, "app.use(avenxPersistence, { prefix: 'shop:' });"],
  ['alias', "import { avenxPersistence as p } from '@avenx/persistence';", APP, 'app.use(p);'],
  ['default import', "import p from '@avenx/persistence';", APP, 'app.use(p);'],
  ['namespace', "import * as P from '@avenx/persistence';", APP, 'app.use(P.avenxPersistence);'],
  ['factory', "import { createAvenxPersistence as make } from '@avenx/persistence';", APP, 'app.use(make({}));'],
  ['script build', APP, 'app.use(AvenxPersistence.avenxPersistence, {});'],
  ['chained', IMPORT, 'const app = new AvenxApp().use(avenxPersistence);'],
  ['in a function', IMPORT, APP, 'function setup() { app.use(avenxPersistence); }'],
]) {
  assert.equal(planMainApp(lines(RUNTIME, ...source), persistence).status, 'registered', name);
}

refuses('syntax error', lines(RUNTIME, 'const app = new AvenxApp(;'), /does not parse/);
refuses('no app', lines(RUNTIME), /creates no AvenxApp/);
refuses('AvenxApp from elsewhere', lines("import { AvenxApp } from './mine.js';", APP), /creates no AvenxApp/);
refuses('two apps', lines(RUNTIME, APP, 'const other = new AvenxApp();'), /more than one/);
refuses('app in a function', lines(RUNTIME, `function start() { ${APP} }`), /top level/);
refuses('app without a variable', lines(RUNTIME, "new AvenxApp().mount('Card');"), /top level/);
refuses('app assigned later', lines(RUNTIME, 'let app = new AvenxApp();', 'app = wrap(app);'), /more than once/);
refuses('shared line', lines(RUNTIME, `${APP} app.mount('Card');`), /shares a line/);
refuses('comment over the line end', lines(RUNTIME, `${APP} /* one`, 'two */'), /shares a line/);
refuses('name taken', lines(RUNTIME, "import { avenxPersistence } from './plugins.js';", APP), /avenxPersistence/);
refuses(
  'through a variable',
  lines(RUNTIME, IMPORT, APP, 'const all = [avenxPersistence];', 'all.forEach((p) => app.use(p));'),
  /already uses/,
);
refuses('dynamic import', lines(RUNTIME, APP, "app.use(import('@avenx/persistence'));"), /already refers/);

for (const plugin of [persistence, charts, i18n]) {
  const snippet = mainAppSnippet(plugin);
  assert.ok(snippet.some((line) => line.includes(`from '${plugin.packageName}'`)));
  // The snippet itself has to be a working registration.
  const pasted = lines(RUNTIME, APP, ...snippet);
  assert.equal(planMainApp(pasted, plugin).status, 'registered');
}

// A third-party plugin: a default import from a subpath, a factory call and options.
const toastManifest = (plugin) => ({
  name: 'avenx-toast',
  version: '1.0.0',
  avenx: {
    plugin: {
      name: 'toast',
      import: { from: 'avenx-toast/plugin', default: 'toast' },
      register: 'toast({"position": "top", "max": 3})',
      peerRange: { 'avenx-core': '^1.0.0' },
      ...plugin,
    },
  },
});
const toast = readPluginManifest(
  toastManifest({ options: { 'aria-label': "it's", 'line\nbreak': '`${x}` \u2028 \u202e "q" \\' } }),
).wiring;
const TOAST_USE = [
  "app.use(toast({ position: 'top', max: 3 }), {",
  "  'aria-label': 'it\\'s',",
  "  'line\\nbreak': '`${x}` \\u2028 \\u202e \"q\" \\\\',",
  '});',
];
edits(
  'default import, factory arguments, options that need escaping',
  lines(RUNTIME, '', APP),
  lines(RUNTIME, "import toast from 'avenx-toast/plugin';", '', APP, '', ...TOAST_USE),
  toast,
);
const values = {};
new Function('toast', 'app', TOAST_USE.join('\n'))((value) => value, {
  use: (first, second) => Object.assign(values, { first, second }),
});
assert.deepEqual(values, { first: toast.args[0], second: toast.options }, 'the code means what the manifest says');
edits(
  'the same in double quotes',
  lines('import { AvenxApp } from "avenx-core/runtime";', APP),
  lines(
    'import { AvenxApp } from "avenx-core/runtime";',
    'import toast from "avenx-toast/plugin";',
    APP,
    '',
    'app.use(toast({ position: "top", max: 3 }), {',
    '  "aria-label": "it\'s",',
    '  "line\\nbreak": "`${x}` \\u2028 \\u202e \\"q\\" \\\\",',
    '});',
  ),
  toast,
);
const plain = readPluginManifest(toastManifest({ register: 'toast()' })).wiring;
edits(
  'an empty call',
  lines(RUNTIME, APP),
  lines(RUNTIME, "import toast from 'avenx-toast/plugin';", APP, '', 'app.use(toast());'),
  plain,
);
// A name the file already uses for something else is not taken over.
assert.match(planMainApp(lines(RUNTIME, "import { toast } from './toast.js';", APP), plain).reason, /name "toast"/);

console.log('avenx add main.app.js tests passed!');
