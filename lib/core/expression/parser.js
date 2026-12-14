/**
 * @file parser.js
 * @description A JavaScript expression parser for Avenx template expressions.
 *
 * ## Why Avenx needs its own
 *
 * Template expressions used to be handed straight to the engine:
 *
 * ```js
 * new Function(`with(this) { return (${expression}) }`)
 * ```
 *
 * Two consequences followed from that line, and neither could be fixed while
 * it stood.
 *
 * **`unsafe-eval` was structural.** Any Content-Security-Policy without
 * `'unsafe-eval'` stopped the framework working, which excludes it from
 * regulated environments, browser extensions, and a good many default
 * enterprise policies.
 *
 * **The sandbox was not a boundary.** `AvenxSandbox` wrapped values that
 * reached an expression *through the scope* and blocked the literal identifiers
 * `constructor`, `__proto__` and `prototype` with a regular expression over the
 * source text. An object created *inside* the expression never passed through
 * the scope, so it was never wrapped, and the text check fell to string
 * concatenation:
 *
 * ```js
 * ({})['const'+'ructor']['const'+'ructor']('return 1')()   // executed
 * ```
 *
 * There is no version of a source-text blacklist that closes that. The value
 * being guarded is produced by the engine, inside code the guard has already
 * handed over.
 *
 * ## What parsing changes
 *
 * Once Avenx holds the AST, it decides what every operation means. A member
 * access is a call into {@link module:lib/core/expression/evaluator}, with the
 * property key already resolved — so `x['const'+'ructor']` and `x.constructor`
 * arrive at the same check, because by then they are the same string. Nothing
 * is handed to the engine as code, so nothing needs `unsafe-eval`.
 *
 * ## Scope
 *
 * This parses the expression language Avenx templates use — everything up to
 * and including arrow functions, which templates need for `items.filter(i =>
 * i.done)`. It is not a full ECMAScript parser and does not try to be:
 * statements, classes, generators, `async`/`await`, destructuring patterns and
 * regular-expression literals are out of scope. An expression it cannot parse
 * raises {@link ExpressionParseError} rather than guessing, and the caller
 * decides what to do about it.
 * @module lib/core/expression/parser
 */

import { ExpressionParseError, tokenize } from './tokenizer.js';
import { Parser } from './parse.js';

/**
 * Parses a semicolon-separated run of expression statements.
 *
 * Most inline handlers and short action bodies are one or more expressions:
 * `count++`, `busy = true; count++`, `state.text = event.target.value`. Those
 * take the AST path and need no eval. A body with real statement syntax --
 * `if`, `for`, `return`, a declaration -- is not an expression program and
 * raises, so the caller falls back.
 * @param {string} source - The statement source.
 * @returns {object} A Program node.
 * @throws {ExpressionParseError} When the source is not a run of expressions.
 */
export function parseExpressionProgram(source) {
  const parser = new Parser(source);
  const body = [];

  for (;;) {
    while (parser.eat(';')) {
      // Empty statement.
    }
    if (parser.peek().type === 'eof') break;
    body.push(parser.parseExpressionStatement());
    if (parser.eat(';')) continue;
    break;
  }

  parser.expectEnd();
  return { type: 'Program', body };
}

/**
 * Parses an expression into an AST.
 * @param {string} source - The expression source.
 * @returns {object} The root AST node.
 * @throws {ExpressionParseError} When the source is outside the supported language.
 */
export function parseExpression(source) {
  const parser = new Parser(source);
  const node = parser.parseExpressionStatement();
  parser.expectEnd();
  return node;
}

export { ExpressionParseError, tokenize };
