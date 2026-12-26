import path from 'path';
import {
  captureUnitBaseline,
  sliceUnitContribution,
  canApplyUnitContribution,
  applyUnitContribution,
} from './style/unitCache.js';
import { processMediaQueries, scopeAtRules } from './style/atRules.js';
import { addVariable, applyVariables } from './style/variables.js';
import { StylePreprocessors, preprocessBlock } from './style/preprocessors.js';
import { registerSourceFile, appendGeneratedLine, getSourceMap, inlineSourceMapComment } from './style/sourceMap.js';
import { resolveStyleDirectives } from './style/directives.js';
import { buildClassEdits, mergeClassIntoTag, getHash } from './style/classEmit.js';
import {
  unknownStyleBlockDiagnostic,
  unusedStyleBlocksDiagnostic,
  unmatchedNestedClassDiagnostic,
  filterScopedRules,
} from './style/report.js';
import { unusedNestedClasses } from './style/unusedClass.js';
import { applyEdits } from '../core/utils/markupLexer.js';
import { stripCssComments } from './style/comments.js';
import { scopeCustomProperties } from './style/customProperties.js';
import { collectKeyframes, scopeKeyframes } from './style/keyframes.js';
import { scopeSelectorList } from './style/selectors.js';

/**
 * StyleProcessor is responsible for handling all CSS-related logic during the build process.
 * This includes managing global CSS variables, scoping component-specific styles using hashes,
 * and extracting CSS rules into a global stylesheet.
 */
class StyleProcessor {
  /**
   * Explicit state shared with incremental stylesheet bookkeeping.
   * @returns {object} Current collections and scalar stylesheet text.
   */
  #unitCacheState() {
    return {
      sourcesCache: this.sourcesCache,
      rawGlobalCSS: this.rawGlobalCSS,
      cssVariables: this.cssVariables,
      rawGlobalCSSSourceInfo: this.rawGlobalCSSSourceInfo,
      scopedStyles: this.scopedStyles,
      scopedRules: this.scopedRules,
      addedHashes: this.#addedHashes,
    };
  }

  /** @type {StylePreprocessors} Optional package cache and warning deduplication. */
  #preprocessors = new StylePreprocessors();

  /**
   * Tracks which hashes have already been added to globalStyles to prevent duplicates.
   * @type {Set<string>}
   * @private
   */
  #addedHashes = new Set();

  /**
   * Creates an instance of StyleProcessor.
   * @param {object} [options] - Configuration options.
   * @param {object} [config] - Project configuration object.
   */
  constructor(options = {}, config = null) {
    this.options = options;
    this.config = config || (options && options.config ? options.config : null);
    this.reset();
  }

  /**
   * Resets the processor state, clearing all accumulated styles and variables.
   */
  reset() {
    /**
     * The accumulated global stylesheet content.
     * @type {string}
     */
    this.globalStyles = '';

    /**
     * A map of CSS variable names to their values.
     * @type {Object<string, string>}
     */
    this.cssVariables = {};

    /**
     * Raw global CSS rules added via addGlobalCSS.
     * @type {Set<string>}
     */
    this.rawGlobalCSS = new Set();

    /**
     * Raw global CSS rules metadata mapping.
     * @type {object[]}
     */
    this.rawGlobalCSSSourceInfo = [];

    /**
     * Scoped CSS rules.
     * @type {string}
     */
    this.scopedStyles = '';

    this.#addedHashes = new Set();
    this.#preprocessors.resetWarnings();

    /**
     * Cache mapping original CSS file path to its content string.
     * @type {Map<string, string>}
     */
    this.sourcesCache = new Map();

    /**
     * List of scoped CSS rules to build the source map lines.
     * @type {object[]}
     */
    this.scopedRules = [];

    /**
     * Accumulated list of all generated CSS lines with their mapping metadata.
     * @type {object[]}
     */
    this.generatedLines = [];

    /**
     * Component-level keyframe map for scoping animation declarations.
     * @type {Map<string, string>|null}
     */
    this.currentKeyframeMap = null;
  }

  /**
   * Snapshots how much has been accumulated, so one unit's contribution can be
   * told apart from the build's.
   *
   * The compilation cache in `incrementalCache.js` reuses a unit's whole
   * compilation product, and a unit's stylesheet is part of that product: the
   * scoped rules it produced have to land in the same place in the output as
   * they would have on a cold build. Capturing that from outside is not
   * possible without the private de-duplication set. The delegate passes that
   * set explicitly to the stylesheet contribution helpers.
   * @returns {object} A baseline for {@link StyleProcessor#sliceUnitContribution}.
   */
  captureUnitBaseline() {
    return captureUnitBaseline(this.#unitCacheState());
  }

  /**
   * Collects everything added since a baseline.
   *
   * Every field this processor accumulates per unit is append-only, so the
   * difference from a baseline is exactly one unit's contribution.
   * @param {object} baseline - From {@link StyleProcessor#captureUnitBaseline}.
   * @returns {object} The contribution, for {@link StyleProcessor#applyUnitContribution}.
   */
  sliceUnitContribution(baseline) {
    return sliceUnitContribution(this.#unitCacheState(), baseline);
  }

  /**
   * Whether a stored contribution can be replayed into the current state.
   *
   * `extractRules` ignores a scope hash it has already seen, so a contribution
   * whose hash is present would have produced nothing on a cold build while
   * replaying it would append the rules a second time. Two units do not share a
   * scope hash in practice, so this is a guard rather than a code path -- but
   * "in practice" is not the standard for something that decides what reaches a
   * stylesheet, and the caller can always compile the unit instead.
   * @param {object} contribution - From {@link StyleProcessor#sliceUnitContribution}.
   * @returns {boolean} True when replaying reproduces a cold build.
   */
  canApplyUnitContribution(contribution) {
    return canApplyUnitContribution(this.#unitCacheState(), contribution);
  }

  /**
   * Replays a stored contribution, in the position a cold build would have put it.
   * @param {object} contribution - From {@link StyleProcessor#sliceUnitContribution}.
   * @returns {void}
   */
  applyUnitContribution(contribution) {
    this.scopedStyles = applyUnitContribution(this.#unitCacheState(), contribution);
  }

  /**
   * Registers a source stylesheet content for source map generation.
   * @param {string} filePath - Absolute file path of the style source.
   * @param {string} content - CSS content of the source.
   */
  registerSourceFile(filePath, content) {
    return registerSourceFile(this.sourcesCache, filePath, content);
  }

  /**
   * Adds a global CSS variable to the processor.
   * @param {string} name - The name of the variable (without the @ prefix).
   * @param {string} value - The value of the variable.
   */
  addVariable(name, value) {
    return addVariable(this.cssVariables, name, value);
  }

  /**
   * Adds raw global CSS rules to the stylesheet.
   * @param {string} css - The raw CSS string.
   * @param {string} [sourceFile] - Source file path.
   * @param {number} [startLine] - Start line number in the source file.
   */
  addGlobalCSS(css, sourceFile = '', startLine = 1) {
    this.rawGlobalCSS.add(css);
    this.rawGlobalCSSSourceInfo.push({ css, sourceFile, startLine });
  }

  /**
   * Generates a base64 inline source map comment.
   * @param {string} [distDir] - Output directory.
   * @param {string} [cssFileName] - Output CSS filename.
   * @returns {string} The base64 inline source map comment string.
   */
  getInlineSourceMapComment(distDir = '', cssFileName = 'bundle.css') {
    if (!this.generatedLines || this.generatedLines.length === 0) {
      this.getGlobalStyles();
    }
    return inlineSourceMapComment(this.getSourceMap(distDir, cssFileName));
  }

  /**
   * How much of the last generated CSS came from each source stylesheet.
   * @param {string} rootDir - Project root, for the file labels.
   * @returns {Array<{file: string, bytes: number}>} UTF-8 bytes by stylesheet.
   */
  stylesheetSizes(rootDir) {
    const sizes = new Map();
    for (const { text, sourceFile } of this.generatedLines || []) {
      if (!sourceFile) continue;
      const file = path.relative(rootDir, sourceFile).split(path.sep).join('/');
      sizes.set(file, (sizes.get(file) || 0) + Buffer.byteLength(`${text}\n`, 'utf8'));
    }
    return [...sizes].map(([file, bytes]) => ({ file, bytes }));
  }

  /**
   * Retrieves the accumulated global styles.
   * @param {object|boolean} [options] - Options or boolean indicating if dev inline source maps should be included.
   * @param {Set<string>} [options.includeSources] - Stylesheet paths that reached
   *   the bundle. When given, styles from any other source file are left out.
   * @returns {string} The complete CSS string for the application.
   */
  getGlobalStyles(options = {}) {
    this.generatedLines = [];

    // Header comment
    this.appendGeneratedLine('/* Generated by Avenx-JS */');

    // Which stylesheets reached the bundle. Every component is compiled so that
    // Atlas can describe the project as written, but a component the bundler
    // shook out must not leave its CSS behind -- that would be dead weight the
    // old pipeline did not ship, because it only ever parsed the components it
    // kept.
    const included = options && options.includeSources instanceof Set ? options.includeSources : null;
    const wanted = (sourceFile) => !included || !sourceFile || included.has(sourceFile);

    // 1. Global CSS rules
    for (const css of this.rawGlobalCSS) {
      const info = this.rawGlobalCSSSourceInfo.find((item) => item.css === css);
      const sourceFile = info ? info.sourceFile : '';
      const startLine = info ? info.startLine : 1;

      if (!wanted(sourceFile)) {
        continue;
      }

      const appliedCss = this.applyVariables(css, sourceFile);
      const lines = appliedCss.split('\n');
      lines.forEach((line, idx) => {
        this.appendGeneratedLine(line, sourceFile, sourceFile ? startLine + idx : null);
      });
    }

    // Divider comment
    this.appendGeneratedLine('/* Scoped Styles */');

    // 2. Scoped styles
    for (const item of this.scopedRules) {
      if (!wanted(item.sourceFile)) {
        continue;
      }
      this.appendGeneratedLine(item.text, item.sourceFile, item.sourceLine, item.segments || null);
    }

    let cssOutput = this.generatedLines.map((l) => l.text).join('\n');

    const opts = typeof options === 'boolean' ? { dev: options } : options || {};
    const isDevMode =
      opts.dev === true ||
      opts.inlineSourceMap === true ||
      opts.sourceMap === 'inline' ||
      (this.options &&
        (this.options.dev === true || this.options.inlineSourceMap === true || this.options.sourceMap === 'inline')) ||
      (this.config &&
        (this.config.dev === true ||
          (this.config.style && (this.config.style.dev === true || this.config.style.sourceMap === 'inline'))));

    if (isDevMode) {
      const distDir = opts.distDir || '';
      const cssFileName = opts.cssFileName || 'bundle.css';
      const inlineComment = this.getInlineSourceMapComment(distDir, cssFileName);
      cssOutput += `\n${inlineComment}\n`;
    }

    return cssOutput;
  }

  /**
   * Helper to append a generated CSS line.
   * @param {string} text - Line contents.
   * @param {string|null} [sourceFile] - Original stylesheet file path.
   * @param {number|null} [sourceLine] - Original line number (1-based).
   * @param {Array<{genCol: number, sourceFile: (string|null|undefined), sourceLine: number, sourceCol: (number|undefined)}>|null} [segments]
   *   Optional column-granular mapping segments for this line.
   */
  appendGeneratedLine(text, sourceFile = null, sourceLine = null, segments = null) {
    return appendGeneratedLine(this.generatedLines, text, sourceFile, sourceLine, segments);
  }

  /**
   * Generates the Source Map v3 JSON object.
   * @param {string} distDir - The absolute directory path of the output bundle.
   * @param {string} cssFileName - The name of the CSS bundle file (e.g., 'bundle.css').
   * @returns {object} The source map object.
   */
  getSourceMap(distDir, cssFileName = 'bundle.css') {
    return getSourceMap(this.generatedLines, this.sourcesCache, this.config, distDir, cssFileName);
  }

  /**
   * Applies scoped style blocks to a template.
   *
   * Two spellings name a block declared inside `<@css>` in the component
   * stylesheet:
   *
   * - the attribute `<div @css card>`, which styles that element;
   * - the tag `<@css card />`, which styles the element it is the first child
   *   of, or the element it immediately follows (styling.md, section 2).
   *
   * The template is read with the shared markup lexer and edited by the spans
   * it reports, so a `>` or `<!--` inside an attribute value can never be
   * mistaken for markup. Every other character of the template is left exactly
   * as written.
   *
   * Problems are not thrown from here, because a stylesheet processor does not
   * know which file or source line a template came from. They are recorded on
   * {@link StyleProcessor#lastDiagnostics} for the component parser to report
   * with a location.
   * @param {string} html - The template.
   * @param {object} [desBlocks] - Style blocks by name.
   * @param {string} [componentName] - The component name, part of the hash.
   * @param {string} [desPath] - The stylesheet path, for source maps.
   * @param {string[]} [customVoidTags] - Additional void tag names.
   * @param {{staticRuntime?: boolean}} [gate] - Whether the component source has no actions, script or imports, so no runtime code can change classes.
   * @returns {string} The template with every style directive applied.
   */
  process(html, desBlocks = {}, componentName = '', desPath = '', customVoidTags = [], gate = {}) {
    /** @type {Array<{severity: string, code: string, args: string[], offset: number, snippet: string}>} */
    this.lastDiagnostics = [];

    if (typeof html !== 'string' || !html.includes('@css')) {
      const unused = unusedStyleBlocksDiagnostic(desBlocks, new Set(), componentName, desPath);
      if (unused) this.lastDiagnostics.push(unused);
      return html;
    }

    const blocks = desBlocks || {};
    this.#buildKeyframeMap(blocks, componentName);

    /** @type {Map<string, {hash: string, targets: object[]}>} */
    const usedBlocks = new Map();
    /** @type {Map<object, string[]>} */
    const targetHashes = new Map();
    const { edits, tagRemovals, used } = resolveStyleDirectives(html, {
      componentName,
      customVoidTags,
      onDiagnostic: (diag) => this.lastDiagnostics.push(diag),
      onBlockUse: (blockName, directiveToken, targetToken) => {
        const cssContent = blocks[blockName];
        if (!cssContent) {
          this.lastDiagnostics.push(
            unknownStyleBlockDiagnostic(
              componentName,
              blockName,
              desPath,
              directiveToken,
              html.slice(directiveToken.start, directiveToken.end),
            ),
          );
          return;
        }
        const metadata = blocks._sourceMapInfo && blocks._sourceMapInfo[blockName];
        const sourceFile = metadata ? metadata.sourceFile : desPath;
        const startLine = metadata ? metadata.startLine : 1;
        const hash = this.getHash(cssContent, componentName);
        this.extractRules(this.applyVariables(cssContent, sourceFile), hash, sourceFile, startLine);

        if (!usedBlocks.has(blockName)) usedBlocks.set(blockName, { hash, targets: [] });
        usedBlocks.get(blockName).targets.push(targetToken);

        let hashes = targetHashes.get(targetToken);
        if (!hashes) {
          hashes = [];
          targetHashes.set(targetToken, hashes);
        }
        hashes.push(hash);
      },
    });

    const unused = unusedStyleBlocksDiagnostic(blocks, used, componentName, desPath);
    if (unused) this.lastDiagnostics.push(unused);

    const plain = !this.options || !this.options.preprocessor || this.options.preprocessor === 'none';
    for (const { blockName, className } of unusedNestedClasses({
      html,
      blocks,
      usedBlocks,
      plain,
      staticRuntime: Boolean(gate.staticRuntime),
    })) {
      this.lastDiagnostics.push(unmatchedNestedClassDiagnostic(componentName, blockName, className, desPath));
    }

    for (const token of new Set([...tagRemovals.keys(), ...targetHashes.keys()])) {
      edits.push(
        ...buildClassEdits(html, token, {
          removals: tagRemovals.get(token) || [],
          hashes: targetHashes.get(token) || [],
        }),
      );
    }

    const result = applyEdits(html, edits);
    this.currentKeyframeMap = null;
    return result;
  }

  /**
   * Collects scoped `@keyframes` names across all declared style blocks.
   * @param {object} blocks - Declared style blocks by name.
   * @param {string} componentName - The component name, part of the hash.
   * @private
   */
  #buildKeyframeMap(blocks, componentName) {
    this.currentKeyframeMap = new Map(blocks._topLevelKeyframes || []);
    if (!blocks || typeof blocks !== 'object') return;

    for (const [blockName, blockCss] of Object.entries(blocks)) {
      if (blockName.startsWith('_') || typeof blockCss !== 'string') continue;
      const blockHash = this.getHash(blockCss, componentName);
      for (const [name, scopedName] of collectKeyframes(blockCss, blockHash)) {
        if (!this.currentKeyframeMap.has(name)) {
          this.currentKeyframeMap.set(name, scopedName);
        }
      }
    }
  }

  /**
   * Merges a CSS class hash into an existing tag string, handling existing class attributes.
   * @param {string} tagContent - The content of the tag (e.g., "div id='foo'").
   * @param {string} hash - The CSS class hash to merge.
   * @returns {string} The updated tag content.
   * @private
   */
  mergeClassIntoTag(tagContent, hash) {
    return mergeClassIntoTag(tagContent, hash);
  }

  /**
   * Replaces CSS variables (e.g., @primary) with their values.
   * @param {string} cssContent - The CSS content to process.
   * @param {string} [sourceFile] - Source file path for error reporting.
   * @returns {string} The CSS content with variables replaced.
   */
  applyVariables(cssContent, sourceFile = '') {
    return applyVariables(this.cssVariables, this.config, cssContent, sourceFile);
  }

  /**
   * Generates a unique hash for a CSS block.
   * @param {string} cssContent - The CSS content.
   * @param {string} componentName - The name of the component.
   * @returns {string} The generated hash.
   */
  getHash(cssContent, componentName) {
    return getHash(cssContent, componentName);
  }

  /**
   * Processes CSS rules inside an @media block cleanly in a single AST pass,
   * injecting component scope hash classes onto root element selectors without duplication.
   * @param {string} selector - The @media query header (e.g. "@media (max-width: 600px)").
   * @param {string} body - The CSS content inside the @media block.
   * @param {number} originalLine - Source line number.
   * @param {number} bodyStartLine - Source line number for body.
   * @param {Function} scopeRulesFn - Function reference for scoping rules inside the media block.
   * @returns {object[]} Array of scoped rule objects.
   * @private
   */
  _processMediaQueries(selector, body, originalLine, bodyStartLine, scopeRulesFn) {
    return processMediaQueries(selector, body, originalLine, bodyStartLine, scopeRulesFn);
  }

  /**
   * Extracts CSS rules from a content string, scopes them using the provided hash,
   * and appends them to the global stylesheet.
   * @param {string} cssContent - The CSS content to extract rules from.
   * @param {string} hash - The hash to use for scoping.
   * @param {string} [sourceFile] - Source file path.
   * @param {number} [startLine] - Start line number in the source file.
   * @param {Map<string, string>} [keyframeMap] - Optional keyframe map for scoping animation declarations.
   * @private
   */
  extractRules(cssContent, hash, sourceFile = '', startLine = 1, keyframeMap = null) {
    if (this.#addedHashes.has(hash)) return;
    this.#addedHashes.add(hash);

    const activeMap = keyframeMap || this.currentKeyframeMap || null;
    const cleanCss = scopeKeyframes(scopeCustomProperties(stripCssComments(cssContent), hash), hash, activeMap);

    const scoped = scopeAtRules(
      cleanCss,
      startLine,
      hash,
      (selector) => scopeSelectorList(selector, hash),
      (...args) => this._processMediaQueries(...args),
    );
    scoped.forEach((r) => {
      this.scopedStyles += r.cssLine + '\n';
      this.scopedRules.push({
        text: r.cssLine,
        sourceFile: sourceFile,
        sourceLine: r.sourceLine,
        ...(r.segments ? { segments: r.segments } : {}),
      });
    });
  }

  /**
   * Preprocesses CSS content using the configured preprocessor.
   * @param {string} cssContent - The raw CSS/SCSS content.
   * @param {string} type - The preprocessor type.
   * @returns {string} The compiled CSS.
   */
  preprocessCss(cssContent, type) {
    return this.#preprocessors.preprocessCss(cssContent, type, this.config);
  }

  /**
   * Preprocesses an individual CSS block by wrapping it and compiling.
   * @param {string} rawGlobalCss - The raw global CSS content.
   * @param {string} blockBody - The raw CSS block body.
   * @param {string} preprocessor - The preprocessor type.
   * @returns {string} The preprocessed and filtered CSS block body.
   */
  preprocessBlock(rawGlobalCss, blockBody, preprocessor) {
    return preprocessBlock(
      rawGlobalCss,
      blockBody,
      preprocessor,
      (css, type) => this.preprocessCss(css, type),
      (css, placeholder) => this.filterScopedRules(css, placeholder),
    );
  }

  /**
   * Filters compiled CSS rules to keep only those targeting the placeholder class.
   * @param {string} compiledCss - The compiled CSS.
   * @param {string} placeholder - The placeholder class name.
   * @returns {string} The filtered rules with placeholder replaced by parent selector &.
   */
  filterScopedRules(compiledCss, placeholder) {
    return filterScopedRules(compiledCss, placeholder);
  }
}

export { encodeVLQ, encodeMapping } from './style/sourceMap.js';

export { collectKeyframes, scopeKeyframes };
export default StyleProcessor;
