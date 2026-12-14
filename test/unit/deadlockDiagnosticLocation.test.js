import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { checkSource } from 'avenx-core/tooling';
import loadConfig from '../../lib/config.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';

const FILE = path.join(os.tmpdir(), 'avenx-deadlock-loc', 'src', 'components', 'home.component.js');
const options = {
  filePath: FILE,
  rootDir: path.dirname(path.dirname(path.dirname(FILE))),
  config: { ...loadConfig(path.dirname(FILE)), warnings: {} },
  componentNames: ['Home'],
};

// An invalid <@deadlock> attribute is reported with the file, line and column
// of its tag, counted in the file rather than in the template left after the
// declarations are removed.
test('AVX_W35 carries the location of the <@deadlock> tag', () => {
  const source = [
    '<state n="0" />',
    '',
    '<div>',
    '  <@deadlock name="a" maxDepth="-3"><p>a</p></@deadlock>',
    '  <@deadlock name="b" action="explode"><p>b</p></@deadlock>',
    '  <@deadlock name="c" isolated="yes"><p>c</p></@deadlock>',
    '</div>',
  ].join('\n');

  const found = checkSource(source, options).filter((r) => r.code === AvenxErrorCodes.COMPILER_DEADLOCK_PARSE_FAILED);
  assert.deepEqual(
    found.map((r) => [r.file, r.line, r.column]),
    [4, 5, 6].map((line) => [FILE, line, 3]),
  );
});
