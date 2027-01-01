/**
 * @file mountLifecycle.js
 * @description Mount, unmount, teardown and lifecycle execution for Avenx components.
 *
 * Extracted from AvenxComponent to isolate lifecycle hooks and teardown sequencing.
 */

import { styleMountManager } from '../StyleMountManager.js';
import { profile } from '../../utils/profiler.js';
import { runInScope } from '../../reactive/scope.js';
import { groupSlotChildren } from './slots.js';
import { teardown } from './remount.js';
import { hasStringRenderer } from '../../renderer/stringRenderer.js';
import { AvenxErrorCodes, formatMessage } from '../AvenxError.js';
import { observeAsyncFailure } from './scope.js';

/**
 * Invokes all registered lifecycle hooks for the specified event (mixins and instance).
 * @param {object} instance - The component instance.
 * @param {string} hookName - The name of the lifecycle hook.
 * @param {Array<object>} globalMixins - Registered global mixins.
 * @param {object} methods - Component methods map.
 * @param {object} options - Execution context options.
 * @param {any} [options.scope]
 * @param {Function} [options.reportError]
 */
export function triggerLifecycle(instance, hookName, globalMixins, methods, {
  scope,
  reportError,
} = {}) {
  const hooks = [];
  if (Array.isArray(globalMixins)) {
    for (const mixin of globalMixins) {
      if (mixin[hookName] && typeof mixin[hookName] === 'function') {
        hooks.push(mixin[hookName].bind(instance));
      } else if (mixin.methods && mixin.methods[hookName] && typeof mixin.methods[hookName] === 'function') {
        hooks.push(mixin.methods[hookName].bind(instance));
      }
    }
  }
  const selfHook =
    methods?.[hookName] || (typeof instance[hookName] === 'function' ? instance[hookName].bind(instance) : null);
  if (selfHook) {
    hooks.push(selfHook);
  }

  for (const hook of hooks) {
    try {
      const enableProfiling = !!(
        instance.$app?.enableProfiling ||
        (typeof window !== 'undefined' && window.__avenx_enable_profiling)
      );
      const res = profile(enableProfiling, instance.constructor.name, hookName, () => runInScope(scope, hook));
      observeAsyncFailure(
        res,
        AvenxErrorCodes.LIFECYCLE_HOOK_ERROR,
        [instance.constructor.name, hookName],
        hookName,
        reportError,
      );
    } catch (error) {
      if (error && error.code === AvenxErrorCodes.STATE_MUTATION_IN_UPDATE) {
        throw error;
      }
      if (reportError) {
        reportError(
          error,
          hookName,
          formatMessage(AvenxErrorCodes.LIFECYCLE_HOOK_ERROR, instance.constructor.name, hookName, error),
        );
      }
    }
  }
}

/**
 * Configures the mount target DOM element, initializes provide/inject,
 * and groups transcluded slot children.
 * @param {object} instance - The component instance.
 * @param {Element|null} target - Mount target element.
 * @param {boolean} isRestore - Whether restoring keep-alive.
 * @param {object} callbacks - Accessor and mutator callbacks.
 * @param {Function} [callbacks.initProvide]
 * @param {Function} [callbacks.initInjection]
 * @param {Function} callbacks.setElement
 * @param {Function} callbacks.setIsUnmounted
 * @param {Function} [callbacks.resetDisposalScope]
 * @param {Function} [callbacks.setTranscludedGroups]
 */
export function setMountTarget(instance, target, isRestore, {
  initProvide,
  initInjection,
  setElement,
  setIsUnmounted,
  resetDisposalScope,
  setTranscludedGroups,
}) {
  setElement(target);
  setIsUnmounted(false);

  if (instance._scope && instance._scope.disposed && resetDisposalScope) {
    resetDisposalScope();
  }

  if (target) {
    target.__avenx_comp_instance = instance;
    if (initProvide) initProvide();
    if (initInjection) initInjection();

    if (isRestore) {
      return;
    }

    // A rebuilt instance gets the slot content its predecessor had (see remount.js).
    const groups = target.__axSlots || groupSlotChildren(target.childNodes);
    delete target.__axSlots;
    if (setTranscludedGroups) setTranscludedGroups(groups);

    target.innerHTML = '';
  }
}

/**
 * Executes the beforeMount lifecycle step.
 * @param {object} instance - The component instance.
 * @param {object} callbacks - Trigger and reporting callbacks.
 * @param {Function} callbacks.triggerLifecycle
 * @param {Function} callbacks.reportError
 * @param {Function} callbacks.setIsBeforeMounting
 */
export function beforeMount(instance, { triggerLifecycle, reportError, setIsBeforeMounting }) {
  setIsBeforeMounting(true);
  try {
    triggerLifecycle('onBeforeMount');
  } catch (error) {
    reportError(error, '__beforeMount', true);
  } finally {
    setIsBeforeMounting(false);
  }
}

/**
 * Executes the afterMount lifecycle step, resolves refs, dispatches avenx:mount,
 * and triggers onMount.
 * @param {object} instance - The component instance.
 * @param {object} callbacks - Trigger and reporting callbacks.
 * @param {Function} callbacks.triggerLifecycle
 * @param {Function} callbacks.reportError
 * @param {Function} [callbacks.resolveRefs]
 * @param {Function} callbacks.getElement
 * @param {Function} callbacks.getId
 * @param {Function} callbacks.setIsMounted
 */
export function afterMount(instance, { triggerLifecycle, reportError, resolveRefs, getElement, getId, setIsMounted }) {
  setIsMounted(true);

  try {
    if (resolveRefs) resolveRefs();

    const element = getElement();
    if (typeof CustomEvent !== 'undefined' && element?.dispatchEvent) {
      element.dispatchEvent(new CustomEvent('avenx:mount', { detail: { component: instance, id: getId() } }));
    }

    triggerLifecycle('onMount');
  } catch (error) {
    reportError(error, '__afterMount', true);
  }
}

/**
 * Initiates unmounting and handles asynchronous transitions.
 * @param {object} instance - The component instance.
 * @param {object} callbacks - Lifecycle and state callbacks.
 * @param {boolean} callbacks.isUnmounted
 * @param {boolean} callbacks.isUnmounting
 * @param {Promise<void>|null} callbacks.unmountPromise
 * @param {object} callbacks.lifecycle
 * @param {Function} callbacks.setIsUnmounting
 * @param {Function} callbacks.setUnmountPromise
 * @returns {Promise<void>|void}
 */
export function unmountComponent(instance, { isUnmounted, isUnmounting, unmountPromise, lifecycle, setIsUnmounting, setUnmountPromise }) {
  if (isUnmounted) return;
  if (isUnmounting) return unmountPromise;

  setIsUnmounting(true);
  const res = lifecycle.unmount(instance);
  if (res instanceof Promise) {
    setUnmountPromise(res);
    return res;
  }
}

/**
 * Performs synchronous teardown, detaching event binders, watchers, scopes,
 * DOM nodes, and styles. Also unmounts the components mounted for an app root
 * or a layout.
 * @param {object} instance - The component instance.
 * @param {object} options - Teardown dependencies and callbacks.
 * @param {any} [options.eventBinder]
 * @param {any} [options.eventExecutor]
 * @param {Element|null} [options.element]
 * @param {Function} [options.getId]
 * @param {Function} [options.triggerLifecycle]
 * @param {any} [options.renderWatcher]
 * @param {any} [options.deferManager]
 * @param {any} [options.portalManager]
 * @param {any} [options.suspenseTiming]
 * @param {any} [options.templateInstance]
 * @param {Function} [options.resetRenderFlags]
 * @param {Array<any>} [options.injectedAncestors]
 * @param {Function} [options.clearInjectedAncestors]
 * @param {Array<any>} [options.watchers]
 * @param {Function} [options.clearWatchers]
 * @param {any} [options.scope]
 * @param {any} [options.stateHandler]
 * @param {any} [options.propsHandler]
 * @param {object} [options.resources]
 * @param {any} [options.refs]
 * @param {any} [options.patcher]
 * @param {Function} [options.takeSlots]
 * @param {Function} [options.reportError]
 * @param {Function} [options.clearElement]
 * @param {Function} [options.resetMountFlags]
 */
export function performTeardown(instance, {
  eventBinder,
  eventExecutor,
  element,
  getId,
  triggerLifecycle,
  renderWatcher,
  deferManager,
  portalManager,
  suspenseTiming,
  templateInstance,
  resetRenderFlags,
  injectedAncestors,
  clearInjectedAncestors,
  watchers,
  clearWatchers,
  scope,
  stateHandler,
  propsHandler,
  resources,
  refs,
  patcher,
  takeSlots,
  reportError,
  clearElement,
  resetMountFlags,
}) {
  try {
    if (eventBinder && element) {
      eventBinder.unbind(element);
      eventBinder.teardown();
    }
    if (eventExecutor) {
      eventExecutor.teardown();
    }

    if (typeof CustomEvent !== 'undefined' && element?.dispatchEvent) {
      element.dispatchEvent(new CustomEvent('avenx:unmount', { detail: { component: instance, id: getId ? getId() : instance.$id } }));
    }

    if (triggerLifecycle) {
      triggerLifecycle('onUnmount');
    }

    for (const component of instance.__axMounted?.values() || []) teardown(component);
    instance.__axMounted?.clear();

    if (renderWatcher && typeof renderWatcher.teardown === 'function') {
      renderWatcher.teardown();
    }

    if (deferManager && typeof deferManager.destroy === 'function') {
      deferManager.destroy();
    }

    if (portalManager && typeof portalManager.destroy === 'function') {
      portalManager.destroy();
    }

    if (suspenseTiming && typeof suspenseTiming.dispose === 'function') {
      suspenseTiming.dispose();
    }

    if (templateInstance && typeof templateInstance.dispose === 'function') {
      templateInstance.dispose();
    }
    if (resetRenderFlags) {
      resetRenderFlags();
    }

    if (injectedAncestors) {
      for (const { ancestor, key } of injectedAncestors) {
        ancestor.__unregisterInjectingChild(key, instance);
      }
      if (clearInjectedAncestors) clearInjectedAncestors();
    }

    if (watchers) {
      for (const watcher of watchers) {
        watcher.teardown();
      }
      if (clearWatchers) clearWatchers();
    }

    if (scope && typeof scope.dispose === 'function') {
      scope.dispose();
    }

    if (stateHandler && typeof stateHandler.teardown === 'function') {
      stateHandler.teardown();
    }

    if (propsHandler && typeof propsHandler.teardown === 'function') {
      propsHandler.teardown();
    }

    if (resources) {
      for (const res of Object.values(resources)) {
        if (res && typeof res.teardown === 'function') {
          res.teardown();
        }
      }
    }

    if (refs && typeof refs.clear === 'function') {
      refs.clear();
    }

    if (element) {
      // The host and the slot content are the parent's. They outlive an
      // instance that is being rebuilt, and so do the directives on them.
      const rebuilding = element.__axRemount && takeSlots;
      if (rebuilding) element.__axSlots = takeSlots();
      if (hasStringRenderer() && patcher && typeof patcher.triggerUnmounted === 'function') {
        for (const node of rebuilding ? Array.from(element.childNodes) : [element]) {
          patcher.triggerUnmounted(node, instance.$app);
        }
      }
      delete element.__avenx_comp_instance;
      element.innerHTML = '';
      if (clearElement) clearElement();
    }
  } catch (error) {
    if (reportError) reportError(error, '__performTeardown');
  }

  styleMountManager.unmount(instance.constructor);

  if (resetMountFlags) {
    resetMountFlags();
  }
}

/**
 * Mounts the component using the lifecycle manager.
 * @param {object} instance - The component instance.
 * @param {LifecycleManager} lifecycle - Lifecycle manager.
 * @param {Element|string} target - Mount target.
 */
export function mountComponent(instance, lifecycle, target) {
  lifecycle.mount(instance, target);
}

/** Default transition hook: called before leaving DOM. */
export function onBeforeLeave() {}

/** Default transition hook: called when entering DOM. */
export function onEnter() {}

/** Default transition hook: called when leaving DOM. */
export function onLeave() {}
