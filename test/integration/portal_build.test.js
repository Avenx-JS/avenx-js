import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../helpers/register-happy-dom.js';

import AvenxCompiler from '../../lib/compiler.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';

function withTempProject(files, run) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-portal-build-')));
  const prevWarn = logger.warn;
  const warnings = [];
  logger.warn = (...args) => warnings.push(args.map(String).join(' '));
  try {
    fs.writeFileSync(path.join(root, 'avenx.config.json'), JSON.stringify({ srcDir: 'src', distDir: 'dist' }));
    for (const [rel, content] of Object.entries(files)) {
      const full = path.join(root, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    }
    return run({ root, warnings });
  } finally {
    logger.warn = prevWarn;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

console.log('🧪 Testing build-time <@portal> validation and compilation...');

// 1. Existing target in index.html + template compiles without AVX_W81 or AVX_W47
withTempProject(
  {
    'index.html': '<!doctype html><html><body><div id="app"></div><div id="overlays"></div></body></html>',
    'src/components/Shell/Shell.component.js': `
<state open="true" />
<div class="shell">
  <div id="in-template-slot"></div>
  <@portal to="body"><p>In body</p></@portal>
  <@portal to="#overlays"><p>In overlays</p></@portal>
  <@portal to="#in-template-slot"><p>In sibling template</p></@portal>
</div>
`,
    'src/index.js': `
import { AvenxApp } from 'avenx-core/runtime';
const app = new AvenxApp({ target: '#app' });
app.mount('Shell');
`,
  },
  ({ root, warnings }) => {
    const compiler = new AvenxCompiler({ rootDir: root });
    compiler.init();
    const res = compiler.build();
    assert.ok(res && res.files.length > 0, 'build completes');
    assert.equal(
      compiler.componentParser.renderFallbacks.length,
      0,
      'components using <@portal> compile without string-renderer fallback (AVX_W47)',
    );
    const w81 = warnings.filter((w) => w.includes('AVX_W81'));
    assert.equal(w81.length, 0, `expected zero AVX_W81 warnings, got: ${w81.join(' | ')}`);
    console.log('  ✅ existing targets in index.html and templates emit no AVX_W81');
  },
);

// 2. Missing static target in index.html emits AVX_W81
withTempProject(
  {
    'index.html': '<!doctype html><html><body><div id="app"></div></body></html>',
    'src/components/MissingModal/MissingModal.component.js': `
<div class="wrap">
  <@portal to="#does-not-exist"><p>Orphan</p></@portal>
</div>
`,
    'src/index.js': `
import { AvenxApp } from 'avenx-core/runtime';
const app = new AvenxApp({ target: '#app' });
app.mount('MissingModal');
`,
  },
  ({ root, warnings }) => {
    const compiler = new AvenxCompiler({ rootDir: root });
    compiler.init();
    compiler.build();
    const w81 = warnings.filter((w) => w.includes('AVX_W81') && w.includes('#does-not-exist'));
    assert.equal(w81.length, 1, `expected AVX_W81 warning for missing #does-not-exist, got: ${warnings.join(' | ')}`);
    console.log('  ✅ missing static target when index.html is known emits AVX_W81');
  },
);

// 3. No index.html -> document unknown, so no AVX_W81 false positive
withTempProject(
  {
    'src/components/LibModal/LibModal.component.js': `
<div class="wrap">
  <@portal to="#host-provided-overlays"><p>Modal</p></@portal>
</div>
`,
    'src/index.js': `
import { AvenxApp } from 'avenx-core/runtime';
const app = new AvenxApp({ target: '#app' });
app.mount('LibModal');
`,
  },
  ({ root, warnings }) => {
    const compiler = new AvenxCompiler({ rootDir: root });
    compiler.init();
    compiler.build();
    const w81 = warnings.filter((w) => w.includes('AVX_W81'));
    assert.equal(w81.length, 0, `expected zero AVX_W81 without index.html, got: ${w81.join(' | ')}`);
    console.log('  ✅ no AVX_W81 emitted when host index.html is not present');
  },
);

console.log('✅ Portal build integration tests passed!');
