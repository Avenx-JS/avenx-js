import { DomPatcher } from './domPatch.js';
import { deriveScope } from '../reactive/scopeProxy.js';
import { unescapeTemplateMarkers } from '../utils/templateUtils.js';
import { tracer } from '../trace/tracer.js';
import { TraceNodeType } from '../trace/schema.js';

/**
 * Manages deferred loading (<@defer>) of DOM subtrees and component instances.
 */
export class DeferManager {
  /** @type {WeakSet<Element>} */
  #initialized = new WeakSet();

  /** @type {WeakSet<Element>} */
  #loaded = new WeakSet();

  /** @type {Map<Element, Function[]>} Armed trigger cleanups, iterable by destroy(). */
  #cleanups = new Map();

  /** @type {WeakSet<Element>} Containers whose subscriptions were already armed. */
  #armed = new WeakSet();

  /** @type {boolean} Set by destroy(); no trigger may arm or load after it. */
  #destroyed = false;

  /**
   * @param {DynamicEvaluator} evaluator - Expression evaluator.
   * @param {TemplateRenderer} renderer - Template renderer.
   * @param {EventBinder} [eventBinder] - Event binder.
   * @param {string} [componentName] - Parent component name.
   * @param {object|null} [eventExecutor] - Component event executor for `@load` handlers.
   * @param {function(): boolean|null} [isUpdating] - Returns true while the owning component is rendering/updating.
   */
  constructor(evaluator, renderer, eventBinder, componentName, eventExecutor = null, isUpdating = null) {
    this.evaluator = evaluator;
    this.renderer = renderer;
    this.eventBinder = eventBinder;
    this.eventExecutor = eventExecutor;
    this.isUpdating = isUpdating;
    this.componentName = componentName || 'AnonymousComponent';
    this.patcher = new DomPatcher();
  }

  /**
   * Checks if a container element has already loaded its deferred content.
   * @param {Element} el
   * @returns {boolean}
   */
  isLoaded(el) {
    return this.#loaded.has(el);
  }

  /**
   * Processes all [data-ax-defer] container elements within a root element.
   * @param {Element} root - Root container or component element.
   * @param {object} scope - Evaluation scope.
   * @param {object} state - Component state.
   */
  process(root, scope, state) {
    if (!root) return;

    const containers = [];
    if (root.matches && root.matches('[data-ax-defer]')) {
      containers.push(root);
    }
    if (root.querySelectorAll) {
      root.querySelectorAll('[data-ax-defer]').forEach((el) => containers.push(el));
    }

    containers.forEach((container) => {
      this.#processContainer(container, scope, state);
    });
  }

  /**
   * Processes an individual [data-ax-defer] container element.
   * @param {Element} container
   * @param {object} scope
   * @param {object} state
   * #private
   */
  #processContainer(container, scope, state) {
    if (this.#loaded.has(container)) return;

    // Initialize placeholder content if not done yet
    if (!this.#initialized.has(container)) {
      this.#initialized.add(container);
      const placeholderTpl = container.querySelector('template[data-ax-defer-placeholder]');
      if (placeholderTpl && container.children.length === container.querySelectorAll('template').length) {
        const placeholderContent = unescapeTemplate(placeholderTpl.innerHTML);
        const renderedPlaceholder = this.renderer.render(placeholderContent, scope);
        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = renderedPlaceholder;
        while (tempDiv.firstChild) {
          container.insertBefore(tempDiv.firstChild, placeholderTpl);
        }
      }
    }

    const whenAttr = (container.getAttribute('data-ax-defer-when') || 'idle').trim();
    this.setupTrigger(container, whenAttr, scope, state);
  }

  /**
   * Sets up trigger conditions based on whenAttr.
   * @param {Element} container
   * @param {string} whenAttr
   * @param {object} scope
   * @param {object} state
   */
  setupTrigger(container, whenAttr, scope, state) {
    if (this.#loaded.has(container) || this.#destroyed) return;

    const parts = whenAttr.split(';').map((part) => part.trim());
    const triggers = parts.length > 1 && parts.every((part) => isSubscriptionTrigger(part)) ? parts : [whenAttr];
    const one = triggers[0].toLowerCase();
    const isSubscription = triggers.length > 1 || ['idle', 'visible', 'hover', 'click', 'interaction'].includes(one) ||
      one.startsWith('timer(') || one.endsWith('ms') || one.startsWith('media(');
    if (isSubscription) {
      if (this.#armed.has(container)) return;
      this.#armed.add(container);
    }
    for (const trigger of triggers) {
      if (this.#loaded.has(container) || this.#destroyed) break;
      this.#setupSingleTrigger(container, trigger, scope, state);
    }
  }

  /**
   * Arms one trigger, preserving the single-trigger expression path.
   * @param {Element} container - The deferred container.
   * @param {string} whenAttr - One trigger or the complete condition expression.
   * @param {object} scope - Evaluation scope.
   * @param {object} state - Component state.
   */
  #setupSingleTrigger(container, whenAttr, scope, state) {
    const normalizedWhen = whenAttr.toLowerCase();
    if (normalizedWhen === 'idle') {
      this.#setupIdleTrigger(container, scope, whenAttr);
    } else if (normalizedWhen === 'visible') {
      this.#setupVisibleTrigger(container, scope, whenAttr);
    } else if (normalizedWhen === 'interaction' || normalizedWhen === 'hover' || normalizedWhen === 'click') {
      this.#setupInteractionTrigger(container, scope, whenAttr);
    } else if (normalizedWhen.startsWith('timer(') || normalizedWhen.endsWith('ms')) {
      this.#setupTimerTrigger(container, whenAttr, scope);
    } else if (normalizedWhen.startsWith('media(')) {
      this.#setupMediaTrigger(container, whenAttr, scope);
    } else {
      this.#setupExpressionTrigger(container, whenAttr, scope, state);
    }
  }

  /**
   * Triggers deferred loading on user interaction (click or mouseenter).
   * @param {Element} container - Target container element.
   * @param {object} scope - Evaluation scope.
   * @param {string} [trigger] - Declared trigger label.
   */
  #setupInteractionTrigger(container, scope, trigger = 'interaction') {
    const handler = () => {
      this.loadDeferredContent(container, scope, trigger);
    };
    const norm = trigger.toLowerCase();
    const events = norm === 'hover' ? ['mouseenter'] : norm === 'click' ? ['click'] : ['click', 'mouseenter'];
    for (const evt of events) container.addEventListener(evt, handler);
    this.registerCleanup(container, () => {
      for (const evt of events) container.removeEventListener(evt, handler);
    });
  }

  /**
   * Triggers deferred loading after a timer delay in ms (e.g. timer(1000) or 1000ms).
   * @param {Element} container - Target container element.
   * @param {string} whenAttr - Raw trigger attribute value.
   * @param {object} scope - Evaluation scope.
   */
  #setupTimerTrigger(container, whenAttr, scope) {
    const match = whenAttr.match(/(\d+)/);
    const delay = match ? parseInt(match[1], 10) : 1000;
    const timer = setTimeout(() => {
      this.loadDeferredContent(container, scope, whenAttr);
    }, delay);
    this.registerCleanup(container, () => clearTimeout(timer));
  }

  /**
   * Triggers deferred loading when a CSS media query matches (one-way load).
   * In environments without window.matchMedia, stays deferred without throwing.
   * @param {Element} container - Target container element.
   * @param {string} whenAttr - Raw trigger attribute value (e.g. media(min-width: 1024px)).
   * @param {object} scope - Evaluation scope.
   */
  #setupMediaTrigger(container, whenAttr, scope) {
    const query = extractMediaQuery(whenAttr);
    if (!query) return;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const mql = window.matchMedia(query);
    if (!mql) return;

    if (mql.matches) {
      this.loadDeferredContent(container, scope, whenAttr);
      return;
    }

    const handler = (event) => {
      if (event.matches) {
        this.loadDeferredContent(container, scope, whenAttr);
      }
    };

    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handler);
      this.registerCleanup(container, () => mql.removeEventListener('change', handler));
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(handler);
      this.registerCleanup(container, () => mql.removeListener(handler));
    }
  }


  /**
   * Triggers deferred loading when a reactive condition expression evaluates to true.
   * @param {Element} container - Target container element.
   * @param {string} whenAttr - Expression string to evaluate.
   * @param {object} scope - Evaluation scope.
   * @param {object} state - Component state.
   */
  #setupExpressionTrigger(container, whenAttr, scope, state) {
    try {
      const evalScope = deriveScope(scope, { state });
      const evalResult = this.evaluator
        ? this.evaluator.evaluateExpression(whenAttr, evalScope, state)
        : Boolean(state && state[whenAttr]);
      if (evalResult) {
        this.loadDeferredContent(container, scope, whenAttr);
      }
    } catch {
      // Evaluation failed, ignore
    }
  }

  /**
   * Triggers deferred loading during browser idle time (requestIdleCallback).
   * @param {Element} container - Target container element.
   * @param {object} scope - Evaluation scope.
   * @param {string} [trigger] - Declared trigger label.
   */
  #setupIdleTrigger(container, scope, trigger = 'idle') {
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const handle = window.requestIdleCallback(() => {
        this.loadDeferredContent(container, scope, trigger);
      });
      this.registerCleanup(container, () => {
        if ('cancelIdleCallback' in window) {
          window.cancelIdleCallback(handle);
        }
      });
    } else {
      const timer = setTimeout(() => {
        this.loadDeferredContent(container, scope, trigger);
      }, 1);
      this.registerCleanup(container, () => clearTimeout(timer));
    }
  }

  /**
   * Triggers deferred loading when element becomes visible in viewport (IntersectionObserver).
   * @param {Element} container - Target container element.
   * @param {object} scope - Evaluation scope.
   * @param {string} [trigger] - Declared trigger label.
   */
  #setupVisibleTrigger(container, scope, trigger = 'visible') {
    if (typeof window !== 'undefined' && 'IntersectionObserver' in window) {
      // The compiler validates these attributes, so they are passed through as written.
      const options = { threshold: 0.1 };
      const rootMargin = container.getAttribute('data-ax-defer-root-margin');
      if (rootMargin) options.rootMargin = rootMargin;
      const threshold = container.getAttribute('data-ax-defer-threshold');
      if (threshold !== null) options.threshold = Number(threshold);
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              this.loadDeferredContent(container, scope, trigger);
            }
          });
        },
        options
      );
      observer.observe(container);
      this.registerCleanup(container, () => observer.disconnect());
    } else {
      // Fallback if IntersectionObserver is not available
      this.loadDeferredContent(container, scope, trigger);
    }
  }

  /**
   * Swaps placeholder with deferred content.
   * @param {Element} container - Target container element.
   * @param {object} scope - Evaluation scope.
   * @param {string|null} [trigger] - The trigger that fired.
   */
  loadDeferredContent(container, scope, trigger = null) {
    // A trigger that fires after teardown must not render into a detached container.
    if (this.#loaded.has(container) || this.#destroyed) return;
    this.#loaded.add(container);

    // Run cleanup if any trigger listener was set
    const cleanups = this.#cleanups.get(container);
    if (cleanups) {
      this.#cleanups.delete(container);
      for (const cleanup of cleanups) cleanup();
    }

    const contentTpl = container.querySelector('template[data-ax-defer-content]');
    if (!contentTpl) return;

    const rawName = container.getAttribute?.('data-ax-defer-name');
    const name = rawName && rawName.trim() ? rawName.trim() : null;
    const resolvedTrigger = trigger || (container.getAttribute?.('data-ax-defer-when') || 'idle').trim();

    const traceToken = tracer.on
      ? tracer.enter(TraceNodeType.DEFER, {
        ...(name ? { name } : {}),
        trigger: resolvedTrigger,
        component: this.componentName,
      })
      : -1;
    try {
      const unescapedContent = unescapeTemplate(contentTpl.innerHTML);
      const renderedHtml = this.renderer.render(unescapedContent, scope);

      // Clear placeholder children (keep templates)
      Array.from(container.childNodes).forEach((child) => {
        if (child.nodeName !== 'TEMPLATE') {
          if (this.eventBinder && child.nodeType === 1) {
            this.eventBinder.unbind(child);
          }
          container.removeChild(child);
        }
      });

      // Mount newly rendered deferred content
      const tempDiv = document.createElement('div');
      tempDiv.innerHTML = renderedHtml;

      const fragment = document.createDocumentFragment();
      while (tempDiv.firstChild) {
        fragment.appendChild(tempDiv.firstChild);
      }

      container.insertBefore(fragment, contentTpl);

      // Bind events if eventBinder is available
      if (this.eventBinder) {
        this.eventBinder.bind(container, this.eventExecutor || scope);
      }

      const loadExpr = container.getAttribute?.('@load')?.trim();
      if (loadExpr) {
        const runLoad = () => {
          if (this.#destroyed) return;
          const detail = name ? { name, trigger: resolvedTrigger } : { trigger: resolvedTrigger };
          const loadEvent =
            typeof CustomEvent === 'function'
              ? new CustomEvent('load', { detail, bubbles: false })
              : { type: 'load', detail, target: container };
          if (this.eventExecutor && typeof this.eventExecutor.execute === 'function') {
            if (!loadEvent.target) {
              try {
                Object.defineProperty(loadEvent, 'target', { value: container });
              } catch {
                // Keep CustomEvent unmodified if target is non-configurable.
              }
            }
            this.eventExecutor.execute(loadExpr, loadEvent);
          } else if (typeof container.dispatchEvent === 'function') {
            container.dispatchEvent(loadEvent);
          }
        };
        if (this.isUpdating?.()) {
          queueMicrotask(runLoad);
        } else {
          runLoad();
        }
      }
    } finally {
      if (traceToken >= 0) tracer.leave(traceToken);
    }
  }

  /**
   * Registers a cleanup function for a container.
   * @param {Element} container
   * @param {Function} cleanupFn
   */
  registerCleanup(container, cleanupFn) {
    if (this.#loaded.has(container) || this.#destroyed) {
      cleanupFn();
      return;
    }
    const cleanups = this.#cleanups.get(container) || [];
    cleanups.push(cleanupFn);
    this.#cleanups.set(container, cleanups);
  }

  /**
   * Runs every armed trigger cleanup (observers, timers, idle callbacks, listeners)
   * and prevents any later trigger from loading content. Called on component teardown.
   */
  destroy() {
    this.#destroyed = true;
    for (const cleanups of this.#cleanups.values()) {
      for (const cleanup of cleanups) cleanup();
    }
    this.#cleanups.clear();
  }
}

/**
 * Restores escaped template expressions from {% %} back to {{ }}.
 * @param {string} html
 * @returns {string}
 */
function unescapeTemplate(html) {
  if (!html) return '';
  return unescapeTemplateMarkers(html);
}

/**
 * Checks whether a single trimmed trigger token is a subscription trigger.
 * @param {string} part - Single trigger token.
 * @returns {boolean} True when the token is a known subscription trigger.
 */
function isSubscriptionTrigger(part) {
  if (/^(?:idle|visible|hover|click|interaction|timer\(\s*\d+\s*\)|\d+\s*ms)$/i.test(part)) {
    return true;
  }
  return extractMediaQuery(part) !== null;
}

/**
 * Extracts and normalizes the CSS media query from a `media(...)` trigger.
 * Bare media features (e.g. `min-width: 1024px`) are wrapped in parentheses
 * so `window.matchMedia` accepts them.
 * @param {string} whenAttr - Raw trigger attribute value.
 * @returns {string|null} Normalized media query string, or null if invalid/empty.
 */
function extractMediaQuery(whenAttr) {
  const trimmed = String(whenAttr || '').trim();
  if (!/^media\(/i.test(trimmed) || !trimmed.endsWith(')')) return null;
  const inner = trimmed.slice(6, -1).trim();
  if (!inner) return null;
  return !inner.includes('(') && /[:<>=]/.test(inner) ? `(${inner})` : inner;
}