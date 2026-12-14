/**
 * Direct unit tests for the extracted ComponentParser modules under lib/compiler/parser/.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { AppModel } from '../../lib/compiler/atlas/AppModel.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import { TemplateValidationError } from '../../lib/compiler/errors/index.js';
import {
  recordWarnings,
  unitCacheKey,
  captureBaseline,
  captureUnit,
  canReplayUnit,
  replayUnit,
} from '../../lib/compiler/parser/incrementalUnit.js';
import { scanCssBlocks, scopeTopLevelKeyframes, absorbCssBlocks } from '../../lib/compiler/parser/extract/cssBlocks.js';
import { extractGlobalStyleDefs, extractStylesAndVars } from '../../lib/compiler/parser/extract/styles.js';
import { extractContracts } from '../../lib/compiler/parser/extract/contracts.js';
import { classNameFromPath, extractState } from '../../lib/compiler/parser/extract/state.js';
import { extractComputed } from '../../lib/compiler/parser/extract/computed.js';
import { extractMethods } from '../../lib/compiler/parser/extract/methods.js';
import {
  extractActionModifiers,
  preprocessTemplate,
  extractTemplate,
} from '../../lib/compiler/parser/extract/template.js';
import { extractTemplateDependencies, resolveBridgeBindings } from '../../lib/compiler/parser/extract/dependencies.js';
import {
  resourceBodies,
  actionCalledBy,
  collectImportBindings,
  buildAtomicSpec,
  validateUnitContracts,
  recordUnitMetadata,
  emitUnit,
} from '../../lib/compiler/parser/emitUnit.js';
import { extractRootIdentifiers } from '../../lib/compiler/parser/identifiers.js';
import { parseHTML } from '../../lib/compiler/parser/htmlTree.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';

/** @typedef {{code: string, severity: string, message: string, file: string|null, line?: number, column?: number}} DiagnosticRecord */

/**
 * Runs a test callback with an isolated temporary directory that is always removed afterwards.
 * @param {(dir: string) => void} fn - Callback receiving the temporary directory path.
 */
function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-parser-modules-'));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Writes relative files under `rootDir`, creating parent directories as needed.
 * @param {string} rootDir - Target directory.
 * @param {Record<string, string>} files - Map of relative paths to file contents.
 */
function writeFiles(rootDir, files) {
  for (const [relative, contents] of Object.entries(files)) {
    const target = path.join(rootDir, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
}

console.log('Testing extracted ComponentParser parser modules...');

// 1. lib/compiler/parser/incrementalUnit.js
{
  // recordWarnings captures logger.warn args and restores transports even on throw
  const initialTransports = logger.config.transports;
  const sink = [];
  const returned = recordWarnings(sink, () => {
    logger.warn('AVX_TEST', { detail: 42 });
    return 'ok';
  });
  assert.equal(returned, 'ok');
  assert.equal(sink.length, 1);
  assert.deepEqual(sink[0], ['AVX_TEST', { detail: 42 }]);
  assert.equal(logger.config.transports, initialTransports);

  assert.throws(
    () =>
      recordWarnings([], () => {
        throw new Error('boom');
      }),
    /boom/,
  );
  assert.equal(logger.config.transports, initialTransports);

  withTempDir((dir) => {
    const compPath = path.join(dir, 'src', 'components', 'card', 'card.component.js');
    const cssPath = path.join(dir, 'src', 'components', 'card', 'card.component.css');
    const missingPath = path.join(dir, 'src', 'components', 'missing', 'missing.component.js');

    writeFiles(dir, {
      'src/components/card/card.component.js': '<state count="0" />\n<template><div>{{ count }}</div></template>\n',
      'src/components/card/card.component.css': '<@css>\nbox {\n  color: red;\n}\n</@css>\n',
    });

    // Unreadable file returns key: null and leaves pre-passed environmentFingerprint untouched
    const missing = unitCacheKey(missingPath, 'component', {
      rootDir: dir,
      sessionFingerprint: 'sess-1',
      environmentFingerprint: 'sentinel-env',
    });
    assert.equal(missing.key, null);
    assert.equal(missing.environmentFingerprint, 'sentinel-env');

    const baseOpts = {
      rootDir: dir,
      bridges: new Map([
        ['/b.js', { name: 'Store', state: { n: 1 }, computed: {}, actions: {}, getters: {}, events: [] }],
      ]),
      componentNames: new Set(['Card']),
      routeParams: new Map([['Home', new Set(['id'])]]),
      production: false,
      customVoidTags: ['x-icon'],
      sessionFingerprint: 'sess-1',
    };
    const k1 = unitCacheKey(compPath, 'component', baseOpts);
    const k2 = unitCacheKey(compPath, 'component', { ...baseOpts, environmentFingerprint: k1.environmentFingerprint });
    assert.ok(typeof k1.key === 'string' && k1.key.length > 0);
    assert.equal(k1.key, k2.key);

    // Cache-miss invalidation across source, CSS, type, production, customVoidTags, and session
    assert.notEqual(unitCacheKey(compPath, 'page', { ...baseOpts, environmentFingerprint: null }).key, k1.key);
    assert.notEqual(
      unitCacheKey(compPath, 'component', { ...baseOpts, production: true, environmentFingerprint: null }).key,
      k1.key,
    );
    assert.notEqual(
      unitCacheKey(compPath, 'component', { ...baseOpts, customVoidTags: ['x-badge'], environmentFingerprint: null })
        .key,
      k1.key,
    );
    assert.notEqual(
      unitCacheKey(compPath, 'component', {
        ...baseOpts,
        sessionFingerprint: 'sess-2',
        environmentFingerprint: k1.environmentFingerprint,
      }).key,
      k1.key,
    );

    fs.writeFileSync(cssPath, '<@css>\nbox {\n  color: blue;\n}\n</@css>\n');
    const kAfterCss = unitCacheKey(compPath, 'component', {
      ...baseOpts,
      environmentFingerprint: k1.environmentFingerprint,
    });
    assert.notEqual(kAfterCss.key, k1.key);

    fs.writeFileSync(compPath, '<state count="1" />\n<template><div>{{ count }}</div></template>\n');
    const kAfterSrc = unitCacheKey(compPath, 'component', {
      ...baseOpts,
      environmentFingerprint: k1.environmentFingerprint,
    });
    assert.notEqual(kAfterSrc.key, kAfterCss.key);
  });

  // captureBaseline -> captureUnit -> canReplayUnit -> replayUnit
  const styleProcessor = new StyleProcessor();
  const referencedComponents = new Set(['BaselineComp']);
  const locations = new Map([['BaselineComp', { name: 'BaselineComp', file: 'base.js', state: {} }]]);
  const moduleMeta = new Map([['/base.js', { className: 'BaselineComp' }]]);
  const atlasUnits = [{ name: 'BaselineComp', kind: 'component' }];
  const renderFallbacks = [{ name: 'BaselineComp', reason: 'prior', detail: 'x' }];
  const expressionGaps = [{ name: 'BaselineComp', filePath: '/base.js', refusals: [], gaps: [] }];

  styleProcessor.addGlobalCSS('.baseline { color: black; }', '/base.css', 1);

  const before = captureBaseline({
    styleProcessor,
    referencedComponents,
    locations,
    moduleMeta,
    atlasUnits,
    renderFallbacks,
    expressionGaps,
  });

  // Mutate unit-specific delta onto all channels
  const desBlocks = {};
  extractStylesAndVars('<@css>\nbox {\n  color: teal;\n}\n</@css>', desBlocks, '/card.css', 'Card', { styleProcessor });
  styleProcessor.process('<div @css box>ok</div>', desBlocks, 'Card', '/card.css', []);
  referencedComponents.add('Badge');
  locations.set('Card', { name: 'Card', file: 'card.js', state: { count: 1 } });
  moduleMeta.set('/card.js', {
    importedLocals: ['fmt'],
    className: 'Card',
    isPage: false,
    imports: [],
    bridgeBindings: [],
  });
  const atlasInput = {
    name: 'Card',
    kind: 'component',
    filePath: '/project/src/components/card.component.js',
    rootDir: '/project',
    content: '<state count="0" />\n<template><div @css box>ok</div></template>',
    state: { count: 0 },
    computed: {},
    methods: {},
    resources: {},
    contracts: new Set(),
    actionModifiers: {},
    bridgeBindings: [],
    provide: [],
    inject: [],
  };
  atlasUnits.push({ name: 'Card', filePath: atlasInput.filePath, content: atlasInput.content, kind: 'component' });
  renderFallbacks.push({ name: 'Card', reason: 'test', detail: 'd' });
  expressionGaps.push({ name: 'Card', filePath: '/card.js', refusals: [], gaps: [{ source: 'x', line: 1 }] });

  const capturedWarnings = [];
  const unitOutput = recordWarnings(capturedWarnings, () => {
    logger.warn('UNIT_REPLAY_WARN', 123);
    return 'class Card extends AvenxComponent {}';
  });

  const cachedUnit = captureUnit(before, unitOutput, capturedWarnings, {
    styleProcessor,
    referencedComponents,
    locations,
    moduleMeta,
    atlasUnits,
    renderFallbacks,
    expressionGaps,
    lastAtlasInput: atlasInput,
  });

  assert.deepEqual(cachedUnit.referencedComponents, ['Badge']);
  assert.equal(cachedUnit.locations.length, 1);
  assert.equal(cachedUnit.locations[0][0], 'Card');
  assert.equal(cachedUnit.moduleMeta.length, 1);
  assert.equal(cachedUnit.moduleMeta[0][0], '/card.js');
  assert.equal(cachedUnit.atlasUnits.length, 1);
  assert.equal(cachedUnit.renderFallbacks.length, 1);
  assert.equal(cachedUnit.expressionGaps.length, 1);

  const freshStyles = new StyleProcessor();
  const freshRefs = new Set();
  const freshLocs = new Map();
  const freshMeta = new Map();
  const freshFallbacks = [];
  const freshGaps = [];
  const freshAtlasUnits = [];
  const freshModel = new AppModel({ rootDir: '/project' });

  assert.equal(canReplayUnit(cachedUnit, { styleProcessor: freshStyles }), true);
  assert.equal(canReplayUnit(cachedUnit, { styleProcessor }), false);

  const replayedWarnings = [];
  const replayedOut = recordWarnings(replayedWarnings, () =>
    replayUnit(cachedUnit, {
      styleProcessor: freshStyles,
      referencedComponents: freshRefs,
      locations: freshLocs,
      moduleMeta: freshMeta,
      renderFallbacks: freshFallbacks,
      expressionGaps: freshGaps,
      model: freshModel,
      bridges: new Map(),
      atlasUnits: freshAtlasUnits,
    }),
  );

  assert.equal(replayedOut, 'class Card extends AvenxComponent {}');
  assert.deepEqual(replayedWarnings, [['UNIT_REPLAY_WARN', 123]]);
  assert.ok(freshRefs.has('Badge'));
  assert.equal(freshLocs.get('Card').name, 'Card');
  assert.equal(freshMeta.get('/card.js').className, 'Card');
  assert.equal(freshFallbacks.length, 1);
  assert.equal(freshGaps.length, 1);
  assert.equal(freshAtlasUnits.length, 1);
  assert.ok(freshModel.nodes.has('component:Card'));
  assert.ok(freshStyles.getGlobalStyles().includes('color: teal'));
  assert.equal(canReplayUnit(cachedUnit, { styleProcessor: freshStyles }), false);

  console.log('  ✅ incrementalUnit.js direct tests passed');
}

// 2. lib/compiler/parser/extract/cssBlocks.js
{
  const cssInner = [
    '',
    '@import "tokens.css";',
    '',
    'box {',
    '  content: "{braces}";',
    '  color: red;',
    '}',
    '',
    '@media (max-width: 600px) {',
    '  box {',
    '    color: blue;',
    '  }',
    '}',
    '',
    '@keyframes pulse {',
    '  from { opacity: 0; }',
    '  to { opacity: 1; }',
    '}',
  ].join('\n');

  const scanned = scanCssBlocks(cssInner);
  assert.equal(scanned[0].name, '@import "tokens.css";');
  assert.equal(scanned[0].braceless, true);
  assert.equal(scanned[1].name, 'box');
  assert.equal(scanned[1].lineOffset, 3);
  assert.equal(scanned[2].name, '@media (max-width: 600px)');
  assert.equal(scanned[2].lineOffset, 8);
  assert.equal(scanned[3].name, '@keyframes pulse');
  assert.equal(scanned[3].lineOffset, 14);

  const sp = new StyleProcessor();
  const directBlocks = {};
  const scopedKf = scopeTopLevelKeyframes(sp, scanned[3], directBlocks, 'BoxCard');
  const scopedName = directBlocks._topLevelKeyframes.get('pulse');
  assert.ok(scopedName && scopedName.startsWith('pulse-'));
  assert.ok(scopedKf.startsWith(`@keyframes ${scopedName}`));

  const absorbedBlocks = {};
  const absorbedSp = new StyleProcessor();
  const baseLine = 5;
  absorbCssBlocks(absorbedSp, scanned, absorbedBlocks, '/box.component.css', baseLine, '', [], 'BoxCard');
  assert.ok(absorbedBlocks.box.includes('content: "{braces}"'));
  assert.ok(absorbedBlocks.box.includes('@media (max-width: 600px)'));
  assert.equal(absorbedBlocks._sourceMapInfo.box.startLine, baseLine + 3);
  assert.ok(absorbedBlocks._topLevelKeyframes.has('pulse'));
  assert.ok(absorbedSp.getGlobalStyles().includes('@import "tokens.css";'));
  assert.ok(absorbedSp.getGlobalStyles().includes(`@keyframes ${absorbedBlocks._topLevelKeyframes.get('pulse')}`));

  console.log('  ✅ extract/cssBlocks.js direct tests passed');
}

// 3. lib/compiler/parser/extract/styles.js
{
  const cssContent = [
    '<@global>',
    '  @def accent #ff5500;',
    '  body { margin: 0; }',
    '</@global>',
    '',
    '<@css>',
    '  panel {',
    '    color: accent;',
    '    animation: glow 1s infinite;',
    '  }',
    '  @keyframes glow {',
    '    from { opacity: 0.2; }',
    '    to { opacity: 1; }',
    '  }',
    '</@css>',
  ].join('\n');

  const defs = extractGlobalStyleDefs(cssContent);
  assert.deepEqual(defs, { accent: '#ff5500' });

  const sp = new StyleProcessor();
  const desBlocks = {};
  extractStylesAndVars(cssContent, desBlocks, '/panel.component.css', 'Panel', { styleProcessor: sp });
  assert.equal(sp.cssVariables.accent, '#ff5500');
  assert.ok(desBlocks.panel.includes('color: accent'));
  assert.equal(desBlocks._sourceMapInfo.panel.startLine, 7);
  assert.equal(desBlocks._sourceMapInfo.panel.sourceFile, '/panel.component.css');
  assert.ok(desBlocks._topLevelKeyframes.has('glow'));
  assert.ok(sp.getGlobalStyles().includes('body { margin: 0; }'));

  console.log('  ✅ extract/styles.js direct tests passed');
}

// 4. lib/compiler/parser/extract/contracts.js
{
  const src = `
    <contract static />
    <@contract isolated />
    <state count="0" />
    <template><div>ok</div></template>
  `;
  const contracts = extractContracts(src);
  assert.ok(contracts instanceof Set);
  assert.ok(contracts.has('static'));
  assert.ok(contracts.has('isolated'));

  console.log('  ✅ extract/contracts.js direct tests passed');
}

// 5. lib/compiler/parser/extract/state.js
{
  assert.equal(classNameFromPath('/a/b/user-profile.component.js'), 'UserProfile');
  assert.equal(classNameFromPath('/a/b/checkout_summary.page.js'), 'CheckoutSummary');

  const state = extractState(
    '<state count="2" items="[1, 2]" />\n<template><div /></template>',
    '/tmp/demo.component.js',
  );
  assert.deepEqual(state, { count: 2, items: [1, 2] });

  /** @type {DiagnosticRecord[]} */
  const records = [];
  const dupContent = '<state a="1" />\n<div />\n<state b="2" />\n<template><div /></template>';
  extractState(dupContent, '/tmp/dup.component.js', {
    diagnostics: (record) => records.push(record),
  });
  const dupDiag = records.find((r) => r.code === AvenxErrorCodes.COMPILER_MULTIPLE_STATE_TAGS);
  assert.ok(dupDiag, 'Expected duplicate <state> diagnostic');
  assert.equal(dupDiag.line, 3);
  assert.equal(dupDiag.column, 1);

  console.log('  ✅ extract/state.js direct tests passed');
}

// 6. lib/compiler/parser/extract/computed.js
{
  const computed = extractComputed(
    '<state count="1" />\n<computed name="doubled" value="count * 2" />\n<computed name="label" value="`n=${count}`" />',
  );
  assert.deepEqual(computed, { doubled: 'count * 2', label: '`n=${count}`' });

  console.log('  ✅ extract/computed.js direct tests passed');
}

// 7. lib/compiler/parser/extract/methods.js
{
  const extracted = extractMethods(
    '<action name="increment">count += 1;</action>\n<template><button /></template>',
    'Counter',
    '/tmp/counter.component.js',
  );
  assert.deepEqual(extracted, { increment: 'count += 1;' });

  /** @type {DiagnosticRecord[]} */
  const reservedWarnings = [];
  const reservedContent =
    '<state count="0" />\n\n  <action name="mount">count += 1;</action>\n<template><div /></template>';
  extractMethods(reservedContent, 'BadMethod', '/tmp/bad-method.component.js', {
    diagnostics: (record) => reservedWarnings.push(record),
  });
  const collision = reservedWarnings.find((r) => r.code === AvenxErrorCodes.COMPONENT_METHOD_RESERVED_KEY_COLLISION);
  assert.ok(collision, 'Expected reserved method collision warning');
  assert.equal(collision.line, 3);
  assert.equal(collision.column, 3);

  /** @type {DiagnosticRecord[]} */
  const bareDollarWarnings = [];
  const bareDollarContent =
    '<state count="0" />\n<action name="cleanup">\n  $destroy();\n</action>\n<template><div /></template>';
  extractMethods(bareDollarContent, 'Nav', '/tmp/nav.component.js', {
    diagnostics: (record) => bareDollarWarnings.push(record),
  });
  const bareDollar = bareDollarWarnings.find((r) => r.code === AvenxErrorCodes.COMPILER_BARE_DOLLAR_MEMBER);
  assert.ok(bareDollar, 'Expected bare dollar member warning');
  assert.equal(bareDollar.line, 3);

  console.log('  ✅ extract/methods.js direct tests passed');
}

// 8. lib/compiler/parser/extract/template.js
{
  const modifiers = extractActionModifiers(
    '<action name="save" atomic onConflict="safe">doSave();</action>\n<action name="ping">ok();</action>',
  );
  assert.deepEqual(modifiers, { save: { atomic: true, onConflict: 'safe' } });

  const preprocessed = preprocessTemplate('<template lang="custom"><p>raw</p></template>', '/tmp/a.component.js', {
    config: {
      preprocessors: {
        custom: (src, meta) => {
          assert.equal(meta.lang, 'custom');
          return src.replace('raw', 'cooked');
        },
      },
    },
  });
  assert.equal(preprocessed, '<p>cooked</p>');

  const sp = new StyleProcessor();
  let semanticSeen = null;
  const tplSrc = [
    '<state ok="true" items="[]" />',
    '<template>',
    '  <!-- strip this comment -->',
    '  <div title="<!-- keep in attribute -->">',
    '    <@for item in items key="item"><span>{{ item }}</span></@for>',
    '  </div>',
    '</template>',
  ].join('\n');

  const out = extractTemplate(
    tplSrc,
    {},
    'Demo',
    '/tmp/demo.component.js',
    { ok: true, items: [] },
    {},
    {},
    {},
    [],
    null,
    {
      styleProcessor: sp,
      explicitConfig: true,
      config: {},
      onSemanticTemplate: (s) => {
        semanticSeen = s;
      },
    },
  );

  assert.ok(!out.includes('strip this comment'));
  assert.ok(out.includes('title="<!-- keep in attribute -->"'));
  assert.ok(semanticSeen && semanticSeen.includes('<@for'));
  assert.ok(out.includes('data-ax-for="items"'));

  const malformedSrc = '<template>\n  <div>\n    <!-- unterminated\n  </div>\n</template>';
  assert.throws(
    () =>
      extractTemplate(malformedSrc, {}, 'Broken', '/tmp/broken.component.js', {}, {}, {}, {}, [], null, {
        styleProcessor: sp,
        explicitConfig: true,
        config: {},
      }),
    (err) => {
      assert.ok(err instanceof TemplateValidationError);
      assert.equal(err.code, AvenxErrorCodes.COMPILER_MALFORMED_TEMPLATE);
      assert.ok(err.line >= 1 && err.column >= 1);
      return true;
    },
  );

  console.log('  ✅ extract/template.js direct tests passed');
}

// 9. lib/compiler/parser/extract/dependencies.js
{
  const tpl = `
    <div :class="isActive" @click="clickOnly(ignoredArg)">
      {{ Math.max(count, itemId) }} {{ doubled }} {{ formatLabel(itemId) }} {{ userData }} {{ $route.path }} {{ bridgeStore.total }}
    </div>
  `;
  const deps = extractTemplateDependencies(
    tpl,
    { count: 0, itemId: 1, isActive: true, unused: 9, ignoredArg: 2 },
    { doubled: 'count * 2' },
    { formatLabel: 'return "";', clickOnly: 'x = 1;' },
    { userData: '() => {}' },
    ['bridgeStore'],
    extractRootIdentifiers,
  );
  assert.deepEqual(deps, ['bridgeStore', 'count', 'doubled', 'formatLabel', 'isActive', 'itemId', 'userData']);
  assert.equal(extractTemplateDependencies('<div data-ax-html="rawHtml"></div>'), null);

  withTempDir((dir) => {
    writeFiles(dir, {
      'src/bridges/cart.bridge.js':
        "import { bridge } from 'avenx-core';\nexport default bridge({ state: { total: 0 }, actions: { add() {} } });\n",
      'src/components/view.component.js':
        "import cart from '../bridges/cart.bridge.js';\n<template><div /></template>\n",
    });

    const bridges = new Map();
    const viewPath = path.join(dir, 'src/components/view.component.js');
    const viewContent = fs.readFileSync(viewPath, 'utf-8');
    const resolved = resolveBridgeBindings(viewPath, viewContent, 'View', new Set(), bridges);
    assert.equal(resolved.length, 1);
    assert.equal(resolved[0].local, 'cart');
    assert.equal(bridges.size, 1);

    assert.throws(
      () => resolveBridgeBindings(viewPath, viewContent, 'View', new Set(['isolated']), bridges),
      (err) => err.code === AvenxErrorCodes.COMPILER_BRIDGE_ISOLATED_IMPORT,
    );
  });

  console.log('  ✅ extract/dependencies.js direct tests passed');
}

// 10. lib/compiler/parser/emitUnit.js
{
  assert.equal(actionCalledBy('save(item.id)', { save: 'x = 1;' }), 'save');
  assert.equal(actionCalledBy('other()', { save: 'x = 1;' }), null);
  assert.equal(actionCalledBy('a(); b();', { a: '1', b: '2' }), null);

  const resBodies = resourceBodies({
    users: { handler: '() => fetch("/users")' },
    empty: { handler: '   ' },
  });
  assert.equal(typeof resBodies.users, 'string');
  assert.equal(Object.hasOwn(resBodies, 'empty'), false);

  const importSrc = [
    "import { AvenxComponent } from 'avenx-core';",
    "import store from '../bridges/store.bridge.js';",
    "import formatPrice, { currency as curr } from '../utils/format.js';",
    "import * as helpers from '../utils/helpers.js';",
  ].join('\n');
  assert.deepEqual(collectImportBindings(importSrc, ['store']), ['formatPrice', 'curr', 'helpers']);

  assert.deepEqual(
    buildAtomicSpec({ save: { atomic: true, onConflict: 'drop' }, ignore: { atomic: false } }, { save: 'x = 1;' }),
    {
      save: { onConflict: 'drop' },
    },
  );

  const contractAst = parseHTML('<div @click="missing()">{{ count }}</div>', []);
  let collectedContractErr = null;
  const stoppedEarly = validateUnitContracts(
    contractAst,
    '<div @click="missing()">{{ count }}</div>',
    {
      name: 'Widget',
      filePath: '/project/src/components/widget.component.js',
      content: '<contract strictActions />\n<state count="0" />\n<template><div /></template>',
      contracts: new Set(['strictActions']),
      state: { count: 0 },
      computed: {},
      methods: {},
      resources: {},
      config: null,
    },
    {
      validateOnly: true,
      collect: (err) => {
        collectedContractErr = err;
      },
      raise: (err) => {
        if (!collectedContractErr) collectedContractErr = err;
      },
    },
  );
  assert.equal(stoppedEarly, true);

  const unit = {
    name: 'OrderSummary',
    isPage: false,
    kind: 'component',
    filePath: '/project/src/components/order-summary.component.js',
    rootDir: '/project',
    content: [
      "import formatPrice from '../utils/format.js';",
      '<state count="1" />',
      '<computed name="doubled" value="count * 2" />',
      '<action name="save">count += 1;</action>',
      '<provide theme="light" />',
      '<inject locale />',
      '<template><div>{{ count }} {{ doubled }}</div></template>',
    ].join('\n'),
    state: { count: 1 },
    computed: { doubled: 'count * 2' },
    methods: { save: 'count += 1;' },
    resources: {},
    contracts: new Set(['strict']),
    actionModifiers: { save: { atomic: true, onConflict: 'queue' } },
    bridgeBindings: [],
    provide: ['theme'],
    inject: ['locale'],
  };

  const locations = new Map();
  const atlasUnits = [];
  const model = new AppModel({ rootDir: '/project' });
  const atlasInput = recordUnitMetadata(unit, { locations, model, bridges: new Map(), atlasUnits });
  assert.ok(locations.has('OrderSummary'));
  assert.equal(atlasUnits.length, 1);
  assert.equal(atlasInput.name, 'OrderSummary');
  assert.ok(model.nodes.has('component:OrderSummary'));

  const renderFallbacks = [];
  const expressionGaps = [];
  const moduleMeta = new Map();
  const emitted = emitUnit(
    {
      ...unit,
      displayPath: 'src/components/order-summary.component.js',
      styles: { accent: '#000' },
      importedLocals: ['formatPrice'],
      template: '<div>{{ count }} {{ doubled }}</div>',
      templateDeps: ['count', 'doubled'],
      exprLocations: { locations: [{ expr: 'count', line: 7, column: 16 }] },
      rendered: { program: null, expressions: [], statements: [] },
      voidTags: [],
      production: false,
    },
    { renderFallbacks, expressionGaps, moduleMeta },
  );

  // Generated class JS parses cleanly as valid JavaScript
  assert.doesNotThrow(() => new vm.Script(emitted));
  assert.ok(emitted.includes('class OrderSummary extends AvenxComponent'));
  assert.ok(emitted.includes('provide = ["theme"];'));
  assert.ok(emitted.includes('inject = ["locale"];'));
  assert.ok(emitted.includes('OrderSummary.__source = '));
  assert.ok(emitted.includes('OrderSummary.__axExprLocations = '));
  assert.deepEqual(moduleMeta.get(path.resolve(unit.filePath)).importedLocals, ['formatPrice']);
  assert.equal(moduleMeta.get(path.resolve(unit.filePath)).className, 'OrderSummary');
  assert.equal(moduleMeta.get(path.resolve(unit.filePath)).isPage, false);
  assert.equal(renderFallbacks.length, 0);
  assert.equal(expressionGaps.length, 0);

  console.log('  ✅ emitUnit.js direct tests passed');
}

console.log('✅ All ComponentParser module direct tests passed!');
