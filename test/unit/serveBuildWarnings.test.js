/**
 * A build warning survives the reload that follows the rebuild which produced it.
 *
 * The watcher publishes the warnings and then reloads the page. The reload
 * navigates away and takes the overlay with it, so the page that loads next
 * must be handed the warnings once, when it connects.
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { connectLiveReload } from '../../bin/commands/serve/liveReload.js';
import { watchProject } from '../../bin/commands/serve/watcher.js';

const sseMessages = (frames) => frames.map((frame) => JSON.parse(frame.replace(/^data: /, '').replace(/\n\n$/, '')));

async function waitFor(predicate, message) {
  for (let i = 0; i < 150 && !predicate(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(predicate(), message);
}

function connect(cli) {
  const req = new EventEmitter();
  const res = {
    frames: [],
    writeHead() {},
    write(frame) { this.frames.push(frame); },
  };
  connectLiveReload(cli, req, res);
  return res;
}

const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-build-warnings-'));
const originalLog = console.log;
const originalWarn = console.warn;
const originalError = console.error;
let watcher;

try {
  fs.mkdirSync(path.join(baseDir, 'src/components/mini-card'), { recursive: true });
  fs.writeFileSync(
    path.join(baseDir, 'src/main.app.js'),
    "import { AvenxApp } from 'avenx-core/runtime';\n"
      + "import MiniCard from './components/mini-card/mini-card.component.js';\n\n"
      + "const app = new AvenxApp({ target: '#app' });\n"
      + "app.register('MiniCard', MiniCard);\n",
  );
  const componentPath = path.join(baseDir, 'src/components/mini-card/mini-card.component.js');
  const component = '<div class="mini-card">Hello</div>\n';
  fs.writeFileSync(componentPath, component);
  fs.writeFileSync(path.join(baseDir, 'index.html'), '<html><body><div id="app"></div></body></html>');
  fs.writeFileSync(path.join(baseDir, 'avenx.config.json'), '{}');

  const sent = [];
  const cli = {
    baseDir,
    config: {
      rootDir: baseDir,
      srcDir: 'src',
      distDir: 'dist',
      templatesDir: '.avenxtemplates',
      style: {},
      server: { liveReload: true, errorOverlay: true },
    },
    liveReloadClients: [{ write: (frame) => sent.push(frame) }],
  };

  console.log = () => {};
  console.warn = () => {};
  console.error = () => {};

  watcher = watchProject(cli);
  assert.ok(watcher, 'the watcher starts');

  // A warning that does not stop the build: an undeclared bind.
  fs.writeFileSync(componentPath, `${component}<input data-ax-bind="nope" />\n`);
  await waitFor(
    () => sseMessages(sent).some((message) => message.type === 'reload'),
    'a rebuild that only warns still reloads the page',
  );
  const before = sseMessages(sent);
  assert.ok(
    before.some((message) => message.type === 'ok' && message.diagnostics.some((d) => d.code === 'AVX_W03')),
    'the warning is published before the reload',
  );

  // The page the reload loads is the one that should show the warning.
  const reloaded = connect(cli);
  const replayed = sseMessages(reloaded.frames);
  assert.ok(
    replayed.some((message) => message.type === 'ok' && message.diagnostics.some((d) => d.code === 'AVX_W03')),
    'the reloaded page is handed the build warnings once it connects',
  );

  // A later manual refresh gets nothing: the warnings are not sticky.
  const refreshed = connect(cli);
  assert.deepStrictEqual(sseMessages(refreshed.frames).map((m) => m.type), ['connected'],
    'a later connection is not sent the warnings again');

  // Two pages are open: both reload, and both are handed the warnings. A page
  // that connects afterwards is not.
  const tabs = [{ frames: [], write(frame) { this.frames.push(frame); } }, { frames: [], write(frame) { this.frames.push(frame); } }];
  cli.liveReloadClients = tabs;
  fs.writeFileSync(componentPath, `${component}<input data-ax-bind="other" />\n`);
  await waitFor(
    () => tabs.every((tab) => tab.frames.some((frame) => frame.includes('"reload"'))),
    'both open pages are reloaded',
  );
  const firstTab = sseMessages(connect(cli).frames);
  const secondTab = sseMessages(connect(cli).frames);
  for (const replayed of [firstTab, secondTab]) {
    assert.ok(
      replayed.some((message) => message.type === 'ok' && message.diagnostics.some((d) => d.code === 'AVX_W03')),
      'each reloaded page is handed the build warnings',
    );
  }
  const stranger = sseMessages(connect(cli).frames);
  assert.deepStrictEqual(stranger.map((m) => m.type), ['connected'],
    'a page that was not reloaded is not handed the warnings');

  // No page is connected when the rebuild reloads: nothing is held, so a page
  // loaded later does not get warnings from a reload it never received.
  cli.liveReloadClients = [];
  const hashesBefore = cli.liveReloadHashes;
  fs.writeFileSync(componentPath, `${component}<input data-ax-bind="lonely" />\n`);
  await waitFor(() => cli.liveReloadHashes !== hashesBefore, 'the rebuild completes with no page connected');
  const unrelated = sseMessages(connect(cli).frames);
  assert.deepStrictEqual(unrelated.map((m) => m.type), ['connected'],
    'a page loaded after an unobserved reload is not handed the warnings');

  console.log = originalLog;
  console.warn = originalWarn;
  console.error = originalError;
  console.log('Build warnings survive the reload that follows their rebuild.');
} catch (error) {
  console.log = originalLog;
  console.warn = originalWarn;
  console.error = originalError;
  console.error(error);
  process.exitCode = 1;
} finally {
  if (watcher) watcher.close();
  fs.rmSync(baseDir, { recursive: true, force: true });
}
