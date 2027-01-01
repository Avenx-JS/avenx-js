/**
 * @file propBindings.js
 * @description Checks `.prop="expr"` bindings, and `:attr` bindings that needed one.
 */
import path from 'path';
import { AvenxErrorCodes } from '../../../core/runtime/AvenxError.js';
import { EVENT_HANDLER_ATTRIBUTES } from '../../../core/security/eventAttributes.js';
import { isRefusedProperty } from '../../../core/security/refusedProperties.js';
import { applyEdits, tokenizeMarkup } from '../../../core/utils/markupLexer.js';
import { isBindAttribute } from '../../../core/utils/templateUtils.js';
import { decodeEntities } from '../../codegen/collect.js';
import { TemplateValidationError } from '../../errors/index.js';
import { collectTemplateEvents } from '../../templateEvents.js';
import { isPropBinding, propertyName } from '../../utils/propBindings.js';
import { reportWarning } from '../../utils/warningReporter.js';
import { parseExpressionAt } from '../js/parser.js';
import { loadAvenxConfig } from '../projectConfig.js';

/**
 * What to write instead of a refused property.
 * @type {Object<string, string>}
 */
const ALTERNATIVES = {
  __proto__: null,
  innerHTML: 'Use data-ax-html="expression", which sanitizes the value.',
  srcdoc: 'Use srcdoc="{{ expression }}", which escapes the value.',
  textContent: 'Write {{ expression }} between the tags.',
  innerText: 'Write {{ expression }} between the tags.',
};

/**
 * Finds what is wrong with one property binding on an element.
 * @param {object} attr - The attribute token.
 * @param {object} token - The opening tag it is on.
 * @returns {string|null} The reason, or null when the binding is accepted.
 */
function findPropProblem(attr, token) {
  const property = propertyName(attr.name);
  if (!/^[\w$]+$/.test(property)) {
    return `"${attr.name}" does not name a property. A property binding has no modifiers`;
  }
  if (EVENT_HANDLER_ATTRIBUTES.has(property)) {
    return `"${attr.name}" would replace the handler of the browser. Use the event directive @${property.slice(2)}="handler"`;
  }
  if (isRefusedProperty(property)) {
    return `"${attr.name}" cannot be bound, because the browser would run or parse its value, or it replaces what the template renders. ${ALTERNATIVES[property] ?? ''}`.trim();
  }
  if (property === 'text' && token.name.toLowerCase() === 'script')
    return `"${attr.name}" on <script> would run its value`;
  if (!attr.value?.trim()) return `"${attr.name}" has no expression`;
  if (attr.value.replace(/^\s*\{\{\{?/, '').includes('{{')) {
    return `"${attr.name}" takes one expression, not text with interpolations`;
  }
  if (/^(?:value|checked)$/.test(property) && token.attrs.some((other) => isBindAttribute(other.name))) {
    return `"${attr.name}" and data-ax-bind would both write the control. Keep data-ax-bind`;
  }
  return null;
}

/**
 * Checks the property bindings of a template and settles their spelling.
 *
 * On a component tag and on a `<slot>` every attribute is a prop that already takes any
 * value, so `.rows` there is `:rows`. On an element, braces around the whole expression
 * are dropped, as they are on the directives. Each edit keeps the length of the text, so
 * offsets into the template stay what they were.
 * @param {string} template - The template as written.
 * @param {string} content - The component source.
 * @param {string} filePath - The component path.
 * @param {string} name - The component class name.
 * @returns {string} The template.
 * @throws {TemplateValidationError} AVX_C26 for a property binding that cannot work.
 */
export function normalizePropBindings(template, content, filePath, name) {
  if (typeof template !== 'string' || !/\s\.[A-Za-z_$]/.test(template)) return template;
  const edits = [];
  for (const token of tokenizeMarkup(template)) {
    if (token.type !== 'open' || token.unterminated || token.directive) continue;
    const takesProps = /^[A-Z]/.test(token.name) || token.name.toLowerCase() === 'slot';
    for (const attr of token.attrs) {
      if (!isPropBinding(attr.name)) continue;
      if (takesProps) {
        edits.push({ start: attr.start, end: attr.start + 1, text: ':' });
        continue;
      }
      const problem = findPropProblem(attr, token);
      if (problem) {
        const snippet = template.slice(token.start, Math.min(token.end, token.start + 100)).split('\n')[0];
        const error = new TemplateValidationError(
          AvenxErrorCodes.COMPILER_MALFORMED_TEMPLATE,
          name,
          problem,
          snippet,
          'See Property bindings in the Templates guide.',
        );
        error.setLocation({ source: template, index: attr.start, endIndex: attr.end, filename: filePath });
        throw error;
      }
      const braces = /^(\s*)(\{\{\{?)([\s\S]*?)(\}\}\}?)(\s*)$/.exec(attr.value);
      if (braces && braces[2].length === braces[4].length) {
        const pad = ' '.repeat(braces[2].length);
        const text = `${braces[1]}${pad}${braces[3]}${pad}${braces[5]}`;
        edits.push({ start: attr.valueStart, end: attr.valueStart + text.length, text });
      }
    }
  }
  return applyEdits(template, edits);
}

/** Array methods that return an array. */
const ARRAY_RESULTS = new Set([
  'concat',
  'fill',
  'filter',
  'flat',
  'flatMap',
  'map',
  'reverse',
  'slice',
  'sort',
  'splice',
  'toReversed',
  'toSorted',
  'toSpliced',
  'with',
]);

/**
 * Names the kind of object an expression certainly produces.
 *
 * Anything not certain is null: a prop, a loop variable, a call, or a state key that
 * starts as `null`. A warning on code that is right teaches people to ignore it.
 * @param {object} node - The expression's syntax tree.
 * @param {{state: object, computed: object, hidden: Set<string>, visiting: Set<string>}} scope - What names stand for.
 * @returns {string|null} "an array", "an object" or "a function", or null.
 */
function objectKind(node, scope) {
  switch (node.type) {
    case 'ParenthesizedExpression':
      return objectKind(node.expression, scope);
    case 'ArrayExpression':
      return 'an array';
    case 'ObjectExpression':
      return 'an object';
    case 'ArrowFunctionExpression':
    case 'FunctionExpression':
      return 'a function';
    case 'ConditionalExpression': {
      const kind = objectKind(node.consequent, scope);
      return kind && objectKind(node.alternate, scope) ? kind : null;
    }
    case 'LogicalExpression': {
      // An object is truthy: it decides `||` and `??`, and passes `&&` on.
      const left = objectKind(node.left, scope);
      return left && node.operator === '&&' ? objectKind(node.right, scope) : left;
    }
    case 'Identifier':
      return scope.hidden.has(node.name) ? null : declaredKind(node.name, scope);
    case 'MemberExpression':
      return !node.computed &&
        node.object.type === 'Identifier' &&
        node.object.name === 'state' &&
        !scope.hidden.has('state')
        ? declaredKind(node.property.name, scope)
        : null;
    case 'CallExpression': {
      const callee = node.callee;
      return callee.type === 'MemberExpression' &&
        !callee.computed &&
        ARRAY_RESULTS.has(callee.property.name) &&
        objectKind(callee.object, scope) === 'an array'
        ? 'an array'
        : null;
    }
    default:
      return null;
  }
}

/**
 * Names the kind of object a state key or computed value holds.
 * @param {string} key - The declared name.
 * @param {{state: object, computed: object, hidden: Set<string>, visiting: Set<string>}} scope - What names stand for.
 * @returns {string|null} The kind, or null when it is a primitive or not known.
 */
function declaredKind(key, scope) {
  if (Object.hasOwn(scope.computed, key)) {
    if (scope.visiting.has(key)) return null;
    const visiting = new Set(scope.visiting).add(key);
    // A computed value is evaluated outside the template, where no loop hides a name.
    return expressionKind(scope.computed[key], { ...scope, hidden: new Set(), visiting });
  }
  const value = Object.hasOwn(scope.state, key) ? scope.state[key] : null;
  if (Array.isArray(value)) return 'an array';
  return value !== null && typeof value === 'object' ? 'an object' : null;
}

/**
 * Names the kind of object an expression's source produces.
 * @param {any} source - The expression source.
 * @param {{state: object, computed: object, hidden: Set<string>, visiting: Set<string>}} scope - What names stand for.
 * @returns {string|null} The kind, or null when it is a primitive or not known.
 */
function expressionKind(source, scope) {
  try {
    const text = String(source).trim();
    const node = parseExpressionAt(text, 0, { ecmaVersion: 'latest' });
    return text.slice(node.end).trim() === '' ? objectKind(node, scope) : null;
  } catch {
    return null;
  }
}

/**
 * Warns when `:attr` on a custom element is bound to an object, an array or a function.
 *
 * An attribute is text, so the element would receive "[object Object]". `class`, `style`
 * and `key` are left out because `.prop` is not their fix, and `data-*` and `aria-*`
 * because they have no property of their own to bind.
 * @param {string} template - The template being validated.
 * @param {object} state - The declared state and its initial values.
 * @param {object} computed - The computed values and their expressions.
 * @param {string} filePath - The component path.
 * @param {string} name - The component class name.
 * @param {object|null} [config] - The parser's explicit project configuration.
 */
export function validateElementAttributes(template, state, computed, filePath, name, config = null) {
  if (typeof template !== 'string' || !/\s:[A-Za-z]/.test(template)) return;
  let hidden = null;
  for (const token of tokenizeMarkup(template)) {
    if (token.type !== 'open' || token.unterminated || token.directive) continue;
    if (!/^[a-z][^A-Z]*-/.test(token.name)) continue;
    for (const attr of token.attrs) {
      if (!/^:[A-Za-z]/.test(attr.name) || /^:(?:class|style|key|data-.*|aria-.*)$/i.test(attr.name)) continue;
      hidden ??= templateNames(template);
      const expression = decodeEntities(attr.value ?? '');
      const kind = expressionKind(expression, { state, computed, hidden, visiting: new Set() });
      if (!kind) continue;
      const property = `.${propertyName(attr.name)}`;
      if (isRefusedProperty(property.slice(1))) continue;
      const warning = new TemplateValidationError(
        AvenxErrorCodes.COMPILER_OBJECT_ATTRIBUTE,
        attr.name,
        token.name,
        kind,
        name || 'Component',
        `${property}="${attr.value.trim()}"`,
      );
      warning.setLocation({ source: template, index: attr.start, endIndex: attr.end, filename: filePath });
      reportWarning(
        AvenxErrorCodes.COMPILER_OBJECT_ATTRIBUTE,
        warning,
        config || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null),
      );
    }
  }
}

/**
 * The names a template declares for itself, which may hide a state key.
 *
 * Taken for the whole template rather than for the place of one binding: that can only
 * miss a warning, never add a wrong one.
 * @param {string} template - The template.
 * @returns {Set<string>} The names.
 */
function templateNames(template) {
  const names = new Set();
  for (const event of collectTemplateEvents(template)) {
    if (event.type === 'loop_start') event.bindings.forEach((binding) => names.add(binding));
  }
  for (const match of template.matchAll(/\b(?:data-slot-props|data-ax-as|as)\s*=\s*["']([^"']*)["']/gi)) {
    match[1].split(/[^\w$]+/).forEach((part) => names.add(part));
  }
  return names;
}
