import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { registerInMainApp } from '../../bin/commands/generate.js';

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
