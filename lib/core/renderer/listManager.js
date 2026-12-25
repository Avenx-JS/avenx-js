import { DomPatcher } from './domPatch.js';
import { deriveScope } from '../reactive/scopeProxy.js';
import { stampScope, clearScope, findScope } from './bindingScope.js';
import { logger } from '../runtime/AvenxLogger.js';
import { AvenxErrorCodes, formatMessage } from '../runtime/AvenxError.js';
import { unescapeTemplateMarkers } from '../utils/templateUtils.js';
import { enter, leave, move } from './transitions.js';
import { recordBoundarySource } from '../runtime/component/errorReporting.js';

/**
 * Handles efficient rendering of lists by managing DOM fragments and performing keyed diffing.
 */
export class ListManager {
  /**
   * The last list rendered per template, used to skip a pass that cannot have
   * changed anything. Only populated meaningfully for lists of primitives --
   * see the note in #updateList.
   * @type {WeakMap<Element, {listRef: any, items: any[], primitives: boolean}>}
   */
  #listCache = new WeakMap();

  /** @type {WeakMap<HTMLTemplateElement, {listRef: Array, items: Array}>} */

  /** @type {WeakMap<HTMLTemplateElement, Array<Element>>} */
  #nodePool = new WeakMap();

  /** @type {WeakMap<HTMLTemplateElement, { arm: number, nodes: Node[], signature: string }>} */
  #switchCache = new WeakMap();

  /**
   * @param {DynamicEvaluator} evaluator - The expression evaluator.
   * @param {TemplateRenderer} renderer - The template renderer.
   * @param {EventBinder} [eventBinder] - The event binder to unbind removed elements.
   * @param {string} [componentName] - The component name.
   */
  constructor(evaluator, renderer, eventBinder, componentName) {
    this.evaluator = evaluator;
    this.renderer = renderer;
    this.eventBinder = eventBinder;
    this.componentName = componentName;
    this.patcher = new DomPatcher();
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      this.parserDiv = document.createElement('div');
    }
  }

  /**
   * Returns true when `template` belongs to `scope` and is not inside a transcluded slot.
   * @param {Element} template - Marker template element.
   * @param {object} scope - Current evaluation scope.
   * @returns {boolean}
   * @private
   */
  #isOwned(template, scope) {
    let parent = template.parentNode;
    while (parent) {
      if (parent.nodeName === 'SLOT' && parent.hasAttribute?.('data-avenx-transcluded')) return false;
      parent = parent.parentNode;
    }
    const owning = findScope(template.parentNode);
    return !owning || owning === scope;
  }

  /**
   * Processes all template-based lists and switch blocks within a root element.
   * @param {Element} root - The root element to search in.
   * @param {object} scope - The evaluation scope.
   * @param {object} state - The component state.
   * @param {object} [app] - The application context.
   */
  process(root, scope, state, app) {
    for (const k of ['for', 'switch']) {
      root.querySelectorAll(`template[data-ax-${k}]`).forEach((tpl) => {
        if (!this.#isOwned(tpl, scope)) return;
        if (k === 'for') this.#updateList(tpl, scope, state, app);
        else this.#updateSwitch(tpl, scope, state, app);
      });
    }
  }

  /**
   * Re-throws pending promises or errors to the nearest enclosing boundary.
   * @param {Element} tpl - Template anchor element.
   * @param {any} err - Caught value.
   * @private
   */
  #rethrowIfBoundary(tpl, err) {
    const b = tpl.closest?.(err instanceof Promise ? '[data-ax-suspense]' : '[data-ax-error-boundary]');
    if (b) {
      recordBoundarySource(err, b);
      throw err;
    }
  }

  /**
   * Evaluates one `<template data-ax-switch>` block and renders the matching branch.
   * @param {HTMLTemplateElement} tpl - Switch marker template.
   * @param {object} scope - Evaluation scope.
   * @param {object} state - Component state.
   * @param {object} [app] - Application context.
   * @private
   */
  #updateSwitch(tpl, scope, state, app) {
    const ev = (e) => this.evaluator.evaluateExpression(e, scope, state);
    const ex = tpl.getAttribute('data-ax-switch');
    let v;
    try { v = ev(ex); } catch (e) {
      this.#rethrowIfBoundary(tpl, e);
      logger.warn(formatMessage(AvenxErrorCodes.TEMPLATE_RENDER_ERROR, ex, e.message || e, this.componentName || 'Component', ''));
      return;
    }
    const kids = [...((tpl.content || tpl).children || [])];
    const cs = kids.filter((c) => c.hasAttribute?.('data-ax-case'));
    let arm = cs.findIndex((c) => JSON.parse(c.getAttribute('data-ax-case') || '[]').some((x) => v === ev(x)));
    const pick = arm >= 0 ? cs[arm] : kids.find((c) => c.hasAttribute?.('data-ax-default'));
    if (arm < 0 && pick) arm = cs.length;
    const h = pick ? this.renderer.render(unescapeTemplateMarkers(pick.innerHTML), ev) : '';
    const prev = this.#switchCache.get(tpl);
    if (prev?.arm === arm && prev.sig === h) return;
    prev?.nodes.forEach((n) => {
      if (n.nodeType === 1) { this.eventBinder?.unbind(n); clearScope(n); }
      n.remove?.() ?? n.parentNode?.removeChild(n);
    });
    if (!pick || !tpl.parentNode) return this.#switchCache.set(tpl, { arm, nodes: [], sig: '' });
    const d = this.parserDiv || document.createElement('div');
    d.innerHTML = h;
    const ns = [...d.childNodes];
    d.innerHTML = '';
    let cur = tpl;
    ns.forEach((n) => {
      n._isSwitchNode = true;
      if (n.nodeType === 1) { this.patcher.applyDirectives(n, ev, app); stampScope(n, scope); }
      this.#insertNodeAfter(n, cur);
      cur = n;
    });
    this.#switchCache.set(tpl, { arm, nodes: ns, sig: h });
    ns.forEach((n) => {
      if (n.nodeType !== 1) return;
      if (n.hasAttribute('data-ax-switch')) this.#updateSwitch(n, scope, state, app);
      else if (n.hasAttribute('data-ax-for')) this.#updateList(n, scope, state, app);
      else this.process(n, scope, state, app);
    });
  }

  /**
   * Updates a specific list based on its template and current state.
   * @param {HTMLTemplateElement} template - The list template.
   * @param {object} scope - The evaluation scope.
   * @param {object} state - The component state.
   * @param {object} [app] - The application context.
   * @private
   */
  #updateList(template, scope, state, app) {
    const listExpr = template.getAttribute('data-ax-for');
    const itemVar = template.getAttribute('data-ax-as');
    const keyExpr = template.getAttribute('data-ax-key');
    const listTransition = keyExpr && keyExpr !== 'index' ? template.getAttribute('data-ax-for-transition') : null;

    let list;
    try {
      list = this.evaluator.evaluateExpression(listExpr, scope, state);
    } catch (e) {
      this.#rethrowIfBoundary(template, e);
      const name = this.componentName || 'AnonymousComponent';
      logger.warn(formatMessage(AvenxErrorCodes.RENDER_LIST_EVALUATION_FAILED, listExpr, e.message || e, name));
      return;
    }

    let normalizedList = [];
    if (list != null) {
      if (Array.isArray(list)) {
        normalizedList = list;
      } else if (typeof list === 'number') {
        if (list > 0 && Number.isInteger(list)) {
          normalizedList = new Array(list).fill(0).map((_, i) => i);
        }
      } else if (list instanceof Map) {
        normalizedList = Array.from(list.entries());
      } else if (list instanceof Set) {
        normalizedList = Array.from(list.values());
      } else if (typeof list[Symbol.iterator] === 'function') {
        normalizedList = Array.from(list);
      } else if (typeof list === 'object') {
        normalizedList = Object.entries(list);
      } else {
        logger.warn(formatMessage(AvenxErrorCodes.RENDER_LIST_INVALID_SOURCE, this.componentName || 'AnonymousComponent', listExpr));
      }
    }

    list = normalizedList;

    // Identity memo, applied only where identity actually decides the answer.
    //
    // Comparing element references is sound for a list of primitives: if the
    // array, its length and every value are unchanged, nothing a template can
    // read has changed. It is not sound for a list of objects, because
    // reactive state is mutated in place -- `items[1].active = true` leaves
    // every reference intact while changing what the row renders. The memo
    // used to apply to both, so a directive bound to a mutated item's own
    // property silently stopped updating. It went unnoticed because the
    // previous evaluator handed back a freshly wrapped array each time, so the
    // reference check rarely matched at all.
    const cached = this.#listCache.get(template);
    if (
      cached &&
      cached.primitives &&
      cached.listRef === list &&
      cached.items.length === list.length &&
      cached.items.every((item, i) => item === list[i])
    ) {
      return;
    }


    const destructureMatch = itemVar.match(/^\[\s*(\w+)(?:\s*,\s*(\w+))?\s*\]$/);

    const rawItems = list.map((item, index) => {
      // Derived rather than spread: spreading a scope reads every name it can
      // enumerate, which for a reactive scope means evaluating every state key
      // and computed value once per list item.
      const bindings = { index };
      if (destructureMatch) {
        if (destructureMatch[1]) bindings[destructureMatch[1]] = item[0];
        if (destructureMatch[2]) bindings[destructureMatch[2]] = item[1];
      } else {
        bindings[itemVar] = item;
      }
      const itemScope = deriveScope(scope, bindings);
      let key = index;
      if (keyExpr) {
        try {
          key = this.evaluator.evaluateExpression(keyExpr, itemScope, state);
        } catch (e) {
          logger.warn(
            `[AVX_W19] Failed to evaluate key expression "${keyExpr}" in component <${this.componentName || 'AnonymousComponent'}>: ${e.message || e}`
          );
        }
      }
      return { item, key: String(key), itemScope, index };
    });

    if (rawItems.length === 0) {
      let emptyTemplate = template._emptyTemplate;
      if (emptyTemplate === undefined) {
        emptyTemplate = null;
        let next = template.nextElementSibling;
        while (next) {
          if (next.nodeName === 'TEMPLATE' && next.hasAttribute('data-ax-empty')) {
            emptyTemplate = next;
            break;
          }
          if (next.hasAttribute('data-ax-list-item')) {
            next = next.nextElementSibling;
            continue;
          }
          break;
        }
        template._emptyTemplate = emptyTemplate;
      }
      if (emptyTemplate) {
        rawItems.push({
          item: null,
          key: '__AVENX_EMPTY__',
          itemScope: scope,
          index: 0,
          isEmptyBlock: true,
          customTemplate: unescapeTemplateMarkers(emptyTemplate.innerHTML)
        });
      }
    }

    const keyCounts = {};
    for (const entry of rawItems) {
      keyCounts[entry.key] = (keyCounts[entry.key] || 0) + 1;
    }

    const warnedKeys = new Set();
    const nextItems = rawItems.map((entry) => {
      let finalKey = entry.key;
      if (keyCounts[entry.key] > 1) {
        if (!warnedKeys.has(entry.key)) {
          logger.warn(
            formatMessage(AvenxErrorCodes.RENDER_LIST_DUPLICATE_KEY, entry.key, listExpr)
          );
          warnedKeys.add(entry.key);
        }
        finalKey = `${entry.key}_${entry.index}`;
      }
      return { item: entry.item, key: finalKey, itemScope: entry.itemScope, isEmptyBlock: entry.isEmptyBlock, customTemplate: entry.customTemplate };
    });

    // 1. Double-ended list diffing: common prefix and common suffix matching
    const currentItemsMap = this.#getCurrentItems(template);
    const oldChildren = Array.from(currentItemsMap.values());
    const itemTemplate = unescapeTemplateMarkers(template.innerHTML);
    const beforeRects = listTransition ? new Map() : null;
    if (beforeRects) {
      for (const el of oldChildren) {
        if (el.nodeType === 1 && typeof el.getBoundingClientRect === 'function') {
          beforeRects.set(el, el.getBoundingClientRect());
        }
      }
    }

    let i = 0;
    let e1 = oldChildren.length - 1;
    let e2 = nextItems.length - 1;

    // 1.1 Sync Head (Common Prefix)
    while (i <= e1 && i <= e2) {
      const oldChild = oldChildren[i];
      const nextItem = nextItems[i];
      const oldKey = oldChild.getAttribute('data-ax-key-val');
      if (oldKey === nextItem.key) {
        this.#createOrPatchItem(nextItem, oldChild, itemTemplate, scope, state, app, template);
        i++;
      } else {
        break;
      }
    }

    // 1.2 Sync Tail (Common Suffix)
    while (i <= e1 && i <= e2) {
      const oldChild = oldChildren[e1];
      const nextItem = nextItems[e2];
      const oldKey = oldChild.getAttribute('data-ax-key-val');
      if (oldKey === nextItem.key) {
        this.#createOrPatchItem(nextItem, oldChild, itemTemplate, scope, state, app, template);
        e1--;
        e2--;
      } else {
        break;
      }
    }

    // 1.3 Additions only (common prefix/suffix covered all old items)
    if (i > e1) {
      if (i <= e2) {
        const anchor = e2 + 1 < nextItems.length ? currentItemsMap.get(nextItems[e2 + 1].key) : null;
        let lastEl = i > 0 ? currentItemsMap.get(nextItems[i - 1].key) : template;
        for (let k = i; k <= e2; k++) {
          const newEl = this.#createOrPatchItem(nextItems[k], null, itemTemplate, scope, state, app, template);
          if (anchor) {
            this.#insertNodeBefore(newEl, anchor, lastEl);
          } else {
            this.#insertNodeAfter(newEl, lastEl);
          }
          if (listTransition && newEl && !newEl._transitionName) enter(newEl, listTransition);
          lastEl = newEl;
        }
      }
    }
    // 1.4 Deletions only (common prefix/suffix covered all new items)
    else if (i > e2) {
      while (i <= e1) {
        this.#removeItem(oldChildren[i], template, app, listTransition);
        i++;
      }
    }
    // 1.5 General case (unknown sequence in middle): use LIS algorithm to minimize moves
    else {
      const s1 = i;
      const s2 = i;
      const toBePatched = e2 - s2 + 1;
      const newIndexToOldIndexMap = new Array(toBePatched).fill(0);

      const keyToNewIndexMap = new Map();
      for (let k = s2; k <= e2; k++) {
        keyToNewIndexMap.set(nextItems[k].key, k);
      }

      let patchedCount = 0;
      let moved = false;
      let maxNewIndexSoFar = 0;
      const patchedElements = new Map();

      for (let k = s1; k <= e1; k++) {
        const prevChild = oldChildren[k];
        const prevKey = prevChild.getAttribute('data-ax-key-val');

        if (patchedCount >= toBePatched) {
          this.#removeItem(prevChild, template, app, listTransition);
          continue;
        }

        const newIndex = keyToNewIndexMap.get(prevKey);
        if (newIndex === undefined) {
          this.#removeItem(prevChild, template, app, listTransition);
        } else {
          newIndexToOldIndexMap[newIndex - s2] = k + 1;
          if (newIndex >= maxNewIndexSoFar) {
            maxNewIndexSoFar = newIndex;
          } else {
            moved = true;
          }

          const nextItem = nextItems[newIndex];
          const patchedEl = this.#createOrPatchItem(
            nextItem,
            prevChild,
            itemTemplate,
            scope,
            state,
            app,
            template
          );
          patchedElements.set(nextItem.key, patchedEl);
          patchedCount++;
        }
      }

      const increasingNewIndexSequence = moved ? getSequence(newIndexToOldIndexMap) : [];
      let j = increasingNewIndexSequence.length - 1;

      for (let k = toBePatched - 1; k >= 0; k--) {
        const nextIndex = s2 + k;
        const nextItem = nextItems[nextIndex];
        const anchor =
          nextIndex + 1 < nextItems.length
            ? currentItemsMap.get(nextItems[nextIndex + 1].key) || patchedElements.get(nextItems[nextIndex + 1].key)
            : null;
        const lastEl =
          nextIndex > 0
            ? currentItemsMap.get(nextItems[nextIndex - 1].key) || patchedElements.get(nextItems[nextIndex - 1].key)
            : template;

        if (newIndexToOldIndexMap[k] === 0) {
          const newEl = this.#createOrPatchItem(nextItem, null, itemTemplate, scope, state, app, template);
          patchedElements.set(nextItem.key, newEl);
          if (anchor) {
            this.#insertNodeBefore(newEl, anchor, lastEl);
          } else {
            this.#insertNodeAfter(newEl, lastEl);
          }
          if (listTransition && newEl && !newEl._transitionName) enter(newEl, listTransition);
        } else if (moved) {
          if (j < 0 || k !== increasingNewIndexSequence[j]) {
            const el = patchedElements.get(nextItem.key);
            if (anchor) {
              this.#insertNodeBefore(el, anchor, lastEl);
            } else {
              this.#insertNodeAfter(el, lastEl);
            }
            if (listTransition && el) {
              const before = beforeRects?.get(el);
              const after = before && typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
              const dx = before && after ? before.left - after.left : 0;
              const dy = before && after ? before.top - after.top : 0;
              move(el, listTransition, dx !== 0 || dy !== 0 ? { dx, dy } : null);
            }
          } else {
            j--;
          }
        }
      }
    }

    this.#listCache.set(template, {
      listRef: list,
      items: [...list],
      primitives: list.every((item) => item === null || (typeof item !== 'object' && typeof item !== 'function')),
    });
  }

  /**
   * Helper to create a new item element or patch an existing element in-place.
   * @param {object} nextItem - Next item metadata object.
   * @param {Element|null} existingElement - Existing DOM element to patch.
   * @param {string} itemTemplate - Rendered template HTML string.
   * @param {object} scope - Evaluation scope.
   * @param {object} state - Component state.
   * @param {object} [app] - Application context.
   * @param {HTMLTemplateElement} template - List template.
   * @returns {Element} The created or patched element.
   * @private
   */
  #createOrPatchItem(nextItem, existingElement, itemTemplate, scope, state, app, template) {
    const { key, itemScope, isEmptyBlock, customTemplate } = nextItem;
    const resolver = (expr) => this.evaluator.evaluateExpression(expr, itemScope, state);
    const targetTemplate = isEmptyBlock ? customTemplate : itemTemplate;
    const html = this.renderer.render(targetTemplate, resolver).trim();

    let newElement = null;
    if (this.parserDiv) {
      this.parserDiv.innerHTML = html;
      newElement = this.parserDiv.firstElementChild;
    } else if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const temp = document.createElement('div');
      temp.innerHTML = html;
      newElement = temp.firstElementChild;
    }

    if (newElement) {
      newElement = this.patcher.cleanElement(newElement);
      newElement.setAttribute('data-ax-list-item', '');
      newElement.setAttribute('data-ax-key-val', key);
    }

    let element = existingElement;
    if (element) {
      if (newElement) {
        let needsPatch = element.outerHTML !== newElement.outerHTML;
        if (!needsPatch && hasDirectivesHelper(element)) {
          needsPatch = true;
        }
        if (needsPatch) {
          this.patcher.patchElement(element, newElement, resolver, app);
        }
      }
    } else {
      const pool = this.#nodePool.get(template);
      const recycledElement = pool ? pool.pop() : null;

      if (recycledElement && newElement) {
        this.patcher.patchElement(recycledElement, newElement, resolver, app);
        element = recycledElement;
        this.patcher.triggerEnter(element, resolver);
      } else if (newElement) {
        element = newElement;
        this.patcher.applyDirectives(element, resolver, app);
        this.patcher.triggerEnter(element, resolver);
      }
    }

    if (this.parserDiv) {
      this.parserDiv.innerHTML = '';
    }

    // The row remembers the scope it was rendered under, so a handler attached
    // to it resolves `item` and `index` when it fires rather than against
    // whatever the component scope happens to hold. Stamped here, after every
    // branch, because `element` may be a recycled node that held a different
    // item a moment ago -- the answer has to be the item it holds now.
    stampScope(element, itemScope);

    // A list inside this row is this row's to drive, because only this scope
    // binds the loop variable its expression names. Recursing here rather than
    // re-scanning from the top is also what makes the depth work out: each
    // level is processed by the level that created it, in the scope it created.
    if (
      element &&
      typeof element.querySelector === 'function' &&
      element.querySelector('template[data-ax-for], template[data-ax-switch]')
    ) {
      this.process(element, itemScope, state, app);
    }

    return element;
  }

  /**
   * Helper to remove a list item element and recycle it into the node pool.
   * @param {Element} element - Element to remove.
   * @param {HTMLTemplateElement} template - List template.
   * @param {object} [app] - Application context.
   * @param {string|null} [listTransition] - Optional `<@for transition="...">` name.
   * @private
   */
  #removeItem(element, template, app, listTransition = null) {
    if (this.eventBinder) {
      this.eventBinder.unbind(element);
    }
    const finalize = () => {
      // Cleared on the way into the pool. A pooled node is re-stamped before it
      // is used again, but until then it must not be able to hand a stale item
      // to anything that walks up to it.
      clearScope(element);
      this.#resetNodeState(element);
      element.remove();
      let pool = this.#nodePool.get(template);
      if (!pool) {
        pool = [];
        this.#nodePool.set(template, pool);
      }
      pool.push(element);
    };
    if (listTransition && !element._transitionName) {
      leave(element, listTransition, finalize);
      return;
    }
    this.patcher.triggerLeave(element, null, finalize, app);
  }

  /**
   * Helper to insert a DOM node after a target element.
   * @param {Element} node - Node to insert.
   * @param {Element} target - Target element to insert after.
   * @private
   */
  #insertNodeAfter(node, target) {
    if (!node || !target) return;
    if (target.after) target.after(node);
    else if (target.nextSibling && target.parentNode?.insertBefore) target.parentNode.insertBefore(node, target.nextSibling);
    else target.parentNode?.appendChild?.(node);
  }

  /**
   * Helper to insert a DOM node before an anchor node, or after a fallback element.
   * @param {Element} node - Node to insert.
   * @param {Element|null} anchor - Anchor node to insert before.
   * @param {Element} fallbackLast - Fallback element to insert after if anchor is missing.
   * @private
   */
  #insertNodeBefore(node, anchor, fallbackLast) {
    if (!node) return;
    if (anchor?.parentNode?.insertBefore) return anchor.parentNode.insertBefore(node, anchor);
    if (anchor?.before) return anchor.before(node);
    (anchor?.previousElementSibling || fallbackLast)?.after?.(node);
  }

  /**
   * Resets element state like focus, selection, and inputs.
   * @param {Element} element - The element to reset.
   * @private
   */
  #resetNodeState(element) {
    if (typeof document !== 'undefined' && document.activeElement &&
        (element === document.activeElement || element.contains(document.activeElement))) {
      if (typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
    }

    if (typeof window !== 'undefined' && window.getSelection) {
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0) {
        try {
          const range = selection.getRangeAt(0);
          if (element.contains(range.commonAncestorContainer)) {
            selection.removeAllRanges();
          }
        } catch {
          // Ignore
        }
      }
    }

    const inputs = [];
    ['input', 'textarea', 'select'].forEach((tag) => element.querySelectorAll(tag).forEach((el) => inputs.push(el)));
    inputs.forEach((input) => {
      if (input.tagName === 'SELECT') {
        input.selectedIndex = -1;
      } else if (input.tagName === 'INPUT' && ['checkbox', 'radio'].includes(input.getAttribute('type'))) {
        input.checked = false;
      } else {
        input.value = '';
        if (typeof input.setSelectionRange === 'function') {
          try { input.setSelectionRange(0, 0); } catch { /* ignore */ }
        }
      }
    });
  }

  /**
   * Retrieves currently rendered items for a template by scanning subsequent siblings.
   * @param {HTMLTemplateElement} tpl - The template.
   * @returns {Map<string, Element>}
   * @private
   */
  #getCurrentItems(tpl) {
    const map = new Map();
    for (let c = tpl.nextElementSibling; c?.hasAttribute('data-ax-list-item'); c = c.nextElementSibling) {
      if (!c._isLeaving) map.set(c.getAttribute('data-ax-key-val'), c);
    }
    return map;
  }
}

/**
 * Helper to check if an element or its descendants have custom directives.
 * @param {Element} el
 * @returns {boolean}
 */
function hasDirectivesHelper(el) {
  if (!el || el.nodeType !== 1) return false;
  const has = (n) => n.attributes && [...n.attributes].some((a) => a.name.startsWith('data-ax-') && !['data-ax-static', 'data-ax-list-item', 'data-ax-key-val'].includes(a.name));
  return has(el) || (typeof el.querySelectorAll === 'function' && [...el.querySelectorAll('*')].some(has));
}

/**
 * Calculates the Longest Increasing Subsequence (LIS) of an array of numbers.
 * Returns an array of indices of the LIS in `arr`.
 * Uses binary search + parent tracking for O(N log N) complexity.
 * @param {number[]} arr
 * @returns {number[]} Array of indices in arr that form the LIS.
 */
function getSequence(arr) {
  const p = arr.slice(), r = [0], n = arr.length;
  for (let i = 0; i < n; i++) {
    const x = arr[i];
    if (!x) continue;
    if (arr[r[r.length - 1]] < x) { p[i] = r[r.length - 1]; r.push(i); continue; }
    let u = 0, v = r.length - 1;
    while (u < v) { const c = (u + v) >> 1; if (arr[r[c]] < x) u = c + 1; else v = c; }
    if (x < arr[r[u]]) { if (u > 0) p[i] = r[u - 1]; r[u] = i; }
  }
  for (let u = r.length, v = r[u - 1]; u-- > 0; v = p[v]) r[u] = v;
  return r;
}
