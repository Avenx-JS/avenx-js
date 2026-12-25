import { findScope } from '../renderer/bindingScope.js';
import { compiledWriteBack, emptyRadioTarget, rememberResetDefault } from '../renderer/controlValue.js';
import { validateEventTarget } from '../runtime/component/formValidation.js';
import { attachOutsideListener, matchesKeyAndSystemModifiers, withActiveEvent } from './modifiers.js';

/**
 * Checks if a given DOM element belongs to the component defined by root.
 * Deals with nested component boundaries and transcluded slots.
 * @param {Element} element
 * @param {Element} root
 * @returns {boolean}
 */
function belongsToComponent(element, root) {
  if (element === root) {
    return !(root.hasAttribute && (root.hasAttribute('data-avenx-comp') || root.hasAttribute('data-avenx-comp-dynamic')));
  }
  let current = element;
  let isTranscluded = false;
  while (current && current !== root) {
    if (current.nodeType === 1) {
      if (current.nodeName === 'SLOT' && current.hasAttribute && current.hasAttribute('data-avenx-transcluded')) {
        isTranscluded = true;
      } else if (
        current.hasAttribute &&
        (current.hasAttribute('data-avenx-comp') || current.hasAttribute('data-avenx-comp-dynamic'))
      ) {
        if (isTranscluded) {
          isTranscluded = false;
        } else if (current !== element) {
          return false;
        }
      }
    }
    current = current.parentNode;
  }
  return !isTranscluded;
}

/**
 * Responsible for binding event listeners to DOM elements based on attributes.
 * Uses event delegation on the root element.
 */
export class EventBinder {
  /**
   * Stores bound events and handlers.
   * @type {WeakMap<Element, Map<string, {handler: Function, options: object}>>}
   * @private
   */
  #boundEvents = new WeakMap();

  /**
   * Builds addEventListener options from `{ passive, capture }` flags.
   * @param {{passive: (boolean|undefined), capture: (boolean|undefined)}} flags
   * @returns {object}
   * @private
   */
  #toListenerOptions(flags) {
    const o = {};
    if (flags?.passive) o.passive = true;
    if (flags?.capture) o.capture = true;
    return o;
  }

  /**
   * Removes stored listener entries (single or array) from a DOM target.
   * @param {EventTarget} target
   * @param {Map<string, object|Function|Array<object|Function>>|undefined} entriesByEvent
   * @private
   */
  #removeStoredListeners(target, entriesByEvent) {
    if (!entriesByEvent || typeof target.removeEventListener !== 'function') return;
    entriesByEvent.forEach((list, name) => {
      for (const e of Array.isArray(list) ? list : [list]) {
        target.removeEventListener(name, typeof e === 'function' ? e : e.handler, e.options);
      }
    });
  }

  /**
   * Collects element nodes under `root`, stopping at transcluded slots.
   * @param {Element|DocumentFragment} root
   * @returns {Element[]}
   * @private
   */
  #collectElements(root) {
    const out = [];
    const walk = (n) => {
      if (n.nodeType !== 1 && n.nodeType !== 11) return;
      if (n.nodeType === 1) out.push(n);
      if (n.nodeName === 'SLOT' && n.hasAttribute?.('data-avenx-transcluded')) return;
      const kids = n.childNodes || n.children;
      if (kids) for (let i = 0; i < kids.length; i++) walk(kids[i]);
    };
    walk(root);
    return out;
  }

  /**
   * Registers ordered listener buckets on `target` and tracks them for cleanup.
   * @param {Element} target
   * @param {Map} store
   * @param {Map} existing
   * @param {string} name
   * @param {Map} buckets
   * @param {function({passive: boolean, capture: boolean}): Function} makeHandler
   * @private
   */
  #attachBuckets(target, store, existing, name, buckets, makeHandler) {
    const entries = Array.from(buckets.values())
      .sort((a, b) => Number(a.capture) - Number(b.capture) || Number(a.passive) - Number(b.passive))
      .map((flags) => {
        const handler = makeHandler(flags);
        const options = this.#toListenerOptions(flags);
        if (typeof target.addEventListener === 'function') target.addEventListener(name, handler, options);
        return { handler, options };
      });
    const stored = entries.length === 1 ? entries[0] : entries;
    store.set(name, stored);
    existing.set(name, stored);
    this.#boundEvents.set(target, existing);
  }

  /**
   * Collects elements along the DOM path from `target` up to `root` (inclusive).
   * @param {Element} target
   * @param {Element} root
   * @returns {Element[]}
   * @private
   */
  #collectPath(target, root) {
    const path = [];
    let current = target || root;
    while (current) {
      path.push(current);
      if (current === root) break;
      current = current.parentNode;
    }
    return path;
  }

  /**
   * Dispatches delegated handlers along `path` for one `(eventName, passive)` bucket.
   * Capture handlers walk root-downward before bubble handlers walk target-upward.
   * @param {Element} root
   * @param {object} dispatcher
   * @param {string} eventName
   * @param {Event} event
   * @param {{passive: boolean, capture: boolean}} options
   * @private
   */
  #dispatchDelegatedBucket(root, dispatcher, eventName, event, options) {
    const { passive } = options;
    const path = this.#collectPath(event && event.target, root);

    const runPass = (capturePhase) => {
      const start = capturePhase ? path.length - 1 : 0;
      const end = capturePhase ? -1 : path.length;
      const step = capturePhase ? -1 : 1;

      for (let i = start; i !== end; i += step) {
        if (event && event.cancelBubble) break;
        const current = path[i];
        if (!belongsToComponent(current, root)) continue;

        if (!capturePhase && !passive && dispatcher && typeof dispatcher.validate === 'function') {
          validateEventTarget(current, root, dispatcher.validate, eventName, event);
        }

        const handlers = this.#getEventHandlers(current);
        for (const h of handlers) {
          const parts = h.fullName.split('.');
          if (parts[0] !== eventName) continue;
          const modifiers = parts.slice(1);
          if (modifiers.includes('outside')) continue;
          if (modifiers.includes('capture') !== capturePhase || modifiers.includes('passive') !== passive) {
            continue;
          }
          if (h.value) {
            this.#executeWithModifiers(dispatcher, h.value, event, modifiers, current, h.attrName);
          }
        }
      }
    };

    runPass(true);
    runPass(false);
    if (eventName === 'reset' && !passive && event.target?.elements) {
      this.#writeBackReset(root, dispatcher, event);
    }
  }

  /**
   * A reset precedes the native value changes and emits no input/change.
   * Wait a task (a microtask can still precede the default action), then run
   * only the binding's assignment. Dispatching a synthetic input or change
   * would also run unrelated application handlers.
   * @param {Element} root
   * @param {object} dispatcher
   * @param {Event} event
   */
  #writeBackReset(root, dispatcher, event) {
    const form = event.target;
    setTimeout(() => {
      if (event.defaultPrevented || !this.#boundEvents.has(root) || !root.contains(form)) return;
      for (const control of form.elements) {
        const name = control.getAttribute('data-avenx-bound');
        if (!name || !belongsToComponent(control, root)) continue;
        const target = control.type === 'radio' && !control.checked ? emptyRadioTarget.get(control) : control;
        if (!target) continue;
        const reset = { type: 'reset', target };
        const run = compiledWriteBack.get(control);
        if (run) run(reset);
        else {
          const handler = this.#getEventHandlers(control).find((h) => h.fullName === name);
          if (handler) dispatcher.execute(handler.value, reset, findScope(control));
        }
        if (control.hasAttribute('data-ax-validate')) dispatcher.validate?.(control);
      }
    }, 0);
  }

  /**
   * Stores elements and executed modifier keys for once handlers.
   * @type {WeakMap<Element, Set<string>>}
   * @private
   */
  #onceExecuted = new WeakMap();

  /**
   * Reads all event handlers (including delegation metadata) from an element.
   * Supports both data-ax-event and traditional @event attributes.
   * @param {Element} el
   * @returns {Array<{fullName: string, value: string, attrName: string}>}
   * @private
   */
  #getEventHandlers(el) {
    const handlers = [];
    if (!el) return handlers;
    if (el.hasAttribute?.('data-ax-event')) {
      try {
        for (const [k, v] of Object.entries(JSON.parse(el.getAttribute('data-ax-event')))) {
          handlers.push({ fullName: k, value: v, attrName: `data-ax-event:${k}` });
        }
      } catch {
        // Ignored
      }
    }
    if (el.attributes) {
      for (const a of Array.from(el.attributes)) {
        if (a.name.startsWith('@')) handlers.push({ fullName: a.name.slice(1), value: a.value, attrName: a.name });
      }
    }
    return handlers;
  }

  /**
   * Binds event listeners to all elements under the root that have attributes starting with '@'.
   * Uses event delegation on Element roots, falls back to direct binding on DocumentFragments.
   * @param {Element|DocumentFragment} root - The root element to bind events on.
   * @param {object} dispatcher - The object responsible for executing the event handler.
   * @param {function(string, Event): void} dispatcher.execute - Method to execute the event.
   */
  bind(root, dispatcher) {
    if (!root) return;
    this.#unbindOutside(root);
    const offs = [];
    if (root.nodeType === 11) {
      this.#bindDirect(root, dispatcher, offs);
    } else {
      this.#bindDelegated(root, dispatcher, offs);
    }
    if (offs.length) root.__axOutside = offs;
  }

  /**
   * Removes all event listeners for the given root.
   * @param {Element|DocumentFragment} root
   */
  unbind(root) {
    if (!root) return;
    if (root.nodeType === 11) {
      this.#unbindDirect(root);
    } else {
      this.#unbindDelegated(root);
      this.#unbindDirect(root);
    }
    this.#unbindOutside(root);
  }

  /**
   * @param {Element} root
   * @param {object} dispatcher
   * @param {Array<function(): void>} offs
   */
  #bindDelegated(root, dispatcher, offs) {
    const COMMON_EVENTS = ['click', 'input', 'change', 'keydown'];
    /** @type {Map<string, Map<string, {passive: boolean, capture: boolean}>>} */
    const eventBuckets = new Map();

    const addBucket = (eventName, passive, capture) => {
      if (!eventBuckets.has(eventName)) {
        eventBuckets.set(eventName, new Map());
      }
      const key = passive ? 'passive' : 'active';
      const buckets = eventBuckets.get(eventName);
      const existingBucket = buckets.get(key);
      if (existingBucket) {
        existingBucket.capture = existingBucket.capture || capture;
      } else {
        buckets.set(key, { passive, capture });
      }
    };

    COMMON_EVENTS.forEach((name) => addBucket(name, false, false));

    const traverse = (node) => {
      if (node.nodeType !== 1) return;

      const handlers = this.#getEventHandlers(node);
      if (node.form && node.hasAttribute?.('data-avenx-bound')) {
        rememberResetDefault(node);
        addBucket('reset', false, false);
      }
      handlers.forEach((h) => {
        const parts = h.fullName.split('.');
        const baseEventName = parts[0];
        const modifiers = parts.slice(1);
        if (modifiers.includes('outside')) {
          this.#addOutside(node, h, baseEventName, modifiers, dispatcher, offs);
          return;
        }
        addBucket(baseEventName, modifiers.includes('passive'), modifiers.includes('capture'));
      });

      if (node.nodeName === 'SLOT' && node.hasAttribute && node.hasAttribute('data-avenx-transcluded')) {
        return;
      }
      if (
        node !== root &&
        node.hasAttribute &&
        (node.hasAttribute('data-avenx-comp') || node.hasAttribute('data-avenx-comp-dynamic'))
      ) {
        return;
      }

      const children = node.childNodes || node.children;
      if (children) {
        for (let i = 0; i < children.length; i++) {
          traverse(children[i]);
        }
      }
    };
    traverse(root);

    if (!root.__avenxDelegatedListeners) {
      root.__avenxDelegatedListeners = new Map();
    }
    const delegatedMap = root.__avenxDelegatedListeners;
    const existing = this.#boundEvents.get(root) || new Map();

    eventBuckets.forEach((bucketsMap, eventName) => {
      if (delegatedMap.has(eventName)) {
        this.#removeStoredListeners(root, new Map([[eventName, delegatedMap.get(eventName)]]));
        delegatedMap.delete(eventName);
        existing.delete(eventName);
      }
      this.#attachBuckets(root, delegatedMap, existing, eventName, bucketsMap, (flags) => (event) =>
        this.#dispatchDelegatedBucket(root, dispatcher, eventName, event, flags),
      );
    });
  }

  /**
   * @param {Element} root
   */
  #unbindDelegated(root) {
    if (root.__avenxDelegatedListeners) {
      this.#removeStoredListeners(root, root.__avenxDelegatedListeners);
      delete root.__avenxDelegatedListeners;
    }
    const existing = this.#boundEvents.get(root);
    if (existing) {
      this.#removeStoredListeners(root, existing);
      this.#boundEvents.delete(root);
    }
  }

  /**
   * @param {Element|DocumentFragment} root
   * @param {object} dispatcher
   * @param {Array<function(): void>} offs
   */
  #bindDirect(root, dispatcher, offs) {
    this.#collectElements(root).forEach((el) => {
      if (!el.__avenxDirectListeners) el.__avenxDirectListeners = new Map();
      const directMap = el.__avenxDirectListeners;
      const existing = this.#boundEvents.get(el) || new Map();
      const handlers = this.#getEventHandlers(el);

      this.#removeStoredListeners(el, directMap);
      directMap.clear();
      existing.clear();

      /** @type {Map<string, Map<string, {passive: boolean, capture: boolean}>>} */
      const eventBuckets = new Map();
      handlers.forEach((h) => {
        const [baseEventName, ...modifiers] = h.fullName.split('.');
        if (modifiers.includes('outside')) {
          this.#addOutside(el, h, baseEventName, modifiers, dispatcher, offs);
          return;
        }
        if (!eventBuckets.has(baseEventName)) eventBuckets.set(baseEventName, new Map());
        const passive = modifiers.includes('passive');
        const capture = modifiers.includes('capture');
        const key = `${passive ? 1 : 0}:${capture ? 1 : 0}`;
        if (!eventBuckets.get(baseEventName).has(key)) eventBuckets.get(baseEventName).set(key, { passive, capture });
      });

      eventBuckets.forEach((bucketsMap, baseEventName) => {
        this.#attachBuckets(el, directMap, existing, baseEventName, bucketsMap, ({ passive, capture }) => (event) => {
          this.#getEventHandlers(el).forEach((ch) => {
            const [name, ...mods] = ch.fullName.split('.');
            if (name !== baseEventName || mods.includes('capture') !== capture || mods.includes('passive') !== passive) return;
            if (ch.value) this.#executeWithModifiers(dispatcher, ch.value, event, mods, el, ch.attrName);
          });
        });
      });
    });
  }

  /**
   * Executes the handler expression if modifiers permit, and applies modifier effects.
   * @param {object} dispatcher
   * @param {string} handlerExpression
   * @param {Event} event
   * @param {string[]} modifiers
   * @param {Element} el
   * @param {string} attrName
   * @private
   */
  #executeWithModifiers(dispatcher, handlerExpression, event, modifiers, el, attrName) {
    if (modifiers.includes('self') && event?.target && event.target !== el) return;
    if (!matchesKeyAndSystemModifiers(modifiers, event)) return;
    if (modifiers.includes('once')) {
      let executedSet = this.#onceExecuted.get(el);
      if (!executedSet) this.#onceExecuted.set(el, (executedSet = new Set()));
      if (executedSet.has(attrName)) return;
      executedSet.add(attrName);
    }
    if (modifiers.includes('prevent') && !modifiers.includes('passive')) event?.preventDefault?.();
    if (modifiers.includes('stop')) event?.stopPropagation?.();
    withActiveEvent(event, () => dispatcher.execute(handlerExpression, event, findScope(el)));
  }

  /**
   * Attaches one `.outside` listener for a handler discovered during binding.
   * @param {Element} el
   * @param {{value: string, attrName: string}} h
   * @param {string} ev
   * @param {string[]} mods
   * @param {object} dispatcher
   * @param {Array<function(): void>} offs
   * @private
   */
  #addOutside(el, h, ev, mods, dispatcher, offs) {
    if (!h.value || (mods.includes('once') && this.#onceExecuted.get(el)?.has(h.attrName))) return;
    const off = attachOutsideListener(el, ev, mods, (e, stop) => {
      this.#executeWithModifiers(dispatcher, h.value, e, mods, el, h.attrName);
      if (mods.includes('once') && this.#onceExecuted.get(el)?.has(h.attrName)) stop();
    });
    if (off) offs.push(off);
  }

  /**
   * Detaches document-level `.outside` listeners for `root`.
   * @param {Element|DocumentFragment} root
   * @private
   */
  #unbindOutside(root) {
    if (!root.__axOutside) return;
    for (const off of root.__axOutside) off();
    delete root.__axOutside;
  }

  /**
   * @param {Element|DocumentFragment} root
   */
  #unbindDirect(root) {
    this.#collectElements(root).forEach((el) => {
      if (el.__avenxDirectListeners) {
        this.#removeStoredListeners(el, el.__avenxDirectListeners);
        delete el.__avenxDirectListeners;
      }
      const existing = this.#boundEvents.get(el);
      if (existing) {
        this.#removeStoredListeners(el, existing);
        this.#boundEvents.delete(el);
      }
    });
  }

  /**
   * Resets internal WeakMaps to release any remaining element-handler references.
   */
  teardown() {
    this.#boundEvents = new WeakMap();
    this.#onceExecuted = new WeakMap();
  }
}
