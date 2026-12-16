import fs from 'fs';
import path from 'path';
import loadConfig, { resolvePathAlias } from '../config.js';
import { AvenxErrorCodes } from '../core/runtime/AvenxError.js';
import { findTagEnd } from '../core/utils/markupLexer.js';
import { replaceEnvVariables } from '../env.js';
import { tokenizeMarkup, applyEdits, findTagEnd } from '../core/utils/markupLexer.js';
import loadConfig, { resolvePathAlias } from '../config.js';
import { collectLocations } from './sourceMapTrace.js';
import { loadAvenxConfig, getCustomVoidTags } from './parser/projectConfig.js';
import { optimizeStaticSubtrees, markStaticNodes } from './parser/staticSubtrees.js';
import * as validate from './parser/validate.js';
import { EXCLUDED_IDENTIFIERS, extractRootIdentifiers } from './parser/identifiers.js';
import * as directives from './parser/directives/index.js';
import { collectStaticPortalTargets } from './parser/validate/structure.js';
import { toResourceBody } from './parser/resourceBody.js';
import { addCachedComponentUnit } from './atlas/cache.js';
import { createEnvironmentFingerprint, createUnitKey, getCachedUnit, setCachedUnit } from './incrementalCache.js';
import { collectTemplateEvents } from './templateEvents.js';
import { parseHTML } from './parser/htmlTree.js';
import { parseExpressionProgram } from '../core/expression/parser.js';
import { buildTemplateIR } from './ir/build.js';
import { lowerToProgram } from './ir/lower.js';
import * as directives from './parser/directives/index.js';
import { collectImportBindings, emitUnit, recordUnitMetadata, validateUnitContracts } from './parser/emitUnit.js';
import { extractComputed } from './parser/extract/computed.js';
import { extractContracts } from './parser/extract/contracts.js';
import { extractTemplateDependencies, resolveBridgeBindings } from './parser/extract/dependencies.js';
import { extractMethods } from './parser/extract/methods.js';
import { classNameFromPath, extractState } from './parser/extract/state.js';
import { extractGlobalStyleDefs, extractStylesAndVars } from './parser/extract/styles.js';
import { extractActionModifiers, extractTemplate, preprocessTemplate } from './parser/extract/template.js';
import { parseHTML } from './parser/htmlTree.js';
import { extractRootIdentifiers } from './parser/identifiers.js';
import * as incrementalUnit from './parser/incrementalUnit.js';
import { getCustomVoidTags, loadAvenxConfig } from './parser/projectConfig.js';
import { markStaticNodes, optimizeStaticSubtrees } from './parser/staticSubtrees.js';
import * as validate from './parser/validate.js';
import { createLocationResolver } from './parser/validate/relocate.js';
import { extractTemplateLocations } from './templateLocations.js';
import { withLocationResolver } from './utils/warningReporter.js';
import { validateComponentExpressions } from './validateExpressions.js';

/** Parses Avenx component and page files (.js and .css) and emits runtime component classes. */
class ComponentParser {
  /**
   * @param {StyleProcessor} styleProcessor
   * @param {string[]} [customVoidTags]
   * @param {object|null} [config]
   */
  constructor(styleProcessor, customVoidTags = [], config = null) {
    this.styleProcessor = styleProcessor;
    this.config = config;
    this.expressionParser = new ExpressionParser(config);
    this.customVoidTags = customVoidTags || [];
    this.bridges = new Map();
    this.locations = new Map();
    this.model = null;
    this.__atlasUnits = [];
    this.__componentNames = new Set();
    this.__sessionFingerprint = null;
    this.__environmentFingerprint = null;
    this.__lastAtlasInput = null;
    this.moduleMeta = new Map();
    this.renderFallbacks = [];
    this.referencedComponents = new Set();
    this.expressionGaps = [];
    this.rootDir = null;
    this.__collect = null;
    this.__explicitConfig = false;
  }
  /** @returns {object} */
  #context() {
    return {
      config: this.config,
      customVoidTags: this.customVoidTags,
      routeParams: this.__routeParams,
      componentNames: this.__componentNames,
      rootDir: this.rootDir,
      production: this.production === true,
    };
  }
  /**
   * @param {string} name
   * @param {string} filePath
   * @param {string} template
   * @param {{reason: string, detail: string}} refusal
   */
  assertNoCompiledOnlyConstruct(name, filePath, template, refusal) {
    const match = template.match(/<@(if|elseif|elif|else)\b/i);
    if (!match) return;
    const error = new TemplateValidationError(
      AvenxErrorCodes.COMPILER_COMPILED_ONLY_CONSTRUCT,
      name,
      match[1],
      `${refusal.reason} (${refusal.detail})`,
    );
    const headerEnd = findTagEnd(template, match.index);
    error.setLocation({
      source: template,
      index: match.index,
      endIndex: headerEnd >= 0 ? headerEnd + 1 : match.index + match[0].length,
      filename: filePath,
    });
    throw error;
  }
  /**
   * @param {string} name
   * @param {string} filePath
   * @param {string[]} voidTags
   * @param {object|null} [exprLocations]
   */
  compileRenderProgram(name, filePath, voidTags, exprLocations = null) {
    const source = this.lastSemanticTemplate;
    if (typeof source !== 'string' || source.trim() === '') return { program: null, expressions: [], statements: [] };
    const refuse = (refusal) => {
      this.assertNoCompiledOnlyConstruct(name, filePath, source, refusal);
      this.renderFallbacks.push({ name, reason: refusal.reason, detail: refusal.detail });
      return { program: null, expressions: [], statements: [] };
    };
    const marked = this.optimizeStaticSubtrees(source, filePath);
    const built = buildTemplateIR(marked, { voidTags, exprLocations });
    if (built.refusal) return refuse(built.refusal);
    const lowered = lowerToProgram(built.ir, { voidTags, production: this.production === true });
    if (lowered.refusal) return refuse(lowered.refusal);
    return { program: lowered.program, expressions: lowered.expressions, statements: lowered.statements };
  }

  /**
   * @param {StyleProcessor} styleProcessor - An instance of StyleProcessor to handle styles.
   * @param {string[]} [customVoidTags] - Additional void tag names (lowercase).
   * @param {object} [config] - Project configuration object.
   */
  constructor(styleProcessor, customVoidTags = [], config = null) {
    /** @type {StyleProcessor} */
    this.styleProcessor = styleProcessor;
    /** @type {object|null} */
    this.config = config;
    /** @type {ExpressionParser} */
    this.expressionParser = new ExpressionParser(config);
    /** @type {string[]} */
    this.customVoidTags = customVoidTags || [];
    /**
     * Bridges discovered by the compiler, keyed by absolute path. Set by
     * AvenxCompiler before components are parsed; when a component is parsed
     * standalone (tests, the Vite plugin) bridges are analysed on demand.
     * @type {Map<string, object>}
     */
    this.bridges = new Map();

    /**
     * Source locations of every declaration parsed so far, keyed by class name.
     *
     * Collected as a by-product of parsing and written beside the bundle rather
     * than into it, so `avenx trace view` can turn a recorded action name into
     * a file and a line without an application paying for the mapping.
     * @type {Map<string, object>}
     */
    this.locations = new Map();

    /**
     * The Atlas model being populated, or null when Atlas is not being built.
     *
     * Set by AvenxCompiler. When it is null, `parse` does no Atlas work at
     * all, so a caller that only wants a compiled class — the Vite plugin, a
     * unit test, `loadComponent` — pays nothing for it.
     * @type {AppModel|null}
     */
    this.model = null;

    /**
     * The units handed to Atlas so far, so render edges can be resolved once
     * every component name is known.
     * @type {Array<{name: string, filePath: string, content: string, kind: string}>}
     */
    this.__atlasUnits = [];

    /**
     * Static `<@portal to="...">` references collected during template extraction
     * for whole-document target validation against `index.html`.
     * @type {Array<object>}
     */
    this.portalChecks = [];

    /**
     * Parsed template ASTs collected during compilation so static portal targets
     * rendered inside compiled templates or pages satisfy `AVX_W81`.
     * @type {Array<object[]>}
     */
    this.templateTrees = [];

    /**
     * Every registered component and page name in the project, supplied by the
     * compiler through {@link ComponentParser#setComponentNames} before any
     * file is parsed. Used by the unresolved-component check (AVX_W46). Empty
     * when a component is parsed standalone, which disables that check.
     * @type {Set<string>}
     */
    this.__componentNames = new Set();

    /**
     * The compilation-cache session fingerprint, or null when this parser must
     * compile every unit from scratch.
     *
     * Null is the default and the only value `avenx build` ever sees: the cache
     * is opt-in, and a production artifact never depends on cache state.
     * @type {string|null}
     */
    this.__sessionFingerprint = null;

    /**
     * Digest of the cross-unit state `parse()` resolves against, computed on
     * the first parse of a build and dropped whenever that state is replaced.
     * @type {string|null}
     */
    this.__environmentFingerprint = null;

    /**
     * What the last parse handed to Atlas, so a cache hit can hand over the
     * same thing.
     *
     * Atlas keeps a model per build, so a unit replayed from the cache still
     * has to be added to the model this build is assembling -- the fragment
     * itself comes from `atlas/cache.js`, which is keyed on a subset of what
     * keys this cache.
     * @type {object|null}
     */
    this.__lastAtlasInput = null;

    /**
     * Components whose template could not be compiled to a render program, and
     * why.
     *
     * A component without a program renders through the string path: correct,
     * and proportional to the whole template on every update. That is a real
     * cost, so it is reported rather than absorbed silently -- the same house
     * rule Atlas follows when its analysis is incomplete.
     * @type {Array<{name: string, reason: string, detail: string}>}
     */
    /**
     * Per-unit information the module generator needs, keyed by absolute
     * source path. Filled by {@link ComponentParser#parse}.
     * @type {Map<string, object>}
     */
    this.moduleMeta = new Map();
    this.renderFallbacks = [];

    /**
     * Component tag names referenced by any template in this build.
     *
     * Populated as templates compile, so by the time the entry module is built
     * the answer is exact rather than a guess from the source text.
     * @type {Set<string>}
     */
    this.referencedComponents = new Set();
    /**
     * What the expression generator could not compile, per unit.
     *
     * A security refusal fails the build; a language gap is reported as a
     * warning and leaves that one expression on the runtime path. Recorded
     * here rather than thrown at the point of generation so a build reports
     * every unit's problems at once instead of the first one's.
     * @type {Array<{name: string, refusals: object[], gaps: object[]}>}
     */
    this.expressionGaps = [];

    /**
     * The project root, when the compiler has told the parser what it is.
     *
     * `findProjectRoot` walks up from a component looking for a project
     * marker, which lands somewhere arbitrary in a directory that has none —
     * a scratch project in a temp directory, for instance — and every reported
     * path is then relative to the wrong place. The compiler resolved the root
     * once and authoritatively, so it is preferred when available.
     * @type {string|null}
     */
    this.rootDir = null;

    /**
     * Receives compiler errors instead of having them thrown, or null.
     *
     * Set only by `checkSource`, which wants every independent problem in a
     * unit rather than the first one. A build never sets it: there the first
     * error stops the unit, as it always has.
     * @type {((error: Error) => void)|null}
     */
    this.__collect = null;

    /**
     * Whether `config` is the whole truth about the project, so nothing is
     * looked up in `avenx.config.json` on disk. Set by `checkSource`, whose
     * caller passes the configuration it has open in the editor.
     * @type {boolean}
     */
    this.__explicitConfig = false;
  }

  /**
   * Throws a compiler error, or hands it to the collector when one is set.
   * @param {Error} error - The error.
   * @returns {void}
   * @throws {Error} The error, when nothing collects it.
   */
  raise(error) {
    if (this.__collect) {
      this.__collect(error);
      return;
    }
    throw error;
  }
  /**
   * @template T
   * @param {() => T} step
   * @param {T} fallback
   */
  attempt(step, fallback) {
    if (!this.__collect) return step();
    try {
      return step();
    } catch (error) {
      this.__collect(error);
      return fallback;
    }
  }
  /** @param {string} filePath */
  voidTagsFor(filePath) {
    const configured = this.customVoidTags || [];
    return this.__explicitConfig ? [...configured] : [...configured, ...getCustomVoidTags(filePath)];
  }
  /** @param {string|null} rootDir */
  setRootDir(rootDir) {
    this.rootDir = rootDir || null;
  }
  /** @param {AppModel|null} model */
  setModel(model) {
    this.model = model || null;
    this.__atlasUnits = [];
  }
  /** @param {Map<string, object>} bridges */
  setBridges(bridges) {
    this.bridges = bridges instanceof Map ? bridges : new Map();
    this.__environmentFingerprint = null;
  }
  /** @param {string|null} sessionFingerprint */
  setIncrementalSession(sessionFingerprint) {
    this.__sessionFingerprint = sessionFingerprint || null;
    this.__environmentFingerprint = null;
  }
  /** @param {Map<string, Set<string>>} byPage */
  setRouteParams(byPage) {
    this.__routeParams = byPage instanceof Map ? byPage : new Map();
    this.__environmentFingerprint = null;
  }
  /** @param {Iterable<string>} names */
  setComponentNames(names) {
    this.__componentNames = names ? new Set(names) : new Set();
    this.__environmentFingerprint = null;
  }
  /**
   * @param {string} filePath
   * @param {string} content
   * @param {string} name
   * @param {Set<string>} contracts
   */
  resolveBridgeBindings(filePath, content, name, contracts) {
    return resolveBridgeBindings(filePath, content, name, contracts, this.bridges);
  }
  /**
   * @param {string} filePath
   * @param {'component'|'page'} [type]
   */
  parse(filePath, type = 'component') {
    if (!this.__sessionFingerprint) return this.compileUnit(filePath, type);
    const { key, environmentFingerprint } = incrementalUnit.unitCacheKey(filePath, type, {
      ...this.#context(),
      bridges: this.bridges,
      sessionFingerprint: this.__sessionFingerprint,
      environmentFingerprint: this.__environmentFingerprint,
    });
    this.__environmentFingerprint = environmentFingerprint;
    if (!key) return this.compileUnit(filePath, type);
    const channels = Object.assign(
      { styleProcessor: this.styleProcessor, referencedComponents: this.referencedComponents },
      { locations: this.locations, moduleMeta: this.moduleMeta, atlasUnits: this.__atlasUnits },
      { renderFallbacks: this.renderFallbacks, expressionGaps: this.expressionGaps },
    );
    const hit = getCachedUnit(key);
    if (hit && incrementalUnit.canReplayUnit(hit, { styleProcessor: this.styleProcessor })) {
      return incrementalUnit.replayUnit(hit, { ...channels, model: this.model, bridges: this.bridges });
    }
    const before = incrementalUnit.captureBaseline(channels);
    const warnings = [];
    const output = incrementalUnit.recordWarnings(warnings, () => this.compileUnit(filePath, type));
    setCachedUnit(
      key,
      incrementalUnit.captureUnit(before, output, warnings, { ...channels, lastAtlasInput: this.__lastAtlasInput }),
    );
    return output;
  }
  /**
   * @param {string} filePath
   * @param {'component'|'page'} [type]
   */
  compileUnit(filePath, type = 'component') {
    const config = this.config || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null);
    const rootDir = this.rootDir || (filePath ? loadConfig.findProjectRoot(path.dirname(filePath)) : process.cwd());
    filePath = resolvePathAlias(filePath, config, rootDir);
    const isPage = type === 'page';
    const content = replaceEnvVariables(fs.readFileSync(filePath, 'utf-8'), path.relative(rootDir, filePath), config);
    const cssPath = filePath.replace(/\.(component|page)?\.(js|html|avx)$/i, isPage ? '.page.css' : '.component.css');
    const cssContent = fs.existsSync(cssPath) ? fs.readFileSync(cssPath, 'utf-8') : null;
    return this.compileSource(content, { filePath, type, rootDir, config, cssPath, cssContent });
  }
  /**
   * @param {string} content
   * @param {object} options
   */
  compileSource(content, options) {
    const resolve = createLocationResolver(content, readDeclarations(content).ranges, options.filePath);
    const collect = this.__collect;
    if (collect) {
      this.__collect = (error) => {
        resolve(error);
        collect(error);
      };
    }
    try {
      return withLocationResolver(resolve, () => this.compileFromText(content, options));
    } catch (error) {
      resolve(error);
      throw error;
    } finally {
      this.__collect = collect;
    }
  }
  /**
   * @param {string} content
   * @param {object} options
   */
  compileFromText(content, options) {
    const { filePath, type = 'component', rootDir, config, cssPath, cssContent = null, validateOnly = false } = options;
    const isPage = type === 'page';
    const name = classNameFromPath(filePath);
    const desPath =
      cssPath || filePath.replace(/\.(component|page)?\.(js|html|avx)$/i, isPage ? '.page.css' : '.component.css');
    const desBlocks = {};
    const styles = typeof cssContent === 'string' ? extractGlobalStyleDefs(cssContent) : {};
    if (typeof cssContent === 'string') {
      this.styleProcessor.registerSourceFile(desPath, cssContent);
      this.attempt(() => this.extractStylesAndVars(cssContent, desBlocks, desPath, name), undefined);
    }
    if (
      !this.attempt(() => {
        this.assertDeclarationsTerminated(content, filePath, name);
        return true;
      }, false)
    ) {
      return null;
    }
    this.attempt(() => this.assertDeclarationsWellFormed(content, filePath, name), undefined);
    const contracts = this.extractContracts(content);
    const bridgeBindings = this.attempt(() => this.resolveBridgeBindings(filePath, content, name, contracts), []);
    const bridgeLocals = bridgeBindings.map((entry) => entry.local);
    const importedLocals = collectImportBindings(content, bridgeLocals);
    const state = this.attempt(() => this.extractState(content, filePath, config), {});
    const computed = this.extractComputed(content);
    const methods = this.attempt(() => this.extractMethods(content, name, filePath, config), {});
    const actionModifiers = this.attempt(() => this.extractActionModifiers(content), {});
    const resources = this.expressionParser.parseResources(content);
    const provide = this.expressionParser.parseProvide(content);
    const inject = this.expressionParser.parseInject(content);
    let template = this.extractTemplate(
      content,
      desBlocks,
      name,
      filePath,
      state,
      computed,
      methods,
      resources,
      [...bridgeLocals, ...importedLocals],
      inject,
    );
    if (template === null) return null;
    template = this.processComponentTags(template);
    if (!validateOnly) {
      for (const match of template.matchAll(/data-avenx-comp="([A-Za-z0-9_]+)"/g))
        this.referencedComponents.add(match[1]);
    }
    const voidTags = this.voidTagsFor(filePath);
    const unit = Object.assign(
      { name, isPage, kind: isPage ? 'page' : 'component', filePath, rootDir, content },
      { state, computed, methods, resources, contracts, actionModifiers, bridgeBindings, provide, inject },
    );
    if (
      validateUnitContracts(
        parseHTML(template, voidTags),
        template,
        { ...unit, config },
        { validateOnly, collect: this.__collect, raise: (e) => this.raise(e) },
      )
    )
      return null;
    this.__lastAtlasInput = recordUnitMetadata(unit, {
      locations: this.locations,
      model: this.model,
      bridges: this.bridges,
      atlasUnits: this.__atlasUnits,
    });
    const expressionErrors = validateComponentExpressions({ name, filePath, content, template, computed });
    if (expressionErrors.length > 0) throw expressionErrors[0];
    template = this.optimizeStaticSubtrees(template, filePath);
    const displayPath = filePath ? path.relative(rootDir, filePath) || path.basename(filePath) : '';
    const exprLocations = extractTemplateLocations(content, displayPath);
    const rendered = this.compileRenderProgram(name, filePath, voidTags, exprLocations);
    const templateDeps = this.extractTemplateDependencies(this.lastSemanticTemplate || template);
    return emitUnit(
      Object.assign(
        unit,
        { displayPath, styles, importedLocals, template, templateDeps, exprLocations, rendered, voidTags },
        { production: this.production === true },
      ),
      { renderFallbacks: this.renderFallbacks, expressionGaps: this.expressionGaps, moduleMeta: this.moduleMeta },
    );
  }
  /**
   * @param {string} desContent
   * @param {object} desBlocks
   * @param {string} [desPath]
   * @param {string} [componentName]
   */
  extractStylesAndVars(desContent, desBlocks, desPath = '', componentName = '') {
    return extractStylesAndVars(desContent, desBlocks, desPath, componentName, { styleProcessor: this.styleProcessor });
  }
  /** @param {string} content */
  extractContracts(content) {
    return extractContracts(content, { expressionParser: this.expressionParser });
  }
  /**
   * @param {string} content
   * @param {string} [filePath]
   * @param {object|null} [config]
   */
  extractState(content, filePath = '', config = null) {
    return extractState(content, filePath, config, { config: this.config, expressionParser: this.expressionParser });
  }
  /** @param {string} content */
  extractComputed(content) {
    return extractComputed(content, { expressionParser: this.expressionParser });
  }
  /**
   * @param {string} content
   * @param {string} [name]
   * @param {string} [filePath]
   * @param {object|null} [config]
   */
  extractMethods(content, name = '', filePath = '', config = null) {
    return extractMethods(content, name, filePath, config, {
      config: this.config,
      expressionParser: this.expressionParser,
    });
  }
  /** @param {string} content */
  extractActionModifiers(content) {
    return extractActionModifiers(content, { expressionParser: this.expressionParser });
  }
  /**
   * @param {string} rawTemplate
   * @param {string} [filePath]
   */
  preprocessTemplate(rawTemplate, filePath = '') {
    return preprocessTemplate(rawTemplate, filePath, { config: this.config });
  }
  /**
   * @param {string} content
   * @param {object} desBlocks
   * @param {string} name
   * @param {string} [filePath]
   * @param {object} [state]
   * @param {object} [computed]
   * @param {object} [methods]
   * @param {object} [resources]
   * @param {string[]} [bridgeLocals]
   * @param {string[]|Object<string, string>|null} [inject]
   */
  extractTemplate(
    content,
    desBlocks,
    name,
    filePath,
    state,
    computed,
    methods,
    resources = {},
    bridgeLocals = [],
    inject = null,
  ) {
    // Declarations are removed by the exact source ranges the scanner
    // reported, not by re-matching them with a second pattern. The old code
    // read a declaration with one regex and stripped it with another, and the
    // two disagreed about multi-line tags: `/<state.*? \/>/` cannot match
    // across a newline, so a JSDoc-annotated `<state>` survived into the
    // template and was rendered as a literal element. One scan now decides
    // both, so the reader and the remover cannot drift apart again.
    let template = readDeclarations(content).template;

    // ES imports are declarations, not markup. They resolve child components
    // and bridges at compile time and must not survive into the template,
    // where they would render as a stray text node.
    template = template.replace(/^[ \t]*import\s+(?:[\s\w$,{}*]*?\s+from\s+)?['"][^'"]*['"];?[ \t]*\r?\n?/gm, '');
    // Comments are removed by the spans the markup lexer reports, so text that
    // merely looks like a comment inside an attribute value survives. An
    // unterminated comment is left in place for the malformed-template check.
    template = stripTemplateComments(template).trim();

    template = this.preprocessTemplate(template, filePath);
    // An unterminated tag or comment swallows everything after it, so when
    // errors are collected the check stops here rather than report noise.
    try {
      this.assertWellFormedTemplate(template, content, filePath, name);
    } catch (error) {
      if (!this.__collect) throw error;
      this.__collect(error);
      return null;
    }
    validate.validateReconciliationMarkers(template, content, filePath, name, { config: this.config });

    const isPage = filePath && filePath.endsWith('.page.js');

    const desPath = filePath
      ? filePath.replace(isPage ? '.page.js' : '.component.js', isPage ? '.page.css' : '.component.css')
      : '';

    const voidTags = this.voidTagsFor(filePath);
    template = this.styleProcessor.process(template, desBlocks, name, desPath, voidTags);
    this.reportFrontEndDiagnostics(this.styleProcessor.lastDiagnostics, template, content, filePath);

    // Validated as written, before `data-ax-bind` is expanded. The expansion
    // turns one attribute into `value="{{ x }}"` plus `@input="x = ..."`, so
    // validating its output reported every undeclared bind twice, each time
    // with a code frame quoting attributes that appear nowhere in the file.
    // The template-events walk already reads `data-ax-bind` as one expression.
    const authoredTemplate = template;
    if (filePath) {
      const checks = collectStaticPortalTargets(authoredTemplate, { filePath, name });
      if (checks.length > 0) {
        this.portalChecks.push(...checks);
      }
      try {
        this.templateTrees.push(parseHTML(authoredTemplate, voidTags));
      } catch {
        /* ignore malformed template for portal target matching */
      }
    }
    template = this.attempt(() => this.processBindDirectives(template), template);
    this.attempt(() => this.assertFrontEndComplete(template, content, filePath, name), undefined);

    if (filePath && state && computed && methods) {
      this.attempt(
        () =>
          this.validateTemplate(authoredTemplate, state, computed, methods, resources, filePath, name, bridgeLocals, {
            content,
            inject,
          }),
        undefined,
      );
    }

    // The template as the author wrote it, with styles resolved and two-way
    // bindings expanded but no directive rewritten. This is what the IR is
    // built from: `<@for item in items>` still says what it means here, and
    // one line further down it will not.
    //
    // Recorded on the parser rather than returned, because `extractTemplate`
    // has nine parameters already and every caller of it wants the rewritten
    // string. The one caller that wants both reads this immediately after.
    this.lastSemanticTemplate = template;
    this.attempt(() => this.validateEventHandlerAttributes(template, content, filePath, name), undefined);
    this.attempt(() => this.validateDynamicAttributeBindings(template, content, filePath, name), undefined);

    // The structural directives, in the order `parser/directives/index.js`
    // states. Component tags are rewritten later, by `compileUnit`. When they
    // cannot be desugared, the checks that read the rewritten template would
    // only report noise, so a collecting check stops here.
    try {
      template = directives.desugarStructuralDirectives(template, {
        filePath,
        componentName: name,
        config: this.config,
        customVoidTags: this.customVoidTags,
        production: this.production === true,
        rootDir: this.rootDir,
      });
    } catch (error) {
      if (!this.__collect) throw error;
      this.__collect(error);
      return null;
    }

    return template
      .split('\n')
      .filter((line) => line.trim() !== '')
      .join('\n');
  }
  /**
   * @param {string} content
   * @param {string} filePath
   * @param {string} name
   */
  assertDeclarationsTerminated(content, filePath, name) {
    return validate.assertDeclarationsTerminated(content, filePath, name);
  }
  /**
   * @param {string} content
   * @param {string} filePath
   * @param {string} name
   */
  assertDeclarationsWellFormed(content, filePath, name) {
    return validate.assertDeclarationsWellFormed(content, filePath, name);
  }
  /**
   * @param {string} template
   * @param {string} content
   * @param {string} filePath
   * @param {string} name
   */
  validateEventHandlerAttributes(template, content, filePath, name) {
    return validate.validateEventHandlerAttributes(template, content, filePath, name, { config: this.config });
  }
  /**
   * @param {string} template
   * @param {string} content
   * @param {string} filePath
   * @param {string} name
   */
  validateDynamicAttributeBindings(template, content, filePath, name) {
    return validate.validateDynamicAttributeBindings(template, content, filePath, name);
  }
  /**
   * @param {string} template
   * @param {string} content
   * @param {string} filePath
   * @param {string} name
   */
  assertWellFormedTemplate(template, content, filePath, name) {
    return validate.assertWellFormedTemplate(template, content, filePath, name);
  }
  /**
   * @param {Array<object>} diagnostics
   * @param {string} template
   * @param {string} content
   * @param {string} filePath
   */
  reportFrontEndDiagnostics(diagnostics, template, content, filePath) {
    return validate.reportFrontEndDiagnostics(diagnostics, template, content, filePath, {
      config: this.config,
      collect: this.__collect,
    });
  }
  /**
   * @param {string} template
   * @param {string} content
   * @param {string} filePath
   * @param {string} name
   */
  assertFrontEndComplete(template, content, filePath, name) {
    return validate.assertFrontEndComplete(template, content, filePath, name);
  }
  /**
   * @param {string} content
   * @param {string} template
   * @param {number} offset
   * @param {string} snippet
   * @param {string} filePath
   * @param {number} [length]
   */
  frontEndLocation(content, template, offset, snippet, filePath, length) {
    return validate.frontEndLocation(content, template, offset, snippet, filePath, length);
  }
  /**
   * @param {string} template
   * @param {object} state
   * @param {object} computed
   * @param {object} methods
   * @param {object} [resources]
   * @param {string} filePath
   * @param {string} [name]
   * @param {string[]} [bridgeLocals]
   * @param {string|object|null} [contentOrOptions]
   */
  validateTemplate(
    template,
    state,
    computed,
    methods,
    resources,
    filePath,
    name,
    bridgeLocals = [],
    contentOrOptions = null,
  ) {
    const opts = typeof contentOrOptions === 'string' ? { content: contentOrOptions } : contentOrOptions || {};
    return validate.validateTemplate(template, state, computed, methods, resources, filePath, name, bridgeLocals, {
      ...this.#context(),
      ...opts,
    });
  }
  /**
   * @param {string} content
   * @param {string} [filePath]
   * @param {string} [name]
   * @param {object|null} [config]
   */
  validateActionBareDollarMembers(content, filePath = '', name = '', config = null) {
    return validate.validateActionBareDollarMembers(
      content,
      filePath,
      name,
      config || this.config || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null),
    );
  }
  /**
   * @param {string} content
   * @param {string} [template]
   * @param {string} [filePath]
   * @param {string} [name]
   * @param {object|null} [config]
   */
  validateBareDollarMembers(content, template = '', filePath = '', name = '', config = null) {
    return validate.validateBareDollarMembers(
      content,
      template,
      filePath,
      name,
      config || this.config || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null),
    );
  }
  /**
   * @param {string} template
   * @param {string} filePath
   * @param {string} name
   * @param {object|null} config
   */
  reportUnterminatedInterpolations(template, filePath, name, config) {
    return validate.reportUnterminatedInterpolations(template, filePath, name, config);
  }
  /**
   * @param {string} template
   * @param {string} filePath
   * @param {string} name
   * @param {object|null} config
   */
  validateComponentTags(template, filePath, name, config) {
    return validate.validateComponentTags(template, filePath, name, config, this.#context());
  }
  /**
   * @param {string} template
   * @param {string} filePath
   * @param {string} name
   * @param {object} [config]
   */
  validateAccessibility(template, filePath, name, config) {
    return validate.validateAccessibility(template, filePath, name, config || this.config);
  }
  /** @param {string} code */
  extractRootIdentifiers(code) {
    return extractRootIdentifiers(code);
  }
  /**
   * @param {string} template
   * @param {string} filePath
   */
  processEventDelegation(template, filePath) {
    return directives.processEventDelegation(template, filePath, { customVoidTags: this.customVoidTags });
  }
  /** @param {string} template */
  processSlotProps(template) {
    return directives.processSlotProps(template);
  }
  /** @param {string} template */
  escapeScopedSlots(template) {
    return directives.escapeScopedSlots(template);
  }
  /** @param {string} template */
  processBindDirectives(template) {
    return directives.processBindDirectives(template);
  }
  /** @param {string} template */
  processForLoops(template) {
    return directives.processForLoops(template);
  }

  /**
   * Desugars `<@suspense>`. See `parser/directives/suspense.js`.
   * @param {string} template - The template string.
   * @param {string} [filePath] - Optional file path for diagnostics.
   * @param {string} [componentName] - Optional component name for diagnostics.
   * @param {object} [options] - Optional config overrides.
   * @returns {string} The processed template.
   * @private
   */
  processSuspense(template, filePath = '', componentName = '', options = {}) {
    return directives.processSuspense(template, filePath, componentName, options);
  }
  /** @param {string} template */
  processErrorBoundary(template) {
    return directives.processErrorBoundary(template);
  }
  /**
   * @param {string} template
   * @param {string} [filePath]
   * @param {string} [componentName]
   */
  processDeadlock(template, filePath = '', componentName = '') {
    return directives.processDeadlock(template, filePath, componentName, this.#context());
  }
  /** @param {string} template */
  processDefer(template, filePath = '', componentName = '') {
    return directives.processDefer(template, filePath, componentName, { config: this.config });
  }
  /** @param {string} template */
  processComponentTags(template) {
    return directives.processComponentTags(template);
  }
  /**
   * @param {string} template
   * @param {string} [filePath]
   */
  processTransitionTags(template, filePath) {
    return directives.processTransitionTags(template, filePath, this.#context());
  }
  /** @param {HTMLNode[]} nodes */
  processTransitionTagsInTree(nodes) {
    return directives.processTransitionTagsInTree(nodes);
  }
  /**
   * @param {string} template
   * @param {string} [filePath]
   */
  optimizeStaticSubtrees(template, filePath) {
    return optimizeStaticSubtrees(template, filePath, {
      ...this.#context(),
      markStaticNodes: (nodes, parentIsStatic) => this.markStaticNodes(nodes, parentIsStatic),
    });
  }
  /**
   * @param {HTMLNode[]} nodes
   * @param {boolean} [parentIsStatic]
   * @param {boolean} [inSlot]
   */
  markStaticNodes(nodes, parentIsStatic = false, inSlot = false) {
    return markStaticNodes(nodes, parentIsStatic, inSlot, (children, childStatic, childInSlot) =>
      this.markStaticNodes(children, childStatic, childInSlot),
    );
  }
}

ComponentParser.parseHTML = parseHTML;

export default ComponentParser;
