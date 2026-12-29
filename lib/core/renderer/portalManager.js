import { DomPatcher } from './domPatch.js';
import { createFocusTrap } from './focusTrap.js';
import { deriveScope } from '../reactive/scopeProxy.js';
import { createInterpolationRegex, unescapeTemplateMarkers } from '../utils/templateUtils.js';
import { linkPortalNodes, unlinkPortalNodes } from '../events/modifiers.js';
import {
  hasPortalComponentHost,
  reportMissingPortalTarget,
  resolvePortalTarget,
  unmountPortalDescendants,
} from './portalTarget.js';

/**
 * Manages `<@portal>` blocks on the string-renderer fallback path.
 *
 * Each active `<template data-ax-portal>` placeholder owns a comment anchor appended
 * to its resolved target element so multiple portals sharing one target preserve
 * FIFO mount order and clean up deterministically on removal or teardown.
 */
export class PortalManager {
  /**
   * Active portal entries keyed by their placeholder `<template>` element.
   * @type {Map<Element, { target: Element|null, anchor: Comment|null, nodes: Node[], reportedMissing: string|null, focusTrap: object|null }>}
   */
  #entries = new Map();

  /** @type {boolean} */
  #destroyed = false;

  /**
   * @param {object} evaluator - Expression evaluator.
   * @param {object} renderer - Template renderer.
   * @param {object|null} [eventBinder] - Event binder.
   * @param {object|null} [eventExecutor] - Event executor.
   * @param {object} [options] - Optional component hooks and sibling managers.
   * @param {string} [options.componentName] - Owning component name.
   * @param {object|null} [options.component] - Owning component instance.
   * @param {object|null} [options.listManager] - List manager for nested `<@for>` inside portals.
   * @param {object|null} [options.deferManager] - Defer manager for nested `<@defer>` inside portals.
   */
  constructor(evaluator, renderer, eventBinder = null, eventExecutor = null, options = {}) {
    this.evaluator = evaluator;
    this.renderer = renderer;
    this.eventBinder = eventBinder;
    this.eventExecutor = eventExecutor;
    this.componentName = options.componentName || 'AnonymousComponent';
    this.component = options.component || null;
    this.listManager = options.listManager || null;
    this.deferManager = options.deferManager || null;
    this.patcher = new DomPatcher({
      logContext: this.component?.$logContext || null,
      component: this.component || null,
    });
  }

  /**
   * Reconciles all `<template data-ax-portal>` placeholders within `root`.
   * @param {Element} root - Component root element.
   * @param {object} scope - Evaluation scope.
   * @param {object} state - Component state.
   * @param {object} [app] - Application context.
   */
  process(root, scope, state, app) {
    if (this.#destroyed || !root || !root.querySelectorAll) return;

    const allTemplates = Array.from(root.querySelectorAll('template[data-ax-portal]')).filter((tpl) => {
      let parent = tpl.parentNode;
      while (parent && parent !== root) {
        if (parent.nodeType === 1) {
          if (parent.nodeName === 'SLOT' && parent.hasAttribute?.('data-avenx-transcluded')) return false;
          if (parent.hasAttribute?.('data-avenx-comp') || parent.hasAttribute?.('data-avenx-comp-dynamic')) {
            return false;
          }
        }
        parent = parent.parentNode;
      }
      return true;
    });
    const activeTemplates = new Set(allTemplates);

    for (const [tpl, entry] of this.#entries.entries()) {
      if (!activeTemplates.has(tpl) || !root.contains(tpl)) {
        this.#teardownEntry(entry);
        this.#entries.delete(tpl);
      }
    }

    for (const tpl of allTemplates) {
      this.#updatePortal(tpl, scope, state, app);
    }
  }

  /**
   * Evaluates a portal placeholder's target selector (`to`, `:to`, or interpolated `to`).
   * @param {Element} tpl - Placeholder `<template>` element.
   * @param {object} scope - Evaluation scope.
   * @param {object} state - Component state.
   * @returns {string} Resolved selector string.
   */
  #resolveSelector(tpl, scope, state) {
    if (tpl.hasAttribute('data-ax-portal-to-expr')) {
      const expr = tpl.getAttribute('data-ax-portal-to-expr') || '';
      const evalScope = deriveScope(scope, { state });
      const val = this.evaluator
        ? this.evaluator.evaluateExpression(expr, evalScope, state)
        : state?.[expr];
      return val === null || val === undefined ? '' : String(val).trim();
    }
    if (tpl.hasAttribute('data-ax-portal-to-parts')) {
      const raw = unescapeTemplateMarkers(tpl.getAttribute('data-ax-portal-to-parts') || '');
      const evalScope = deriveScope(scope, { state });
      return raw
        .replace(createInterpolationRegex(), (_, rawExpr, escExpr) => {
          const expr = rawExpr !== undefined ? rawExpr : escExpr;
          const val = this.evaluator
            ? this.evaluator.evaluateExpression(expr, evalScope, state)
            : state?.[expr];
          return val === null || val === undefined ? '' : String(val);
        })
        .trim();
    }
    return (tpl.getAttribute('data-ax-portal-to') || 'body').trim();
  }

  /**
   * Reconciles a single `<template data-ax-portal>` placeholder with its external DOM target.
   * @param {Element} tpl - Placeholder `<template>` element.
   * @param {object} scope - Evaluation scope.
   * @param {object} state - Component state.
   * @param {object} [app] - Application context.
   */
  #updatePortal(tpl, scope, state, app) {
    let entry = this.#entries.get(tpl);
    if (!entry) {
      entry = { target: null, anchor: null, nodes: [], reportedMissing: null, focusTrap: null };
      this.#entries.set(tpl, entry);
    }

    const rawSelector = this.#resolveSelector(tpl, scope, state);
    const { selector, target } = resolvePortalTarget(rawSelector);

    if (!target) {
      if (entry.nodes.length > 0 || entry.anchor) {
        this.#teardownEntry(entry);
      }
      if (entry.reportedMissing !== selector) {
        entry.reportedMissing = selector;
        reportMissingPortalTarget(selector, this.componentName, this.component?.$logContext);
      }
      return;
    }

    entry.reportedMissing = null;

    if (entry.target !== target) {
      if (entry.nodes.length > 0 || entry.anchor) {
        this.#teardownEntry(entry);
      }
      entry.anchor = document.createComment('ax-portal');
      target.appendChild(entry.anchor);
      entry.target = target;
    }

    const resolveExpression = (expression, slotScope) => {
      const evalScope = slotScope ? deriveScope(scope, { state, ...slotScope }) : deriveScope(scope, { state });
      return this.evaluator ? this.evaluator.evaluateExpression(expression, evalScope, state) : undefined;
    };

    const rawBody = unescapeTemplateMarkers(tpl.innerHTML || '');
    const renderedHtml = this.renderer
      ? this.renderer.render(rawBody, resolveExpression, this.component?.$logContext)
      : rawBody;
    const temp = document.createElement('div');
    temp.innerHTML = renderedHtml;
    const nextNodes = Array.from(temp.childNodes);

    const canPatchInPlace =
      entry.nodes.length > 0 &&
      entry.nodes.length === nextNodes.length &&
      entry.nodes.every((oldNode, idx) => {
        const nextNode = nextNodes[idx];
        if (oldNode.nodeType !== nextNode.nodeType) return false;
        if (oldNode.nodeType === 1) return oldNode.tagName === nextNode.tagName;
        return true;
      });

    if (canPatchInPlace) {
      for (let i = 0; i < entry.nodes.length; i++) {
        const oldNode = entry.nodes[i];
        const nextNode = nextNodes[i];
        if (oldNode.nodeType === 1) {
          this.patcher.patchElement(oldNode, nextNode, resolveExpression, app);
        } else if (oldNode.textContent !== nextNode.textContent) {
          oldNode.textContent = nextNode.textContent;
        }
      }
    } else {
      if (entry.nodes.length > 0) {
        this.#removeNodes(entry);
      }
      for (const node of nextNodes) {
        entry.target.insertBefore(node, entry.anchor);
        if (node.nodeType === 1) {
          this.patcher.patchElement(node, node.cloneNode(true), resolveExpression, app);
        }
      }
      entry.nodes = nextNodes;
      linkPortalNodes(entry.nodes, tpl);
      this.component?.__registerPortalNodes?.(entry.nodes);
    }

    for (const node of entry.nodes) {
      if (node.nodeType !== 1) continue;
      this.listManager?.process?.(node, scope, state, app);
      this.deferManager?.process?.(node, scope, state, app);
      if (this.eventBinder && this.eventExecutor) {
        this.eventBinder.bind(node, this.eventExecutor);
      }
    }

    if (this.component?.$isMounted && entry.nodes.some((n) => hasPortalComponentHost(n))) {
      this.component.__onChildPropsChanged?.();
    }

    const trapFocus =
      tpl.hasAttribute('data-ax-portal-trap-focus') &&
      String(tpl.getAttribute('data-ax-portal-trap-focus') ?? '').trim().toLowerCase() !== 'false';
    if (trapFocus) {
      if (!entry.focusTrap) {
        entry.focusTrap = createFocusTrap({
          getRoots: () => entry.nodes.filter((n) => n && n.nodeType === 1),
          getOwnerAnchor: () => tpl,
          getDocument: () => entry.target?.ownerDocument || (typeof document !== 'undefined' ? document : null),
        });
      }
      entry.focusTrap.sync();
    } else if (entry.focusTrap) {
      entry.focusTrap.deactivate();
      entry.focusTrap = null;
    }
  }

  /**
   * Unmounts child components, unbinds events, and detaches active portal nodes without dropping the anchor.
   * @param {{ anchor: Comment|null, nodes: Node[] }} entry - Portal entry.
   */
  #removeNodes(entry) {
    if (!entry.nodes || entry.nodes.length === 0) return;
    const oldNodes = [...entry.nodes];
    unlinkPortalNodes(oldNodes);
    unmountPortalDescendants(oldNodes);
    for (const node of oldNodes) {
      if (node.nodeType === 1 && this.eventBinder && typeof this.eventBinder.unbind === 'function') {
        this.eventBinder.unbind(node);
      }
      if (node.parentNode) {
        node.parentNode.removeChild(node);
      }
    }
    this.component?.__unregisterPortalNodes?.(oldNodes);
    entry.nodes = [];
  }

  /**
   * Removes a portal's rendered nodes and its target anchor.
   * @param {{ target: Element|null, anchor: Comment|null, nodes: Node[] }} entry - Portal entry.
   */
  #teardownEntry(entry) {
    this.#removeNodes(entry);
    if (entry.focusTrap) {
      entry.focusTrap.deactivate();
      entry.focusTrap = null;
    }
    if (entry.anchor && entry.anchor.parentNode) {
      entry.anchor.parentNode.removeChild(entry.anchor);
    }
    entry.anchor = null;
    entry.target = null;
  }

  /**
   * Disposes every active portal managed by this component instance.
   */
  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    for (const entry of this.#entries.values()) {
      this.#teardownEntry(entry);
    }
    this.#entries.clear();
  }
}
