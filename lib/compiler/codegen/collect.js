/**
 * @file collect.js
 * @description Finds every expression a component will evaluate at runtime.
 *
 * ## Why this is a scan rather than a list of call sites
 *
 * Expressions reach the runtime from more places than the render program: the
 * list manager reads `data-ax-for` and `data-ax-key` off the DOM, the defer
 * manager reads `data-ax-defer-when`, computed values arrive as declarations,
 * and event handlers travel inside a JSON attribute. Enumerating those call
 * sites in the compiler would mean two lists that have to stay in step, and the
 * failure mode of them drifting is silent: an expression that is not in the
 * table simply falls back to being interpreted, which is exactly the thing this
 * work exists to remove.
 *
 * So the collector reads the *finished* template — the one the runtime is
 * handed — and takes every expression-bearing position in it. A construct the
 * compiler learns to emit later is picked up without changing this file, as
 * long as it puts its expression where the others put theirs.
 *
 * ## Over-collecting is safe, under-collecting is not
 *
 * The table is keyed by exact source text and consulted only when the runtime
 * actually evaluates that text. An entry nothing ever looks up costs a few
 * bytes; a missing entry costs an interpreter in the bundle. The scan therefore
 * errs towards including a candidate, and anything that does not parse as an
 * expression is dropped rather than reported.
 * @module lib/compiler/codegen/collect
 */

import { parseHTML } from '../parser/htmlTree.js';
import { RESERVED_DIRECTIVE_NAMES } from '../../core/renderer/constants.js';
import { createInterpolationRegex, restoreScopedSlotInterpolations } from '../../core/utils/templateUtils.js';

/**
 * Core directive attributes validated early for expression syntax (`AVX_R32`)
 * and collected for pre-compilation.
 * @type {string[]}
 */
export const EARLY_VALIDATED_EXPRESSION_ATTRIBUTES = Object.freeze([
  'data-ax-for',
  'data-ax-key',
  'data-ax-show',
  'data-ax-html',
  'data-ax-class',
  'data-ax-style',
]);

/**
 * Additional attributes whose whole value is evaluated at runtime off the DOM
 * and must be pre-compiled (or reported via `AVX_W48` / `AVX_C27`).
 * @type {string[]}
 */
export const RUNTIME_EXPRESSION_ATTRIBUTES = Object.freeze([
  'data-ax-defer-when',
  'data-ax-switch',
  'data-ax-bind',
  'data-avenx-editable',
  // `<Component :is="{{ name }}">` compiles to this. The dynamic component
  // binder evaluates it to pick which registered class to mount, and while it
  // was missing here a production bundle -- which has no interpreter -- left
  // the mount point empty with only a warning, while `--dev` rendered it.
  'data-avenx-comp-dynamic',
  // `<transition name="fade">` compiles to `data-ax-transition="'fade'"`, and
  // the patcher evaluates it for the class prefix. Uncompiled, a production
  // bundle caught the AVX_R32 and used the raw text, so the classes came out
  // as `'fade'-enter-active` -- quotes included -- and matched no stylesheet.
  'data-ax-transition',
]);

/**
 * Attributes whose whole value is one expression the runtime evaluates.
 * Internal DOM markers (`data-ax-dyn-attrs`, `data-avenx-style`) are excluded.
 * @type {string[]}
 */
export const EXPRESSION_ATTRIBUTES = Object.freeze([
  ...EARLY_VALIDATED_EXPRESSION_ATTRIBUTES,
  ...RUNTIME_EXPRESSION_ATTRIBUTES,
]);

const EXPRESSION_ATTRIBUTE_SET = new Set(EXPRESSION_ATTRIBUTES);
const DEFER_SUBSCRIPTION_PART =
  /^(?:idle|visible|hover|click|interaction|immediate|timer\(\s*\d+\s*\)|\d+\s*(?:ms|s))$/i;

/**
 * Returns true when a `data-ax-defer-when` value is a built-in trigger
 * subscription (or list of subscriptions) rather than a reactive expression.
 * @param {string} value - Decoded `data-ax-defer-when` attribute value.
 * @returns {boolean} True when it is not a JS expression.
 */
export function isDeferSubscriptionTrigger(value) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) return true;
  const parts = trimmed.split(';').map((part) => part.trim());
  return parts.length > 0 && parts.every((part) => DEFER_SUBSCRIPTION_PART.test(part));
}

/**
 * Interpolations inside a `<@for>` body, which the compiler escapes to `{% %}`
 * so the outer template's own interpolation pass leaves them alone. The list
 * manager restores them to `{{ }}` before evaluating, so the expression text
 * the runtime sees is what sits between the delimiters here.
 * @returns {RegExp} A fresh regex, because it is stateful.
 */
function listInterpolationRegex() {
  // `%+` on both sides, because nesting deepens the marker: a body inside two
  // loops is written `{%% x %%}`. Matching a single `%` would capture
  // `% x %` for that case -- a string that parses as nothing and was reported
  // as an uncompiled expression.
  return /\{%+\s*([\s\S]*?)\s*%+\}/g;
}

/**
 * Decodes the entities an attribute value carries.
 *
 * The template parser keeps attribute values exactly as written, so a
 * `data-ax-event` payload or `data-avenx-comp-dynamic` attribute arrives with
 * `&quot;` entities. The browser decodes it before the runtime reads it; this
 * does the same so both see the same expression/handler source.
 * @param {string} value - The raw attribute value.
 * @returns {string} The decoded value.
 */
export function decodeEntities(value) {
  if (typeof value !== 'string' || !value.includes('&')) return value;
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Adds a candidate expression to a set, ignoring blanks.
 * @param {Set<string>} into - The collecting set.
 * @param {any} source - The candidate text.
 */
function add(into, source) {
  if (typeof source !== 'string') return;
  const trimmed = source.trim();
  if (trimmed === '') return;
  into.add(trimmed);
}

/**
 * Collects the interpolations in a piece of text.
 * @param {Set<string>} into - The collecting set.
 * @param {string} text - Text that may contain `{{ }}` or `{{{ }}}`.
 */
function addInterpolations(into, text) {
  if (typeof text !== 'string') return;
  // Scoped slots restore these placeholders before evaluating their contents.
  // Compile the restored expressions too, so production needs no interpreter.
  text = restoreScopedSlotInterpolations(text);
  if (!text.includes('{{')) return;
  const regex = createInterpolationRegex();
  let match;
  while ((match = regex.exec(text)) !== null) {
    add(into, match[1] !== undefined ? match[1] : match[2]);
  }
}

/**
 * Collects the escaped interpolations in a `<@for>` body.
 * @param {Set<string>} into - The collecting set.
 * @param {string} text - Text that may contain `{% %}`.
 */
function addListInterpolations(into, text) {
  if (typeof text !== 'string' || !text.includes('{%')) return;
  const regex = listInterpolationRegex();
  let match;
  while ((match = regex.exec(text)) !== null) {
    add(into, match[1]);
  }
}

/**
 * Collects the handler bodies out of a `data-ax-event` attribute.
 *
 * The attribute is a JSON object of event name to handler source, written by
 * {@link module:lib/compiler/templateEvents}. A malformed one is skipped: the
 * template validator already reports it, and guessing here would put a wrong
 * key in the table.
 * @param {Set<string>} into - The collecting set.
 * @param {string} value - The attribute value.
 */
function addEventHandlers(into, value) {
  if (typeof value !== 'string' || value.trim() === '') return;
  let parsed;
  try {
    parsed = JSON.parse(decodeEntities(value));
  } catch {
    return;
  }
  if (!parsed || typeof parsed !== 'object') return;
  for (const handler of Object.values(parsed)) {
    add(into, handler);
  }
}

/**
 * Walks a parsed template, collecting expressions and handler statements.
 * @param {object[]} nodes - Parsed template nodes.
 * @param {Set<string>} expressions - Collects value expressions.
 * @param {Set<string>} statements - Collects handler bodies.
 */
function walk(nodes, expressions, statements) {
  for (const node of nodes) {
    if (!node) continue;

    if (node.type === 'text') {
      addInterpolations(expressions, node.content);
      addListInterpolations(expressions, node.content);
      continue;
    }
    if (node.type === 'comment') {
      continue;
    }

    const attrs = node.attrs || {};
    for (const name of EXPRESSION_ATTRIBUTES) {
      const value = attrs[name];
      if (value === undefined) continue;
      const decoded = typeof value === 'string' ? decodeEntities(value) : value;
      if (name === 'data-ax-defer-when' && isDeferSubscriptionTrigger(decoded)) {
        continue;
      }
      // Most of these hold a bare expression, but a few are written as an
      // interpolation -- `data-ax-style="{{ { color: c } }}"` is the documented
      // form. Taking the raw value there would put the braces in the table as
      // an expression, which parses as nothing.
      if (typeof decoded === 'string' && decoded.includes('{{')) {
        addInterpolations(expressions, decoded);
      } else {
        add(expressions, decoded);
      }
    }
    if (attrs['data-ax-event'] !== undefined) {
      addEventHandlers(statements, attrs['data-ax-event']);
    }
    if (attrs['data-ax-dom-props'] !== undefined) {
      // The same shape as the event payload, holding values instead of handlers.
      addEventHandlers(expressions, attrs['data-ax-dom-props']);
    }
    if (attrs['data-ax-case'] !== undefined) {
      try {
        const values = JSON.parse(decodeEntities(attrs['data-ax-case']));
        if (Array.isArray(values)) {
          for (const expr of values) add(expressions, expr);
        }
      } catch {
        // Malformed case list is reported by the validator.
      }
    }

    for (const [name, value] of Object.entries(attrs)) {
      if (EXPRESSION_ATTRIBUTE_SET.has(name) || name === 'data-ax-event') {
        continue;
      }
      const decodedValue = typeof value === 'string' ? decodeEntities(value) : value;
      if (name.startsWith('data-props-')) {
        if (typeof decodedValue === 'string' && decodedValue.includes('{{')) {
          addInterpolations(expressions, decodedValue);
        } else {
          add(expressions, decodedValue);
        }
        continue;
      }
      // A handler the compiler left in its authored form. Most `@event`
      // attributes are rewritten into the `data-ax-event` payload above, but
      // not all of them are -- `@submit.prevent` on a form is not -- and the
      // binder reads those straight off the element. Collecting by prefix
      // rather than by a list of the ones known to survive is what stops this
      // going wrong again the next time the rewrite's coverage changes.
      if (name.startsWith('@')) {
        add(statements, decodedValue);
        continue;
      }
      // A dynamic attribute name, `:[expr]="expr"`. Both sides are expressions
      // the string renderer evaluates at run time, and neither is an
      // interpolation, so the scans below never saw either of them. Nothing
      // reached the compiled table, and a production bundle -- which carries no
      // interpreter -- resolved both to nothing: the directive was consumed and
      // no attribute was set, silently. The same template worked in
      // development, where the interpreter is still present.
      if (name.startsWith(':[') && name.endsWith(']')) {
        add(expressions, decodeEntities(name.slice(2, -1)));
        if (typeof decodedValue === 'string' && decodedValue.includes('{{')) {
          addInterpolations(expressions, decodedValue);
        } else {
          add(expressions, decodedValue);
        }
        continue;
      }
      // Custom directives (`data-ax-<name>="expr"`) on fallback templates are
      // evaluated from the DOM by `applyDirectivesOnElement`. Built-in
      // framework markers are in `RESERVED_DIRECTIVE_NAMES` and excluded.
      if (name.startsWith('data-ax-')) {
        const dirName = name.slice(8).split('.')[0];
        const baseName = dirName.split(':')[0];
        if (dirName && !RESERVED_DIRECTIVE_NAMES.has(dirName) && !RESERVED_DIRECTIVE_NAMES.has(baseName)) {
          if (typeof decodedValue === 'string' && decodedValue.includes('{{')) {
            addInterpolations(expressions, decodedValue);
          } else {
            add(expressions, decodedValue);
          }
          continue;
        }
      }

      // Any remaining attribute may carry interpolations in its value, and an
      // interpolated attribute *name* is a construct the string renderer
      // resolves, so both sides are scanned.
      addInterpolations(expressions, decodeEntities(name));
      addInterpolations(expressions, decodedValue);
      addListInterpolations(expressions, decodedValue);
    }

    walk(node.children || [], expressions, statements);
  }
}

/**
 * Every expression and handler body a compiled unit will evaluate.
 * @param {object} unit - What the compiler produced for one component or page.
 * @param {string} unit.template - The finished template.
 * @param {Object<string, string>} [unit.computed] - Computed declarations.
 * @param {Object<string, string>} [unit.methods] - Action bodies.
 * @param {Object<string, string>} [unit.resources] - Resource bodies.
 * @param {object} [unit.program] - The render program, when one was compiled.
 *   Present so a caller can tell the two cases apart; its expressions are
 *   compiled separately and are not collected here.
 * @param {string[]} [unit.voidTags] - Project-specific void tag names.
 * @returns {{expressions: string[], statements: string[]}} The collected sources.
 */
export function collectExpressions(unit) {
  const expressions = new Set();
  const statements = new Set();

  // A component with a render program does not evaluate anything from its
  // template through this table: every interpolation, binding and handler in it
  // is addressed by index and compiled by buildProgramTables. Scanning the
  // template anyway produced entries nothing could reach, and -- because the
  // scan reads the *rewritten* template, where a loop body's interpolations are
  // escaped as `{% %}` -- reported perfectly good directives as expressions
  // that could not be compiled, under a warning claiming they kept the runtime
  // parser in the bundle. They did not: the parser was not there.
  const templateDrivesThisTable = !unit.program;

  if (templateDrivesThisTable && typeof unit.template === 'string' && unit.template.trim() !== '') {
    let nodes;
    try {
      nodes = parseHTML(unit.template, unit.voidTags || []);
    } catch {
      // A template that does not parse here is already failing the build
      // elsewhere with a better message. Collecting nothing simply means those
      // expressions stay interpreted, which is the pre-existing behaviour.
      nodes = null;
    }
    if (nodes) {
      walk(nodes, expressions, statements);
    }
  }

  if (unit.computed) {
    for (const definition of Object.values(unit.computed)) {
      add(expressions, definition);
    }
  }

  // Action and resource bodies run through the same statement path an inline
  // handler does, so they belong in the same table. A body using real statement
  // syntax will not compile and is simply left out, which leaves that one
  // action on the existing runtime path.
  for (const source of Object.values(unit.methods || {})) {
    add(statements, source);
  }
  for (const source of Object.values(unit.resources || {})) {
    add(statements, source);
  }

  // The program's own expressions are deliberately *not* collected here. They
  // are interned by the lowering pass and compiled into a positional table by
  // buildProgramTables, addressed by the indices the ops carry -- so an op's
  // `x` is a number and there is nothing here to compile.
  //
  // What remains in this table is everything the compiled renderer does not
  // drive: computed values, action bodies, resource handlers, and every
  // expression in a component that fell back.

  return {
    expressions: [...expressions].sort(),
    statements: [...statements].sort(),
  };
}
