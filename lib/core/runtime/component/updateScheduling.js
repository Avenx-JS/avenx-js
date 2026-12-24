/**
 * @file updateScheduling.js
 * @description String-render update sequencing, scheduling diagnostics, and reactive prop synchronization.
 */

import { queueJob } from '../../reactive/scheduler.js';
import { AvenxWatcher, activeWatcher, getActiveCausationTrace } from '../../reactive/watcher.js';
import { AvenxErrorCodes } from '../AvenxError.js';
import { consumeBoundarySource } from './errorReporting.js';
import { syncSelectElements } from './formValidation.js';

/**
 * Synchronizes the reactive props proxy with the next props.
 * @param {object} currentProps - Reactive props proxy on the component.
 * @param {object} newProps - Next props object to apply.
 */
export function applyComponentProps(currentProps, newProps) {
  for (const key of Object.keys(newProps)) {
    if (currentProps[key] !== newProps[key]) {
      currentProps[key] = newProps[key];
    }
  }

  for (const key of Object.keys(currentProps)) {
    if (!(key in newProps)) {
      delete currentProps[key];
    }
  }
}

/**
 * Reports an update skipped by the dependency filter.
 * @param {string|symbol|Array<string|symbol>} key - Mutated property key.
 * @param {() => string} getComponentName - Reads the component name.
 */
export function logSkippedUpdate(key, getComponentName) {
  const keys = Array.isArray(key) ? key : [key];
  const rootKeyDesc = keys.map((k) => String(k)).join(', ');
  console.log(`[Avenx Debug] Skipped render for component "${getComponentName()}" on unobserved key "${rootKeyDesc}"`);
}

/**
 * Captures mutation attribution when the inspector is enabled.
 * @param {string|symbol|Array<string|symbol>|undefined} key - Mutated property key.
 * @param {(name: string) => void} setMutatedKey - Stores the formatted key.
 * @param {(trace: ReturnType<typeof getActiveCausationTrace>) => void} setCausationTrace - Stores the active trace.
 */
export function recordUpdateCause(key, setMutatedKey, setCausationTrace) {
  if (key !== undefined) {
    setMutatedKey(Array.isArray(key) ? key.join(', ') : String(key));
  }
  const trace = getActiveCausationTrace();
  if (trace && trace.length > 0) {
    setCausationTrace(trace);
  }
}

/**
 * Queues a retry of the active fallback boundaries.
 * @param {Set<{refresh: () => void}>} boundaries - Boundaries to read at flush time.
 * @param {() => boolean} beginRetry - Clears the pending flag and checks whether the program is still mounted.
 */
export function queueFallbackRetry(boundaries, beginRetry) {
  queueJob(() => {
    if (!beginRetry()) return;
    for (const boundary of Array.from(boundaries)) {
      boundary.refresh();
    }
  });
}

/**
 * Evaluates the lazy render watcher and validates any derived state after it finishes.
 * @param {object} hooks - String-update callbacks.
 * @param {() => AvenxWatcher|undefined} hooks.getRenderWatcher - Reads the current watcher.
 * @param {(watcher: AvenxWatcher) => void} hooks.setRenderWatcher - Installs the watcher.
 * @param {() => void} hooks.runUpdate - Renders and patches the component.
 * @param {() => void} hooks.scheduleUpdate - Schedules the next update.
 * @param {() => string} hooks.getComponentName - Reads the component name.
 * @param {() => void} hooks.validateForm - Reconciles declarative form validation.
 */
export function updateStringComponent({
  getRenderWatcher,
  setRenderWatcher,
  runUpdate,
  scheduleUpdate,
  getComponentName,
  validateForm,
}) {
  if (!getRenderWatcher()) {
    setRenderWatcher(new AvenxWatcher(runUpdate, scheduleUpdate, { lazy: true, name: `${getComponentName()}#render` }));
  }

  getRenderWatcher().evaluate();
  // Validation writes derived state. Run it after the watcher finishes so
  // those writes can schedule the render that displays the initial result.
  validateForm();
}

/**
 * Runs a string render and its associated DOM updates in lifecycle order.
 * @param {object} hooks - Explicit inputs for one string-render update.
 * @param {(updating: boolean) => void} hooks.setUpdating - Sets the update guard.
 * @param {() => boolean} hooks.isMounted - Reads mount status at the point of use.
 * @param {(hook: string) => void} hooks.triggerLifecycle - Dispatches an update hook.
 * @param {() => void} hooks.updateProvidedState - Refreshes reactive provide values.
 * @param {() => void} hooks.patchAndBind - Patches the root and updates its DOM bindings.
 * @param {import('./refs.js').TemplateRefs} hooks.refs - Component reference cache.
 * @param {() => Element|null} hooks.getElement - Reads the current root.
 * @param {() => object} hooks.getEventDetail - Reads the update event payload.
 * @param {() => void} hooks.notifyInjectingChildren - Schedules updates for consumers.
 * @param {() => AvenxWatcher|undefined} hooks.getRenderWatcher - Reads the current watcher.
 * @param {() => void} hooks.markRendered - Marks dependency collection complete.
 * @param {(promise: Promise<unknown>, source: Element|null) => void} hooks.suspend - Handles suspension.
 * @param {(error: unknown, source: Element|null) => void} hooks.handleError - Reports an update error.
 * @param {() => void} hooks.validateForm - Reconciles declarative form validation.
 */
export function runStringUpdate({
  setUpdating,
  isMounted,
  triggerLifecycle,
  updateProvidedState,
  patchAndBind,
  refs,
  getElement,
  getEventDetail,
  notifyInjectingChildren,
  getRenderWatcher,
  markRendered,
  suspend,
  handleError,
  validateForm,
}) {
  setUpdating(true);

  try {
    if (isMounted()) {
      triggerLifecycle('onBeforeUpdate');
    }

    updateProvidedState();
    patchAndBind();

    refs.invalidate();
    syncSelectElements(getElement());

    if (isMounted() && typeof CustomEvent !== 'undefined' && getElement()?.dispatchEvent) {
      getElement().dispatchEvent(new CustomEvent('avenx:update', { detail: getEventDetail() }));
    }

    if (isMounted()) {
      refs.resolve(getElement());
      triggerLifecycle('onUpdate');
    }

    notifyInjectingChildren();
    // Only a render that ran under the render watcher collected
    // dependencies. runUpdate() can also be called directly, and after such
    // a call the dependency set says nothing about what this component
    // observes -- so filtering must stay off until a tracked render happens.
    if (activeWatcher && activeWatcher === getRenderWatcher()) {
      markRendered();
    }
  } catch (error) {
    if (error instanceof Promise) {
      suspend(error, consumeBoundarySource(error));
      return;
    }
    if (error && error.code === AvenxErrorCodes.STATE_MUTATION_IN_UPDATE) {
      throw error;
    }
    handleError(error, consumeBoundarySource(error));
  } finally {
    setUpdating(false);
    if (activeWatcher !== getRenderWatcher()) {
      validateForm();
    }
  }
}
