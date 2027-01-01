import { buildEntryModule, runBundler, describeBundleFailure, rewindSettings } from './compiler/build/entryModule.js';
import { processBridges, validateBridgeUsage } from './compiler/build/units/bridges.js';
import { processGuards } from './compiler/build/units/guards.js';
import { processComponents } from './compiler/build/units/components.js';
import { processPages } from './compiler/build/units/pages.js';
import { wrapUnit } from './compiler/build/units/shared.js';
import fs from 'fs';
import {
  bundleSizeWarningKb,
  reportBundleStats,
  reportCspPosture,
  reportRenderFallbacks,
  reportExpressionGaps,
  reportAssets,
  reportBudgets,
} from './compiler/build/reporting.js';
import { collectBudgetInputs, validateBudgets } from './compiler/build/budgets.js';
import { writeStaging, promoteStaging } from './compiler/build/staging.js';
import {
  findBridgeFiles,
  findBridgeConsumerFiles,
  readBridgeConsumer,
  collectRouteParams,
  collectRouteLayouts,
  collectComponentNames,
  collectValidationRules,
  matchesTargetFiles,
} from './compiler/build/discovery.js';
import path from 'path';
import { fileURLToPath } from 'url';
import loadConfig from './config.js';
const findProjectRoot = loadConfig.findProjectRoot;
import { setExpressionCacheCapacity } from './core/expression/compile.js';
import StyleProcessor from './compiler/StyleProcessor.js';
import ComponentParser from './compiler/ComponentParser.js';
import { logger } from './core/runtime/AvenxLogger.js';
import { performance } from 'perf_hooks';
import { AvenxErrorCodes } from './core/runtime/AvenxError.js';
import { BuildError, TemplateValidationError } from './compiler/errors/index.js';
import { reportWarning } from './compiler/utils/warningReporter.js';
import { parseHTML } from './compiler/parser/htmlTree.js';
import { hasStaticPortalTargetInTrees } from './compiler/parser/validate/structure.js';
import { reportDanglingIdReferences } from './compiler/rules/idReferences.js';
import { maskDeclarations } from './compiler/atlas/source.js';
import {
  DiagnosticChannel,
  createDiagnosticRecord,
  pushToDiagnosticSink,
} from './compiler/diagnostics/DiagnosticChannel.js';
import { loadEnv } from './env.js';
import { assertValidOutputs, assertRuntimeCapabilities, assertNoDynamicCode } from './compiler/bundle/validate.js';
import { buildComposition } from './compiler/bundle/composition.js';
import { buildSidecar, sidecarFileName } from './compiler/sourceMapTrace.js';
import { createSessionFingerprint } from './compiler/incrementalCache.js';
import { minify } from './bundler/minify.js';
import { AppModel } from './compiler/atlas/AppModel.js';
import { addRenderEdges, resolveProvideInjectEdges } from './compiler/atlas/build.js';
import { addRoutesAndGuards } from './compiler/atlas/routes.js';
import { atlasFileName, serializeAtlas } from './compiler/atlas/emit.js';
import { reportAtlasDiagnostics } from './compiler/atlas/diagnostics.js';
import { reportUnusedComponents } from './compiler/atlas/unusedComponents.js';
import { reportTranslationDiagnostics } from './compiler/rules/translations.js';
import { reportRewindDiagnostics } from './compiler/rewind/diagnostics.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/** @param {object} config */
function resolveMode(config) {
  if (config.mode === 'development' || config.mode === 'production') {
    return config.mode;
  }
  if (config.dev === true) {
    return 'development';
  }
  if (process.env.NODE_ENV === 'development') {
    return 'development';
  }
  return 'production';
}

/** AvenxCompiler is the main orchestrator for the Avenx-JS build process. */
class AvenxCompiler {
  /**
   * @param {object} [options]
   * @param {object} [loadedConfig]
   */
  constructor(options = {}, loadedConfig) {
    /** @type {string} */
    this.rootDir = options.rootDir || findProjectRoot(process.cwd());
    loadEnv(this.rootDir);
    this.publicEnv = {};
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('AVX_PUBLIC_')) {
        this.publicEnv[key] = process.env[key];
      }
    }
    const config = { ...(loadedConfig ?? loadConfig(this.rootDir)), ...options };
    if (options.expressionCacheCapacity !== undefined) {
      if (
        typeof options.expressionCacheCapacity !== 'number' ||
        options.expressionCacheCapacity <= 0 ||
        !Number.isInteger(options.expressionCacheCapacity)
      ) {
        throw new Error('expressionCacheCapacity must be a positive integer');
      }
      setExpressionCacheCapacity(options.expressionCacheCapacity);
    }
    if (options.budgets !== undefined) {
      validateBudgets(options.budgets);
    }
    this.expressionCacheCapacity = config.expressionCacheCapacity;
    /** @type {string} */
    this.outputName = config.outputName || 'bundle';
    logger.configure({
      level: (config.logging && config.logging.level) || 'info',
      silent:
        (config.logging &&
          (config.logging.silent || config.logging.level === 'silent' || config.logging.level === 'off')) ||
        false,
      formatter: (config.logging && config.logging.formatter) || ((level, args) => args),
    });
    /** @type {string} */
    this.srcDir = path.join(this.rootDir, config.srcDir);
    /** @type {string} */
    this.distDir = path.join(this.rootDir, config.distDir);
    /** @type {string} */
    this.coreDir = path.join(__dirname, 'core');
    const diagnosticsSink = options.diagnostics || config.diagnostics || null;
    /** @type {DiagnosticChannel} */
    this.diagnostics = diagnosticsSink instanceof DiagnosticChannel ? diagnosticsSink : new DiagnosticChannel();
    if (diagnosticsSink && diagnosticsSink !== this.diagnostics) {
      this.diagnostics.subscribe((record) => {
        pushToDiagnosticSink(diagnosticsSink, record);
      });
    }
    config.diagnostics = this.diagnostics;
    /** @type {object} */
    this.config = config;
    /** @type {StyleProcessor} */
    this.styleProcessor = new StyleProcessor(config.style || {}, config);
    /** @type {ComponentParser} */
    this.componentParser = new ComponentParser(this.styleProcessor, config.voidTags, config);
    /** @type {'production'|'development'} */
    this.mode = resolveMode(config);
    /** @type {boolean} */
    this.production = this.mode === 'production';
    this.componentParser.production = this.production;
    /** @type {boolean} */
    this.cspStrict = !!(config.csp && config.csp.strict === true);
    /** @type {boolean} */
    this.incremental = config.incremental === true && options.watch === true;
    /** @type {boolean} */
    this.codeSplitting = !!(
      config.codeSplitting === true ||
      config.splitPages === true ||
      options.codeSplitting === true
    );
    this.init();
  }

  /** Initializes the compiler environment, ensuring required directories exist. */
  init() {
    if (!fs.existsSync(this.distDir)) {
      try {
        fs.mkdirSync(this.distDir, { recursive: true });
      } catch {
        logger.error(`❌ ${new BuildError(AvenxErrorCodes.COMPILER_DIST_CREATION_FAILED, this.distDir).message}`);
      }
    }
  }

  /** @param {function(object): void} listener */
  onDiagnostic(listener) {
    if (this.diagnostics && typeof this.diagnostics.subscribe === 'function') {
      return this.diagnostics.subscribe(listener);
    }
    return () => {};
  }

  /** @param {object} record */
  emitDiagnostic(record) {
    pushToDiagnosticSink(this.diagnostics, record);
  }

  /** Executes the full build process. */
  build() {
    logger.info(`--- Avenx-JS Compiler (${this.mode}) ---`);
    const startTime = performance.now();
    if (!fs.existsSync(this.srcDir)) {
      throw new BuildError(AvenxErrorCodes.COMPILER_SRC_DIR_MISSING, this.srcDir);
    }
    this.styleProcessor.reset();
    this.componentParser.renderFallbacks = [];
    this.componentParser.expressionGaps = [];
    this.componentParser.portalChecks = [];
    this.componentParser.templateTrees = [];
    this.__bridgeConsumerFiles = null;
    this.__bridgeConsumerSources = null;
    this.beginModel();
    /** @type {Map<string, string>} */
    const virtualModules = new Map();
    /** @type {Array<{name: string, file: string, kind: string}>} */
    const registrations = [];
    const bridgeData = this.processBridges(virtualModules, registrations);
    this.componentParser.setBridges(bridgeData.bridges);
    this.collectComponentNames();
    this.componentParser.setRouteParams(this.collectRouteParams());
    this.validateBridgeUsage(bridgeData.bridges);
    this.__guardBridges = bridgeData.bridges;
    this.processGuards(virtualModules);
    this.componentParser.setIncrementalSession(
      this.incremental
        ? createSessionFingerprint({ rootDir: this.rootDir, config: this.config, publicEnv: this.publicEnv })
        : null,
    );
    this.processComponents(virtualModules);
    this.processPages(virtualModules, registrations);
    const jsFileName = `${this.outputName}.js`;
    const jsMapFileName = `${this.outputName}.js.map`;
    const cssFileName = `${this.outputName}.css`;
    const traceMapFileName = sidecarFileName(this.outputName);
    const atlasMapFileName = atlasFileName(this.outputName);
    const compositionFileName = `${this.outputName}.stats.json`;
    const shouldEmitJsMap =
      this.config.sourceMap === true ||
      this.config.sourcemap === true ||
      (!this.production && this.config.sourceMap !== false);
    if (this.cspStrict) {
      this.reportExpressionGaps();
    }
    const entryId = this.buildEntryModule(virtualModules, registrations);
    const externalDynamicImports = this.codeSplitting ? ['./pages/'] : [];
    const result = this.runBundler({
      entryId,
      virtualModules,
      sourceMap: shouldEmitJsMap,
      file: jsFileName,
      externalDynamicImports,
    });
    let bundleJs = result.code;
    if (shouldEmitJsMap) {
      bundleJs += `\n//# sourceMappingURL=${jsMapFileName}\n`;
    }
    const isDevMode =
      !this.production ||
      (this.config.style &&
        (this.config.style.dev === true ||
          this.config.style.inlineSourceMap === true ||
          this.config.style.sourceMap === 'inline'));
    const baseCssContent = this.styleProcessor.getGlobalStyles({
      dev: isDevMode,
      distDir: this.distDir,
      cssFileName,
      includeSources: this.includedStylesheets(result.included),
    });
    const sourceMap = this.styleProcessor.getSourceMap(this.distDir, cssFileName);
    const cssWithMapComment = isDevMode
      ? baseCssContent
      : baseCssContent + `\n/*# sourceMappingURL=${cssFileName}.map */\n`;
    const traceSidecar = buildSidecar(this.componentParser.locations, bridgeData.bridges, this.rootDir);
    this.reportRenderFallbacks();
    this.reportExpressionGaps();
    this.reportPortalTargetDiagnostics();
    this.reportIdReferenceDiagnostics();
    this.finishModel();
    reportAtlasDiagnostics(this.model, this.config);
    reportRewindDiagnostics(this.model, this.config);
    reportTranslationDiagnostics(this.model, { ...this.config, rootDir: this.rootDir });
    const atlasJson = serializeAtlas(this.model, {
      srcDir: path.relative(this.rootDir, this.srcDir).split(path.sep).join('/') || '.',
    });
    const composition = buildComposition(result, {
      code: bundleJs,
      rootDir: this.rootDir,
      file: jsFileName,
      mode: this.mode,
    });
    const files = [
      jsFileName,
      cssFileName,
      `${cssFileName}.map`,
      traceMapFileName,
      atlasMapFileName,
      compositionFileName,
    ];
    if (shouldEmitJsMap) {
      files.push(jsMapFileName);
    }
    const outputs = new Map([
      [jsFileName, bundleJs],
      [cssFileName, cssWithMapComment],
      [`${cssFileName}.map`, JSON.stringify(sourceMap, null, 2)],
      [traceMapFileName, JSON.stringify(traceSidecar, null, 2)],
      [atlasMapFileName, atlasJson],
      [compositionFileName, JSON.stringify(composition, null, 2)],
    ]);
    if (shouldEmitJsMap) {
      outputs.set(jsMapFileName, JSON.stringify(result.map, null, 2));
    }
    if (this.codeSplitting && this.pageChunks) {
      const shouldMinify =
        this.config && typeof this.config.minify === 'boolean' ? this.config.minify : this.production;
      for (const [chunkFileName, chunk] of this.pageChunks) {
        const chunkCode = shouldMinify ? minify(chunk.source) : chunk.source;
        outputs.set(chunkFileName, chunkCode);
        files.push(chunkFileName);
      }
    }
    if (this.config.budgets) {
      // Recorded for `avenx stats`, which cannot tell a current chunk from one an
      // earlier build left in distDir. Replacing the entry keeps its position.
      composition.budgetInputs = collectBudgetInputs({
        js: jsFileName,
        css: cssFileName,
        registrations,
        layouts: collectRouteLayouts(this.srcDir),
        sizeOf: (file) => Buffer.byteLength(outputs.get(file), 'utf8'),
      });
      outputs.set(compositionFileName, JSON.stringify(composition, null, 2));
    }
    assertValidOutputs(outputs);
    assertRuntimeCapabilities(outputs, this.linkedRuntimeCapabilities());
    if (this.cspStrict) {
      assertNoDynamicCode(outputs);
    }
    const staging = this.writeStaging(outputs);
    try {
      this.reportBundleStats(result.stats);
      this.reportCspPosture();
      reportAssets({
        staging,
        files,
        config: this.config,
        traceMapFileName,
        atlasMapFileName,
        compositionFileName,
        production: this.production,
      });
      if (this.config.budgets) {
        reportBudgets({
          config: this.config,
          inputs: composition.budgetInputs,
          outputs,
          composition,
          css: cssFileName,
          stylesheets: this.styleProcessor.stylesheetSizes(this.rootDir),
          production: this.production,
          watch: this.config.watch === true,
        });
      }
      this.promoteStaging(staging, files);
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
    logger.info('-----------------------');
    logger.info(`\nBuild successful: ${this.distDir}/${jsFileName} & ${this.distDir}/${cssFileName}`);
    const endTime = performance.now();
    const durationMs = Math.round(endTime - startTime);
    logger.info(`Build completed in ${durationMs} ms`);
    return { mode: this.mode, distDir: this.distDir, files, durationMs, bundle: result.stats };
  }

  /** The runtime capabilities this build linked, and how to see them in output. */
  linkedRuntimeCapabilities() {
    const required = [];
    if (this.routerCapabilityReason) {
      required.push({
        capability: 'the router',
        reason: this.routerCapabilityReason,
        evidence: 'installRouter\\(\\s*\\{',
      });
    }
    const fallbacks = this.componentParser.renderFallbacks;
    if (fallbacks.length > 0) {
      required.push({
        capability: 'the string renderer',
        reason: `${fallbacks.length} template(s) could not be compiled to a render program (AVX_W47)`,
        evidence: 'installStringRenderer\\(\\s*\\{',
      });
    }
    return required;
  }

  /** The size above which the build warns about the JavaScript it produced. */
  bundleSizeWarningKb() {
    return bundleSizeWarningKb(this.config);
  }

  /**
   * @param {Map<string, string>} virtualModules
   * @param {Array<object>} registrations
   */
  buildEntryModule(virtualModules, registrations) {
    const { srcDir, production, config, rootDir, codeSplitting, routerCapabilityReason, cspStrict } = this;
    const { renderFallbacks, referencedComponents } = this.componentParser;
    const onRouterCapabilityReason = (reason) => {
      this.routerCapabilityReason = reason;
    };
    return buildEntryModule(
      {
        srcDir,
        production,
        config,
        rootDir,
        codeSplitting,
        routerCapabilityReason,
        cspStrict,
        renderFallbacks,
        referencedComponents,
        onRouterCapabilityReason,
      },
      virtualModules,
      registrations,
    );
  }

  /**
   * @param {object} options
   * @param {string} options.entryId
   * @param {Map<string, string>} options.virtualModules
   * @param {boolean} options.sourceMap
   * @param {string} options.file
   * @param {string[]} [options.externalDynamicImports]
   */
  runBundler({ entryId, virtualModules, sourceMap, file, externalDynamicImports = [] }) {
    const { config, production, rootDir } = this;
    return runBundler(
      { config, production, rootDir },
      { entryId, virtualModules, sourceMap, file, externalDynamicImports },
    );
  }

  /** @param {Error} error */
  describeBundleFailure(error) {
    return describeBundleFailure(this.rootDir, error);
  }

  /** @param {Set<string>} included */
  includedStylesheets(included) {
    const sheets = new Set();
    for (const id of included) {
      const match = /\.(component|page)\.js$/.exec(id);
      if (!match) continue;
      sheets.add(id.replace(/\.(component|page)\.js$/, `.${match[1]}.css`));
    }
    if (this.codeSplitting && this.pageChunks) {
      for (const [, chunk] of this.pageChunks) {
        if (chunk.fullPath) {
          sheets.add(chunk.fullPath.replace(/\.page\.js$/, '.page.css'));
        }
      }
    }
    return sheets;
  }

  /** @param {object} stats */
  reportBundleStats(stats) {
    return reportBundleStats(stats);
  }

  /** States the Content-Security-Policy the output it just produced can run under. */
  reportCspPosture() {
    return reportCspPosture({ cspStrict: this.cspStrict, production: this.production });
  }

  /** Reports templates that could not be compiled to a render program. */
  reportRenderFallbacks() {
    return reportRenderFallbacks({ renderFallbacks: this.componentParser.renderFallbacks, config: this.config });
  }

  /**
   * Checks static `<@portal to="...">` targets against `index.html` and compiled
   * template trees when the host document exists on disk.
   */
  reportPortalTargetDiagnostics() {
    const checks = this.componentParser.portalChecks || [];
    if (checks.length === 0) return;

    const indexPath = this.findIndexHtml();
    if (!indexPath) return;

    let htmlTree;
    try {
      const htmlContent = fs.readFileSync(indexPath, 'utf8');
      htmlTree = parseHTML(htmlContent, this.componentParser.customVoidTags || []);
    } catch {
      return;
    }

    const trees = [htmlTree, ...(this.componentParser.templateTrees || [])];
    const seen = new Set();

    for (const check of checks) {
      const key = `${check.filePath}:${check.index}:${check.selector}`;
      if (seen.has(key)) continue;
      seen.add(key);

      if (!hasStaticPortalTargetInTrees(check.selector, trees)) {
        const err = new TemplateValidationError(
          AvenxErrorCodes.COMPILER_PORTAL_TARGET_MISSING,
          check.selector,
          check.filename,
        );
        if (check.index >= 0) {
          err.setLocation({
            source: check.template,
            index: check.index,
            endIndex: check.index + (check.length || check.selector.length),
            filename: check.filePath || check.filename,
            length: check.length || check.selector.length,
          });
        }
        reportWarning(AvenxErrorCodes.COMPILER_PORTAL_TARGET_MISSING, err, this.config);
      }
    }
  }

  /**
   * The host document, `index.html`, when it exists on disk.
   * @returns {string|undefined} Its path.
   */
  findIndexHtml() {
    const candidates = [
      ...(this.config?.indexHtml ? [path.resolve(this.rootDir, this.config.indexHtml)] : []),
      path.join(this.rootDir, 'index.html'),
      path.join(this.rootDir, 'public', 'index.html'),
    ];
    return candidates.find((p) => fs.existsSync(p));
  }

  /**
   * Reports idref attributes (`for`, `aria-labelledby`, ...) that name an id
   * no template in the project and no `index.html` declares (AVX_W89).
   *
   * The references come from the units parsed in this run, which Atlas has
   * recorded with their masked sources, cache hits included. The ids come from
   * those units and also from every template file this run did not parse, such
   * as the rest of the project under a scoped `avenx check`, because an idref
   * can name an element any component renders.
   */
  reportIdReferenceDiagnostics() {
    const parsed = this.componentParser.__atlasUnits || [];
    if (parsed.length === 0) return;

    const seen = new Set();
    const units = [];
    for (const unit of parsed) {
      const resolved = path.resolve(unit.filePath);
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      units.push({
        name: unit.name,
        filePath: unit.filePath,
        content: unit.content,
        source: unit.masked || maskDeclarations(unit.content),
        displayPath: path.relative(this.rootDir, unit.filePath).split(path.sep).join('/'),
      });
    }

    const idSources = [];
    const readIds = (file) => {
      try {
        idSources.push(maskDeclarations(fs.readFileSync(file, 'utf8')));
      } catch {
        /* an unreadable file contributes no ids */
      }
    };
    const scan = (dir) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) scan(full);
        else if (/\.(component|page)\.js$/.test(entry.name) && !seen.has(path.resolve(full))) readIds(full);
      }
    };
    scan(this.srcDir);
    const indexPath = this.findIndexHtml();
    if (indexPath) readIds(indexPath);

    reportDanglingIdReferences({ units, idSources, config: this.config });
  }

  /**
   * Reports components `main.app.js` registers and nothing uses (AVX_W108).
   *
   * Called by `avenx check` only. A build stays silent: the output is correct
   * either way, and a component is generated and registered before it is placed,
   * so every new one would warn on each build until then.
   */
  reportUnusedComponents() {
    const { rootDir, srcDir, config } = this;
    return reportUnusedComponents({ rootDir, srcDir, config, indexHtml: this.findIndexHtml() || null });
  }

  /**
   * @param {object} [options]
   * @param {boolean} [options.forceWarning]
   */
  reportExpressionGaps({ forceWarning = false } = {}) {
    return reportExpressionGaps({
      expressionGaps: this.componentParser.expressionGaps,
      rootDir: this.rootDir,
      cspStrict: this.cspStrict,
      production: this.production,
      config: this.config,
      forceWarning,
    });
  }

  /** The Rewind journal settings this project overrides, if any. */
  rewindSettings() {
    return rewindSettings(this.config);
  }

  /** Starts a fresh Atlas model for this run and attaches it to the parser. */
  beginModel() {
    this.model = new AppModel();
    this.componentParser.setRootDir(this.rootDir);
    this.componentParser.setModel(this.model);
    return this.model;
  }

  /** Completes the Atlas model once every unit has been parsed. */
  finishModel() {
    const known = new Map();
    for (const unit of this.componentParser.__atlasUnits) {
      known.set(unit.name, `${unit.kind}:${unit.name}`);
    }
    for (const unit of this.componentParser.__atlasUnits) {
      addRenderEdges(this.model, {
        ownerId: `${unit.kind}:${unit.name}`,
        content: unit.content,
        masked: unit.masked,
        starts: unit.starts,
        file: path.relative(this.rootDir, unit.filePath).split(path.sep).join('/'),
        known,
      });
    }
    addRoutesAndGuards(this.model, { srcDir: this.srcDir, rootDir: this.rootDir, config: this.config });
    resolveProvideInjectEdges(this.model);
    return this.model;
  }

  /**
   * @param {object} [options]
   * @param {boolean} [options.tolerant]
   * @param {Set<string>|null} [options.targetFiles]
   */
  analyze(options = {}) {
    if (!fs.existsSync(this.srcDir)) {
      throw new BuildError(AvenxErrorCodes.COMPILER_SRC_DIR_MISSING, this.srcDir);
    }
    const tolerant = options.tolerant !== false;
    const targetFiles = options.targetFiles || null;
    this.__analyzing = true;
    this.styleProcessor.reset();
    this.componentParser.expressionGaps = [];
    this.componentParser.portalChecks = [];
    this.componentParser.templateTrees = [];
    this.__bridgeConsumerFiles = null;
    this.__bridgeConsumerSources = null;
    this.beginModel();
    const phase = (name, run) => {
      try {
        return run();
      } catch (err) {
        if (!tolerant) throw err;
        let record;
        if (!err.__avenxRecorded) {
          record = createDiagnosticRecord('error', err);
          if (matchesTargetFiles(record.file, targetFiles, this.rootDir)) {
            pushToDiagnosticSink(this.diagnostics, record);
          }
          err.__avenxRecorded = true;
        } else {
          record = createDiagnosticRecord('error', err);
        }
        if (matchesTargetFiles(record.file, targetFiles, this.rootDir)) {
          this.model.errors.push({
            phase: name,
            code: record.code,
            message: record.message,
            file: record.file,
            line: record.line,
            column: record.column,
            endLine: record.endLine,
            endColumn: record.endColumn,
            frame: record.frame,
            error: err,
          });
        }
        return null;
      }
    };
    try {
      const bridgeData = phase('bridges', () => this.processBridges());
      this.componentParser.setBridges((bridgeData && bridgeData.bridges) || new Map());
      phase('componentNames', () => this.collectComponentNames());
      phase('routeParams', () => this.componentParser.setRouteParams(this.collectRouteParams()));
      this.componentParser.setIncrementalSession(
        this.incremental
          ? createSessionFingerprint({ rootDir: this.rootDir, config: this.config, publicEnv: this.publicEnv })
          : null,
      );
      phase('components', () => this.processComponents(null, targetFiles));
      phase('pages', () => this.processPages(null, null, targetFiles));
      phase('expressions', () => this.reportExpressionGaps({ forceWarning: true }));
      phase('portals', () => this.reportPortalTargetDiagnostics());
      phase('idReferences', () => this.reportIdReferenceDiagnostics());
      return this.finishModel();
    } finally {
      this.__analyzing = false;
    }
  }

  /** @param {Map<string, string>} outputs */
  writeStaging(outputs) {
    return writeStaging(this.distDir, outputs);
  }

  /**
   * @param {string} staging
   * @param {string[]} files
   */
  promoteStaging(staging, files) {
    return promoteStaging(this.distDir, staging, files);
  }

  /** Collects every `.bridge.js` module in the project. */
  findBridgeFiles() {
    return findBridgeFiles(this.srcDir);
  }

  /** Collects component, page, guard and application-entry bridge consumers. */
  findBridgeConsumerFiles() {
    const consumerCache = { files: this.__bridgeConsumerFiles };
    const files = findBridgeConsumerFiles(this.srcDir, consumerCache);
    this.__bridgeConsumerFiles = consumerCache.files;
    return files;
  }

  /** @param {string} filePath */
  readBridgeConsumer(filePath) {
    const consumerCache = { sources: this.__bridgeConsumerSources };
    try {
      return readBridgeConsumer(filePath, consumerCache);
    } finally {
      this.__bridgeConsumerSources = consumerCache.sources;
    }
  }

  /**
   * @param {Map<string, string>} [virtualModules]
   * @param {Array<object>} [registrations]
   */
  processBridges(virtualModules = null, registrations = null) {
    const { rootDir, srcDir, model, config } = this;
    const consumerCache = { files: this.__bridgeConsumerFiles, sources: this.__bridgeConsumerSources };
    try {
      return processBridges({ rootDir, srcDir, model, config, consumerCache }, virtualModules, registrations);
    } finally {
      if (consumerCache.files !== this.__bridgeConsumerFiles) this.__bridgeConsumerFiles = consumerCache.files;
      if (consumerCache.sources !== this.__bridgeConsumerSources) this.__bridgeConsumerSources = consumerCache.sources;
    }
  }

  /** @param {Map<string, object>} bridges */
  validateBridgeUsage(bridges) {
    const { rootDir, srcDir, config } = this;
    const consumerCache = { files: this.__bridgeConsumerFiles, sources: this.__bridgeConsumerSources };
    try {
      return validateBridgeUsage({ rootDir, srcDir, config, consumerCache }, bridges);
    } finally {
      if (consumerCache.files !== this.__bridgeConsumerFiles) this.__bridgeConsumerFiles = consumerCache.files;
      if (consumerCache.sources !== this.__bridgeConsumerSources) this.__bridgeConsumerSources = consumerCache.sources;
    }
  }

  /** @param {Map<string, string>} virtualModules */
  processGuards(virtualModules) {
    const { rootDir, srcDir, config } = this;
    return processGuards({ rootDir, srcDir, config }, virtualModules);
  }

  /** The route parameters each page can receive, keyed by page name. */
  collectRouteParams() {
    return collectRouteParams(this.srcDir);
  }

  /** Discovers component and page names, and registered validation rules, and updates the parser. */
  collectComponentNames() {
    const names = collectComponentNames(this.srcDir);
    this.componentParser.setComponentNames(names);
    this.componentParser.setValidationRules(collectValidationRules(this.srcDir));
    return names;
  }

  /**
   * @param {Map<string, string>|null} [virtualModules]
   * @param {Set<string>|null} [targetFiles]
   */
  processComponents(virtualModules = null, targetFiles = null) {
    const { srcDir, rootDir, config, componentParser } = this;
    const { moduleMeta } = componentParser;
    return processComponents({ srcDir, rootDir, config, componentParser, moduleMeta }, virtualModules, targetFiles);
  }

  /**
   * @param {string} filePath
   * @param {string} compiled
   */
  wrapUnit(filePath, compiled) {
    return wrapUnit({ rootDir: this.rootDir, moduleMeta: this.componentParser.moduleMeta }, filePath, compiled);
  }

  /**
   * @param {Map<string, string>|null} [virtualModules]
   * @param {Array<object>|null} [registrations]
   * @param {Set<string>|null} [targetFiles]
   */
  processPages(virtualModules = null, registrations = null, targetFiles = null) {
    const { srcDir, rootDir, config, componentParser, codeSplitting, pageChunks } = this;
    const options = {
      srcDir,
      rootDir,
      config,
      componentParser,
      codeSplitting,
      pageChunks,
      moduleMeta: componentParser.moduleMeta,
    };
    try {
      return processPages(options, virtualModules, registrations, targetFiles);
    } finally {
      if (options.pageChunks !== pageChunks) this.pageChunks = options.pageChunks;
    }
  }

  /** @param {string} filePath */
  compileComponent(filePath) {
    return this.componentParser.parse(filePath);
  }

  /** @param {string} filePath */
  compilePage(filePath) {
    return this.componentParser.parse(filePath, 'page');
  }
}

export { AvenxCompiler, DiagnosticChannel, createDiagnosticRecord, pushToDiagnosticSink };
export default AvenxCompiler;
