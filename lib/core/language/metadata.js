/**
 * @file metadata.js
 * @description Builds the machine-readable language metadata and the VS Code html-data from it.
 *
 * `avenx-core/language-metadata.json` is the output of
 * {@link buildLanguageMetadata}, written by `scripts/generateLanguageMetadata.js`.
 * Nothing in it is maintained by hand twice: tags, attributes and directives
 * come from `vocabulary.js`, modifier names from the runtime's `EVENT_MODIFIERS`
 * and `BIND_MODIFIERS`, and diagnostics from the catalogue behind `avenx explain`.
 */
import { DIAGNOSTIC_CATALOGUE } from '../diagnostics/catalogue.js';
import { EVENT_MODIFIERS } from '../events/modifiers.js';
import { BIND_MODIFIERS } from '../utils/templateUtils.js';
import {
  BINDING_PREFIXES,
  BIND_MODIFIER_DESCRIPTIONS,
  CONTROL_FLOW,
  DECLARATIONS,
  DIRECTIVES,
  EVENTS,
  EVENT_MODIFIER_DESCRIPTIONS,
  STYLE_BLOCKS,
  TEMPLATE_TAGS,
} from './vocabulary.js';

/**
 * Format version of language-metadata.json. Bump it on a breaking change to
 * the shape; adding entries or optional fields is not one.
 * @type {number}
 */
export const LANGUAGE_METADATA_VERSION = 1;

/**
 * Copies an entry with its keys in a fixed order, leaving out absent ones, so
 * the generated JSON does not change with the order fields were written in.
 * @param {object} entry - A vocabulary entry.
 * @param {string[]} keys - The keys to copy, in output order.
 * @returns {object} The copy.
 */
function pick(entry, keys) {
  const out = {};
  for (const key of keys) {
    if (entry[key] !== undefined) out[key] = entry[key];
  }
  return out;
}

const TAG_KEYS = ['name', 'syntax', 'description', 'attributes', 'parent', 'children', 'aliasOf', 'docsUrl'];
const ATTRIBUTE_KEYS = ['name', 'description', 'valueKind', 'docsUrl'];

/**
 * One kind of modifier, in the runtime's order.
 * @param {Set<string>} names - The modifiers the runtime accepts.
 * @param {Object<string, string>} descriptions - Their descriptions.
 * @param {string} listName - The name of the runtime's list, for the error.
 * @param {string} descriptionsName - The name of the descriptions, for the error.
 * @returns {Array<{name: string, description: string}>} The modifiers.
 * @throws {Error} When the runtime and the descriptions disagree.
 */
function describeModifiers(names, descriptions, listName, descriptionsName) {
  const accepted = [...names];
  const missing = accepted.filter((name) => !Object.hasOwn(descriptions, name));
  const unknown = Object.keys(descriptions).filter((name) => !names.has(name));
  if (missing.length > 0 || unknown.length > 0) {
    throw new Error(
      `Modifier descriptions are out of step with ${listName}: ` +
        `undescribed ${JSON.stringify(missing)}, not accepted ${JSON.stringify(unknown)}. ` +
        `Update ${descriptionsName} in lib/core/language/vocabulary.js.`,
    );
  }
  return accepted.map((name) => ({ name, description: descriptions[name] }));
}

/**
 * The diagnostic catalogue, sorted by code.
 * @returns {object[]} One entry per code.
 */
function diagnostics() {
  return Object.values(DIAGNOSTIC_CATALOGUE)
    .map((entry) => pick(entry, ['code', 'name', 'severity', 'category', 'summary', 'causes', 'remedies', 'fix', 'docsUrl']))
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
}

/**
 * Builds the language metadata published as `avenx-core/language-metadata.json`.
 * @returns {object} The metadata.
 */
export function buildLanguageMetadata() {
  return {
    version: LANGUAGE_METADATA_VERSION,
    declarations: DECLARATIONS.map((entry) => pick(entry, TAG_KEYS)),
    controlFlow: CONTROL_FLOW.map((entry) => pick(entry, TAG_KEYS)),
    templateTags: TEMPLATE_TAGS.map((entry) => pick(entry, TAG_KEYS)),
    directives: DIRECTIVES.map((entry) => pick(entry, ATTRIBUTE_KEYS)),
    bindingPrefixes: BINDING_PREFIXES.map((entry) => pick(entry, ['name', 'syntax', 'description', 'valueKind', 'docsUrl'])),
    events: EVENTS.map((entry) => pick(entry, ATTRIBUTE_KEYS)),
    eventModifiers: describeModifiers(
      EVENT_MODIFIERS, EVENT_MODIFIER_DESCRIPTIONS, 'EVENT_MODIFIERS', 'EVENT_MODIFIER_DESCRIPTIONS',
    ),
    bindModifiers: describeModifiers(
      BIND_MODIFIERS, BIND_MODIFIER_DESCRIPTIONS, 'BIND_MODIFIERS', 'BIND_MODIFIER_DESCRIPTIONS',
    ),
    styleBlocks: STYLE_BLOCKS.map((entry) => pick(entry, TAG_KEYS)),
    diagnostics: diagnostics(),
  };
}

/**
 * One html-data entry (tag or attribute) from a metadata entry.
 * @param {object} entry - A metadata entry.
 * @returns {object} The html-data entry.
 */
function htmlDataEntry(entry) {
  const out = { name: entry.name, description: entry.description };
  if (entry.attributes) {
    out.attributes = entry.attributes.map((attr) => pick(attr, ['name', 'description', 'valueSet', 'values']));
  }
  if (entry.docsUrl) out.references = [{ name: 'Avenx documentation', url: entry.docsUrl }];
  return out;
}

/**
 * Builds the VS Code custom HTML data (`.vscode/avenx.html-data.json`) from
 * the language metadata.
 * @param {object} [metadata] - The metadata; built when omitted.
 * @returns {object} The html-data document.
 */
export function buildHtmlData(metadata = buildLanguageMetadata()) {
  return {
    version: 1.1,
    tags: [...metadata.declarations, ...metadata.controlFlow, ...metadata.templateTags].map(htmlDataEntry),
    globalAttributes: [...metadata.events, ...metadata.directives].map(htmlDataEntry),
  };
}

/**
 * Serializes a generated document the way it is committed.
 * @param {object} document - The document.
 * @returns {string} Two-space JSON with a trailing newline.
 */
export function serializeGenerated(document) {
  return `${JSON.stringify(document, null, 2)}\n`;
}
