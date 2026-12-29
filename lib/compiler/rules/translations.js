/**
 * @file translations.js
 * @description Check template calls against local @avenx/i18n resources.
 * Locale files are inputs to diagnostics only, never to the bundler.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ExpressionParseError, parseExpressionProgram } from '../../core/expression/parser.js';
import { AvenxErrorCodes as Codes } from '../../core/runtime/AvenxError.js';
import { warningSeverity } from '../../core/diagnostics/warningOptions.js';
import { AtlasNodeKind, UnresolvedReason } from '../atlas/AppModel.js';
import { matchesTargetFiles } from '../build/discovery.js';
import { BuildError } from '../errors/BuildError.js';
import { reportWarning } from '../utils/warningReporter.js';

const translators = new Set(['t', 'tHtml']);
const pluralForms = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);

/**
 * Match the plugin's Catalog.merge and interpolation rules without requiring
 * the plugin to be installed or executing any of the application's code.
 * @param {object} resource - One locale or nested namespace.
 * @param {string} [prefix] - Dotted path to this namespace.
 * @param {Map<string, object>} [entries] - Messages indexed by dotted path.
 * @returns {Map<string, object>} Placeholder names and optional plural forms per key.
 */
function catalogue(resource, prefix = '', entries = new Map()) {
  for (const [name, value] of Object.entries(resource)) {
    const key = prefix ? `${prefix}.${name}` : name;
    let messages;
    let forms;
    if (typeof value === 'string') {
      messages = [value];
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      forms = Object.keys(value);
      if (!forms.length || !forms.every((form) => pluralForms.has(form) && typeof value[form] === 'string')) {
        catalogue(value, key, entries);
        continue;
      }
      messages = Object.values(value);
    } else {
      continue;
    }
    const names = new Set(messages.flatMap((text) => text.match(/\{[A-Za-z0-9_$.]+\}/g) || []));
    entries.set(key, { names: [...names].sort().join(', ') || 'no placeholders', forms });
  }
  return entries;
}

/**
 * Use the plugin's tag normalization and the base language's cardinal rules.
 * The constructor alone silently falls back to the host locale for unknown tags.
 * @param {string} locale - Configured resource locale.
 * @returns {string[]|null} Required categories, or null when ICU cannot check them.
 */
function pluralCategories(locale) {
  try {
    const { language } = new Intl.Locale(locale.trim().replace(/_/g, '-'));
    if (!Intl.PluralRules.supportedLocalesOf(language).length) return null;
    return new Intl.PluralRules(language).resolvedOptions().pluralCategories ?? null;
  } catch {
    return null;
  }
}

/**
 * Visit translation calls in an expression, including nested arguments.
 * @param {object} node - Expression AST node or collection of child nodes.
 * @param {Set<string>} names - Unresolved globals in the expression.
 * @param {Function} visit - Receives a literal key or null for a dynamic key.
 */
function visitCalls(node, names, visit) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'Call') {
    const { callee, args } = node;
    const direct = callee.type === 'Identifier' && translators.has(callee.name) && names.has(callee.name);
    const member = callee.type === 'Member' && callee.object.name === '$i18n' && names.has('$i18n') &&
      translators.has(callee.property.value);
    if (direct || member) {
      const arg = args[0];
      if (arg?.type === 'Literal' && typeof arg.value === 'string') visit(arg.value);
      else if (arg?.type === 'TemplateLiteral' && !arg.expressions.length) visit(arg.quasis[0]);
      else visit(null);
    }
  }
  for (const child of Object.values(node)) visitCalls(child, names, visit);
}

/**
 * Atlas has already resolved component actions, loop variables and other
 * local names. Only unresolved globals can come from the plugin's mixin.
 * @param {object} model - Completed Atlas model.
 * @param {object} config - Project configuration and optional file filter.
 * @returns {{keys: Map<string, object>, dynamic: object|undefined}} First use sites.
 */
function templateKeys(model, config) {
  const candidates = new Map();
  for (const { reason, name, owner } of model.unresolved) {
    if (reason !== UnresolvedReason.UNKNOWN_IDENTIFIER || !(translators.has(name) || name === '$i18n')) continue;
    if (!candidates.has(owner)) candidates.set(owner, new Set());
    candidates.get(owner).add(name);
  }
  const keys = new Map();
  let dynamic;
  for (const [id, names] of candidates) {
    const node = model.nodes.get(id);
    if (node?.kind !== AtlasNodeKind.BINDING && node?.kind !== AtlasNodeKind.HANDLER) continue;
    if (!matchesTargetFiles(node.loc.file, config.targetFiles, config.rootDir)) continue;
    let program;
    try {
      program = parseExpressionProgram(node.expression);
    } catch (error) {
      if (!(error instanceof ExpressionParseError)) throw error;
      // Leave syntax diagnostics to expression validation.
      continue;
    }
    visitCalls(program, names, (key) => {
      if (key === null) dynamic ??= node.loc;
      else if (!keys.has(key)) keys.set(key, node.loc);
    });
  }
  return { keys, dynamic };
}

/**
 * @param {object} loc - Atlas source location.
 * @returns {string} A clickable location in plain-text output.
 */
function where(loc) {
  return `${loc.file}:${loc.line}:${loc.column}`;
}

/**
 * Report all configured locales before failing on the first blocking error.
 * @param {object} model - Completed Atlas model.
 * @param {object} config - Project configuration with a diagnostics sink.
 */
export function reportTranslationDiagnostics(model, config) {
  if (!config.i18n) return;
  const { defaultLocale, locales } = config.i18n;
  const { keys, dynamic } = templateKeys(model, config);
  const errors = [];

  /**
   * Record each diagnostic individually even when several block the build.
   * @param {string} code - Registered warning code.
   * @param {string} fallback - Severity when no override is set.
   * @param {object} loc - Template or resource location.
   * @param {...string} args - Message arguments.
   */
  function report(code, fallback, loc, ...args) {
    const severity = warningSeverity(config.warnings || {}, code) ?? fallback;
    const error = new BuildError(code, ...args);
    error.setLocation({ filename: loc.file, line: loc.line, column: loc.column });
    try {
      reportWarning(code, error, { ...config, warnings: { [code]: severity } });
    } catch (err) {
      if (err !== error) throw err;
      errors.push(err);
    }
  }

  if (dynamic) report(Codes.COMPILER_DYNAMIC_TRANSLATION, 'warn', dynamic, where(dynamic));

  const reference = new Map();
  for (const locale of [defaultLocale, ...Object.keys(locales).filter((name) => name !== defaultLocale)]) {
    const file = locales[locale];
    let entries;
    try {
      const resource = JSON.parse(fs.readFileSync(path.resolve(config.rootDir || process.cwd(), file), 'utf8'));
      if (!resource || typeof resource !== 'object' || Array.isArray(resource)) {
        throw new Error('Expected a JSON object');
      }
      entries = catalogue(resource);
    } catch (err) {
      report(Codes.COMPILER_TRANSLATION_RESOURCE, 'error', { file }, locale, file, err.message);
      continue;
    }

    const missingSeverity = locale === defaultLocale ? 'error' : 'warn';
    for (const [key, loc] of keys) {
      if (entries.has(key)) continue;
      report(Codes.COMPILER_MISSING_TRANSLATION, missingSeverity, loc, key, locale, file, where(loc));
    }

    let categories;
    for (const [key, { names, forms }] of entries) {
      const loc = keys.get(key);
      if (!loc) {
        if (config.targetFiles) continue;
        report(Codes.COMPILER_UNUSED_TRANSLATION, 'warn', { file }, key, locale, file);
      }
      const site = loc || { file };
      if (forms) {
        if (categories === undefined) {
          categories = pluralCategories(locale);
          if (!categories) report(Codes.COMPILER_PLURAL_LOCALE, 'warn', { file }, locale, file);
        }
        if (categories) {
          const missing = categories.filter((form) => !forms.includes(form));
          // The plugin always uses an explicit zero for count === 0.
          const extra = forms.filter((form) => form !== 'zero' && !categories.includes(form));
          if (missing.length) report(Codes.COMPILER_MISSING_PLURAL_FORMS, missingSeverity, site, key, locale, file, missing.join(', '));
          if (extra.length) report(Codes.COMPILER_UNUSED_PLURAL_FORMS, 'warn', site, key, locale, file, extra.join(', '));
        }
      }

      const kind = forms ? 'a plural message' : 'a string';
      const first = reference.get(key);
      if (!first) {
        reference.set(key, { locale, names, kind });
        continue;
      }
      if (kind !== first.kind) {
        report(Codes.COMPILER_TRANSLATION_KIND, 'warn', site, key, locale, file, kind, first.locale, first.kind);
      }
      if (names !== first.names) {
        report(Codes.COMPILER_TRANSLATION_PLACEHOLDERS, 'warn', site, key, locale, file, names, first.locale, first.names);
      }
    }
  }
  if (errors.length) {
    const [first, ...others] = errors;
    for (const other of others) first.message += `\n${other.message}`;
    throw first;
  }
}
