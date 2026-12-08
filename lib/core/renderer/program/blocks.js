/**
 * @file blocks.js
 * @description The runtime half of control flow: conditionals, lists and slots.
 *
 * ## What these replace
 *
 * Control flow used to live in the runtime as a search. `ListManager` ran
 * `root.querySelectorAll('template[data-ax-for]')` on every update, read the
 * list expression out of an attribute, unescaped the body markup, rendered it
 * to a string per item and diffed the result into the document. The runtime was
 * doing the compiler's job, once per update, with a string as the only record
 * of what the author had written.
 *
 * A compiled block arrives already understood. `{ k: 'for', x: 4, as: 'row',
 * key: 7, b: 2 }` says: evaluate expression 4, bind each element to `row`,
 * identify rows by expression 7, and render block 2 for each. Block 2 is a
 * skeleton parsed once for the life of the page and cloned per row, with its
 * own ops writing to its own nodes.
 *
 * ## Anchors, and why each binding owns a range
 *
 * Every construct here occupies a *range* of sibling nodes rather than one
 * node, and the range is empty for a false condition or an empty list. So the
 * compiler reserves a text anchor at the position, and the binding inserts
 * after it and remembers exactly what it inserted.
 *
 * Remembering matters: clearing by emptying the parent would take the siblings
 * that belong to other bindings, which is the bug that makes two adjacent
 * `<@if>` blocks erase each other.
 *
 * ## Reconciliation
 *
 * The list binding is keyed. Entries are matched by key, reused in place, moved
 * with the cursor as the new order is walked, and torn down when their key
 * disappears. An unkeyed list falls back to the item's position, which is the
 * documented behaviour and is why keys matter for a list that reorders.
 *
 * ## Why the instance factory is injected
 *
 * A block is rendered by a `TemplateInstance`, and a `TemplateInstance` creates
 * these bindings for its range ops. Importing the class here would make that
 * mutual, and the bundler refuses a cycle rather than relying on which half
 * happens to initialise first. The owner passes a factory instead, so the
 * dependency runs one way.
 * @module lib/core/renderer/program/blocks
 */

import { logger } from '../../runtime/AvenxLogger.js';
import { AvenxErrorCodes, formatMessage } from '../../runtime/AvenxError.js';
import { enter, leave } from '../transitions.js';
import { registerDeadlockBinding, unregisterDeadlockBinding } from '../deadlockManager.js';

/**
 * Merges a parent block's local bindings with a child's.
 *
 * A loop inside a loop reads both bindings, so locals chain rather than
 * replace. The merge is a copy because a reused entry's values are written in
 * place, and sharing one object between entries would make every row show the
 * last row's values.
 * @param {object|null} parent - The enclosing block's locals.
 * @param {object|null} own - This block's own bindings.
 * @returns {object|null} The merged locals.
 */
function mergeLocals(parent, own) {
  if (!own) return parent;
  if (!parent) return own;
  return { ...parent, ...own };
}

/**
 * Collects the top-level nodes of a fragment before it is inserted.
 *
 * Read before insertion because a fragment is emptied by `insertBefore`, and
 * the binding needs the list to remove exactly these nodes later.
 * @param {DocumentFragment} fragment - The fragment about to be inserted.
 * @returns {Node[]} Its top-level nodes, in order.
 */
function fragmentNodes(fragment) {
  const nodes = [];
  for (let child = fragment.firstChild; child; child = child.nextSibling) {
    nodes.push(child);
  }
  return nodes;
}

/**
 * One rendered block: its instance and the nodes it put in the document.
 */
class BlockRange {
  /**
   * @param {object} block - The block program.
   * @param {function(object, (object|null), (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object|null} locals - Local bindings for this block's expressions.
   * @param {object|null} [hostOverride] - Optional host override for boundary interception.
   */
  constructor(block, createInstance, locals, hostOverride = null) {
    /** @type {object} */
    this.instance = createInstance(block, locals, hostOverride);
    /** @type {Node[]} */
    this.nodes = [];
    /** @type {object|null} */
    this.locals = locals;
  }

  /**
   * Whether the block could be prepared in this host environment.
   * @returns {boolean} True when it can be mounted.
   */
  get usable() {
    return this.instance.usable;
  }

  /**
   * Builds this block's detached DOM fragment and runs its initial bindings.
   * @returns {DocumentFragment|null} The fragment, or null if unusable or disposed mid-create.
   */
  prepare() {
    const fragment = this.instance.create();
    if (!fragment || this.instance.disposed) return null;
    return fragment;
  }

  /**
   * Inserts a prepared fragment after `after` and starts enter transitions.
   * @param {Node} parent - The parent node.
   * @param {Node} after - The node to insert after.
   * @param {DocumentFragment} fragment - The prepared fragment.
   * @returns {Node} The last node inserted, for chaining.
   */
  insert(parent, after, fragment) {
    this.nodes = fragmentNodes(fragment);
    parent.insertBefore(fragment, after.nextSibling);
    for (const node of this.nodes) {
      if (node.nodeType === 1 && node._transitionName && !node.axShowInitialized) {
        enter(node, node._transitionName);
      }
    }
    return this.nodes.length > 0 ? this.nodes[this.nodes.length - 1] : after;
  }

  /**
   * Creates the block's DOM and inserts it after `after`.
   * @param {Node} parent - The parent node.
   * @param {Node} after - The node to insert after.
   * @returns {Node} The last node inserted, for chaining.
   */
  mount(parent, after) {
    const fragment = this.prepare();
    if (!fragment) return after;
    return this.insert(parent, after, fragment);
  }

  /**
   * Moves this block's nodes so they follow `after`, preserving their order.
   * @param {Node} parent - The parent node.
   * @param {Node} after - The node to follow.
   * @returns {Node} The last node of this range.
   */
  moveAfter(parent, after) {
    let cursor = after;
    for (const node of this.nodes) {
      if (node.previousSibling !== cursor) {
        parent.insertBefore(node, cursor.nextSibling);
      }
      cursor = node;
    }
    return cursor;
  }

  /**
   * Removes this block's nodes and releases its effects.
   */
  dispose() {
    for (const node of this.nodes) {
      if (node.parentNode) {
        if (node.nodeType === 1 && node._transitionName && (!node.style || node.style.display !== 'none')) {
          leave(node, node._transitionName, () => {
            if (node.parentNode) node.parentNode.removeChild(node);
          });
        } else {
          node.parentNode.removeChild(node);
        }
      }
    }
    this.nodes = [];
    this.instance.dispose();
  }
}

/**
 * The state one range op keeps between evaluations.
 *
 * Held on the binding rather than in a map keyed by op, so it is released with
 * the instance and cannot outlive the DOM it refers to.
 */
export class RangeBinding {
  /**
   * @param {Text} anchor - The text node the compiler reserved for this op.
   * @param {function(object, (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object[]} blocks - The program's block table.
   * @param {object|null} locals - The enclosing block's local bindings.
   * @param {function(): void|null} [onBlockMounted] - Announces a mounted block.
   */
  constructor(anchor, createInstance, blocks, locals, onBlockMounted = null) {
    this.anchor = anchor;
    this.createInstance = createInstance;
    this.blocks = blocks;
    this.locals = locals;
    /**
     * Called after a block's nodes enter the document.
     *
     * A block can contain a child-component mount point, and the pass that
     * instantiates those scans the subtree -- so it has to be told that the
     * subtree grew. Without this a component inside `<@for>`, `<@if>` or
     * `<@defer>` renders its placeholder and never mounts, which is exactly
     * the defect the E2E suite pinned for `<@defer>`.
     * @type {function(): void|null}
     */
    this.onBlockMounted = onBlockMounted;
  }

  /**
   * Mounts a range and announces it.
   * @param {BlockRange} range - The range to mount.
   * @param {Node} parent - The parent node.
   * @param {Node} after - The node to insert after.
   * @returns {Node} The last node inserted.
   */
  mountRange(range, parent, after) {
    const last = range.mount(parent, after);
    if (this.onBlockMounted) this.onBlockMounted();
    return last;
  }

  /**
   * The node new content is inserted into.
   * @returns {Node|null} The anchor's parent.
   */
  get parent() {
    return this.anchor ? this.anchor.parentNode : null;
  }

  /**
   * Builds a range for one block index.
   * @param {number} index - The block index.
   * @param {object|null} [extra] - Local bindings this block adds.
   * @param {object|null} [hostOverride] - Optional host override for boundary interception.
   * @returns {BlockRange|null} The range, or null when the index is absent.
   */
  createRange(index, extra = null, hostOverride = null) {
    const block = this.blocks[index];
    if (!block) return null;
    const range = new BlockRange(block, this.createInstance, mergeLocals(this.locals, extra), hostOverride);
    return range.usable ? range : null;
  }
}

/**
 * Renders the first arm whose test is truthy.
 */
export class IfBinding extends RangeBinding {
  /**
   * @param {Text} anchor - The op's anchor.
   * @param {function(object, (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object[]} blocks - The program's block table.
   * @param {object|null} locals - The enclosing block's local bindings.
   * @param {function(): void|null} [onBlockMounted] - Announces a mounted block.
   */
  constructor(anchor, createInstance, blocks, locals, onBlockMounted) {
    super(anchor, createInstance, blocks, locals, onBlockMounted);
    /** @type {number} */
    this.activeArm = -1;
    /** @type {BlockRange|null} */
    this.range = null;
  }

  /**
   * Selects and renders the matching arm.
   * @param {Array<{x: number|null, b: number}>} arms - The op's arms, in order.
   * @param {function(number): any} evaluate - Evaluates an expression index.
   * @param {boolean} [refreshChildren] - Whether to refresh an unchanged active arm.
   */
  update(arms, evaluate, refreshChildren = false) {
    let selected = -1;
    for (let i = 0; i < arms.length; i++) {
      // A null test is the `<@else>`, which the compiler guarantees is last.
      if (arms[i].x === null || evaluate(arms[i].x)) {
        selected = i;
        break;
      }
    }

    // Re-rendering an arm that is already showing would tear down live DOM --
    // losing focus, selection and scroll position -- for a condition that did
    // not change. The arm index is the whole comparison: within an arm the
    // block's own bindings keep themselves current.
    if (selected === this.activeArm) {
      if (refreshChildren && this.range) {
        this.range.instance.refresh();
      }
      return;
    }

    this.activeArm = selected;
    if (this.range) {
      this.range.dispose();
      this.range = null;
    }
    if (selected === -1) return;

    const parent = this.parent;
    if (!parent) return;

    this.range = this.createRange(arms[selected].b);
    if (this.range) {
      this.mountRange(this.range, parent, this.anchor);
    }
  }

  /**
   * Releases the rendered arm.
   */
  dispose() {
    if (this.range) {
      this.range.dispose();
      this.range = null;
    }
    this.activeArm = -1;
  }
}

/**
 * Renders one copy of a block per list element, reconciled by key.
 */
export class ForBinding extends RangeBinding {
  /**
   * @param {Text} anchor - The op's anchor.
   * @param {function(object, (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object[]} blocks - The program's block table.
   * @param {object|null} locals - The enclosing block's local bindings.
   * @param {function(): void|null} [onBlockMounted] - Announces a mounted block.
   */
  constructor(anchor, createInstance, blocks, locals, onBlockMounted) {
    super(anchor, createInstance, blocks, locals, onBlockMounted);
    /** @type {Array<{key: any, range: BlockRange}>} */
    this.entries = [];
    /** @type {BlockRange|null} */
    this.emptyRange = null;
  }

  /**
   * Renders the list.
   * @param {object} op - The `for` op.
   * @param {function(number, (object|null)): any} evaluate - Evaluates an
   *   expression index against optional local bindings.
   * @param {function(number): (string|undefined)} [describe] - The source text
   *   of an expression index, when a development build supplies it.
   * @param {boolean} [refreshChildren] - Whether to refresh unchanged reused rows.
   */
  update(op, evaluate, describe, refreshChildren = false) {
    const parent = this.parent;
    if (!parent) return;

    const raw = evaluate(op.x, this.locals);
    const items = normaliseList(raw);

    if (items.length === 0) {
      this.#clearEntries();
      const hadEmpty = Boolean(this.emptyRange);
      this.#showEmpty(op, parent);
      if (hadEmpty && refreshChildren && this.emptyRange) {
        this.emptyRange.instance.refresh();
      }
      return;
    }

    this.#hideEmpty();

    /** @type {Map<any, {key: any, range: BlockRange}>} */
    const previous = new Map();
    for (const entry of this.entries) {
      // A duplicate key means two rows claim one identity. The first wins and
      // the second is rebuilt, which is what keeps the DOM consistent with the
      // list; the compiler reports duplicate keys separately.
      //
      // The loser is torn down here rather than dropped. The map holds one
      // entry per key, so a row left out of it is a row nothing can reach
      // again: the reuse lookup will not find it and the teardown below walks
      // the map, so its nodes stayed in the document while a replacement was
      // built beside them. Every update added another, and emptying the list
      // left the whole accumulation behind.
      if (previous.has(entry.key)) entry.range.dispose();
      else previous.set(entry.key, entry);
    }

    /** @type {Array<{key: any, range: BlockRange}>} */
    const next = [];
    let cursor = this.anchor;
    const seenKeys = new Set();
    const warnedKeys = new Set();

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      // `index` is bound for every loop, named or not, because that is how the
      // loop index has always been reached and applications depend on it.
      const locals = { index: i };
      if (op.ds) {
        // `[a, b] in pairs` destructures the element itself. An element that is
        // not indexable binds undefined rather than throwing: a list that has
        // not loaded its shape yet is a normal state of a list.
        for (let slot = 0; slot < op.ds.length; slot++) {
          locals[op.ds[slot]] = item ? item[slot] : undefined;
        }
      } else {
        locals[op.as] = item;
      }

      const key = op.key === undefined ? i : evaluate(op.key, mergeLocals(this.locals, locals));

      // The second row with a key claims an identity the first already holds.
      // It still renders, as a row of its own, so warn once per key per update
      // rather than once per row, matching the string path's throttling.
      if (op.key !== undefined && seenKeys.has(key)) {
        if (!warnedKeys.has(key)) {
          const listExpr = describe?.(op.x) ?? `#${op.x}`;
          logger.warn(formatMessage(AvenxErrorCodes.RENDER_LIST_DUPLICATE_KEY, key, listExpr));
          warnedKeys.add(key);
        }
      } else {
        seenKeys.add(key);
      }

      const reused = previous.get(key);
      if (reused) {
        previous.delete(key);
        // The row kept its identity but may have a new value or a new position,
        // so the locals are written before the nodes move and the instance is
        // refreshed only when something it reads actually changed.
        const changed = applyLocals(reused.range.instance, locals);
        cursor = reused.range.moveAfter(parent, cursor);
        if (changed || refreshChildren) reused.range.instance.refresh();
        next.push(reused);
        continue;
      }

      const range = this.createRange(op.b, locals);
      if (!range) continue;
      cursor = this.mountRange(range, parent, cursor);
      next.push({ key, range });
    }

    for (const stale of previous.values()) {
      stale.range.dispose();
    }
    this.entries = next;
  }

  /**
   * Renders the `<@empty>` block, if the loop declared one.
   * @param {object} op - The `for` op.
   * @param {Node} parent - The anchor's parent.
   * @private
   */
  #showEmpty(op, parent) {
    if (op.emp === undefined || this.emptyRange) return;
    this.emptyRange = this.createRange(op.emp);
    if (this.emptyRange) {
      this.mountRange(this.emptyRange, parent, this.anchor);
    }
  }

  /**
   * Removes the `<@empty>` block.
   * @private
   */
  #hideEmpty() {
    if (!this.emptyRange) return;
    this.emptyRange.dispose();
    this.emptyRange = null;
  }

  /**
   * Removes every rendered row.
   * @private
   */
  #clearEntries() {
    for (const entry of this.entries) {
      entry.range.dispose();
    }
    this.entries = [];
  }

  /**
   * Releases every row and the empty block.
   */
  dispose() {
    this.#clearEntries();
    this.#hideEmpty();
  }
}

/**
 * Renders transcluded content, or the slot's fallback block.
 *
 * Transclusion itself is still owned by the component mounter, which knows what
 * the parent passed down. This binding owns the position and the fallback, and
 * reports the anchor so the mounter can place content at it.
 */
export class SlotBinding extends RangeBinding {
  /**
   * @param {Text} anchor - The op's anchor.
   * @param {function(object, (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object[]} blocks - The program's block table.
   * @param {object|null} locals - The enclosing block's local bindings.
   * @param {function(): void|null} [onBlockMounted] - Announces a mounted block.
   */
  constructor(anchor, createInstance, blocks, locals, onBlockMounted) {
    super(anchor, createInstance, blocks, locals, onBlockMounted);
    /** @type {BlockRange|null} */
    this.fallbackRange = null;
    /** @type {boolean} */
    this.filled = false;
  }

  /**
   * Renders the fallback when nothing has been transcluded into this slot.
   * @param {object} op - The `slot` op.
   * @param {boolean} [refreshChildren] - Whether to refresh an active fallback.
   */
  update(op, refreshChildren = false) {
    const parent = this.parent;
    if (!parent) return;

    if (this.filled || op.b === undefined) {
      if (this.fallbackRange) {
        this.fallbackRange.dispose();
        this.fallbackRange = null;
      }
      return;
    }

    if (this.fallbackRange) {
      if (refreshChildren) this.fallbackRange.instance.refresh();
      return;
    }
    this.fallbackRange = this.createRange(op.b);
    if (this.fallbackRange) {
      this.mountRange(this.fallbackRange, parent, this.anchor);
    }
  }

  /**
   * Releases the fallback.
   */
  dispose() {
    if (this.fallbackRange) {
      this.fallbackRange.dispose();
      this.fallbackRange = null;
    }
  }
}

/**
 * Writes new local bindings into a mounted instance.
 * @param {object} instance - The instance to update.
 * @param {object} locals - The new bindings.
 * @returns {boolean} True when any bound value changed.
 */
function applyLocals(instance, locals) {
  const target = instance.locals;
  if (!target) return false;

  let changed = false;
  for (const [name, value] of Object.entries(locals)) {
    if (target[name] !== value) {
      target[name] = value;
      changed = true;
    }
  }
  return changed;
}

/**
 * Coerces whatever a list expression returned into an array of elements.
 *
 * Arrays pass through. A `Set` iterates its values. A `Map` and a plain object
 * iterate their entries, each element a `[key, value]` pair, which is what the
 * templates documentation promises and what `<@for [key, value] in source>`
 * destructures; the fallback renderer's list manager produces the same pairs.
 * A positive integer is a numeric range, iterating `0` through `N-1`, the same
 * source the list manager accepts.
 * Anything else -- null, a non-integer number, a string that was not meant to
 * be iterated -- renders nothing rather than throwing, because a list that has
 * not loaded yet is the normal state of a list, not an error.
 * @param {any} value - The evaluated list expression.
 * @returns {any[]} The elements to render.
 */
function normaliseList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'number') {
    if (Number.isInteger(value) && value > 0) return Array.from({ length: value }, (_, i) => i);
    return [];
  }
  if (value instanceof Map) return Array.from(value.entries());
  if (value instanceof Set) return Array.from(value);
  if (value && typeof value === 'object') return Object.entries(value);
  return [];
}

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
   * @param {function(object, (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object[]} blocks - The program's block table.
   * @param {object|null} locals - The enclosing block's local bindings.
   * @param {function(): void|null} [onBlockMounted] - Announces a mounted block.
   */
  constructor(anchor, createInstance, blocks, locals, onBlockMounted) {
    super(anchor, createInstance, blocks, locals, onBlockMounted);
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
        this.#reveal(op);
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
    const when = String(trigger).trim().toLowerCase();
    const reveal = () => this.#reveal(op);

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
   * Renders the deferred block, once.
   * @param {object} op - The `defer` op.
   * @private
   */
  #reveal(op) {
    if (this.revealed || this.disposed) return;
    const parent = this.parent;
    if (!parent) return;
    this.revealed = true;
    this.#releaseTriggers();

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
   */
  #registerTeardown(teardown) {
    if (this.revealed || this.disposed) teardown();
    else this.teardowns.push(teardown);
  }

  /** Releases every subscription as soon as any trigger wins. */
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
 * Shared control-flow base for `<@suspense>` and `<@errorBoundary>`.
 *
 * Owns a body block and an optional fallback block at one anchor. The body is
 * prepared in a detached fragment before entering the document so an existing
 * fallback stays mounted without flicker while a retry is still tripping.
 */
class BoundaryBinding extends RangeBinding {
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
    this.bodyRange = null;
    /** @type {BlockRange|null} */
    this.fallbackRange = null;
    /** @type {boolean} */
    this.inFallback = false;
    /** @type {boolean} */
    this.disposed = false;
    /** @type {object|null} */
    this.op = null;
    this._trying = false;
    this._tripped = false;
    this._attemptingRange = null;
  }

  /**
   * Returns the derived host passed to the protected body block.
   * @returns {object|null} The derived host.
   */
  _createBodyHost() {
    return null;
  }

  /**
   * Returns local bindings exposed to the `<@fallback>` block, or null.
   * @returns {object|null} Local bindings.
   */
  _fallbackLocals() {
    return null;
  }

  /**
   * Updates the boundary, refreshing an active body or attempting a mount/retry.
   * @param {object} op - The boundary op.
   */
  update(op) {
    if (this.disposed) return;
    this.op = op;
    if (this.bodyRange) {
      this.bodyRange.instance.refresh();
      return;
    }
    this.tryBody(op);
  }

  /**
   * Refreshes the active body or retries from fallback.
   */
  refresh() {
    if (this.disposed || !this.op) return;
    this.update(this.op);
  }

  /**
   * Prepares and mounts the protected body block, falling back when it trips.
   * @param {object} op - The boundary op.
   */
  tryBody(op) {
    if (this.disposed) return;
    const parent = this.parent;
    if (!parent) return;

    if (op.fb === undefined) {
      const range = this.createRange(op.b);
      if (!range) return;
      const fragment = range.prepare();
      if (!fragment || this.disposed) {
        range.dispose();
        return;
      }
      this.bodyRange = range;
      range.insert(parent, this.anchor, fragment);
      if (this.onBlockMounted) this.onBlockMounted();
      return;
    }

    const range = this.createRange(op.b, null, this._createBodyHost());
    if (!range) return;

    this._attemptingRange = range;
    this._trying = true;
    this._tripped = false;
    const fragment = range.prepare();
    this._trying = false;
    this._attemptingRange = null;

    if (this.disposed) {
      range.dispose();
      return;
    }

    if (this._tripped || !fragment) {
      range.dispose();
      this._showFallback(op, parent);
      return;
    }

    this._hideFallback();
    this._setInFallback(false);
    this.bodyRange = range;
    range.insert(parent, this.anchor, fragment);
    if (this.onBlockMounted) this.onBlockMounted();
  }

  /**
   * Switches this boundary into its fallback state.
   */
  _trip() {
    this._setInFallback(true);
    if (this._trying) {
      this._tripped = true;
      this._attemptingRange?.instance.dispose();
      return;
    }
    if (this.bodyRange) {
      this.bodyRange.dispose();
      this.bodyRange = null;
    }
    const parent = this.parent;
    if (parent && this.op) {
      this._showFallback(this.op, parent);
    }
  }

  /**
   * Mounts or refreshes the `<@fallback>` block.
   * @param {object} op - The boundary op.
   * @param {Node} parent - The anchor's parent.
   */
  _showFallback(op, parent) {
    if (op.fb === undefined || this.disposed) return;
    const extra = this._fallbackLocals();
    if (this.fallbackRange) {
      const nextLocals = mergeLocals(this.locals, extra);
      if (nextLocals) {
        const changed = applyLocals(this.fallbackRange.instance, nextLocals);
        if (changed) this.fallbackRange.instance.refresh();
      }
      return;
    }
    this.fallbackRange = this.createRange(op.fb, extra);
    if (this.fallbackRange) {
      this.mountRange(this.fallbackRange, parent, this.anchor);
    }
  }

  /**
   * Removes the active `<@fallback>` block.
   */
  _hideFallback() {
    if (!this.fallbackRange) return;
    this.fallbackRange.dispose();
    this.fallbackRange = null;
  }

  /**
   * Updates fallback tracking on the host.
   * @param {boolean} active - Whether the fallback is active.
   */
  _setInFallback(active) {
    if (this.inFallback === active) return;
    this.inFallback = active;
    this.host?.onBoundaryStateChange?.(this, active);
  }

  /**
   * Releases the body and fallback blocks.
   */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this._setInFallback(false);
    if (this.bodyRange) {
      this.bodyRange.dispose();
      this.bodyRange = null;
    }
    this._hideFallback();
  }
}

/**
 * Renders a `<@suspense>` block, swapping to `<@fallback>` while a promise inside is pending.
 */
export class SuspenseBinding extends BoundaryBinding {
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
    super(anchor, createInstance, blocks, locals, onBlockMounted, host);
    /** @type {Set<Promise>} */
    this.pendingPromises = new Set();
  }

  /**
   * Overrides `onSuspend` for the protected body so pending promises trip this boundary.
   * @returns {object|null} The derived host.
   */
  _createBodyHost() {
    return this.host ? { ...this.host, onSuspend: (promise) => this.handleSuspend(promise) } : null;
  }

  /**
   * Handles a pending promise thrown inside the protected body.
   * @param {Promise<any>} promise - The pending promise.
   */
  handleSuspend(promise) {
    if (this.disposed) return;
    if (this.op && this.op.fb === undefined) {
      this.host?.onSuspend?.(promise);
      return;
    }
    this.#trackPromise(promise);
    this._trip();
  }

  /**
   * Subscribes to settlement of a suspended promise to retry the body.
   * @param {Promise<any>} promise - The pending promise.
   * @private
   */
  #trackPromise(promise) {
    if (!promise || typeof promise.then !== 'function') return;
    if (this.pendingPromises.has(promise)) return;
    this.pendingPromises.add(promise);
    const onSettle = () => {
      this.pendingPromises.delete(promise);
      if (this.disposed || !this.inFallback || !this.op) return;
      this.tryBody(this.op);
      if (!this.inFallback) {
        this.host?.onRendered?.();
      }
    };
    promise.then(onSettle, onSettle);
  }
}

/**
 * Renders an `<@errorBoundary>` block, swapping to `<@fallback as="...">` on error.
 */
export class ErrorBoundaryBinding extends BoundaryBinding {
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
    super(anchor, createInstance, blocks, locals, onBlockMounted, host);
    /** @type {any} */
    this.caughtError = null;
  }

  /**
   * Overrides `onError` for the protected body so render/resource errors trip this boundary.
   * @returns {object|null} The derived host.
   */
  _createBodyHost() {
    return this.host ? { ...this.host, onError: (error) => this.handleError(error) } : null;
  }

  /**
   * Binds the caught error under the declared `as` name (default `error`).
   * @returns {object} The error local map.
   */
  _fallbackLocals() {
    const errorAs = (this.op && this.op.as) || 'error';
    return { [errorAs]: this.caughtError };
  }

  /**
   * Handles a render or resource error thrown inside the protected body.
   * @param {any} error - The thrown failure.
   */
  handleError(error) {
    if (this.disposed) return;
    if (this.op && this.op.fb === undefined) {
      this.host?.onError?.(error);
      return;
    }
    this.caughtError = error;
    this._trip();
  }

  /**
   * Clears the caught error once a retry succeeds.
   * @param {object} op - The error boundary op.
   */
  tryBody(op) {
    const wasInFallback = this.inFallback;
    super.tryBody(op);
    if (!this.inFallback && wasInFallback) {
      this.caughtError = null;
    }
  }
}

/**
 * Unmounts any child component instances mounted inside a list of DOM nodes.
 * @param {Node[]} nodes - Top-level nodes of a disposed block range.
 */
function unmountSubtreeComponents(nodes) {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!node || node.nodeType !== 1) continue;
    if (node.__avenx_comp_instance && typeof node.__avenx_comp_instance.unmount === 'function') {
      try {
        node.__avenx_comp_instance.unmount();
      } catch (e) {
        logger.error('Error unmounting deadlocked child component:', e);
      }
    }
    if (typeof node.querySelectorAll === 'function') {
      node.querySelectorAll('[data-avenx-comp], [data-avenx-comp-dynamic]').forEach((child) => {
        if (child.__avenx_comp_instance && typeof child.__avenx_comp_instance.unmount === 'function') {
          try {
            child.__avenx_comp_instance.unmount();
          } catch (e) {
            logger.error('Error unmounting deadlocked child component:', e);
          }
        }
      });
    }
  }
}

/**
 * Renders a `<@deadlock>` boundary block, unmounting its body and rendering `<@fallback as="...">` when tripped.
 */
export class DeadlockBinding extends BoundaryBinding {
  /**
   * @param {Text} anchor - The op's anchor inside the `[data-ax-deadlock]` container.
   * @param {function(object, (object|null), (object|null)): object} createInstance - Builds a
   *   template instance for a block.
   * @param {object[]} blocks - The program's block table.
   * @param {object|null} locals - The enclosing block's local bindings.
   * @param {function(): void|null} [onBlockMounted] - Announces a mounted block.
   * @param {object|null} [host] - The enclosing instance's host callbacks.
   * @param {Element|null} [element] - The `[data-ax-deadlock]` container element.
   */
  constructor(anchor, createInstance, blocks, locals, onBlockMounted, host = null, element = null) {
    super(anchor, createInstance, blocks, locals, onBlockMounted, host);
    /** @type {Element|null} */
    this.element = element;
    /** @type {boolean} */
    this.tripped = false;
    /** @type {any} */
    this.caughtError = null;
    if (this.element) {
      registerDeadlockBinding(this.element, this);
    }
  }

  /**
   * Binds `name`, the configured `as` error alias, and `error` (when not shadowed) for `<@fallback>`.
   * @returns {object} The fallback local bindings.
   */
  _fallbackLocals() {
    const boundaryName = (this.op && this.op.name) || 'anonymous';
    const errorAs = (this.op && this.op.as) || 'error';
    const locals = {
      name: boundaryName,
      [errorAs]: this.caughtError,
    };
    if (errorAs !== 'error' && !(this.locals && 'error' in this.locals)) {
      locals.error = this.caughtError;
    }
    return locals;
  }

  /**
   * Mounts or refreshes the protected body block, or refreshes an active fallback while tripped.
   * @param {object} op - The `deadlock` op.
   */
  update(op) {
    if (this.disposed) return;
    this.op = op;
    if (this.inFallback || this.tripped) {
      if (this.fallbackRange) {
        this.fallbackRange.instance.refresh();
      }
      return;
    }
    if (this.bodyRange) {
      this.bodyRange.instance.refresh();
      return;
    }
    const parent = this.parent;
    if (!parent) return;
    const range = this.createRange(op.b);
    if (!range) return;
    this.bodyRange = range;
    this.mountRange(range, parent, this.anchor);
  }

  /**
   * Trips this deadlock boundary, unmounting its body subtree and rendering `<@fallback>` if declared.
   * @param {Error|object} [error] - Error or diagnostic payload.
   */
  trip(error = {}) {
    if (this.disposed || this.tripped) return;
    this.tripped = true;

    if (this.bodyRange) {
      unmountSubtreeComponents(this.bodyRange.nodes);
      this.bodyRange.dispose();
      this.bodyRange = null;
    }

    if (this.op && this.op.fb !== undefined) {
      this.caughtError =
        error instanceof Error
          ? { message: error.message, stack: error.stack, name: error.name }
          : typeof error === 'object' && error !== null
            ? { message: error.message || 'Reactive cycle detected', ...error }
            : { message: String(error) };

      this._setInFallback(true);
      const parent = this.parent;
      if (parent) {
        this._showFallback(this.op, parent);
      }
    }
  }

  /**
   * Clears the internal tripped marker without removing mounted fallback DOM or restoring body content.
   */
  reset() {
    this.tripped = false;
  }

  /**
   * Unregisters the element binding and disposes body and fallback ranges.
   */
  dispose() {
    if (this.element) {
      unregisterDeadlockBinding(this.element, this);
    }
    super.dispose();
  }
}
