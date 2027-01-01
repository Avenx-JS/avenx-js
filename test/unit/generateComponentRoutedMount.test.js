import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerInMainApp } from '../../bin/commands/generate.js';
import { addComponent } from '../../bin/plugins/mainApp.js';

const tmpRoot = fs.realpathSync.native(os.tmpdir());

/**
 * Registers a component in a temporary project whose main.app.js has the given source.
 * @param {string} source
 * @returns {string} The main.app.js content after registration.
 */
function registerWith(source) {
  const baseDir = fs.mkdtempSync(path.join(tmpRoot, 'avenx-2164-'));
  fs.mkdirSync(path.join(baseDir, 'src'));
  fs.writeFileSync(path.join(baseDir, 'src/main.app.js'), source);
  const cli = { baseDir, config: { srcDir: 'src' } };
  registerInMainApp(cli, 'Widget', 'widget');
  return fs.readFileSync(path.join(baseDir, 'src/main.app.js'), 'utf8');
}

const routedSource = `import { AvenxApp } from 'avenx-core/runtime';
import Navbar from './components/navbar/navbar.component.js';

const app = new AvenxApp({ target: '#app' });

app.register('Navbar', Navbar);

app.initRouter({
  '': 'Home',
});
`;

const blankSource = `import { AvenxApp } from 'avenx-core/runtime';

const app = new AvenxApp({ target: '#app' });
`;

// In a routing project the router owns the mount target, so no active mount call is written.
assert.doesNotMatch(registerWith(routedSource), /^app\.mount\(/m);
assert.match(registerWith(routedSource), /app\.register\('Widget', Widget\);/);

// Without a router, the first generated component is still mounted.
assert.match(registerWith(blankSource), /^app\.mount\('Widget'\);$/m);

// Where the import and the registration go, and which of them are there already.
const lines = (...items) => `${items.join('\n')}\n`;
const RUNTIME = "import { AvenxApp } from 'avenx-core/runtime';";
const APP = "const app = new AvenxApp({ target: '#app' });";
const CARD = "import Card from './components/card/card.component.js';";
const REGISTER = "app.register('Card', Card);";
const NAV = "import Nav from './components/nav/nav.component.js';";
const NAV_REGISTER = "app.register('Nav', Nav);";
const WIDE_APP = ['const app = new AvenxApp({', "  target: '#app',", '});'];
const ROUTER = "app.initRouter({ '': 'Home' });";
const addCard = (source) => addComponent(lines(...source), 'Card', './components/card/card.component.js');

for (const [name, source, expected] of [
  ['scaffold', [RUNTIME, '', APP], [RUNTIME, CARD, '', APP, '', REGISTER]],
  [
    'behind the last import and registration',
    [RUNTIME, NAV, '', APP, '', NAV_REGISTER, '', ROUTER],
    [RUNTIME, NAV, CARD, '', APP, '', NAV_REGISTER, REGISTER, '', ROUTER],
  ],
  [
    'application options on several lines',
    [RUNTIME, '', ...WIDE_APP, '', ROUTER],
    [RUNTIME, CARD, '', ...WIDE_APP, '', REGISTER, '', ROUTER],
  ],
  [
    'import and registration on several lines',
    [NAV, 'import {', '  AvenxApp,', "} from 'avenx-core/runtime';", APP, 'app.register(', "  'Nav',", '  Nav,', ');'],
    [
      NAV,
      'import {',
      '  AvenxApp,',
      "} from 'avenx-core/runtime';",
      CARD,
      APP,
      'app.register(',
      "  'Nav',",
      '  Nav,',
      ');',
      REGISTER,
    ],
  ],
  [
    'application above an else',
    [RUNTIME, 'let app;', 'if (test) app = new AvenxApp();', 'else app = other;', ROUTER],
    [RUNTIME, CARD, 'let app;', 'if (test) app = new AvenxApp();', 'else app = other;', '', REGISTER, ROUTER],
  ],
  [
    'another long statement on the last line of the options',
    [RUNTIME, ...WIDE_APP.slice(0, 2), '}); app.initRouter({', "  '': 'Home',", '});'],
    [RUNTIME, CARD, ...WIDE_APP.slice(0, 2), '}); app.initRouter({', "  '': 'Home',", '});', '', REGISTER],
  ],
  [
    'application in a function',
    [RUNTIME, 'function start() {', ...WIDE_APP, ROUTER, '}', 'start();'],
    [RUNTIME, CARD, 'function start() {', ...WIDE_APP, '', REGISTER, ROUTER, '}', 'start();'],
  ],
  [
    'application in a case',
    [RUNTIME, 'switch (mode) {', 'default:', ...WIDE_APP, ROUTER, '}'],
    [RUNTIME, CARD, 'switch (mode) {', 'default:', ...WIDE_APP, '', REGISTER, ROUTER, '}'],
  ],
  [
    'last registration in a block on one line',
    [RUNTIME, NAV, APP, `if (test) { ${NAV_REGISTER} }`, ROUTER],
    [RUNTIME, NAV, CARD, APP, `if (test) { ${NAV_REGISTER} }`, REGISTER, ROUTER],
  ],
  [
    'a helper with a Card of its own',
    [RUNTIME, APP, `const setup = (app, { Card }) => ${REGISTER}`],
    [RUNTIME, CARD, APP, `const setup = (app, { Card }) => ${REGISTER}`, REGISTER],
  ],
  [
    'only comments name it',
    [RUNTIME, APP, `// ${CARD}`, `// ${REGISTER}`],
    [RUNTIME, CARD, APP, `// ${CARD}`, `// ${REGISTER}`, REGISTER],
  ],
  [
    'a syntax error that was there before',
    [RUNTIME, 'const app = new AvenxApp(;'],
    [RUNTIME, CARD, 'const app = new AvenxApp(;', '', REGISTER],
  ],
  [
    'a class of that name in the file, still an error',
    [RUNTIME, APP, 'class Card {}'],
    [RUNTIME, CARD, APP, '', REGISTER, 'class Card {}'],
  ],
]) {
  const { after, added } = addCard(source);
  assert.equal(after, lines(...expected), name);
  assert.deepEqual(added, [CARD, REGISTER], name);
}
assert.equal(addCard(['const n = 1;']).after, `${CARD}\nconst n = 1;\n\n\n${REGISTER}`, 'no application');

// Imported already: only the registration is missing.
for (const [name, ...source] of [
  ['commented out', `// ${REGISTER}`, "app.mount('Card');", 'const cards = [Card];'],
  ['only another component is registered', NAV_REGISTER, 'const cards = [Card];'],
  ['another one is registered by a constant', 'app.register(NAV, Nav);', 'const cards = [Card];', NAV],
  [
    'another one is registered in a loop',
    'for (const [name, item] of Object.entries({ Nav })) app.register(name, item);',
  ],
  ['registered somewhere else', `icons.register('Card', Card); ${NAV_REGISTER}`],
]) {
  const { after, added } = addCard([RUNTIME, CARD, APP, ...source]);
  assert.equal(after, lines(RUNTIME, CARD, APP, source[0], REGISTER, ...source.slice(1)), name);
  assert.deepEqual(added, [REGISTER], name);
}

for (const [name, ...source] of [
  ['as generated', CARD, '', APP, '', REGISTER],
  ['named import, no semicolons', "import { Card } from './cards.js'", APP, 'app.register("Card", Card)'],
  ['in a function', CARD, 'function start() {', APP, REGISTER, '}'],
  ['by a constant', CARD, APP, 'app.register(CARD, Card);'],
  ['application on window', CARD, `window.${APP.slice(6)}`, `window.${REGISTER}`],
  ['in a loop', CARD, APP, 'for (const [name, item] of Object.entries({ Card })) app.register(name, item);'],
]) {
  assert.deepEqual(addCard([RUNTIME, ...source]), { after: lines(RUNTIME, ...source), added: [] }, name);
}
