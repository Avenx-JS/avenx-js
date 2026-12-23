/**
 * @file defer.js
 * @description Deferred block manager for `<@defer>` and `<@placeholder>`.
 * @module lib/core/renderer/program/blocks/defer
 */

import { RangeBinding } from './range.js';
import { tracer } from '../../../trace/tracer.js';
import { TraceNodeType } from '../../../trace/schema.js';

/**
 * Renders a block once its trigger fires.
 *
 * `<@defer>` had two pinned defects, and both were consequences of it living in
 * markup. The deferred content was a `<div data-ax-defer>` the runtime searched
 * for on every update: a component inside it rendered a placeholder that
 * nothing ever mounted, because the mounting pass ran before the content
 * existed and was never told it appeared; and any unrelated state change
 * re-rendered the enclosing template, which replaced the container and threw
 * away the trigger that had been attached to it.
 *
 * A block has neither problem by construction. It is owned by its binding
 * rather than by a diff, so an unrelated update cannot touch it, and mounting
 * is announced through the same hook every other block uses.
 */
export class DeferBinding extends RangeBinding {
  /**
   * @param {Text} anchor - The op's anchor.
   * @param {function(object, (object|null), (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object[]} blocks - The program's block table.
   * @param {object|null} locals - The enclosing block's local bindings.
   * @param {function(): void|null} [onBlockMounted] - Announces a mounted block.
   * @param {object|null} [host] - The enclosing instance's host callbacks.
   */
  constructor(anchor, createInstance, blocks, locals, onBlockMounted, host = null) {
    super(anchor, createInstance, blocks, locals, onBlockMounted);
    /** @type {object|null} */
    this.host = host;
    /** @type {BlockRange|null} */
    this.range = null;
    /** @type {BlockRange|null} */
    this.placeholderRange = null;
    /** @type {Element|null} */
    this.marker = null;
    /** @type {boolean} */
    this.armed = false;
    /** @type {boolean} */
    this.revealed = false;
    /** @type {boolean} */
    this.disposed = false;
    /** @type {Array<function(): void>} */
    this.teardowns = [];
  }

  /**
   * Arms the trigger, or renders immediately when an expression trigger is true.
   * @param {object} op - The `defer` op.
   * @param {function(number, (object|null)): any} evaluate - Evaluates an expression index.
   * @param {boolean} [refreshChildren] - Whether to refresh the active block or placeholder.
   */
  update(op, evaluate, refreshChildren = false) {
    // An expression trigger is the one kind that is reactive: it is evaluated
    // here, inside the op's own effect, so it re-runs when what it reads
    // changes. Every other trigger is a one-time subscription to something
    // outside the reactive graph and is armed exactly once.
    if (this.disposed) return;
    if (this.revealed) {
      if (refreshChildren && this.range) {
        this.range.instance.refresh();
      }
      return;
    }
    const hadPlaceholder = Boolean(this.placeholderRange);
    this.#showPlaceholder(op);
    if (hadPlaceholder && refreshChildren && this.placeholderRange) {
      this.placeholderRange.instance.refresh();
    }

    if (op.x !== undefined) {
      if (!this.range && evaluate(op.x, this.locals)) {
        const trigger = op.s || this.host?.describeExpression?.(op.x) || 'expression';
        this.#reveal(op, trigger);
      }
      return;
    }

    if (this.armed) return;
    this.armed = true;
    const triggers = Array.isArray(op.when) ? op.when : [op.when || 'idle'];
    for (const trigger of triggers) {
      if (this.revealed || this.disposed) break;
      this.#arm(op, trigger);
    }
  }

  /**
   * Subscribes to the declared trigger.
   * @param {object} op - The `defer` op.
   * @param {string} trigger - One subscription in the trigger list.
   * @private
   */
  #arm(op, trigger) {
    const label = String(trigger).trim();
    const when = label.toLowerCase();
    const reveal = () => this.#reveal(op, label);

    // `timer(1500)` and `1500ms` are both documented spellings of the same
    // trigger, and both read their delay from the first number in the value.
    if (when.startsWith('timer(') || when.endsWith('ms')) {
      const digits = when.match(/(\d+)/);
      const handle = setTimeout(reveal, digits ? Number(digits[1]) : 1000);
      this.#registerTeardown(() => clearTimeout(handle));
      return;
    }

    if (when === 'visible') {
      this.#armVisible(reveal);
      return;
    }

    if (when === 'interaction' || when === 'hover' || when === 'click') {
      this.#armInteraction(when, reveal);
      return;
    }

    if (when.startsWith('media(')) {
      this.#armMedia(trigger, reveal);
      return;
    }

    // `idle`, and anything unrecognised. Falling back to idle rather than
    // refusing keeps a typo from leaving content that never appears at all.
    // Read off globalThis rather than named directly: requestIdleCallback is
    // absent in Node, in happy-dom and in Safari before 17, and a bare
    // reference to a missing global is a ReferenceError rather than undefined.
    const idle = globalThis.requestIdleCallback;
    if (typeof idle === 'function') {
      const handle = idle(reveal);
      this.#registerTeardown(() => {
        const cancel = globalThis.cancelIdleCallback;
        if (typeof cancel === 'function') cancel(handle);
      });
      return;
    }
    const handle = setTimeout(reveal, 0);
    this.#registerTeardown(() => clearTimeout(handle));
  }

  /**
   * Reveals when the anchor's position scrolls into view.
   * @param {function(): void} reveal - Renders the block.
   * @private
   */
  #armVisible(reveal) {
    if (typeof IntersectionObserver !== 'function') {
      // Without an observer the honest choice is to show the content rather
      // than hide it behind a capability the host does not have.
      reveal();
      return;
    }
    const target = this.#observableTarget();
    if (!target) {
      reveal();
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        reveal();
      }
    });
    observer.observe(target);
    this.#registerTeardown(() => observer.disconnect());
  }

  /**
   * The element whose position stands for the deferred content's position.
   *
   * Uses the placeholder's first element when one exists. Otherwise creates an
   * empty marker element at the anchor's position so `visible` observes the
   * block's own position in the document and `interaction`/`hover`/`click`
   * never widen to the enclosing parent element.
   * @returns {Element|null} The placeholder's first element, or the block's marker element.
   * @private
   */
  #observableTarget() {
    if (this.placeholderRange) {
      const element = this.placeholderRange.nodes.find((node) => node.nodeType === 1);
      if (element) return element;
    }
    if (this.marker) return this.marker;
    const parent = this.parent;
    if (!parent || !this.anchor) return null;
    const doc = this.anchor.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!doc || typeof doc.createElement !== 'function') return null;
    const marker = doc.createElement('span');
    parent.insertBefore(marker, this.anchor.nextSibling);
    this.marker = marker;
    return marker;
  }

  /**
   * Reveals on the first pointer interaction with the deferred block's target.
   * @param {string} when - The trigger name.
   * @param {function(): void} reveal - Renders the block.
   * @private
   */
  #armInteraction(when, reveal) {
    const target = this.#observableTarget();
    if (!target || typeof target.addEventListener !== 'function') {
      reveal();
      return;
    }
    const events = when === 'hover' ? ['mouseenter'] : when === 'click' ? ['click'] : ['click', 'mouseenter'];
    const listener = () => {
      reveal();
    };
    for (const name of events) target.addEventListener(name, listener);
    this.#registerTeardown(() => {
      for (const name of events) target.removeEventListener(name, listener);
    });
  }

  /**
   * Reveals once a CSS media query matches (one-way load).
   * In environments without window.matchMedia, stays deferred without throwing.
   * @param {string} trigger - Raw `media(...)` trigger string.
   * @param {function(): void} reveal - Renders the block.
   * @private
   */
  #armMedia(trigger, reveal) {
    const query = extractMediaQuery(trigger);
    if (!query) return;
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const mql = window.matchMedia(query);
    if (!mql) return;

    if (mql.matches) {
      reveal();
      return;
    }

    const listener = (event) => {
      if (event.matches) {
        reveal();
      }
    };

    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', listener);
      this.#registerTeardown(() => mql.removeEventListener('change', listener));
    } else if (typeof mql.addListener === 'function') {
      mql.addListener(listener);
      this.#registerTeardown(() => mql.removeListener(listener));
    }
  }

  /**
   * Renders the deferred block, once.
   * @param {object} op - The `defer` op.
   * @param {string} [trigger] - The trigger that fired.
   * @private
   */
  #reveal(op, trigger = 'idle') {
    if (this.revealed || this.disposed) return;
    const parent = this.parent;
    if (!parent) return;
    this.revealed = true;
    this.#releaseTriggers();

    const componentName = this.host?.component?.constructor?.name;
    const traceToken = tracer.on
      ? tracer.enter(TraceNodeType.DEFER, {
        ...(op.n ? { name: op.n } : {}),
        trigger,
        ...(componentName ? { component: componentName } : {}),
      })
      : -1;
    try {
      // The placeholder goes first, so the deferred content lands at the anchor
      // rather than after whatever the placeholder left behind.
      if (this.placeholderRange) {
        this.placeholderRange.dispose();
        this.placeholderRange = null;
      }

      this.range = this.createRange(op.b);
      if (this.range) {
        this.mountRange(this.range, parent, this.anchor);
      }

      if (op.l !== undefined && this.host && typeof this.host.runStatement === 'function') {
        const runLoad = () => {
          if (this.disposed) return;
          const detail = op.n ? { name: op.n, trigger } : { trigger };
          const loadEvent =
            typeof CustomEvent === 'function'
              ? new CustomEvent('load', { detail, bubbles: false })
              : { type: 'load', detail, target: null };
          this.host.runStatement(op.l, loadEvent, this.locals);
        };
        // Defer when revealing during initial fragment assembly or an active
        // render/update pass so the subtree is in the document and state writes
        // inside `@load` do not trip AVX_R11.
        if (parent.nodeType === 11 || this.host.isUpdating?.()) {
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
   * Renders the `<@placeholder>` block, if the directive declared one.
   * @param {object} op - The `defer` op.
   * @private
   */
  #showPlaceholder(op) {
    if (this.range || this.placeholderRange || op.ph === undefined) return;
    const parent = this.parent;
    if (!parent) return;
    this.placeholderRange = this.createRange(op.ph);
    if (this.placeholderRange) {
      this.mountRange(this.placeholderRange, parent, this.anchor);
    }
  }

  /**
   * Records cleanup, including a subscription that fired while it was arming.
   * @param {Function} teardown - Releases one subscription.
   * @private
   */
  #registerTeardown(teardown) {
    if (this.revealed || this.disposed) teardown();
    else this.teardowns.push(teardown);
  }

  /**
   * Releases every subscription as soon as any trigger wins.
   * @private
   */
  #releaseTriggers() {
    const teardowns = this.teardowns;
    this.teardowns = [];
    for (const teardown of teardowns) teardown();
    if (this.marker) {
      if (this.marker.parentNode) {
        this.marker.parentNode.removeChild(this.marker);
      }
      this.marker = null;
    }
  }

  /**
   * Releases the trigger and the rendered block.
   */
  dispose() {
    this.disposed = true;
    this.#releaseTriggers();
    if (this.placeholderRange) {
      this.placeholderRange.dispose();
      this.placeholderRange = null;
    }
    if (this.range) {
      this.range.dispose();
      this.range = null;
    }
  }
}
/**
 * Extracts and normalizes the CSS media query from a `media(...)` trigger.
 * Bare media features (e.g. `min-width: 1024px`) are wrapped in parentheses
 * so `window.matchMedia` accepts them.
 * @param {string} trigger - Raw trigger string.
 * @returns {string|null} Normalized media query string, or null if invalid/empty.
 */
function extractMediaQuery(trigger) {
  const trimmed = String(trigger || '').trim();
  if (!/^media\(/i.test(trimmed) || !trimmed.endsWith(')')) return null;
  const inner = trimmed.slice(6, -1).trim();
  if (!inner) return null;
  return !inner.includes('(') && /[:<>=]/.test(inner) ? `(${inner})` : inner;
}