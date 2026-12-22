/**
 * @file expression.js
 * @description Turns a parsed template expression into JavaScript source.
 *
 * ## What moved, and why
 *
 * Avenx used to ship every template expression, computed value and handler to
 * the browser as **source text**, and evaluate it by walking an AST there. That
 * put a parser, an interpreter and a scope walker in every production bundle,
 * and made the cost of reading `count` a recursive dispatch rather than a
 * property access.
 *
 * The parse is a pure function of the source, and the compiler already has the
 * source. So the parse happens here, once, at build time, and what reaches the
 * browser is a closure the engine itself compiled:
 *
 * ```text
 * count * 2        →   ($s) => axGet($s, "count") * 2
 * item.qty         →   ($s) => axRead(axGet($s, "item"), "qty", false)
 * items.filter(i => !i.done)
 *                  →   ($s) => axCall(axRead(axGet($s,"items"), "filter", false),
 *                                     axGet($s,"items"), [(i) => !axRead(i,"done",false)],
 *                                     "items.filter")
 * ```
 *
 * ## The security boundary is unchanged
 *
 * Every gate the interpreter applied is still applied, in the same place and on
 * the same terms — it is simply called rather than interpreted. A member read
 * emits {@link module:lib/core/expression/ops.readMember} with the key already
 * resolved, so `x['const'+'ructor']` and `x.constructor` still arrive at one
 * check as one string. A call emits `callFunction`. A free identifier emits
 * `readIdentifier`, which resolves scope-first and routes an allowed global
 * through the tracer's substitution point.
 *
 * Two checks get *stronger* by moving: naming a restricted global and writing a
 * forbidden static key are now build errors with a source location, rather than
 * runtime refusals a developer only sees when the branch executes.
 *
 * ## No `eval`, by construction
 *
 * The emitted text is written into the component module the bundler links, so
 * the engine compiles it exactly as it compiles the rest of the bundle. Nothing
 * here or downstream calls `eval` or `new Function`, which is what makes "an
 * Avenx page needs no 'unsafe-eval'" a property of the pipeline rather than a
 * claim about it.
 *
 * ## Arrow parameters stop being a runtime concept
 *
 * The interpreter carried a `Frame` chain so a lambda parameter would not
 * resolve against component state. A compiled arrow's parameters are real
 * JavaScript parameters, so the engine's own scoping does that work: this
 * module only has to know which names are lexically bound so it emits the bare
 * name instead of a scope read.
 *
 * ## Where the parts live
 *
 * This module is the surface the rest of the compiler imports: the four compile
 * entry points and {@link runtimeImportStatement}. The work is split by a
 * one-way dependency, and nothing calls upward:
 *
 * - `expression.js` parses the source and frames the result as a closure.
 * - {@link module:lib/compiler/codegen/emit} turns each AST node into
 *   JavaScript, and is where a forbidden key or a restricted global is refused.
 * - {@link module:lib/compiler/codegen/scope} is the vocabulary both share:
 *   the runtime binding names, the arrow-parameter scope chain, the operator
 *   sets, quoting, and {@link ExpressionCodegenError}.
 * @module lib/compiler/codegen/expression
 */

import { parseExpression, parseExpressionProgram, ExpressionParseError } from '../../core/expression/parser.js';
import { ALLOWED_GLOBALS } from '../../core/expression/ops.js';
import { emit } from './emit.js';
import { ExpressionCodegenError, RUNTIME_BINDINGS, RUNTIME_IMPORT_NAMES, withAmbientMode } from './scope.js';

export { ExpressionCodegenError, RUNTIME_BINDINGS, RUNTIME_IMPORT_NAMES } from './scope.js';

/**
 * Compiles one expression to a scope-taking arrow function.
 * @param {string} source - The expression source.
 * @returns {string} JavaScript source for `($s) => value`.
 * @throws {ExpressionCodegenError} When the expression cannot be compiled.
 */
export function compileExpressionToSource(source) {
  let ast;
  try {
    ast = parseExpression(source);
  } catch (error) {
    if (error instanceof ExpressionParseError) {
      throw new ExpressionCodegenError(error.message, source);
    }
    throw error;
  }
  return `(${RUNTIME_BINDINGS.scope}) => (${emit(ast, null, source)})`;
}

/**
 * Compiles a run of expression statements to a scope-taking arrow function.
 *
 * Used for inline event handlers and any action body that is a sequence of
 * expressions rather than real statement syntax. The last statement's value
 * is returned, matching the interpreter's `Program` node, so an event
 * handler that calls an async action hands the promise back to the
 * dispatcher instead of discarding it.
 * @param {string} source - The statement source.
 * @param {{ambient: (boolean|undefined)}} [options] - `ambient: true` compiles an
 *   `<action>` or `<resource>` body, whose free names resolve like ordinary
 *   JavaScript (scope, then allowed globals, then the host global).
 * @returns {string} JavaScript source for `($s) => { … }`.
 * @throws {ExpressionCodegenError} When the source cannot be compiled.
 */
export function compileStatementsToSource(source, options = {}) {
  return withAmbientMode(!!options.ambient, () => compileStatementRun(source));
}

/**
 * Compiles a statement run in the current identifier mode.
 * @param {string} source - The statement source.
 * @returns {string} JavaScript source for `($s) => { … }`.
 * @throws {ExpressionCodegenError} When the source cannot be compiled.
 */
function compileStatementRun(source) {
  let ast;
  try {
    ast = parseExpressionProgram(source);
  } catch (error) {
    if (error instanceof ExpressionParseError) {
      throw new ExpressionCodegenError(error.message, source);
    }
    throw error;
  }
  // The last statement's value is returned, matching the interpreter's
  // `Program` node: an event handler that calls an async action must hand
  // the promise it got back to the dispatcher, or a rejection has nowhere
  // to go. Every statement in a program is an expression (anything else --
  // `return`, `if`, `for` -- never parses as a program), so `return` on the
  // last one is always valid.
  const emitted = ast.body.map((statement) => emit(statement, null, source));
  const body = emitted
    .map((statement, index) => (index === emitted.length - 1 ? `return ${statement};` : `${statement};`))
    .join(' ');
  return `(${RUNTIME_BINDINGS.scope}) => { ${body} }`;
}

/**
 * Compiles an expression, returning null rather than throwing.
 * @param {string} source - The expression source.
 * @returns {{code: string}|{error: string}} The generated source, or the reason.
 */
export function tryCompileExpression(source) {
  try {
    return { code: compileExpressionToSource(source) };
  } catch (error) {
    return { error: error.message };
  }
}

/**
 * Compiles a statement run, returning null rather than throwing.
 * @param {string} source - The statement source.
 * @returns {{code: string}|{error: string}} The generated source, or the reason.
 */
export function tryCompileStatements(source) {
  try {
    return { code: compileStatementsToSource(source) };
  } catch (error) {
    return { error: error.message };
  }
}

/**
 * The import statement a module holding a compiled class body needs.
 *
 * One function rather than a literal repeated at each framing site. There are
 * three -- the CLI's module emitter, the Vite plugin's wrapper, and the tests
 * that frame a bare class body themselves -- and when the generator started
 * emitting calls to the expression primitives, every site that still wrote the
 * import by hand produced a module that threw `axGet is not defined` at its
 * first render. Deriving the line from the same list the generator emits
 * against makes that class of drift impossible.
 * @param {string} base - The base class name to import (`AvenxComponent` or `AvenxPage`).
 * @param {string} [specifier] - Where the base class comes from.
 * @param {string} [opsSpecifier] - Where the primitives come from, when that is
 *   somewhere else. A caller importing the base class straight from its own
 *   module -- a test does -- still has to reach the runtime index for these.
 * @returns {string} The import declaration, or two.
 */
export function runtimeImportStatement(base, specifier = 'avenx-core/runtime', opsSpecifier = specifier) {
  if (opsSpecifier === specifier) {
    return `import { ${[base, ...RUNTIME_IMPORT_NAMES].join(', ')} } from ${JSON.stringify(specifier)};`;
  }
  return [
    `import { ${base} } from ${JSON.stringify(specifier)};`,
    `import { ${RUNTIME_IMPORT_NAMES.join(', ')} } from ${JSON.stringify(opsSpecifier)};`,
  ].join('\n');
}

export { ALLOWED_GLOBALS };
