/**
 * @file tokenizer.js
 * @description The lexical half of Avenx's template expression parser.
 *
 * Turns an expression string into a flat token stream (terminated by an `eof`
 * token) and exposes {@link ExpressionParseError}, the operator/keyword tables
 * and the escape/template-hole helpers shared with
 * {@link module:lib/core/expression/parse}.
 * @module lib/core/expression/tokenizer
 */

/**
 * Raised when an expression is outside the supported language.
 */
export class ExpressionParseError extends Error {
  /**
   * @param {string} message - What went wrong.
   * @param {number} position - Character offset in the expression.
   * @param {string} source - The expression being parsed.
   */
  constructor(message, position, source) {
    super(message);
    this.name = 'ExpressionParseError';
    /** @type {number} */
    this.position = position;
    /** @type {string} */
    this.source = source;
  }
}

/**
 * Binary operator precedence, higher binds tighter.
 * @type {Object<string, number>}
 */
export const BINARY_PRECEDENCE = {
  '??': 1,
  '||': 2,
  '&&': 3,
  '|': 4,
  '^': 5,
  '&': 6,
  '==': 7,
  '!=': 7,
  '===': 7,
  '!==': 7,
  '<': 8,
  '>': 8,
  '<=': 8,
  '>=': 8,
  in: 8,
  instanceof: 8,
  '<<': 9,
  '>>': 9,
  '>>>': 9,
  '+': 10,
  '-': 10,
  '*': 11,
  '/': 11,
  '%': 11,
  '**': 12,
};

/**
 * Operators sorted longest-first, so `>>>=` is matched before `>>>`.
 * @type {string[]}
 */
export const PUNCTUATORS = [
  '>>>=',
  '===',
  '!==',
  '**=',
  '<<=',
  '>>=',
  '&&=',
  '||=',
  '??=',
  '...',
  '>>>',
  '=>',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '??',
  '?.',
  '++',
  '--',
  '**',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
  '<<',
  '>>',
  '{',
  '}',
  '(',
  ')',
  '[',
  ']',
  ';',
  ',',
  '<',
  '>',
  '+',
  '-',
  '*',
  '/',
  '%',
  '&',
  '|',
  '^',
  '!',
  '~',
  '?',
  ':',
  '=',
  '.',
];

/**
 * Assignment operators.
 * @type {Set<string>}
 */
export const ASSIGNMENT_OPERATORS = new Set([
  '=',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '**=',
  '<<=',
  '>>=',
  '>>>=',
  '&=',
  '|=',
  '^=',
  '&&=',
  '||=',
  '??=',
]);

/**
 * Keywords that are values rather than identifiers.
 * @type {Object<string, any>}
 */
export const LITERAL_KEYWORDS = {
  true: true,
  false: false,
  null: null,
  undefined: undefined,
};

/**
 * Prefix operators.
 * @type {Set<string>}
 */
export const UNARY_OPERATORS = new Set(['!', '-', '+', '~', 'typeof', 'void']);

/**
 * Keywords that cannot appear as standalone identifiers in an expression.
 *
 * Statement keywords (`const`, `let`, `var`, `return`, `if`, …) are not valid
 * identifiers in JavaScript. Refusing them here ensures a body like
 * `const [first] = args;` raises {@link ExpressionParseError} rather than
 * parsing as a computed member access `const[first] = args`, so
 * `generateBody` falls back to the action compiler.
 * @type {Set<string>}
 */
export const RESERVED_KEYWORDS = new Set([
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'finally',
  'for',
  'if',
  'import',
  'in',
  'instanceof',
  'let',
  'return',
  'super',
  'switch',
  'throw',
  'try',
  'var',
  'while',
  'with',
  'yield',
]);

/**
 * Whether a character can start an identifier.
 * @param {string} ch - A single character.
 * @returns {boolean} True when it can begin an identifier.
 */
function isIdentStart(ch) {
  return !!ch && /[A-Za-z_$]/.test(ch);
}

/**
 * Whether a character can continue an identifier.
 * @param {string} ch - A single character.
 * @returns {boolean} True when it can continue an identifier.
 */
function isIdentPart(ch) {
  return !!ch && /[\w$]/.test(ch);
}

/**
 * Turns an expression into tokens.
 *
 * Template literals are tokenised whole and re-parsed by the parser, because
 * their `${}` holes contain expressions and nesting them in the tokenizer would
 * require a second stack for no benefit.
 * @param {string} source - The expression source.
 * @returns {Array<object>} The token stream, terminated by an `eof` token.
 * @throws {ExpressionParseError} On an unterminated string or unknown character.
 */
export function tokenize(source) {
  const tokens = [];
  let i = 0;

  while (i < source.length) {
    const ch = source[i];

    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }

    // Comments are legal inside an action body and harmless in an expression.
    if (ch === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 2;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const start = i;
      i++;
      let value = '';
      let closed = false;
      while (i < source.length) {
        const c = source[i];
        if (c === '\\') {
          value += unescapeChar(source, i);
          i += escapeLength(source, i);
          continue;
        }
        if (c === ch) {
          i++;
          closed = true;
          break;
        }
        value += c;
        i++;
      }
      if (!closed) {
        throw new ExpressionParseError('Unterminated string literal', start, source);
      }
      tokens.push({ type: 'string', value, start });
      continue;
    }

    if (ch === '`') {
      const start = i;
      const raw = readTemplateLiteral(source, i);
      i = raw.end;
      tokens.push({ type: 'template', value: raw.text, start });
      continue;
    }

    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(source[i + 1]))) {
      const start = i;
      while (i < source.length && /[0-9a-fA-FxXoObBeE._]/.test(source[i])) {
        // An exponent sign is part of the number; a following `-` otherwise is not.
        if ((source[i] === 'e' || source[i] === 'E') && (source[i + 1] === '+' || source[i + 1] === '-')) {
          i += 2;
          continue;
        }
        i++;
      }
      const text = source.slice(start, i).replace(/_/g, '');
      const value = Number(text);
      if (Number.isNaN(value) && text.toLowerCase() !== 'nan') {
        throw new ExpressionParseError(`Invalid number "${text}"`, start, source);
      }
      tokens.push({ type: 'number', value, start });
      continue;
    }

    if (isIdentStart(ch)) {
      const start = i;
      while (i < source.length && isIdentPart(source[i])) i++;
      tokens.push({ type: 'name', value: source.slice(start, i), start });
      continue;
    }

    const punctuator = PUNCTUATORS.find((p) => source.startsWith(p, i));
    if (punctuator) {
      tokens.push({ type: 'punct', value: punctuator, start: i });
      i += punctuator.length;
      continue;
    }

    throw new ExpressionParseError(`Unexpected character "${ch}"`, i, source);
  }

  tokens.push({ type: 'eof', value: null, start: source.length });
  return tokens;
}

/**
 * How many source characters an escape sequence occupies.
 * @param {string} source - The source.
 * @param {number} i - Offset of the backslash.
 * @returns {number} The sequence length including the backslash.
 */
export function escapeLength(source, i) {
  const next = source[i + 1];
  if (next === 'u') {
    return source[i + 2] === '{' ? source.indexOf('}', i) - i + 1 : 6;
  }
  if (next === 'x') return 4;
  return 2;
}

/**
 * Resolves an escape sequence to the character it denotes.
 * @param {string} source - The source.
 * @param {number} i - Offset of the backslash.
 * @returns {string} The unescaped character.
 */
export function unescapeChar(source, i) {
  const next = source[i + 1];
  switch (next) {
    case 'n':
      return '\n';
    case 't':
      return '\t';
    case 'r':
      return '\r';
    case 'b':
      return '\b';
    case 'f':
      return '\f';
    case 'v':
      return '\v';
    case '0':
      return '\0';
    case 'x':
      return String.fromCharCode(parseInt(source.slice(i + 2, i + 4), 16));
    case 'u': {
      if (source[i + 2] === '{') {
        const close = source.indexOf('}', i);
        return String.fromCodePoint(parseInt(source.slice(i + 3, close), 16));
      }
      return String.fromCharCode(parseInt(source.slice(i + 2, i + 6), 16));
    }
    default:
      return next;
  }
}

/**
 * Reads a template literal, tracking nested braces and strings inside holes.
 * @param {string} source - The source.
 * @param {number} start - Offset of the opening backtick.
 * @returns {{text: string, end: number}} The literal text and the offset after it.
 * @throws {ExpressionParseError} When the literal is unterminated.
 */
function readTemplateLiteral(source, start) {
  let i = start + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') {
      return { text: source.slice(start + 1, i), end: i + 1 };
    }
    if (ch === '$' && source[i + 1] === '{') {
      const close = findHoleEnd(source, i + 2);
      if (close === -1) break;
      i = close + 1;
      continue;
    }
    i++;
  }
  throw new ExpressionParseError('Unterminated template literal', start, source);
}

/**
 * Finds the `}` that closes a template-literal hole.
 *
 * Braces inside a string or a nested template literal belong to that literal,
 * not to the hole: `${ open ? "}" : "" }` ends at the last brace, not the one
 * in quotes. The tokenizer and `parseTemplateParts` both use this, so they
 * agree on where a hole ends.
 * @param {string} text - The text holding the hole.
 * @param {number} start - Offset just after the hole's `${`.
 * @returns {number} Offset of the closing `}`, or -1 when there is none.
 * @throws {ExpressionParseError} When a nested template literal is unterminated.
 */
export function findHoleEnd(text, start) {
  let depth = 1;
  let i = start;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    } else if (ch === '"' || ch === "'") {
      i++;
      while (i < text.length && text[i] !== ch) {
        if (text[i] === '\\') i++;
        i++;
      }
    } else if (ch === '`') {
      i = readTemplateLiteral(text, i).end;
      continue;
    }
    i++;
  }
  return -1;
}
