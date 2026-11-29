/**
 * @file topLevelKeyframes.test.js
 * @description A `@keyframes` declared at the top level of `<@css>` is scoped like a nested one.
 *
 * Two components that each declare `@keyframes spin` at the top level of their
 * stylesheet used to emit the same global `@keyframes spin` into `bundle.css`,
 * and their `animation` declarations kept the bare name. Each component now
 * gets its own scoped name, and the declarations of its own stylesheet refer to it.
 */

import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-top-keyframes-'));

console.log('Testing top-level @keyframes inside <@css> across components...');

{
  const style = new StyleProcessor();
  const parser = new ComponentParser(style);
  const components = [
    {
      name: 'alpha',
      template: '<div @css box>x</div>',
      css: `<@css>
    box {
        animation: spin 1s linear infinite;
    }

    @keyframes spin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
    }
</@css>
`,
    },
    {
      name: 'beta',
      template: '<div @css box>y</div>',
      css: `<@css>
    box {
        animation: spin 2s linear infinite;
    }

    @keyframes spin {
        from { transform: rotate(0deg); }
        to { transform: rotate(180deg); }
    }
</@css>
`,
    },
  ];
  for (const { name, template, css } of components) {
    const dir = path.join(workDir, name);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, `${name}.component.js`), template);
    fs.writeFileSync(path.join(dir, `${name}.component.css`), css);
    parser.parse(path.join(dir, `${name}.component.js`));
  }
  const bundle = style.getGlobalStyles();

  assert.ok(!bundle.includes('@keyframes spin {'), `top-level @keyframes was not scoped:\n${bundle}`);
  const alphaName = bundle.match(
    /@keyframes (spin-[0-9a-f]+) \{\s*from \{ transform: rotate\(0deg\); \}\s*to \{ transform: rotate\(360deg\); \}/,
  );
  const betaName = bundle.match(
    /@keyframes (spin-[0-9a-f]+) \{\s*from \{ transform: rotate\(0deg\); \}\s*to \{ transform: rotate\(180deg\); \}/,
  );
  assert.ok(alphaName && betaName, `each component should emit its own scoped keyframes:\n${bundle}`);
  assert.notStrictEqual(alphaName[1], betaName[1], `the two components must not share a keyframe name:\n${bundle}`);
  assert.ok(
    bundle.includes(`animation: ${alphaName[1]} 1s linear infinite;`),
    `alpha's animation was not rewritten to its scoped name:\n${bundle}`,
  );
  assert.ok(
    bundle.includes(`animation: ${betaName[1]} 2s linear infinite;`),
    `beta's animation was not rewritten to its scoped name:\n${bundle}`,
  );
  console.log('  ✅ each component scopes its top-level @keyframes and its animation references');
}

{
  const style = new StyleProcessor();
  const parser = new ComponentParser(style);
  const dir = path.join(workDir, 'gamma');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'gamma.component.js'), '<div @css box>z</div>');
  fs.writeFileSync(
    path.join(dir, 'gamma.component.css'),
    `<@global>
@keyframes shared-glow {
    from { opacity: 0; }
    to { opacity: 1; }
}
</@global>

<@css>
    box {
        -webkit-animation: pulse 1s linear infinite;
        animation: fade 2s;
        animation-name: later;
    }

    @-webkit-keyframes pulse {
        from { opacity: 0; }
        to { opacity: 1; }
    }

    @keyframes fade {
        from { opacity: 1; }
        to { opacity: 0; }
    }

    @keyframes later {
        from { opacity: 0.5; }
        to { opacity: 0.75; }
    }
</@css>
`,
  );
  const warnings = [];
  let bundle = '';
  const originalWarn = logger.warn;
  logger.warn = (...args) => {
    warnings.push(args.join(' '));
  };
  try {
    parser.parse(path.join(dir, 'gamma.component.js'));
    bundle = style.getGlobalStyles();
  } finally {
    logger.warn = originalWarn;
  }
  assert.ok(
    !warnings.some((text) => text.includes('AVX_W58')),
    `a top-level @-webkit-keyframes must not be reported as an unresolved @def:\n${warnings.join('\n')}`,
  );

  assert.ok(bundle.includes('@keyframes shared-glow {'), `<@global> keyframes must stay unscoped:\n${bundle}`);
  const webkit = bundle.match(/@-webkit-keyframes (pulse-[0-9a-f]+) \{/);
  const fade = bundle.match(/@keyframes (fade-[0-9a-f]+) \{/);
  const later = bundle.match(/@keyframes (later-[0-9a-f]+) \{/);
  assert.ok(
    webkit && fade && later,
    `every top-level keyframe must be scoped, including @-webkit-keyframes:\n${bundle}`,
  );
  assert.ok(
    bundle.includes(`-webkit-animation: ${webkit[1]} 1s linear infinite;`),
    `-webkit-animation was not rewritten to the scoped name:\n${bundle}`,
  );
  assert.ok(bundle.includes(`animation: ${fade[1]} 2s;`), `animation was not rewritten to the scoped name:\n${bundle}`);
  assert.ok(
    bundle.includes(`animation-name: ${later[1]};`),
    `forward-referenced animation-name was not rewritten:\n${bundle}`,
  );
  console.log('  ✅ @-webkit-keyframes, forward references and <@global> keyframes are handled');
}
