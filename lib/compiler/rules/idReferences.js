/**
 * @file idReferences.js
 * @description The dangling id reference check (AVX_W89).
 *
 * `for`, `aria-labelledby`, `aria-describedby` and the other idref attributes
 * name another element by its id. When the id exists nowhere, the reference
 * fails silently and in the worst direction: an input with
 * `aria-labelledby="missing"` passes the label check (AVX_W68) because the
 * attribute is present, yet it has no accessible name at all.
 *
 * An idref is not scoped to a component, so a reference may name an element
 * another component renders, or one in `index.html`. The check therefore
 * compares every reference with the ids of the whole project and reports one
 * only when no template and no `index.html` declares it. It reads the ids from
 * the same template walk as the duplicate-id check (AVX_W30), so the two
 * agree on what a static id is:
 *
 * - every static id counts, whichever `<@if>` branch or `<@for>` body it sits
 *   in. A reference into a loop is AVX_W30's to report, not this check's.
 * - a reference whose value is interpolated or bound is not checked.
 * - an id written as `row-{{ i }}` resolves any reference it could produce
 *   (`row-` followed by anything), in any template.
 * - a template with an id no static text constrains (`id="{{ x }}"`,
 *   `:id="x"`) is exempt: any reference in it may be to that id.
 * @module lib/compiler/rules/idReferences
 */

import { collectTemplateEvents } from '../templateEvents.js';
import { isCustomComponent } from './accessibility.js';
import { IDREF_ATTRIBUTES } from './ariaVocabulary.js';
import { AvenxErrorCodes } from '../../core/runtime/AvenxError.js';
import { TemplateValidationError } from '../errors/TemplateValidationError.js';
import { getLineAndColumn } from '../../core/utils/codeFrame.js';
import { reportWarning } from '../utils/warningReporter.js';

export { IDREF_ATTRIBUTES };

/** Elements on which `for` names an id. Elsewhere it is not an idref. */
const FOR_ELEMENTS = new Set(['label', 'output']);

const INTERPOLATION = /\{\{[\s\S]*?\}\}/g;

/**
 * Turns an interpolated id into a pattern for the ids it can produce, or null
 * when it has no static text to constrain it.
 * @param {string|null} idValue - The authored value, or null for `:id`.
 * @returns {RegExp|null} The pattern.
 */
function dynamicIdPattern(idValue) {
  if (typeof idValue !== 'string') return null;
  const parts = idValue.trim().split(INTERPOLATION);
  if (parts.every((part) => part.trim() === '')) return null;
  const escaped = parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${escaped.join('[\\s\\S]*')}$`);
}

/**
 * Collects a template's static ids, its interpolated ids and its idref
 * references.
 * @param {string} source - Template markup. Offsets in the result are offsets
 *   into this string, so a masked component file gives file offsets.
 * @returns {{ids: Set<string>, patterns: RegExp[], unconstrained: boolean, references: Array<object>}}
 *   `unconstrained` is true when the template has an id no static text
 *   constrains. Each reference carries `attribute`, `tag`, `value` and
 *   `tokens`, each token an `{id, index}` pair.
 */
export function collectIdFacts(source) {
  const ids = new Set();
  const patterns = [];
  let unconstrained = false;
  const references = [];

  for (const event of collectTemplateEvents(source)) {
    if (event.type === 'id_attribute') {
      const id = String(event.idValue).trim();
      if (id) ids.add(id);
    } else if (event.type === 'dynamic_id') {
      const pattern = dynamicIdPattern(event.idValue);
      if (pattern) patterns.push(pattern);
      else unconstrained = true;
    } else if (event.type === 'id_reference') {
      if (isCustomComponent(event.tag)) continue;
      if (event.name === 'for' && !FOR_ELEMENTS.has(String(event.tag).toLowerCase())) continue;
      const tokens = [];
      const tokenRegex = /\S+/g;
      let match;
      while ((match = tokenRegex.exec(event.value)) !== null) {
        tokens.push({ id: match[0], index: event.valueStart >= 0 ? event.valueStart + match.index : event.index });
      }
      if (tokens.length === 0) continue;
      references.push({ attribute: event.name, tag: event.tag, value: event.value, tokens });
    }
  }

  return { ids, patterns, unconstrained, references };
}

/**
 * Finds every idref token that names an id no source declares.
 * @param {Array<{name: string, source: string}>} units - The templates whose
 *   references are checked. Their ids count too.
 * @param {string[]} [idSources] - Further markup that only contributes ids,
 *   such as `index.html` or templates not compiled in this run.
 * @returns {Array<{unit: object, reference: object, token: {id: string, index: number}}>} The dangling tokens.
 */
export function findDanglingIdReferences(units, idSources = []) {
  const facts = units.map((unit) => collectIdFacts(unit.source));
  const declared = new Set();
  const patterns = [];
  for (const fact of [...facts, ...idSources.map((source) => collectIdFacts(source))]) {
    for (const id of fact.ids) declared.add(id);
    patterns.push(...fact.patterns);
  }

  const dangling = [];
  units.forEach((unit, i) => {
    if (facts[i].unconstrained) return;
    for (const reference of facts[i].references) {
      for (const token of reference.tokens) {
        if (declared.has(token.id)) continue;
        if (patterns.some((pattern) => pattern.test(token.id))) continue;
        dangling.push({ unit, reference, token });
      }
    }
  });
  return dangling;
}

/**
 * Reports AVX_W89 for every idref token that names an id no source declares.
 * @param {object} options
 * @param {Array<{name: string, source: string, content: string, filePath: string, displayPath: string}>} options.units -
 *   The templates to check. `source` is the masked file, so its offsets are
 *   offsets into `content`.
 * @param {string[]} [options.idSources] - Markup that only contributes ids.
 * @param {object} [options.config] - Project configuration with warning overrides.
 * @returns {number} The number of dangling references found.
 */
export function reportDanglingIdReferences({ units, idSources = [], config = {} }) {
  const dangling = findDanglingIdReferences(units, idSources);
  for (const { unit, reference, token } of dangling) {
    const { line } = getLineAndColumn(unit.content, token.index);
    const err = new TemplateValidationError(
      AvenxErrorCodes.COMPILER_A11Y_IDREF_MISSING,
      reference.attribute,
      reference.value,
      reference.tag,
      unit.name,
      token.id,
      `${unit.displayPath}:${line}`,
    );
    err.setLocation({
      source: unit.content,
      index: token.index,
      length: token.id.length,
      filename: unit.filePath,
    });
    reportWarning(AvenxErrorCodes.COMPILER_A11Y_IDREF_MISSING, err, config);
  }
  return dangling.length;
}
