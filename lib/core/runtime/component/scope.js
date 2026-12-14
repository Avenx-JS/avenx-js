/**
 * @file scope.js
 * @description Scope construction and expression/statement evaluation for Avenx components.
 *
 * Extracted from AvenxComponent to isolate scope management and expression evaluation
 * without adding indirection on the hot rendering paths.
 */

import { AvenxErrorCodes, formatMessage } from '../AvenxError.js';
import { tracer } from '../../trace/tracer.js';
import { TraceNodeType } from '../../trace/schema.js';
import { buildEventNode } from '../../events/eventExecutor.js';
import { runInScope } from '../../reactive/scope.js';

/**
 * Determines the execution-phase `info` argument for an event handler failure.
 * Lifecycle hooks report their hook name ('onMount'); event handlers report
 * 'eventHandler:<action>' for a bare action call, or 'eventHandler' otherwise.
 * @param {string} statement - The handler statement source, or its fallback label.
 * @returns {string} The execution-phase `info` for the failure.
 */
export function eventHandlerOrigin(statement) {
  const match = /^\s*([A-Za-z_$][\w$]*)\s*\(/.exec(statement);
  return match ? `eventHandler:${match[1]}` : 'eventHandler';
}

/**
 * Observes the promise an action, statement, or hook returned, routing rejections
 * to the component error reporter.
 * @param {any} result - Whatever the action or handler returned.
 * @param {string} code - Diagnostic error code.
 * @param {any[]} messageArgs - Diagnostic message arguments before the error.
 * @param {string} origin - Origin label for error reporting.
 * @param {Function} reportError - Error reporting callback: (error, origin, message) => void.
 * @returns {any} The result, unchanged.
 */
export function observeAsyncFailure(result, code, messageArgs, origin, reportError) {
  if (result && typeof result.then === 'function') {
    result.then(undefined, (error) => {
      try {
        reportError(error, origin, formatMessage(code, ...messageArgs, error));
      } catch {
        // Reporting must never turn one failure into a second, unhandled one.
      }
    });
  }
  return result;
}

/**
 * Resolves an evaluation scope for a component instance.
 * @param {ComponentScope} scope - The component's ComponentScope manager.
 * @param {object} [methods] - Executable action methods.
 * @param {object|null} [extras] - Per-call bindings (e.g. event, loop item).
 * @returns {object} The layered evaluation scope.
 */
export function createScope(scope, methods, extras = null) {
  return scope.resolve(methods, extras && Object.keys(extras).length > 0 ? extras : null);
}

/**
 * Builds one evaluation scope without evaluating anything in it.
 * @param {ComponentScope} scope - The component's ComponentScope manager.
 * @param {object} [methods] - Executable action methods.
 * @returns {object} Fresh base scope.
 */
export function buildScope(scope, methods) {
  return createScope(scope, methods);
}

/**
 * Resolves a template expression within a component's scope.
 * @param {DynamicEvaluator} evaluator - The component's dynamic evaluator.
 * @param {ComponentScope} scope - The component's ComponentScope manager.
 * @param {object} methods - Executable action methods.
 * @param {object} state - Component reactive state.
 * @param {string} expression - The expression source to evaluate.
 * @param {object} [extraScope] - Additional scope variables.
 * @returns {any} Result of the evaluation.
 */
export function resolveTemplateExpression(evaluator, scope, methods, state, expression, extraScope = {}) {
  return evaluator.evaluateExpression(expression, createScope(scope, methods, extraScope), state);
}

/**
 * Evaluates an expression against the component's scope.
 * @param {DynamicEvaluator} evaluator - The component's dynamic evaluator.
 * @param {ComponentScope} scope - The component's ComponentScope manager.
 * @param {object} methods - Executable action methods.
 * @param {object} state - Component reactive state.
 * @param {string} expression - The expression source to evaluate.
 * @param {object} [extraScope] - Additional scope variables.
 * @returns {any} Result of the evaluation.
 */
export function evaluate(evaluator, scope, methods, state, expression, extraScope = {}) {
  return resolveTemplateExpression(evaluator, scope, methods, state, expression, extraScope);
}

/**
 * Evaluates one of the compiled program's expressions by index or source.
 * @param {DynamicEvaluator} evaluator - The component's dynamic evaluator.
 * @param {ComponentScope} scope - The component's ComponentScope manager.
 * @param {object} methods - Executable action methods.
 * @param {object} state - Component reactive state.
 * @param {number|string} index - Expression index or source string.
 * @param {object|null} [locals] - A block's local bindings.
 * @returns {any} Evaluated value.
 */
export function evaluateProgram(evaluator, scope, methods, state, index, locals = null) {
  const resolvedScope = createScope(scope, methods, locals || undefined);
  if (typeof index === 'string') {
    return evaluator.evaluateExpression(index, resolvedScope, state);
  }
  return evaluator.evaluateIndexed(index, resolvedScope, state);
}

/**
 * Runs one of the program's event handlers by index with tracing and error handling.
 * @param {object} instance - The component instance.
 * @param {object} options - Execution parameters.
 * @param {DynamicEvaluator} options.evaluator
 * @param {ComponentScope} options.scope
 * @param {object} options.methods
 * @param {any} options.disposalScope
 * @param {number} options.index
 * @param {Event} options.event
 * @param {object|null} [options.locals]
 * @param {Function} options.reportError
 * @returns {any} Result of the handler.
 */
export function runProgramStatement(instance, {
  evaluator,
  scope,
  methods,
  disposalScope,
  index,
  event,
  locals = null,
  reportError,
}) {
  const source = instance.constructor.__axProgramStmtSrc?.[index];
  const action = source === undefined ? instance.constructor.__axProgramStmtActions?.[index] : undefined;
  const label = source ?? action ?? `handler #${index}`;
  const origin = action ? `eventHandler:${action}` : eventHandlerOrigin(label);

  try {
    const token = tracer.on ? tracer.enter(TraceNodeType.EVENT, buildEventNode(label, event)) : -1;
    try {
      return observeAsyncFailure(
        runInScope(disposalScope, () =>
          evaluator.executeIndexed(
            index,
            createScope(scope, methods, { event, ...(locals || {}) }),
            instance.state,
          ),
        ),
        AvenxErrorCodes.EVENT_HANDLER_ERROR,
        [label],
        origin,
        reportError,
      );
    } finally {
      if (token >= 0) {
        tracer.leave(token);
      }
    }
  } catch (error) {
    reportError(error, origin, formatMessage(AvenxErrorCodes.EVENT_HANDLER_ERROR, label, error));
    return undefined;
  }
}

/**
 * Runs an inline event handler from source text with error handling.
 * @param {object} instance - The component instance.
 * @param {object} options - Execution parameters.
 * @param {DynamicEvaluator} options.evaluator
 * @param {ComponentScope} options.scope
 * @param {object} options.methods
 * @param {any} options.disposalScope
 * @param {string} options.source
 * @param {Event} options.event
 * @param {object|null} [options.slotScope]
 * @param {Function} options.reportError
 * @returns {any} Result of the execution.
 */
export function runEventHandler(instance, {
  evaluator,
  scope,
  methods,
  disposalScope,
  source,
  event,
  slotScope = null,
  reportError,
}) {
  const origin = eventHandlerOrigin(source);
  try {
    return observeAsyncFailure(
      runInScope(disposalScope, () =>
        evaluator.executeStatement(
          source,
          createScope(scope, methods, { event, ...slotScope }),
          instance.state,
        ),
      ),
      AvenxErrorCodes.EVENT_HANDLER_ERROR,
      [source],
      origin,
      reportError,
    );
  } catch (error) {
    reportError(error, origin, formatMessage(AvenxErrorCodes.EVENT_HANDLER_ERROR, source, error));
    return undefined;
  }
}

/**
 * Retrieves a property or method from the component's scope across state, props,
 * methods, bridges, and the instance itself.
 * @param {object} instance - The component instance.
 * @param {string} key - The property key to retrieve.
 * @param {object} [methods] - Executable action methods.
 * @param {object} [bridges] - Connected bridge values.
 * @returns {any} The resolved value, or undefined.
 */
export function getScopeValue(instance, key, methods = instance.__methods?.(), bridges = instance.__bridgeValues?.()) {
  if (instance.state && key in instance.state) {
    return instance.state[key];
  }
  if (instance.props && key in instance.props) {
    return instance.props[key];
  }
  if (methods && key in methods) {
    return methods[key];
  }
  if (bridges && key in bridges) {
    return bridges[key];
  }
  if (key in instance) {
    return instance[key];
  }
  return undefined;
}

/**
 * Returns the names bound by the component's computed registry.
 * @param {ComputedRegistry} computedRegistry - The computed registry.
 * @returns {string[]} Computed names.
 */
export function computedKeys(computedRegistry) {
  return computedRegistry ? computedRegistry.keys() : [];
}

/**
 * Returns the component's executable actions.
 * @param {object} methods - Action map.
 * @returns {object} Action map.
 */
export function methodValues(methods) {
  return methods || {};
}

/**
 * Returns the bridges accessible to the component.
 * @param {object} bridges - Bridges map.
 * @returns {object} Bridges map.
 */
export function bridgeValues(bridges) {
  return bridges || {};
}

/**
 * Returns the values imported by the component module.
 * @param {object} imports - Imported values map.
 * @returns {object} Imports map.
 */
export function importValues(imports) {
  return imports || {};
}

/**
 * Returns the declared resource names for the component.
 * @param {object} resources - Resources map.
 * @returns {string[]} Resource names.
 */
export function resourceNames(resources) {
  return resources ? Object.keys(resources) : [];
}

/**
 * Reads a resource value, suspending if still pending.
 * @param {object} resources - Resources map.
 * @param {string} name - Resource name.
 * @returns {any} Resource value.
 */
export function readResource(resources, name) {
  return resources?.[name]?.read();
}
