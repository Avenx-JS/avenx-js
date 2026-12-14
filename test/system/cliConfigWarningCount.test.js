import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const bin = fileURLToPath(new URL('../../bin/avenx.js', import.meta.url));
const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-config-warnings-'));

try {
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'avenx.config.json'),
    JSON.stringify({ warnings: { AVX_W999: 'off', AVX_W998: 'off' }, totallyUnknownKey: true }),
  );
  fs.writeFileSync(path.join(root, 'src', 'alpha.component.js'), '<p>Example</p>\n');

  const warnings = [
    'Unknown warning code "AVX_W999"',
    'Unknown warning code "AVX_W998"',
    'Unknown configuration option "totallyUnknownKey"',
  ];
  const counts = [];
  for (const command of ['check', 'stats', 'atlas', 'build', 'doctor']) {
    const result = spawnSync(process.execPath, [bin, command], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
    });
    assert.ifError(result.error);
    const output = `${result.stdout}\n${result.stderr}`;
    for (const warning of warnings) {
      const count = output.split(warning).length - 1;
      if (count !== 1) counts.push(`${command}: ${warning} printed ${count} times`);
    }
    if (command === 'doctor') {
      assert.match(output, /Unrecognized config field "totallyUnknownKey"/);
    }
  }
  assert.deepEqual(counts, []);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
