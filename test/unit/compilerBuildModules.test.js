/**
 * Direct contracts for the compiler's build collaborators, without AvenxCompiler.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  bundleSizeWarningKb,
  reportBundleStats,
  reportCspPosture,
  reportRenderFallbacks,
  reportExpressionGaps,
  reportAssets,
} from '../../lib/compiler/build/reporting.js';
import { writeStaging, promoteStaging } from '../../lib/compiler/build/staging.js';
import {
  findBridgeFiles,
  findBridgeConsumerFiles,
  readBridgeConsumer,
  collectRouteParams,
  collectComponentNames,
} from '../../lib/compiler/build/discovery.js';
import {
  rewindSettings,
  describeBundleFailure,
  buildEntryModule,
  runBundler,
} from '../../lib/compiler/build/entryModule.js';
import { wrapUnit } from '../../lib/compiler/build/units/shared.js';
import { processBridges, validateBridgeUsage } from '../../lib/compiler/build/units/bridges.js';
import { processGuards } from '../../lib/compiler/build/units/guards.js';
import { processComponents } from '../../lib/compiler/build/units/components.js';
import { processPages } from '../../lib/compiler/build/units/pages.js';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import { AppModel } from '../../lib/compiler/atlas/AppModel.js';
import { BuildError } from '../../lib/compiler/errors/index.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import {
  ResolveError,
  BindingError,
  DynamicImportError,
  ImportMetaError,
  EmitError,
  ModuleParseError,
} from '../../lib/bundler/index.js';

/** @typedef {{code: string, severity: string, message: string, file: string|null, line?: number}} DiagnosticRecord */
/** @typedef {{name: string, file: string, kind: string, lazy?: boolean, chunkPath?: string}} Registration */
/** @typedef {import('../../lib/compiler/build/discovery.js').ConsumerCache} ConsumerCache */
/** @type {DiagnosticRecord[]} */
const diagnostics = [];
/** @type {string[]} */
const messages = [];
/** @type {string[]} */
const events = [];
/** @param {DiagnosticRecord} record */
function receiveDiagnostic(record) {
  diagnostics.push(record);
  events.push(`diagnostic:${record.code}`);
}
const config = { diagnostics: receiveDiagnostic };

function resetReports() {
  diagnostics.length = 0;
  messages.length = 0;
  events.length = 0;
}

/**
 * @param {string} rootDir
 * @param {Record<string, string>} files
 */
function writeFiles(rootDir, files) {
  for (const [relative, source] of Object.entries(files)) {
    const file = path.join(rootDir, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source);
  }
}

/**
 * @param {string} code
 * @returns {(error: unknown) => boolean}
 */
function hasCode(code) {
  return (error) => error instanceof BuildError && error.code === code;
}

/** @param {string} rootDir */
function createParser(rootDir) {
  const parser = new ComponentParser(new StyleProcessor({}, config), undefined, config);
  parser.setRootDir(rootDir);
  parser.setComponentNames(collectComponentNames(path.join(rootDir, 'src')));
  return parser;
}

/** @param {string} rootDir */
function testReporting(rootDir) {
  for (const value of [undefined, null, 0, -1, '10', NaN]) {
    assert.equal(bundleSizeWarningKb({ bundleSizeWarningKb: value }), 600);
  }
  assert.equal(bundleSizeWarningKb({ bundleSizeWarningKb: 1.5 }), 1.5);
  reportBundleStats(null);
  assert.deepEqual(messages, []);
  reportBundleStats({ modulesEmitted: 8, modulesShaken: 2, externals: 1 });
  assert.equal(messages[0], '\nBundled 8 modules · 2 shaken out · 1 from node_modules');
  for (const options of [
    { production: true, cspStrict: false },
    { production: false, cspStrict: false },
    { production: false, cspStrict: true },
  ]) {
    resetReports();
    reportCspPosture(options);
    const script = options.production || options.cspStrict ? "script-src 'self';" : "script-src 'self' 'unsafe-eval';";
    assert.ok(messages[0].includes(script));
    assert.ok(messages.at(-1).includes('styleMountManager.setCspNonce(nonce)'));
    assert.equal(
      messages.some((line) => line.includes('csp.strict: verified')),
      options.cspStrict,
    );
  }

  resetReports();
  const renderFallbacks = [
    { name: 'Zebra', reason: 'unsupported' },
    { name: 'Solo', reason: 'other' },
    { name: 'Alpha', reason: 'unsupported' },
  ];
  const originalFallbacks = structuredClone(renderFallbacks);
  reportRenderFallbacks({ renderFallbacks, config });
  assert.equal(diagnostics[0].code, 'AVX_W47');
  assert.ok(diagnostics[0].message.includes('  unsupported: Alpha, Zebra\n  other: Solo'));
  assert.deepEqual(renderFallbacks, originalFallbacks);

  /** @type {Parameters<typeof reportExpressionGaps>[0]['expressionGaps']} */
  const expressionGaps = [
    {
      name: 'Card',
      filePath: path.join(rootDir, 'src/card.component.js'),
      refusals: [],
      gaps: [{ source: 'items.map(x => x)', reason: 'unsupported', line: 7 }],
    },
  ];
  const expressionOptions = { expressionGaps, rootDir, config, production: true, cspStrict: false };
  resetReports();
  reportExpressionGaps({ ...expressionOptions, forceWarning: true });
  assert.equal(diagnostics[0].code, 'AVX_W48');
  assert.equal(diagnostics[0].severity, 'warning');
  assert.equal(diagnostics[0].file, 'src/card.component.js');
  assert.equal(diagnostics[0].line, 7);
  assert.equal(events[0], 'diagnostic:AVX_W48');
  assert.ok(events[1].startsWith('warn:'));
  assert.throws(() => reportExpressionGaps(expressionOptions), hasCode('AVX_C27'));
  for (const production of [false, true]) {
    assert.throws(
      () => reportExpressionGaps({ ...expressionOptions, production, cspStrict: true, forceWarning: true }),
      hasCode('AVX_C31'),
    );
  }
  assert.throws(
    () =>
      reportExpressionGaps({
        ...expressionOptions,
        cspStrict: true,
        forceWarning: true,
        expressionGaps: [{ ...expressionGaps[0], refusals: [{ source: 'window', reason: 'forbidden' }] }],
      }),
    hasCode('AVX_C21'),
  );

  const staging = path.join(rootDir, 'assets');
  const files = [
    'bundle.js',
    'bundle.css',
    'bundle.js.map',
    'bundle.trace.json',
    'bundle.atlas.json',
    'bundle.stats.json',
  ];
  writeFiles(staging, Object.fromEntries(files.map((file) => [file, 'x'.repeat(2048)])));
  const assetOptions = {
    staging,
    files,
    config: { ...config, bundleSizeWarningKb: 1 },
    traceMapFileName: 'bundle.trace.json',
    atlasMapFileName: 'bundle.atlas.json',
    compositionFileName: 'bundle.stats.json',
  };
  resetReports();
  reportAssets(assetOptions);
  assert.deepEqual(
    diagnostics.map((record) => record.code),
    ['AVX_W01', 'AVX_W01'],
  );
  assert.equal(messages[0], '\nAsset sizes:');
  assert.ok(messages[1].startsWith('bundle.js: 2.00 KB ('));
  assert.ok(messages[1].endsWith('KB gzipped)'));
  assert.ok(events[1].startsWith('info:bundle.js:'));
  assert.equal(events[2], 'diagnostic:AVX_W01');
  resetReports();
  assert.throws(
    () =>
      reportAssets({
        ...assetOptions,
        config: { ...assetOptions.config, warnings: { AVX_W01: 'error' } },
      }),
    hasCode('AVX_W01'),
  );
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].severity, 'error');
  assert.equal(events.at(-1), 'diagnostic:AVX_W01');
}

/** @param {string} rootDir */
function testStaging(rootDir) {
  const distDir = path.join(rootDir, 'staging');
  writeFiles(distDir, { 'bundle.js': 'previous' });
  const outputs = new Map([
    ['bundle.js', 'next'],
    ['pages/home.js', 'page'],
  ]);
  const staging = writeStaging(distDir, outputs);
  assert.equal(path.dirname(staging), distDir);
  assert.equal(fs.readFileSync(path.join(distDir, 'bundle.js'), 'utf8'), 'previous');
  assert.equal(fs.readFileSync(path.join(staging, 'pages/home.js'), 'utf8'), 'page');
  promoteStaging(distDir, staging, [...outputs.keys()]);
  assert.equal(fs.readFileSync(path.join(distDir, 'bundle.js'), 'utf8'), 'next');
  assert.equal(fs.readFileSync(path.join(distDir, 'pages/home.js'), 'utf8'), 'page');
  assert.equal(fs.existsSync(path.join(staging, 'bundle.js')), false);
  assert.throws(
    () => promoteStaging(distDir, staging, ['missing.js']),
    hasCode(AvenxErrorCodes.COMPILER_DIST_CREATION_FAILED),
  );
  assert.throws(
    () =>
      writeStaging(
        distDir,
        new Map([
          ['collision', 'file'],
          ['collision/child.js', 'cannot write'],
        ]),
      ),
    hasCode(AvenxErrorCodes.COMPILER_DIST_CREATION_FAILED),
  );
  assert.equal(fs.existsSync(staging), false, 'failed staging is removed');
  assert.equal(fs.readFileSync(path.join(distDir, 'bundle.js'), 'utf8'), 'next');
}

/** @param {string} rootDir */
function testDiscovery(rootDir) {
  const srcDir = path.join(rootDir, 'discovery/src');
  writeFiles(srcDir, {
    'bridges/nested/a.bridge.js': '',
    'global/b.bridge.js': '',
    'guards/auth.guard.js': '',
    'global/fallback.guard.js': '',
    'components/nav-bar.component.js': 'original',
    'pages/user-profile.page.js': '',
    'main.app.js':
      "const app = new AvenxApp(); app.initRouter({ '/users/:id': 'UserProfile', '/files/*': 'UserProfile' });",
  });
  assert.deepEqual(
    findBridgeFiles(srcDir).sort(),
    ['bridges/nested/a.bridge.js', 'global/b.bridge.js'].map((file) => path.join(srcDir, file)).sort(),
  );
  /** @type {ConsumerCache} */
  const cache = {};
  const consumers = findBridgeConsumerFiles(srcDir, cache);
  assert.deepEqual(
    consumers.map((file) => path.relative(srcDir, file)).sort(),
    [
      'components/nav-bar.component.js',
      'pages/user-profile.page.js',
      'guards/auth.guard.js',
      'global/fallback.guard.js',
      'main.app.js',
    ]
      .map((file) => path.normalize(file))
      .sort(),
  );
  writeFiles(srcDir, { 'components/later.component.js': '' });
  assert.equal(findBridgeConsumerFiles(srcDir, cache), consumers);
  const file = path.join(srcDir, 'components/nav-bar.component.js');
  assert.equal(readBridgeConsumer(file, cache), 'original');
  const sources = cache.sources;
  fs.writeFileSync(file, 'changed');
  assert.equal(readBridgeConsumer(file, cache), 'original');
  assert.equal(cache.sources, sources);
  assert.deepEqual([...collectRouteParams(srcDir).get('UserProfile')].sort(), ['id', 'query', 'wildcard']);
  assert.deepEqual([...collectComponentNames(srcDir)].sort(), ['Later', 'NavBar', 'UserProfile']);
  assert.deepEqual(findBridgeFiles(path.join(srcDir, 'missing')), []);
}

/** @param {string} rootDir */
function testEntryModule(rootDir) {
  assert.equal(rewindSettings({}), null);
  assert.equal(rewindSettings({ rewind: { onConflict: 'safe', maxSnapshotItems: 10000 } }), null);
  assert.deepEqual(rewindSettings({ rewind: { onConflict: 'overwrite', maxSnapshotItems: 42 } }), {
    onConflict: 'overwrite',
    maxSnapshotItems: 42,
  });
  const srcDir = path.join(rootDir, 'entry/src');
  const mainFile = path.join(srcDir, 'main.app.js');
  writeFiles(srcDir, { 'main.app.js': 'const app = new AvenxApp();' });
  /** @type {Map<string, string>} */
  const modules = new Map();
  /** @type {Array<string|null>} */
  const reasons = [];
  /** @type {Parameters<typeof buildEntryModule>[0]} */
  const options = {
    srcDir,
    rootDir,
    production: false,
    config: { rewind: { maxSnapshotItems: 42 } },
    codeSplitting: false,
    routerCapabilityReason: null,
    cspStrict: false,
    renderFallbacks: [{ name: 'Card', reason: 'unsupported' }],
    referencedComponents: new Set(['VirtualList']),
    onRouterCapabilityReason: (reason) => {
      reasons.push(reason);
    },
  };
  /** @type {Registration[]} */
  const registrations = [{ name: 'Home', file: path.join(srcDir, 'pages/home.page.js'), kind: 'page' }];
  assert.equal(buildEntryModule(options, modules, registrations), mainFile);
  assert.deepEqual(reasons, ['development builds keep routing available']);
  assert.deepEqual(
    [...modules.keys()].map((file) => path.basename(file)),
    [
      '__avenx_globals__.js',
      '__avenx_router__.js',
      '__avenx_devtools__.js',
      '__avenx_interpreter__.js',
      '__avenx_string_renderer__.js',
      '__avenx_builtin_VirtualList__.js',
      '__avenx_rewind__.js',
      'main.app.js',
    ],
  );
  assert.ok(modules.get(mainFile).includes('app.registerPage("Home", __avx_page_0);'));
  assert.ok(modules.get(mainFile).includes('const app = new AvenxApp();'));
  const preludePositions = [...modules.keys()]
    .filter((file) => file !== mainFile)
    .map((file) => modules.get(mainFile).indexOf(path.basename(file)));
  assert.ok(
    preludePositions.every((position) => position >= 0),
    'entry imports every prelude',
  );
  assert.deepEqual(
    preludePositions,
    [...preludePositions].sort((a, b) => a - b),
  );
  /** @type {Map<string, string>} */
  const strictModules = new Map();
  buildEntryModule({ ...options, cspStrict: true }, strictModules, []);
  assert.equal(strictModules.has(path.join(srcDir, '__avenx_interpreter__.js')), false);
  writeFiles(srcDir, {
    'main.app.js':
      "import { AvenxComponent } from 'avenx-core/runtime';\nclass Legacy extends AvenxComponent {}\nconst app = new AvenxApp(); app.register('Legacy', Legacy);",
  });
  /** @type {Map<string, string>} */
  const classModules = new Map();
  buildEntryModule(
    { ...options, production: true, renderFallbacks: [], referencedComponents: new Set() },
    classModules,
    [],
  );
  assert.ok(classModules.has(path.join(srcDir, '__avenx_string_renderer__.js')));
  assert.equal(classModules.has(path.join(srcDir, '__avenx_devtools__.js')), false);

  const importer = path.join(rootDir, 'src/entry.js');
  const bridgeCycle = new EmitError('bridge cycle', importer);
  bridgeCycle.cycles = [[path.join(rootDir, 'a.bridge.js'), path.join(rootDir, 'b.bridge.js')]];
  /** @type {Array<[Error, string]>} */
  const translations = [
    [new ResolveError('./missing.js', importer, 'not found'), AvenxErrorCodes.COMPILER_UNRESOLVED_IMPORT],
    [new BindingError('missing export', importer, './value.js', 'missing'), AvenxErrorCodes.COMPILER_MISSING_EXPORT],
    [new DynamicImportError('computed import', importer), AvenxErrorCodes.COMPILER_UNRESOLVED_IMPORT],
    [new ImportMetaError('unsupported', importer, 'import.meta.url', 3), AvenxErrorCodes.COMPILER_IMPORT_META],
    [new ModuleParseError('invalid syntax', importer), AvenxErrorCodes.COMPILER_MODULE_UNREADABLE],
    [new EmitError('collision', importer, 'live-binding-collision'), AvenxErrorCodes.COMPILER_DUPLICATE_BUNDLE_BINDING],
    [bridgeCycle, AvenxErrorCodes.COMPILER_BRIDGE_CIRCULAR_IMPORT],
    [new EmitError('cycle', importer), AvenxErrorCodes.COMPILER_BUNDLE_CYCLE],
  ];
  for (const [error, code] of translations) assert.ok(hasCode(code)(describeBundleFailure(rootDir, error)));
  const located = describeBundleFailure(rootDir, translations[0][0]);
  assert.ok(located.message.includes('src/entry.js'));
  const other = new Error('unrelated');
  assert.equal(describeBundleFailure(rootDir, other), other);

  const dependency = path.join(rootDir, 'src/value.js');
  const virtualModules = new Map([
    [importer, "import { value } from './value.js'; globalThis.buildModuleAnswer = value + 1;"],
    [dependency, 'export const value = 41;'],
  ]);
  const context = { rootDir, production: false, config: { minify: false, sourcesContent: false } };
  const bundle = runBundler(context, { entryId: importer, virtualModules, sourceMap: true, file: 'bundle.js' });
  /** @type {{buildModuleAnswer?: number}} */
  const sandbox = {};
  vm.runInNewContext(bundle.code, sandbox);
  assert.equal(sandbox.buildModuleAnswer, 42);
  assert.equal(bundle.stats.modulesEmitted, 2);
  assert.ok(bundle.map);
  assert.equal('sourcesContent' in bundle.map, false);
  assert.throws(
    () =>
      runBundler(context, {
        entryId: importer,
        virtualModules: new Map([[importer, "import './absent.js';"]]),
        sourceMap: false,
        file: 'bundle.js',
      }),
    hasCode(AvenxErrorCodes.COMPILER_UNRESOLVED_IMPORT),
  );
}

/** @param {string} rootDir */
function testShared(rootDir) {
  const file = path.join(rootDir, 'card.component.js');
  const moduleMeta = new Map([[file, { className: 'Card', isPage: false, imports: [], bridgeBindings: [] }]]);
  const source = wrapUnit({ rootDir, moduleMeta }, file, 'class Card extends AvenxComponent {}');
  assert.ok(source.includes('class Card extends AvenxComponent {}'));
  assert.ok(source.includes('export default Card;'));
  assert.ok(source.includes('avenx-core/runtime'));
  assert.throws(
    () => wrapUnit({ rootDir, moduleMeta }, path.join(rootDir, 'missing.js'), ''),
    hasCode(AvenxErrorCodes.COMPILER_MODULE_UNREADABLE),
  );
}

/** @param {string} rootDir */
function testBridges(rootDir) {
  const srcDir = path.join(rootDir, 'bridges/src');
  writeFiles(srcDir, {
    'bridges/auth.bridge.js':
      "import { bridge } from 'avenx-core/runtime'; export default bridge({ state: { name: 'Guest' }, login() { this.emit('login'); } });",
    'bridges/unused.bridge.js':
      "import { bridge } from 'avenx-core/runtime'; export default bridge({ state: { value: 0 } });",
    'main.app.js': "import auth from './bridges/auth.bridge.js'; auth.nmae; auth.nmae; auth.on('logni', () => {});",
  });
  /** @type {ConsumerCache} */
  const consumerCache = {};
  const model = new AppModel();
  const options = { rootDir, srcDir, model, config, consumerCache };
  /** @type {Map<string, string>} */
  const modules = new Map();
  /** @type {Registration[]} */
  const registrations = [];
  const { bridges } = processBridges(options, modules, registrations);
  const authFile = path.join(srcDir, 'bridges/auth.bridge.js');
  assert.equal(bridges.size, 2);
  assert.deepEqual([...modules.keys()], [authFile]);
  assert.ok(modules.get(authFile).includes('export default'));
  assert.deepEqual(registrations, [{ name: 'auth', file: authFile, kind: 'bridge' }]);
  assert.equal(model.nodesOfKind('bridge').length, 2);
  assert.ok(messages.some((message) => message.includes('not imported anywhere')));
  const sources = consumerCache.sources;
  resetReports();
  validateBridgeUsage(options, bridges);
  assert.equal(consumerCache.sources, sources);
  assert.deepEqual(
    diagnostics.map((record) => record.code),
    ['AVX_W37', 'AVX_W38'],
  );
  assert.ok(diagnostics[0].message.includes('nmae'));
  assert.ok(diagnostics[1].message.includes('logni'));
}

/** @param {string} rootDir */
function testGuards(rootDir) {
  const srcDir = path.join(rootDir, 'guards/src');
  const source =
    "import { AvenxGuard } from 'avenx-core/runtime';\nexport default class AuthGuard extends AvenxGuard {}";
  writeFiles(srcDir, { 'guards/auth.guard.js': source });
  /** @type {Map<string, string>} */
  const modules = new Map();
  processGuards({ rootDir, srcDir, config }, modules);
  assert.equal(modules.get(path.join(srcDir, 'guards/auth.guard.js')), source);
  assert.ok(messages.includes('[Guard] AuthGuard'));
}

/** @param {string} rootDir */
function testComponents(rootDir) {
  const project = path.join(rootDir, 'components');
  const srcDir = path.join(project, 'src');
  writeFiles(srcDir, { 'card.component.js': '<state title="Card" />\n<p>{{ title }}</p>' });
  const componentParser = createParser(project);
  /** @type {Map<string, string>} */
  const modules = new Map();
  processComponents(
    { rootDir: project, srcDir, config, componentParser, moduleMeta: componentParser.moduleMeta },
    modules,
  );
  assert.equal(modules.size, 1);
  assert.ok(modules.get(path.join(srcDir, 'card.component.js')).includes('export default Card;'));

  writeFiles(srcDir, { 'nested/card.component.js': '<p>duplicate</p>' });
  /** @type {Map<string, string>} */
  const duplicates = new Map();
  assert.throws(
    () =>
      processComponents(
        { rootDir: project, srcDir, config, componentParser, moduleMeta: componentParser.moduleMeta },
        duplicates,
      ),
    hasCode(AvenxErrorCodes.COMPILER_DUPLICATE_COMPONENT_NAME),
  );
  assert.equal(duplicates.size, 0);
  const cycleProject = path.join(rootDir, 'cycles');
  const cycleSrc = path.join(cycleProject, 'src');
  writeFiles(cycleSrc, {
    'alpha.component.js': "import Beta from './beta.component.js';\n<p>alpha</p>",
    'beta.component.js': "import Alpha from './alpha.component.js';\n<p>beta</p>",
  });
  const cycleParser = createParser(cycleProject);
  /** @type {Map<string, string>} */
  const cycleModules = new Map();
  resetReports();
  processComponents(
    {
      rootDir: cycleProject,
      srcDir: cycleSrc,
      config,
      componentParser: cycleParser,
      moduleMeta: cycleParser.moduleMeta,
    },
    cycleModules,
  );
  assert.equal(cycleModules.size, 2);
  assert.deepEqual(
    diagnostics.filter((record) => record.code === 'AVX_W29').map((record) => record.code),
    ['AVX_W29'],
  );
}

/** @param {string} rootDir */
function testPages(rootDir) {
  const project = path.join(rootDir, 'pages');
  const srcDir = path.join(project, 'src');
  writeFiles(srcDir, { 'pages/account/home.page.js': '<state title="Home" />\n<h1>{{ title }}</h1>' });
  const componentParser = createParser(project);
  const options = {
    rootDir: project,
    srcDir,
    config,
    componentParser,
    moduleMeta: componentParser.moduleMeta,
    codeSplitting: false,
  };
  /** @type {Map<string, string>} */
  const modules = new Map();
  /** @type {Registration[]} */
  const registrations = [];
  const file = path.join(srcDir, 'pages/account/home.page.js');
  processPages(options, modules, registrations);
  assert.ok(modules.get(file).includes('export default Home;'));
  assert.deepEqual(registrations, [{ name: 'Home', file, kind: 'page' }]);
  /** @type {Parameters<typeof processPages>[0]} */
  const splitOptions = { ...options, codeSplitting: true };
  /** @type {Map<string, string>} */
  const splitModules = new Map();
  /** @type {Registration[]} */
  const splitRegistrations = [];
  processPages(splitOptions, splitModules, splitRegistrations);
  assert.equal(splitModules.size, 0);
  assert.ok(splitOptions.pageChunks instanceof Map);
  assert.ok(splitOptions.pageChunks.get('pages/account/home.page.js').source.includes('class Home extends AvenxPage'));
  assert.deepEqual(splitRegistrations, [
    { name: 'Home', file, kind: 'page', lazy: true, chunkPath: './pages/account/home.page.js' },
  ]);
}

const originalLogger = { info: logger.info, warn: logger.warn };
const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-compiler-build-modules-'));
try {
  /** @param {...unknown} args */
  logger.info = (...args) => {
    const message = args.map(String).join(' ');
    messages.push(message);
    events.push(`info:${message}`);
  };
  /** @param {...unknown} args */
  logger.warn = (...args) => {
    const message = args.map(String).join(' ');
    messages.push(message);
    events.push(`warn:${message}`);
  };
  const groups = [
    testReporting,
    testStaging,
    testDiscovery,
    testEntryModule,
    testShared,
    testBridges,
    testGuards,
    testComponents,
    testPages,
  ];
  for (const test of groups) {
    resetReports();
    test(root);
    console.log(`  ✅ ${test.name}`);
  }
} finally {
  Object.assign(logger, originalLogger);
  fs.rmSync(root, { recursive: true, force: true });
}
assert.equal(fs.existsSync(root), false, 'temporary fixture root must be removed');
console.log('✅ Compiler build modules: 9 direct-import groups passed; temporary fixtures removed.');
