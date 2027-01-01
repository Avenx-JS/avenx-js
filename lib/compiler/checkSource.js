/**
 * @file checkSource.js
 * @description Checks one unsaved Avenx file in memory, the way `avenx check` checks it on disk.
 *
 * An editor has the text the user is typing, which is not on disk yet. This
 * runs the same validation `compileUnit` runs -- front-end diagnostics,
 * template validation, contract validation, accessibility, tag naming and
 * style checks, with severity overrides from the configuration -- on that
 * text, and returns every diagnostic as a record (diagnostic.schema.json)
 * instead of stopping at the first error.
 *
 * - The checked text is never read from disk; `filePath` names it.
 * - It never throws: broken source yields diagnostics.
 * - It writes nothing and logs nothing; every check runs on a fresh parser, so
 *   two calls never share state.
 * - Positions refer to the text passed in (1-based line/column in UTF-16 code
 *   units, exclusive endLine/endColumn).
 *
 * What needs the whole project stays in `avenx check`: see
 * {@link PROJECT_DIAGNOSTIC_CODES}.
 * @module lib/compiler/checkSource
 */

import path from 'path';
import ComponentParser from './ComponentParser.js';
import StyleProcessor from './StyleProcessor.js';
import { collectComponentNames, collectValidationRules } from './build/discovery.js';
import { withProjectConfig } from './parser/projectConfig.js';
import { createDiagnosticRecord } from './diagnostics/DiagnosticChannel.js';
import loadConfig from '../config.js';
import { AvenxErrorCodes } from '../core/runtime/AvenxError.js';
import { logger } from '../core/runtime/AvenxLogger.js';

/**
 * Codes only `avenx check` can produce, because they need every file in the
 * project (or a build) rather than one unit: Atlas, Rewind, routes, bridges,
 * bundling, duplicate component names and import cycles, and the summary of
 * expressions the code generator could not compile, which `checkSource` does
 * not run. Every other code `avenx check` reports for a unit, `checkSource`
 * reports for the same text.
 * @type {ReadonlySet<string>}
 */
export const PROJECT_DIAGNOSTIC_CODES = new Set(
  [
    'ATLAS_COMPUTED_CIRCULAR_DEPENDENCY',
    'ATLAS_NO_ENTRY_POINT',
    'ATLAS_NO_REACHABLE_PAGE',
    'ATLAS_UNREACHABLE_ACTION',
    'ATLAS_UNREAD_STATE',
    'ATLAS_UNREGISTERED_COMPONENT',
    'ATLAS_UNUSED_COMPONENT',
    'COMPILER_UNDECLARED_SLOT',
    'COMPILER_COMPONENT_UNKNOWN_EVENT',
    'COMPILER_DUPLICATE_ROUTE_PATTERN',
    'COMPILER_GUARD_AS_STRING',
    'COMPILER_TRANSACTION_IRREVERSIBLE',
    'COMPILER_TRANSACTION_OVERLAP',
    'COMPILER_TRANSACTION_UNBOUNDED',
    'COMPILER_BRIDGE_DUPLICATE_NAME',
    'COMPILER_BRIDGE_INVALID_MODULE',
    'COMPILER_BRIDGE_UNKNOWN_EVENT',
    'COMPILER_BRIDGE_UNKNOWN_MEMBER',
    'COMPILER_BRIDGE_CIRCULAR_IMPORT',
    'COMPILER_CIRCULAR_DEPENDENCY',
    'COMPILER_DUPLICATE_COMPONENT_NAME',
    'COMPILER_MODULE_UNREADABLE',
    'COMPILER_BUNDLE_CYCLE',
    'COMPILER_DUPLICATE_BUNDLE_BINDING',
    'COMPILER_IMPORT_META',
    'COMPILER_MISSING_EXPORT',
    'COMPILER_UNRESOLVED_IMPORT',
    'COMPILER_BUNDLE_SIZE_EXCEEDED',
    'COMPILER_BUNDLE_BUDGET',
    'COMPILER_CSP_STRICT_EXPRESSION',
    'COMPILER_EXPRESSION_NOT_COMPILED',
    'COMPILER_EXPRESSION_NOT_EXECUTABLE',
    'COMPILER_EXPRESSION_REFUSED',
    'COMPILER_RENDER_NOT_COMPILED',
    'COMPILER_DIST_CREATION_FAILED',
    'COMPILER_SRC_DIR_MISSING',
  ]
    .map((name) => AvenxErrorCodes[name])
    .filter(Boolean),
);

const KINDS = new Set(['component', 'page', 'componentCss', 'pageCss']);

/**
 * The kind of a file, from its name.
 * @param {string} filePath - The path.
 * @returns {('component'|'page'|'componentCss'|'pageCss')} The kind.
 */
function kindOf(filePath) {
  const name = filePath.toLowerCase();
  if (name.endsWith('.page.css')) return 'pageCss';
  if (name.endsWith('.css')) return 'componentCss';
  if (name.endsWith('.page.js')) return 'page';
  return 'component';
}

/**
 * Orders records by position, then code, so the result does not depend on
 * the order the checks happen to run in.
 * @param {object} a - A record.
 * @param {object} b - Another.
 * @returns {number} Sort order.
 */
function byPosition(a, b) {
  return (
    (a.line || 0) - (b.line || 0) ||
    (a.column || 0) - (b.column || 0) ||
    (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
  );
}

/**
 * Checks one Avenx source in memory.
 * @param {string} source - The text, as the editor has it.
 * @param {object} options - Where the text belongs.
 * @param {string} options.filePath - Absolute path of the file. Used for the
 *   component name, messages and resolving relative imports; never read.
 * @param {('component'|'page'|'componentCss'|'pageCss')} [options.kind] - What the
 *   text is. Defaults to what the file name says.
 * @param {object} [options.config] - The parsed avenx.config.json, defaults
 *   applied (the editor may have unsaved changes). Read from `rootDir` when
 *   omitted.
 * @param {string} [options.rootDir] - The project root. Found from `filePath` when omitted.
 * @param {Iterable<string>} [options.componentNames] - Registered component and
 *   page names, so the unknown-tag check needs no directory scan.
 * @param {Iterable<string>} [options.validationRules] - Validation rules the
 *   application registers. Read from the source directory when both this and
 *   `componentNames` are omitted.
 * @param {string|null} [options.companionCss] - Text of the matching
 *   `.component.css` / `.page.css`, when the editor has it. Without it the
 *   component is checked as if it had no stylesheet; it is never read from disk.
 * @returns {object[]} Diagnostic records (diagnostic.schema.json), ordered by position.
 */
export function checkSource(source, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const records = [];
  const filePath =
    typeof opts.filePath === 'string' && opts.filePath
      ? path.resolve(opts.filePath)
      : path.resolve('Component.component.js');
  const kind = KINDS.has(opts.kind) ? opts.kind : kindOf(filePath);
  const record = (error) => {
    if (error && error.__avenxRecorded) return;
    const entry = createDiagnosticRecord('error', error);
    if (!entry.file) entry.file = filePath;
    records.push(entry);
    if (error && typeof error === 'object') error.__avenxRecorded = true;
  };

  if (typeof source !== 'string') {
    records.push({
      file: filePath,
      code: 'AVX_UNK',
      severity: 'error',
      message: 'checkSource expects the source text as a string.',
    });
    return records;
  }

  // Nothing reaches the console: records go to the return value only.
  const previousTransports = logger.config.transports;
  logger.configure({ transports: [] });
  try {
    let rootDir = typeof opts.rootDir === 'string' && opts.rootDir ? path.resolve(opts.rootDir) : null;
    const explicitConfig = Boolean(opts.config && typeof opts.config === 'object');
    if (!rootDir)
      rootDir = explicitConfig ? path.dirname(filePath) : loadConfig.findProjectRoot(path.dirname(filePath));
    const baseConfig = explicitConfig ? opts.config : loadConfig(rootDir);

    const config = {
      ...baseConfig,
      rootDir,
      diagnostics: records,
      json: true,
      logging: { silent: true },
      collectErrors: true,
    };

    const styleProcessor = new StyleProcessor(config.style || {}, config);
    const parser = new ComponentParser(styleProcessor, config.voidTags || [], config);
    parser.setRootDir(rootDir);
    parser.__explicitConfig = explicitConfig;
    parser.__collect = record;

    const isCss = kind === 'componentCss' || kind === 'pageCss';
    const unitKind = kind === 'page' || kind === 'pageCss' ? 'page' : 'component';
    const names = opts.componentNames
      ? new Set(opts.componentNames)
      : collectComponentNames(path.resolve(rootDir, config.srcDir || 'src'));
    parser.setComponentNames(names);
    // A caller that supplies the component names gets no directory scan at all.
    parser.setValidationRules(
      opts.validationRules ??
        (opts.componentNames ? [] : collectValidationRules(path.resolve(rootDir, config.srcDir || 'src'))),
    );

    const run = () => {
      if (isCss) {
        // A stylesheet is checked on its own: its blocks, preprocessor and
        // syntax. Whether its blocks are used is a finding about the component,
        // reported when the component is checked with this text as companionCss.
        const desBlocks = {};
        parser.styleProcessor.registerSourceFile(filePath, source);
        parser.attempt(
          () => parser.extractStylesAndVars(source, desBlocks, filePath, path.basename(filePath)),
          undefined,
        );
      } else {
        const cssPath = filePath.replace(
          /\.(component|page)?\.(js|html|avx)$/i,
          unitKind === 'page' ? '.page.css' : '.component.css',
        );
        const cssContent = typeof opts.companionCss === 'string' ? opts.companionCss : null;
        parser.compileSource(source, {
          filePath,
          type: unitKind,
          rootDir,
          config,
          cssPath,
          cssContent,
          validateOnly: true,
        });
      }
    };
    // With a supplied configuration, it is the only one: no pass looks for
    // avenx.config.json on disk.
    if (explicitConfig) withProjectConfig(config, run);
    else run();
  } catch (error) {
    record(error);
  } finally {
    logger.configure({ transports: previousTransports });
  }

  for (const entry of records) {
    if (!entry.file) entry.file = filePath;
  }
  return records.sort(byPosition);
}

export default checkSource;
