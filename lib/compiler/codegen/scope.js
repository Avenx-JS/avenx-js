/**
 * @file scope.js
 * @description Shared scope and runtime vocabulary for expression code generation.
 * @module lib/compiler/codegen/scope
 */

export const RUNTIME_BINDINGS = {
  scope: '$s',
  read: 'axRead',
  write: 'axWrite',
  call: 'axCall',
  construct: 'axNew',
  get: 'axGet',
  set: 'axSet',
  typeofName: 'axTypeof',
  key: 'axKey',
  hasIn: 'axIn',
  ambientGet: 'axGetAmbient',
  ambientSet: 'axSetAmbient',
  ambientTypeof: 'axTypeofAmbient',
  ambientTarget: 'axAmbientTarget',
};

export const RUNTIME_IMPORT_NAMES = [
  RUNTIME_BINDINGS.read,
  RUNTIME_BINDINGS.write,
  RUNTIME_BINDINGS.call,
  RUNTIME_BINDINGS.construct,
  RUNTIME_BINDINGS.get,
  RUNTIME_BINDINGS.set,
  RUNTIME_BINDINGS.typeofName,
  RUNTIME_BINDINGS.key,
  RUNTIME_BINDINGS.hasIn,
  RUNTIME_BINDINGS.ambientGet,
  RUNTIME_BINDINGS.ambientSet,
  RUNTIME_BINDINGS.ambientTypeof,
  RUNTIME_BINDINGS.ambientTarget,
];

/**
 * Raised when an expression cannot be compiled.
 *
 * Its message is the reason a developer reads in AVX_C21 and AVX_C27, and the
 * table builder tells a security refusal from an unsupported construct by
 * that text, so the wording of each refusal is part of the contract.
 */
export class ExpressionCodegenError extends Error {
  /**
   * @param {string} message - What could not be compiled.
   * @param {string} source - The expression source.
   */
  constructor(message, source) {
    super(message);
    this.name = 'ExpressionCodegenError';
    /** @type {string} */
    this.source = source;
  }
}

let ambientMode = false;

/**
 * Runs a compile step in action-body mode.
 * @template T
 * @param {boolean} ambient - Whether free names resolve like ordinary JavaScript.
 * @param {function(): T} compile - The compile step.
 * @returns {T} The compile step returned.
 */
export function withAmbientMode(ambient, compile) {
  const previous = ambientMode;
  ambientMode = ambient;
  try {
    return compile();
  } finally {
    ambientMode = previous;
  }
}

/**
 * The runtime primitive names free identifiers resolve through in the current mode.
 * @returns {{get: string, set: string, typeofName: string}} The primitive names.
 */
export function identifierBindings() {
  const B = RUNTIME_BINDINGS;
  return ambientMode
    ? { get: B.ambientGet, set: B.ambientSet, typeofName: B.ambientTypeof }
    : { get: B.get, set: B.set, typeofName: B.typeofName };
}

/**
 * Whether the current compile mode is an action or resource body.
 * @returns {boolean} True in action-body mode.
 */
export function isAmbientMode() {
  return ambientMode;
}

export const DIRECT_BINARY = new Set([
  '+', '-', '*', '/', '%', '**',
  '==', '!=', '===', '!==',
  '<', '>', '<=', '>=',
  '&', '|', '^', '<<', '>>', '>>>',
  'instanceof',
]);

export const DIRECT_UNARY = new Set(['!', '-', '+', '~', 'void']);

/**
 * A lexical scope of names bound by enclosing arrow parameters.
 */
export class Bound {
  /**
   * @param {Bound|null} parent - The enclosing binding set.
   * @param {string[]} names - Names this level binds.
   */
  constructor(parent, names) {
    this.parent = parent;
    this.names = new Set(names);
  }

  /**
   * @param {string} name - The name to test.
   * @returns {boolean} Whether any enclosing level binds it.
   */
  has(name) {
    let level = this;
    while (level) {
      if (level.names.has(name)) return true;
      level = level.parent;
    }
    return false;
  }
}

/**
 * Quotes a string as a JavaScript literal.
 * @param {unknown} value - The value to quote.
 * @returns {string} The literal source.
 */
export function quote(value) {
  return JSON.stringify(String(value));
}

/**
 * Emits a literal value.
 * @param {unknown} value - The literal's value.
 * @returns {string} The literal source.
 */
export function emitLiteral(value) {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'NaN';
    if (value === Infinity) return 'Infinity';
    if (value === -Infinity) return '-Infinity';
    return String(value);
  }
  if (typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

/**
 * Describes a node for a runtime error message.
 * @param {object} node - The AST node.
 * @returns {string} A short human-readable description.
 */
export function describe(node) {
  switch (node.type) {
    case 'Identifier': return node.name;
    case 'Literal': return JSON.stringify(node.value);
    case 'Chain': return describe(node.expression);
    case 'Member':
      return node.computed
        ? `${describe(node.object)}[…]`
        : `${describe(node.object)}.${node.property.value}`;
    case 'Call': return `${describe(node.callee)}(…)`;
    default: return 'expression';
  }
}
