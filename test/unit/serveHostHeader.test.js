/**
 * @file serveHostHeader.test.js
 * @description The dev server refuses a request whose Host names a foreign domain.
 *
 * DNS rebinding makes a page on an attacker's domain reach the dev server under
 * that domain's name, so the file server must check `Host` before serving.
 * The unit checks cover the helper; the end-to-end checks send real requests
 * through the listener, so removing the check from `requestListener` fails them.
 */
import assert from 'node:assert';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AvenxCLI } from '../../bin/cli.js';
import { isAllowedHostHeader, serveProject } from '../../bin/commands/serve.js';

const bin = fileURLToPath(new URL('../../bin/avenx.js', import.meta.url));
const oldNodeEnv = process.env.NODE_ENV;
process.env.NODE_ENV = 'test';

/**
 * Sends one request to the local server with an explicit Host header.
 * @param {number} port - The port the server listens on.
 * @param {string} method - HTTP method.
 * @param {string} requestPath - URL path.
 * @param {object} headers - Request headers, including Host.
 * @param {string} [body] - Request body.
 * @returns {Promise<{status: number, body: string}>}
 */
function send(port, method, requestPath, headers, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path: requestPath, headers },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { text += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, body: text }));
        res.on('error', reject);
      },
    );
    req.setTimeout(5000, () => req.destroy(new Error('request timed out')));
    req.on('error', reject);
    req.end(body);
  });
}

/**
 * Runs the request-level checks against a real dev server.
 * @returns {Promise<void>}
 */
async function checkListener() {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-host-'));
  try {
    fs.writeFileSync(path.join(baseDir, 'package.json'), '{"name":"host-test","type":"module"}');
    execFileSync(process.execPath, [bin, 'init'], { cwd: baseDir, stdio: 'pipe' });
    const cli = new AvenxCLI({ baseDir });
    cli.traceEnabled = true;
    cli.config.server.liveReload = false;
    const server = serveProject(cli, 0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const port = server.address().port;
      const foreign = `attacker.example:${port}`;
      const json = { 'Content-Type': 'application/json' };

      console.log('🧪 Requests with a foreign Host are refused by the listener');
      const source = await send(port, 'GET', '/src/main.app.js', { Host: foreign });
      assert.strictEqual(source.status, 403, 'source read with foreign Host');
      assert.strictEqual(source.body.includes('export'), false, 'source body must not leak');
      const config = await send(port, 'GET', '/avenx.config.json', { Host: foreign });
      assert.strictEqual(config.status, 403, 'config read with foreign Host');
      const rebind = await send(port, 'POST', '/__avenx/trace', {
        ...json, Host: foreign, Origin: `http://${foreign}`,
      }, '{"id":"probe-rebind","nodes":[]}');
      assert.strictEqual(rebind.status, 403, 'trace upload after rebinding');
      const crossSite = await send(port, 'POST', '/__avenx/trace', {
        ...json, Host: `127.0.0.1:${port}`, Origin: 'http://attacker.example',
      }, '{"id":"probe-cross","nodes":[]}');
      assert.strictEqual(crossSite.status, 403, 'cross-site trace upload');
      const traces = path.join(baseDir, '.avenx', 'traces');
      assert.ok(!fs.existsSync(path.join(traces, 'probe-rebind.json')), 'rebound trace must not be written');
      assert.ok(!fs.existsSync(path.join(traces, 'probe-cross.json')), 'cross-site trace must not be written');

      console.log('🧪 The same requests under a local Host are served');
      const local = { Host: `localhost:${port}` };
      assert.strictEqual((await send(port, 'GET', '/', local)).status, 200, 'page with local Host');
      const sourceLocal = await send(port, 'GET', '/src/main.app.js', local);
      assert.strictEqual(sourceLocal.status, 200, 'source read with local Host');
      const accepted = await send(port, 'POST', '/__avenx/trace', {
        ...json, Host: `localhost:${port}`, Origin: `http://localhost:${port}`,
      }, '{"id":"probe-local","nodes":[]}');
      assert.strictEqual(accepted.status, 200, 'trace upload with local Host and Origin');
    } finally {
      cli._watcher?.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
}

try {
  console.log('🧪 Local host names, loopback and this machine\'s addresses are accepted');
  assert.strictEqual(isAllowedHostHeader('localhost:3917', 'localhost'), true, 'localhost');
  assert.strictEqual(isAllowedHostHeader('app.localhost:3917', 'localhost'), true, '*.localhost');
  assert.strictEqual(isAllowedHostHeader('127.0.0.1:3917', 'localhost'), true, 'IPv4 loopback');
  assert.strictEqual(isAllowedHostHeader('[::1]:3917', 'localhost'), true, 'IPv6 loopback');
  assert.strictEqual(isAllowedHostHeader('dev.internal:3917', 'dev.internal'), true, 'configured name');
  assert.strictEqual(isAllowedHostHeader(`${os.hostname()}:3917`, '0.0.0.0'), true, 'machine host name');
  const ownAddress = Object.values(os.networkInterfaces())
    .flat()
    .find((entry) => entry && !entry.internal && entry.family === 'IPv4');
  if (ownAddress) {
    assert.strictEqual(isAllowedHostHeader(`${ownAddress.address}:3917`, '0.0.0.0'), true, 'interface address');
  } else {
    console.log('  (no external IPv4 interface here; interface-address case skipped)');
  }

  console.log('🧪 Foreign host names and other IP literals are refused');
  assert.strictEqual(isAllowedHostHeader('attacker.example:3917', 'localhost'), false, 'rebinding name');
  assert.strictEqual(isAllowedHostHeader('attacker.example:3917', '127.0.0.1'), false, 'rebinding name, IP bind');
  assert.strictEqual(isAllowedHostHeader('localhost.attacker.example:3917', 'localhost'), false, 'suffix trick');
  assert.strictEqual(isAllowedHostHeader('localhost@attacker.example:3917', 'localhost'), false, 'userinfo trick');
  assert.strictEqual(isAllowedHostHeader('dev.internal:3917', 'localhost'), false, 'name not configured');
  assert.strictEqual(isAllowedHostHeader('203.0.113.7:3917', '0.0.0.0'), false, 'public IP literal');
  assert.strictEqual(isAllowedHostHeader('203.0.113.7:3917', '127.0.0.1'), false, 'public IP literal, loopback bind');
  assert.strictEqual(isAllowedHostHeader(undefined, 'localhost'), false, 'missing Host');
  assert.strictEqual(isAllowedHostHeader('not a host:3917', 'localhost'), false, 'malformed');

  await checkListener();

  console.log('  ✅ Host header tests passed!');
} catch (error) {
  console.error('❌ Host header tests failed:', error);
  process.exitCode = 1;
} finally {
  if (oldNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = oldNodeEnv;
}
