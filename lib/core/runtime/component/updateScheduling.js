/**
 * @file updateScheduling.js
 * @description Reactive update scheduling, string-path rendering, compiled
 * render-program orchestration, and prop synchronization for Avenx components.
 */

import { queueJob, queueFlushCallback } from '../../reactive/scheduler.js';
import {
  AvenxWatcher,
  activeWatcher,
  isDebugReactivityEnabled,
  getPropertyPath,
  depMap,
  getActiveCausationTrace,
} from '../../reactive/watcher.js';
import { toRaw } from '../../reactive/proxyHandler.js';
import { AvenxError, AvenxErrorCodes } from '../AvenxError.js';
import { shouldSkipUpdate } from './updateRelevance.js';
import { syncSelectElements, validateEventTarget } from './formValidation.js';
import { createScope, resolveTemplateExpression, evaluateProgram, runProgramStatement } from './scope.js';
import { createProgramInstance, mountProgramFragment } from './renderProgram.js';
import { consumeBoundarySource } from './errorReporting.js';

/**
 * Synchronizes a component's reactive props proxy to match `newProps`.
 * @param {object} currentProps - Reactive props proxy on the component.
 * @param {object} newProps - Next props object to apply.
 */
export function applyComponentProps(currentProps, newProps) {
  for (const key of Object.keys(newProps)) {
    if (currentProps[key] !== newProps[key]) currentProps[key] = newProps[key];
  }
  for (const key of Object.keys(currentProps)) {
    if (!(key in newProps)) delete currentProps[key];
  }
}

/**
 * Dispatches one component update through the compiled program or string renderer.
 * @param {object} instance - The component instance.
 * @param {object} rt - Component runtime state bag.
 * @param {Function} renderProgram - Runs the compiled render program path.
 * @param {Function} validateForm - Reconciles declarative form validation.
 */
export function updateComponent(instance, rt, renderProgram, validateForm) {
  if (rt.program) {
    renderProgram();
    return;
  }
  if (!instance.renderWatcher) {
    instance.renderWatcher = new AvenxWatcher(
      () => instance.runUpdate(),
      () => instance.scheduleUpdate(),
      { lazy: true, name: `${instance.constructor.name}#render` },
    );
  }
  instance.renderWatcher.evaluate();
  validateForm();
}

/**
 * Schedules a component update asynchronously in a microtask when relevant.
 * @param {object} instance - The component instance.
 * @param {object} rt - Component runtime state bag.
 * @param {string|symbol|Array<string|symbol>} [key] - Mutated property key.
 * @param {object} [target] - Target object that changed.
 */
export function scheduleComponentUpdate(instance, rt, key, target) {
  if (rt.isUpdating) {
    throw new AvenxError(AvenxErrorCodes.STATE_MUTATION_IN_UPDATE);
  }
  const rawState = toRaw(instance.state);
  const skipped = shouldSkipUpdate(
    {
      hasRenderedOnce: rt.hasRenderedOnce,
      contracts: rt.contracts,
      options: instance.options,
      templateDeps: rt.templateDeps,
      computed: rt.computed,
      computedWatchers: instance._stateHandler?.computedWatchers,
      renderWatcher: instance.renderWatcher,
      bindings: rt.templateInstance?.bindings,
      observedComputed: depMap.get(rawState),
      rawState,
      getPropertyPath,
    },
    key,
    target,
  );
  if (skipped && isDebugReactivityEnabled()) {
    const rootKeyDesc = (Array.isArray(key) ? key : [key]).map(String).join(', ');
    console.log(
      `[Avenx Debug] Skipped render for component "${instance.constructor.name}" on unobserved key "${rootKeyDesc}"`,
    );
  }
  if (skipped) return;
  if (typeof window !== 'undefined' && window.__avenx_inspect_enabled) {
    if (key !== undefined) instance.__lastMutatedKey = Array.isArray(key) ? key.join(', ') : String(key);
    const trace = getActiveCausationTrace();
    if (trace && trace.length > 0) instance.__lastCausationTrace = trace;
  }
  if (instance.renderWatcher) instance.renderWatcher.dirty = true;
  if (rt.isBeforeMounting) return;
  if (rt.templateInstance) {
    if (rt.activeFallbackBoundaries.size > 0 && !rt.fallbackRetryQueued) {
      rt.fallbackRetryQueued = true;
      queueJob(() => {
        rt.fallbackRetryQueued = false;
        if (rt.isUnmounted || !rt.templateInstance) return;
        for (const boundary of Array.from(rt.activeFallbackBoundaries)) boundary.refresh();
      });
    }
    scheduleProgramPostRender(instance, rt);
    return;
  }
  if (rt.updateQueued) return;
  rt.updateQueued = true;
  queueJob(rt.updateJob);
}

/**
 * Executes a full string-path render and DOM patch for the component.
 * @param {object} instance - The component instance.
 * @param {object} rt - Component runtime state bag.
 */
export function runComponentUpdate(instance, rt) {
  const element = rt.element;
  if (!element) return;
  rt.isUpdating = true;
  try {
    if (rt.isMounted) rt.triggerLifecycle('onBeforeUpdate');
    instance.__updateProvidedState();
    rt.getPatcher().patch(
      element,
      instance.render(),
      (expr, slotScope) => resolveTemplateExpression(rt.evaluator, rt.scope, rt.methods, instance.state, expr, slotScope),
      instance.$app,
      { initialMount: !rt.isMounted },
    );
    rt.fillSlots();
    rt.getListManager().process(element, createScope(rt.scope, rt.methods), instance.state, instance.$app);
    rt.applyDeferredSuspenseHolds();
    rt.getDeferManager().process(element, createScope(rt.scope, rt.methods), instance.state, instance.$app);
    if (rt.hasPortalManager() || element?.querySelector?.('template[data-ax-portal]')) {
      rt.getPortalManager().process(element, createScope(rt.scope, rt.methods), instance.state, instance.$app);
    }
    rt.eventBinder.bind(element, rt.eventExecutor);
    rt.refs.invalidate();
    syncSelectElements(element);
    if (rt.isMounted && typeof CustomEvent !== 'undefined' && element?.dispatchEvent) {
      element.dispatchEvent(new CustomEvent('avenx:update', { detail: { component: instance, id: instance.$id } }));
    }
    if (rt.isMounted) {
      rt.refs.resolve(element);
      rt.triggerLifecycle('onUpdate');
    }
    instance.__notifyInjectingChildren();
    if (activeWatcher && activeWatcher === instance.renderWatcher) rt.hasRenderedOnce = true;
  } catch (error) {
    if (error instanceof Promise) {
      rt.suspend(error, consumeBoundarySource(error));
      return;
    }
    if (error && error.code === AvenxErrorCodes.STATE_MUTATION_IN_UPDATE) throw error;
    rt.handleComponentError(error, consumeBoundarySource(error));
  } finally {
    rt.isUpdating = false;
    if (activeWatcher !== instance.renderWatcher) rt.validateForm();
  }
}

/**
 * Runs post-render bookkeeping on the compiled program path.
 * @param {object} instance - The component instance.
 * @param {object} rt - Component runtime state bag.
 */
function afterProgramRender(instance, rt) {
  rt.beforeRenderFired = false;
  rt.refs.invalidate();
  if (rt.isMounted && typeof CustomEvent !== 'undefined' && rt.element?.dispatchEvent) {
    rt.element.dispatchEvent(new CustomEvent('avenx:update', { detail: { component: instance, id: instance.$id } }));
  }
  if (rt.isMounted) rt.triggerLifecycle('onUpdate');
  instance.__notifyInjectingChildren();
}

/**
 * Fires `onBeforeUpdate` once before the first binding of a flush writes.
 * @param {object} rt - Component runtime state bag.
 */
function notifyProgramBeforeRender(rt) {
  if (rt.beforeRenderFired || !rt.isMounted || rt.isUnmounted) return;
  rt.beforeRenderFired = true;
  rt.triggerLifecycle('onBeforeUpdate');
}

/**
 * Queues the once-per-flush post-render callback for fine-grained updates.
 * @param {object} instance - The component instance.
 * @param {object} rt - Component runtime state bag.
 */
function scheduleProgramPostRender(instance, rt) {
  rt.refs.invalidate();
  if (rt.hasValidation) rt.scheduleProgramValidation();
  if (rt.postRenderQueued || rt.isUnmounted) return;
  rt.postRenderQueued = true;
  queueFlushCallback(() => {
    rt.postRenderQueued = false;
    if (rt.isUnmounted || !rt.element) {
      rt.beforeRenderFired = false;
      return;
    }
    afterProgramRender(instance, rt);
  });
}

/**
 * Renders a component through its compiled render program, falling back to
 * the string renderer if the skeleton cannot be prepared.
 * @param {object} instance - The component instance.
 * @param {object} rt - Component runtime state bag.
 */
export function renderProgramComponent(instance, rt) {
  const element = rt.element;
  if (!element) return;
  rt.isUpdating = true;
  let rendered = false;
  try {
    if (rt.templateInstance) {
      if (rt.isMounted) rt.triggerLifecycle('onBeforeUpdate');
      rt.templateInstance.refresh();
      afterProgramRender(instance, rt);
      rendered = true;
      return;
    }
    rt.activeFallbackBoundaries.clear();
    rt.fallbackRetryQueued = false;
    const { usable, instance: templateInstance, failureReason } = createProgramInstance(
      rt.program,
      {
        program: rt.program,
        app: instance.$app,
        component: instance,
        evaluate: (index, locals) => evaluateProgram(rt.evaluator, rt.scope, rt.methods, instance.state, index, locals),
        runStatement: (index, event, locals) =>
          runProgramStatement(instance, {
            evaluator: rt.evaluator,
            scope: rt.scope,
            methods: rt.methods,
            disposalScope: instance._scope,
            index,
            event,
            locals,
            reportError: rt.reportError,
          }),
        onValidate: rt.hasValidation
          ? (el, eventName, event) =>
            validateEventTarget(el, element, (target) => instance.$validateElement(target), eventName, event)
          : null,
        describeExpression: (index) => instance.constructor.__axProgramExprSrc?.[index],
        onSuspend: (promise) => rt.suspend(promise),
        onBoundaryStateChange: (boundary, active) =>
          active ? rt.activeFallbackBoundaries.add(boundary) : rt.activeFallbackBoundaries.delete(boundary),
        jobId: instance.uid,
        onRendered: () => scheduleProgramPostRender(instance, rt),
        onChildProps: () => {
          rt.refs.invalidate();
          if (rt.hasValidation && rt.hasRenderedOnce) rt.scheduleProgramValidation();
          instance.__onChildPropsChanged();
        },
        onBeforeRender: () => notifyProgramBeforeRender(rt),
        isUpdating: () => rt.isUpdating,
      },
      instance.constructor.name,
      instance.$logContext,
    );
    if (!usable) {
      rt.skeletonFailure = failureReason;
      rt.program = null;
      rt.hasValidation = false;
      rt.isUpdating = false;
      instance.update();
      return;
    }
    if (rt.isMounted) rt.triggerLifecycle('onBeforeUpdate');
    rt.templateInstance = templateInstance;
    mountProgramFragment(element, templateInstance, {
      fillSlots: () => rt.fillSlots(),
      invalidateRefs: () => rt.refs.invalidate(),
      bindEvents: (el) => rt.eventBinder.bind(el, rt.eventExecutor),
    });
    rt.hasRenderedOnce = true;
    afterProgramRender(instance, rt);
    rendered = true;
  } catch (error) {
    if (error instanceof Promise) {
      rt.suspend(error, consumeBoundarySource(error));
      return;
    }
    if (error?.code === AvenxErrorCodes.STATE_MUTATION_IN_UPDATE) throw error;
    rt.handleComponentError(error, consumeBoundarySource(error));
  } finally {
    rt.isUpdating = false;
    if (rendered && rt.hasValidation) rt.validateForm();
  }
}
