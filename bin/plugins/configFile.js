import { isDeepStrictEqual } from 'node:util';
import { parseExpressionAt } from '../../lib/compiler/parser/js/parser.js';
import { CONFIG_SCHEMA_REF } from '../commands/scaffoldFiles.js';

/**
 * What to do with `avenx.config.json`.
 * @typedef {object} ConfigPlan
 * @property {'complete'|'edit'|'manual'} status - Nothing to add, can be edited, or left to the author.
 * @property {string} [after] - The edited text, for `edit`.
 * @property {string[]} added - The entries that are missing, as `key: value` text.
 * @property {string[]} kept - Entries the project already sets to something else.
 * @property {string} [reason] - Why the file is not edited, for `manual`.
 */

/**
 * Whether a value is a plain JSON object.
 * @param {unknown} value - A parsed JSON value.
 * @returns {boolean} True for an object that is not an array.
 */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Adds a plugin's entries to a parsed configuration.
 *
 * Arrays gain the items they lack. An object's key is only set when the project
 * does not set it: a severity the author chose stays as it is and is reported.
 * @param {object} config - The parsed file.
 * @param {object} wanted - The plugin's checked `config`, see manifest.js.
 * @returns {{edits: Array<{key: string, value: unknown}>, added: string[], kept: string[], conflict: string|null}}
 *   The missing part of each option, and the option whose type leaves no place for it.
 */
function missingEntries(config, wanted) {
  const edits = [];
  const added = [];
  const kept = [];
  for (const [key, value] of Object.entries(wanted)) {
    const current = config[key];
    if (Array.isArray(value)) {
      if (current !== undefined && !Array.isArray(current)) return { edits, added, kept, conflict: key };
      const missing = value.filter((item) => !current?.includes(item));
      if (missing.length === 0) continue;
      edits.push({ key, value: missing });
      added.push(`${key}: ${missing.map((item) => JSON.stringify(item)).join(', ')}`);
      continue;
    }
    if (current !== undefined && !isObject(current)) return { edits, added, kept, conflict: key };
    const missing = {};
    for (const [name, setting] of Object.entries(value)) {
      if (current?.[name] === undefined) {
        missing[name] = setting;
        added.push(`${key}.${name}: ${JSON.stringify(setting)}`);
      } else if (current[name] !== setting) {
        kept.push(`${key}.${name}: ${JSON.stringify(current[name])}`);
      }
    }
    if (Object.keys(missing).length > 0) edits.push({ key, value: missing });
  }
  return { edits, added, kept, conflict: null };
}

/**
 * The configuration a set of edits should lead to, worked out on the parsed value.
 * @param {object} config - The parsed file.
 * @param {Array<{key: string, value: unknown}>} edits - The missing part of each option.
 * @returns {object} The expected configuration.
 */
function applyToValue(config, edits) {
  const result = { ...config };
  for (const { key, value } of edits) {
    result[key] = Array.isArray(value) ? [...(config[key] ?? []), ...value] : { ...config[key], ...value };
  }
  return result;
}

/**
 * The whitespace a line starts with.
 * @param {string} text - The file.
 * @param {number} pos - An offset on the line.
 * @returns {string} Its indentation.
 */
function indentAt(text, pos) {
  return text.slice(text.lastIndexOf('\n', pos - 1) + 1).match(/^[ \t]*/)[0];
}

/**
 * Inserts entries at the end of an object or array, laid out like the ones before.
 * @param {string} text - The file.
 * @param {object} node - The ObjectExpression or ArrayExpression.
 * @param {function(string): string[]} render - Returns the entries, given their indentation.
 * @param {{unit: string, eol: string}} style - The file's indentation step and line break.
 * @returns {string} The edited file.
 */
function appendEntries(text, node, render, { unit, eol }) {
  const last = (node.properties ?? node.elements).at(-1);
  if (last) {
    const indent = indentAt(text, last.start);
    const lineStart = text.lastIndexOf('\n', last.start - 1) + 1;
    const ownLine = lineStart > node.start && lineStart + indent.length === last.start;
    const separator = ownLine ? `,${eol}${indent}` : ', ';
    const entries = render(ownLine ? indent : indentAt(text, node.start));
    return text.slice(0, last.end) + entries.map((entry) => separator + entry).join('') + text.slice(last.end);
  }
  const outer = indentAt(text, node.start);
  const inner = outer + unit;
  const body = node.properties
    ? `{${eol}${inner}${render(inner).join(`,${eol}${inner}`)}${eol}${outer}}`
    : `[${render(outer).join(', ')}]`;
  return text.slice(0, node.start) + body + text.slice(node.end);
}

/**
 * Writes a new option's value: arrays on one line, objects over several.
 * @param {unknown} value - The value.
 * @param {string} indent - The indentation of the line it is on.
 * @param {{unit: string, eol: string}} style - The file's indentation step and line break.
 * @returns {string} JSON text.
 */
function renderValue(value, indent, { unit, eol }) {
  if (Array.isArray(value)) return `[${value.map((item) => JSON.stringify(item)).join(', ')}]`;
  return JSON.stringify(value, null, unit).replace(/\n/g, `${eol}${indent}`);
}

/**
 * Adds the missing part of one option to the file's text.
 * @param {string} text - The file.
 * @param {{key: string, value: unknown}} edit - The option and what it lacks.
 * @param {{unit: string, eol: string}} style - The file's indentation step and line break.
 * @returns {string} The edited file.
 */
function applyToText(text, { key, value }, style) {
  // JSON is an expression of JavaScript, so the compiler's parser gives the
  // offsets that JSON.parse does not. The last of two equal keys is the one in effect.
  const root = parseExpressionAt(text);
  const existing = root.properties.filter((property) => property.key.value === key).pop();
  if (!existing) {
    return appendEntries(
      text,
      root,
      (indent) => [`${JSON.stringify(key)}: ${renderValue(value, indent, style)}`],
      style,
    );
  }
  const entries = Array.isArray(value)
    ? value.map((item) => JSON.stringify(item))
    : Object.entries(value).map(([name, setting]) => `${JSON.stringify(name)}: ${JSON.stringify(setting)}`);
  return appendEntries(text, existing.value, () => entries, style);
}

/**
 * Works out what `avenx.config.json` needs for a plugin without writing anything.
 *
 * The text is edited in place rather than printed again from the parsed value,
 * so everything the author wrote keeps its layout.
 * @param {string|null} text - The file's contents, or null when there is no file.
 * @param {object} wanted - The plugin's checked `config`, see manifest.js.
 * @returns {ConfigPlan} What to do.
 */
export function planConfig(text, wanted) {
  const everything = missingEntries({}, wanted);
  if (everything.edits.length === 0) return { status: 'complete', added: [], kept: [] };
  if (text === null) {
    const created = { $schema: CONFIG_SCHEMA_REF, ...wanted };
    return { status: 'edit', after: `${JSON.stringify(created, null, 2)}\n`, added: everything.added, kept: [] };
  }

  const manual = (reason) => ({ status: 'manual', reason, added: everything.added, kept: [] });
  let config;
  try {
    config = JSON.parse(text);
  } catch (err) {
    return manual(`it does not parse: ${err.message}`);
  }
  if (!isObject(config)) return manual('it does not hold a JSON object');
  const { edits, added, kept, conflict } = missingEntries(config, wanted);
  if (conflict) return manual(`"${conflict}" is not ${Array.isArray(wanted[conflict]) ? 'an array' : 'an object'}`);
  if (edits.length === 0) return { status: 'complete', added, kept };

  const style = {
    unit: text.match(/^[ \t]+(?=")/m)?.[0] ?? '  ',
    eol: text.includes('\r\n') ? '\r\n' : '\n',
  };
  try {
    const after = edits.reduce((current, edit) => applyToText(current, edit, style), text);
    if (isDeepStrictEqual(JSON.parse(after), applyToValue(config, edits))) {
      return { status: 'edit', after, added, kept };
    }
  } catch {
    // Reported below: the file is left alone either way.
  }
  return manual('the edit could not be checked');
}
