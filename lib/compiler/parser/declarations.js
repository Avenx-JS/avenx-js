/**
 * @file declarations.js
 * @description Extracts Avenx declaration tags from a component source.
 *
 * This is the single place that decides what a component declares. Both the
 * reader (what `<state>` says) and the remover (what leaves the template) come
 * from one scan over one set of source ranges, so the two can no longer
 * disagree — which is the class of bug that let a multi-line `<state>` tag be
 * parsed correctly and stripped incorrectly at the same time.
 *
 * The declarations recognised here are the component's *header*: `<state>`,
 * `<computed>`, `<action>`, `<resource>` and `<contract>`. Structural
 * directives (`<@for>`, `<@suspense>`, `<@deadlock>`, `<@css />`) stay in the
 * template and are handled by the template pipeline; they describe rendering,
 * not declaration.
 * @module lib/compiler/parser/declarations
 */

import { parseExpressionAt } from './js/parser.js';
import { toResourceBody } from './resourceBody.js';
import { scanTags, stripRanges, createLineIndex } from './tokenizer.js';

/**
 * The declaration tags that are lifted out of the template.
 * @type {Set<string>}
 */
export const DECLARATION_TAGS = new Set([
  'state',
  'computed',
  'action',
  'resource',
  'contract',
  '@contract',
  'provide',
  'inject',
]);

/**
 * Valid JavaScript identifier regex.
 * @type {RegExp}
 */
const JS_IDENTIFIER_REGEX = /^[A-Za-z_$][\w$]*$/;

/**
 * Strips JS block/line comments and HTML comments from raw text.
 * @param {string} text - Raw input text.
 * @returns {string} Stripped text.
 */
function stripComments(text) {
  if (!text) return '';
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n\r]*/g, '');
}

/**
 * Parses valid JS identifiers from comma- or whitespace-separated text.
 * @param {string} text - The raw text to extract identifiers from.
 * @returns {string[]} List of valid identifiers.
 */
function parseIdentifierTokens(text) {
  const clean = stripComments(text);
  const parts = clean.split(/[,\s]+/);
  const identifiers = [];
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed && JS_IDENTIFIER_REGEX.test(trimmed)) {
      if (!identifiers.includes(trimmed)) {
        identifiers.push(trimmed);
      }
    }
  }
  return identifiers;
}

/**
 * Contract names the compiler understands.
 * @type {string[]}
 */
export const VALID_CONTRACTS = ['static', 'pure', 'deterministic', 'isolated', 'unconditional', 'always-render'];

/**
 * Object keys a state initialiser may not define.
 *
 * The state object is emitted into the bundle as an object literal, where
 * `__proto__` would set the prototype rather than define a key.
 * @type {Set<string>}
 */
const UNSAFE_LITERAL_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Root node types that mark an unbracketed initialiser as code rather than
 * text.
 */
const CODE_ROOT_TYPES = new Set([
  'CallExpression',
  'NewExpression',
  'ArrowFunctionExpression',
  'FunctionExpression',
  'AwaitExpression',
  'ConditionalExpression',
]);

/**
 * Arithmetic operators that make a binary root count as code. Relational and
 * equality operators are left out: `a > b` is a legitimate string initialiser
 * and must stay silent.
 */
const ARITHMETIC_OPERATORS = new Set(['+', '-', '*', '/', '%', '**']);

/**
 * Whether an unbracketed expression's root marks it as code. A dotted name such
 * as `Node.js` or `github.com` is a non-computed member access and stays text;
 * a computed access such as `items[0]` counts as code.
 * @param {object} node - The root node of the parsed expression.
 * @returns {boolean} True when the root is unmistakably code.
 */
function isCodeRoot(node) {
  if (CODE_ROOT_TYPES.has(node.type)) return true;
  if (node.type === 'MemberExpression') return node.computed;
  if (node.type === 'BinaryExpression') return ARITHMETIC_OPERATORS.has(node.operator);
  return false;
}

/**
 * Raised while evaluating an initialiser that is not a constant literal.
 */
class NotConstantLiteral extends Error {}

/**
 * Describes a node that is not a constant, for a diagnostic.
 * @param {object} node - An ESTree expression node.
 * @returns {string} A short description.
 */
function describeNonConstant(node) {
  switch (node.type) {
    case 'Identifier':
      return `a reference to "${node.name}"`;
    case 'CallExpression':
    case 'NewExpression':
      return 'a function call';
    case 'MemberExpression':
      return 'a property access';
    case 'SpreadElement':
      return 'a spread';
    case 'TemplateLiteral':
      return 'a template literal with substitutions';
    case 'ArrowFunctionExpression':
    case 'FunctionExpression':
      return 'a function';
    default:
      return `an expression (${node.type})`;
  }
}

/**
 * Evaluates an expression node that must consist only of constant literals.
 * @param {object} node - The node.
 * @returns {any} The value.
 * @throws {NotConstantLiteral} When any part is not a constant literal.
 */
function evaluateConstantLiteral(node) {
  switch (node.type) {
    case 'Literal':
      if (node.regex) throw new NotConstantLiteral('a regular expression');
      if (node.bigint !== undefined) throw new NotConstantLiteral('a BigInt');
      return node.value;

    case 'TemplateLiteral':
      if (node.expressions.length > 0) throw new NotConstantLiteral(describeNonConstant(node));
      return node.quasis[0].value.cooked;

    case 'UnaryExpression':
      if (
        (node.operator === '-' || node.operator === '+') &&
        node.argument.type === 'Literal' &&
        typeof node.argument.value === 'number'
      ) {
        return node.operator === '-' ? -node.argument.value : node.argument.value;
      }
      throw new NotConstantLiteral(`an expression (${node.operator} operator)`);

    case 'ArrayExpression':
      return node.elements.map((element) => {
        if (element === null) return null;
        if (element.type === 'SpreadElement') throw new NotConstantLiteral(describeNonConstant(element));
        return evaluateConstantLiteral(element);
      });

    case 'ObjectExpression': {
      const out = {};
      for (const property of node.properties) {
        if (property.type === 'SpreadElement') throw new NotConstantLiteral(describeNonConstant(property));
        if (property.shorthand) throw new NotConstantLiteral(describeNonConstant(property.value));
        if (property.computed) throw new NotConstantLiteral('a computed key');
        if (property.kind !== 'init' || property.method) throw new NotConstantLiteral('a method or accessor');
        const key = property.key.type === 'Identifier' ? property.key.name : String(property.key.value);
        if (UNSAFE_LITERAL_KEYS.has(key)) throw new NotConstantLiteral(`the key "${key}"`);
        out[key] = evaluateConstantLiteral(property.value);
      }
      return out;
    }

    default:
      throw new NotConstantLiteral(describeNonConstant(node));
  }
}

/**
 * Reads a declared state value, reporting when it looks like an initialiser the
 * compiler cannot evaluate.
 *
 * In order:
 *
 * 1. `true`, `false`, `null` and numbers;
 * 2. strict JSON;
 * 3. a value that parses as a JavaScript expression and either starts with `[`
 *    or `{`, or whose root is code (see {@link isCodeRoot}: a call, `new`,
 *    function, `await`, ternary, arithmetic, or computed access, as in
 *    `Array.from(...)`, `new Array(4)`, `a + b`):
 *    evaluated when it is made only of constant literals (objects, arrays,
 *    strings, numbers, booleans, `null`, signed numbers, template literals
 *    without substitutions), so `{ id: 1, name: 'Ada' }` is an object as
 *    state-management.md describes. When it is not constant -- `{ items: list }`,
 *    `[Date.now()]` -- the value stays the string it has always been and
 *    `notLiteral` says why, for the compiler to report;
 * 4. single quotes swapped for double quotes and read as JSON again, which is how
 *    `'Alice'` becomes `Alice`;
 * 5. the value as written.
 *
 * Plain text is never diagnosed, including bracketed prose such as
 * `[beta] feature`, which does not parse as an expression.
 * @param {string} raw - The attribute value as written.
 * @returns {{value: any, notLiteral: (string|null)}} The value, and why a
 *   bracketed initialiser was kept as a string, if it was.
 */
export function readStateValue(raw) {
  const trimmed = String(raw).trim();
  if (trimmed === 'true') return { value: true, notLiteral: null };
  if (trimmed === 'false') return { value: false, notLiteral: null };
  if (trimmed === 'null') return { value: null, notLiteral: null };
  if (trimmed !== '' && !isNaN(trimmed)) return { value: Number(trimmed), notLiteral: null };

  try {
    return { value: JSON.parse(raw), notLiteral: null };
  } catch {
    // not strict JSON
  }

  let node;
  try {
    node = parseExpressionAt(trimmed, 0, { ecmaVersion: 'latest' });
  } catch {
    node = null;
  }
  // A bracketed value is always considered. Otherwise only an expression whose
  // root is unmistakably code is, so `Array.from(...)` is reported while the bare
  // word `Alice` and the dotted name `Node.js` stay strings.
  if (node && node.end === trimmed.length && (trimmed.startsWith('[') || trimmed.startsWith('{') || isCodeRoot(node))) {
    try {
      return { value: evaluateConstantLiteral(node), notLiteral: null };
    } catch (error) {
      if (!(error instanceof NotConstantLiteral)) throw error;
      return { value: raw, notLiteral: error.message };
    }
  }

  try {
    return { value: JSON.parse(String(raw).replace(/'/g, '"')), notLiteral: null };
  } catch {
    return { value: raw, notLiteral: null };
  }
}

/**
 * Coerces a declared attribute value to a JavaScript value.
 *
 * `<state count="0" />` should produce the number `0`, not the string `"0"`,
 * and `<state items="[1,2]" />` should produce an array. See
 * {@link readStateValue} for the full order.
 * @param {string} raw - The attribute value as written.
 * @returns {any} The coerced value.
 */
export function coerceValue(raw) {
  return readStateValue(raw).value;
}

/**
 * Reads an attribute that may carry Vue-style `:` binding syntax.
 *
 * `<resource :handler="x" :pollInterval="5000" />` and the unprefixed form mean
 * the same thing to Avenx; the colon is accepted because developers arriving
 * from Vue write it out of habit.
 * @param {Object<string,string>} attrs - The parsed attribute map.
 * @param {string} name - The attribute name without a prefix.
 * @returns {string|undefined} The value, or undefined when absent.
 */
function readBindable(attrs, name) {
  if (attrs[name] !== undefined) return attrs[name];
  return attrs[`:${name}`];
}

/**
 * @typedef {object} DeclarationSet
 * @property {Array<{name: string, value: any, notLiteral: (string|null), line: number, column: number,
 *   start: number, end: number}>} state
 *   Declared state keys, in source order. `start`/`end` are the source offsets
 *   of the attribute. `notLiteral` explains why a bracketed initialiser was
 *   kept as a string.
 * @property {number} stateTagCount - How many `<state>` tags were written.
 * @property {number} secondStateTagOffset - Source offset of a duplicate
 *   `<state>` tag, or -1.
 * @property {Array<{name: string, expression: string, line: number, column: number}>} computed
 *   Declared computed values.
 * @property {Array<{tag: string, kind: ('attr'|'blank'|'body'), attr: (string|null), offset: number}>} refused
 *   `<state>` or `<computed>` tags the compiler cannot read. `kind` is `'attr'`
 *   for a `<computed>` missing `name` or `value` (`attr` names it), and
 *   `'body'` for a tag with non-blank body text, which is never read.
 * @property {Array<{name: string, body: string, atomic: boolean, onConflict: (string|undefined),
 *   line: number, column: number, tagOffset: number, tagEnd: number, bodyOffset: number}>} actions
 *   Declared actions with their modifiers.
 * @property {Array<{name: string, handler: string, pollInterval: (number|null),
 *   line: number, column: number}>} resources - Declared resources.
 * @property {Set<string>} contracts - Declared compiler contracts.
 * @property {string[]} provide - Declared provide keys.
 * @property {string[]|Object<string, string>} inject - Declared inject dependencies.
 * @property {Array<{name: string, offset: number}>} unterminated - Raw-text
 *   declarations (`<action>`, `<resource>`) opened and never closed, in source
 *   order. Their bodies are not read.
 * @property {string} template - The source with every declaration removed.
 * @property {Array<{start: number, end: number}>} ranges - Removed source ranges.
 */

/**
 * Returns the text between a non-self-closing tag's open and close tags.
 *
 * The scanner reads attributes only for `<state>` and `<computed>`, so their
 * bodies are not part of the tag. This reads them from the source, so a
 * refusal can say a body was written.
 * @param {string} source - The component source text.
 * @param {{name: string, end: number, selfClosing: boolean}} tag - The open tag.
 * @returns {string} The body text, or '' when the tag is self-closing or has no close tag.
 */
function declarationBody(source, tag) {
  if (tag.selfClosing) return '';
  const close = new RegExp(`</${tag.name}\\s*>`, 'i').exec(source.slice(tag.end));
  return close ? source.slice(tag.end, tag.end + close.index) : '';
}

/**
 * Whether a `<state>` or `<computed>` tag has body text. Whitespace alone does not count.
 * @param {string} source - The component source text.
 * @param {{name: string, end: number, selfClosing: boolean}} tag - The open tag.
 * @returns {boolean} True when the body contains non-whitespace text.
 */
function hasBody(source, tag) {
  return declarationBody(source, tag).trim() !== '';
}

/**
 * Reads every declaration in a component source.
 * @param {string} source - The component source text.
 * @returns {DeclarationSet} The declarations and the remaining template.
 */
export function parseDeclarations(source) {
  const tags = scanTags(source, DECLARATION_TAGS);
  const lines = createLineIndex(source);

  /** @type {DeclarationSet} */
  const result = {
    state: [],
    stateTagCount: 0,
    secondStateTagOffset: -1,
    computed: [],
    refused: [],
    actions: [],
    resources: [],
    contracts: new Set(),
    provide: [],
    inject: [],
    unterminated: [],
    template: '',
    ranges: [],
  };

  /** @type {string[]} */
  const provideKeys = [];
  /** @type {Map<string, { local: string, from: string, isRenamed: boolean }>} */
  const injectEntries = new Map();

  for (const tag of tags) {
    if (tag.unterminated) {
      result.unterminated.push({ name: tag.lowerName, offset: tag.start });
    }
    const pos = lines.at(tag.start);
    result.ranges.push({ start: tag.start, end: tag.end });

    switch (tag.lowerName) {
      case 'state':
        result.stateTagCount++;
        if (result.stateTagCount === 2) {
          result.secondStateTagOffset = tag.start;
        }
        // Only the first <state> tag contributes keys, matching the documented
        // "one state declaration per component" rule. Later tags are still
        // removed from the template so a duplicate cannot leak into the DOM,
        // and the caller reports AVX_W28 for them.
        if (result.stateTagCount === 1) {
          // `<state>` reads only attributes. A body is not read, so refuse it
          // rather than leave the values silently absent.
          if (hasBody(source, tag)) {
            result.refused.push({ tag: 'state', kind: 'body', attr: null, offset: tag.start });
          }
          for (const [name, value] of Object.entries(tag.attrs)) {
            const offset = tag.attrOffsets[name];
            const at = lines.at(offset ? offset.start : tag.start);
            const read = readStateValue(value);
            result.state.push({
              name,
              value: read.value,
              notLiteral: read.notLiteral,
              line: at.line,
              column: at.column,
              start: offset ? offset.start : tag.start,
              end: offset ? offset.end : tag.openEnd,
            });
          }
        }
        break;

      case 'computed': {
        const name = tag.attrs.name;
        const expression = tag.attrs.value;
        if (!name || expression === undefined) {
          const attr = name ? 'value' : 'name';
          result.refused.push({ tag: 'computed', kind: 'attr', attr, offset: tag.start });
        } else if (hasBody(source, tag)) {
          // The value comes from the attribute, so a body beside it is refused
          // rather than ignored.
          result.refused.push({ tag: 'computed', kind: 'body', attr: null, offset: tag.start });
        } else {
          const offset = tag.attrOffsets.value;
          const at = offset ? lines.at(offset.valueStart) : pos;
          result.computed.push({ name, expression, line: at.line, column: at.column });
        }
        break;
      }

      case 'action': {
        const name = tag.attrs.name;
        // An action is called by its name alone, so one without a usable name
        // is refused rather than dropped with its body.
        if (!name || !name.trim()) {
          const kind = name === undefined ? 'attr' : 'blank';
          result.refused.push({ tag: 'action', kind, attr: 'name', offset: tag.start });
        } else {
          const atomic =
            tag.attrs.atomic !== undefined &&
            (tag.valueless.has('atomic') || tag.attrs.atomic === '' || tag.attrs.atomic === 'true');
          const bodyStart = tag.bodyStart >= 0 ? tag.bodyStart : tag.openEnd;
          result.actions.push({
            name,
            body: (tag.body || '').trim(),
            atomic,
            onConflict: tag.attrs.onConflict,
            line: pos.line,
            column: pos.column,
            tagOffset: tag.start,
            tagEnd: tag.openEnd,
            bodyOffset: bodyStart,
          });
        }
        break;
      }

      case 'resource': {
        const name = readBindable(tag.attrs, 'name');
        // The result is read by name, so a resource without a usable one is
        // refused rather than dropped with its fetch.
        if (!name || !String(name).trim()) {
          const kind = name === undefined ? 'attr' : 'blank';
          result.refused.push({ tag: 'resource', kind, attr: 'name', offset: tag.start });
          break;
        }
        const rawPoll = readBindable(tag.attrs, 'pollInterval');
        const pollInterval = rawPoll === undefined ? null : Number(rawPoll);

        const rawRetry = readBindable(tag.attrs, 'retry');
        let retry = null;
        if (rawRetry !== undefined) {
          const trimmed = String(rawRetry).trim();
          if (!trimmed) {
            result.refused.push({ tag: 'resource', kind: 'invalid', attr: 'retry', detail: 'must not be empty', offset: tag.start });
            break;
          }
          if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
            const n = Number(trimmed);
            if (!Number.isInteger(n) || n < 0) {
              result.refused.push({ tag: 'resource', kind: 'invalid', attr: 'retry', detail: 'must be a non-negative integer', offset: tag.start });
              break;
            }
            retry = n > 0 ? n : null;
          } else if (trimmed.startsWith('{')) {
            let parsed;
            try {
              parsed = JSON.parse(trimmed);
            } catch {
              result.refused.push({ tag: 'resource', kind: 'invalid', attr: 'retry', detail: 'must be valid JSON or a non-negative integer', offset: tag.start });
              break;
            }
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              result.refused.push({ tag: 'resource', kind: 'invalid', attr: 'retry', detail: 'must be a retry options object', offset: tag.start });
              break;
            }
            if (!Number.isInteger(parsed.attempts) || parsed.attempts < 0) {
              result.refused.push({ tag: 'resource', kind: 'invalid', attr: 'retry', detail: 'attempts must be a non-negative integer', offset: tag.start });
              break;
            }
            if (parsed.backoff !== undefined && !['exponential', 'linear', 'fixed'].includes(parsed.backoff)) {
              result.refused.push({ tag: 'resource', kind: 'invalid', attr: 'retry', detail: 'backoff must be "exponential", "linear", or "fixed"', offset: tag.start });
              break;
            }
            if (parsed.initialDelay !== undefined && (typeof parsed.initialDelay !== 'number' || !Number.isFinite(parsed.initialDelay) || parsed.initialDelay < 0)) {
              result.refused.push({ tag: 'resource', kind: 'invalid', attr: 'retry', detail: 'initialDelay must be a non-negative number', offset: tag.start });
              break;
            }
            if (parsed.maxDelay !== undefined && (typeof parsed.maxDelay !== 'number' || !Number.isFinite(parsed.maxDelay) || parsed.maxDelay < 0)) {
              result.refused.push({ tag: 'resource', kind: 'invalid', attr: 'retry', detail: 'maxDelay must be a non-negative number', offset: tag.start });
              break;
            }
            if (parsed.jitter !== undefined && typeof parsed.jitter !== 'boolean') {
              result.refused.push({ tag: 'resource', kind: 'invalid', attr: 'retry', detail: 'jitter must be a boolean', offset: tag.start });
              break;
            }
            retry = parsed.attempts > 0 ? parsed : null;
          } else {
            result.refused.push({ tag: 'resource', kind: 'invalid', attr: 'retry', detail: 'must be a non-negative integer or JSON options object', offset: tag.start });
            break;
          }
        }

        let handler;
        if (tag.body !== null) {
          // A single-expression body is the common shorthand. `return` is added
          // only when the body is one expression.
          handler = toResourceBody(tag.body);
        } else if (readBindable(tag.attrs, 'handler') !== undefined) {
          handler = readBindable(tag.attrs, 'handler');
        } else {
          break;
        }

        result.resources.push({
          name,
          handler,
          pollInterval: pollInterval !== null && !isNaN(pollInterval) && pollInterval > 0 ? pollInterval : null,
          retry,
          line: pos.line,
          column: pos.column,
        });
        break;
      }

      case 'provide': {
        if (tag.body !== null) {
          for (const token of parseIdentifierTokens(tag.body)) {
            if (!provideKeys.includes(token)) {
              provideKeys.push(token);
            }
          }
        }
        for (const [rawAttr, rawVal] of Object.entries(tag.attrs)) {
          if (rawAttr === 'keys' || rawAttr === ':keys') {
            for (const token of parseIdentifierTokens(rawVal)) {
              if (!provideKeys.includes(token)) {
                provideKeys.push(token);
              }
            }
          } else {
            const token = rawAttr.trim();
            if (token && JS_IDENTIFIER_REGEX.test(token) && !provideKeys.includes(token)) {
              provideKeys.push(token);
            }
          }
        }
        break;
      }

      case 'inject': {
        if (tag.body !== null) {
          for (const token of parseIdentifierTokens(tag.body)) {
            injectEntries.set(token, { local: token, from: token, isRenamed: false });
          }
        }
        for (const [rawAttr, rawVal] of Object.entries(tag.attrs)) {
          if (rawAttr === 'keys' || rawAttr === ':keys') {
            for (const token of parseIdentifierTokens(rawVal)) {
              injectEntries.set(token, { local: token, from: token, isRenamed: false });
            }
          } else if (tag.valueless && tag.valueless.has(rawAttr)) {
            const token = rawAttr.trim();
            if (token && JS_IDENTIFIER_REGEX.test(token)) {
              injectEntries.set(token, { local: token, from: token, isRenamed: false });
            }
          } else {
            const local = rawAttr.trim();
            const from = (typeof rawVal === 'string' ? rawVal.trim() : String(rawVal)).replace(/['"]/g, '');
            if (local && from && JS_IDENTIFIER_REGEX.test(local)) {
              injectEntries.set(local, { local, from, isRenamed: local !== from });
            }
          }
        }
        break;
      }

      case 'contract':
      case '@contract':
        for (const [rawName, value] of Object.entries(tag.attrs)) {
          const name = rawName.toLowerCase();
          if (!VALID_CONTRACTS.includes(name)) continue;
          if (tag.valueless.has(rawName) || value === 'true' || value === '') {
            result.contracts.add(name);
          }
        }
        break;

      default:
        break;
    }
  }

  result.provide = provideKeys;

  const injectList = Array.from(injectEntries.values());
  if (injectList.length === 0) {
    result.inject = [];
  } else {
    const hasRenamed = injectList.some((entry) => entry.isRenamed);
    if (hasRenamed) {
      const injectObj = {};
      for (const entry of injectList) {
        injectObj[entry.local] = entry.from;
      }
      result.inject = injectObj;
    } else {
      result.inject = injectList.map((entry) => entry.local);
    }
  }

  result.template = stripRanges(source, result.ranges);
  return result;
}
