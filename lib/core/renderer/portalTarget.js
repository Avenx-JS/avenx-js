import { AvenxErrorCodes, formatMessage } from '../runtime/AvenxError.js';
import { logger } from '../runtime/AvenxLogger.js';

/**
 * Resolves a portal target selector against the current document.
 * @param {string} rawSelector - Raw `to` selector string (such as `"body"` or `"#overlays"`).
 * @returns {{selector: string, target: Element|null}} Normalized selector and resolved DOM node, or `null`.
 */
export function resolvePortalTarget(rawSelector) {
  const selector = String(rawSelector ?? '').trim();
  if (!selector || typeof document === 'undefined') {
    return { selector, target: null };
  }

  const lower = selector.toLowerCase();
  if (lower === 'body') {
    return {
      selector: 'body',
      target: document.body || (typeof document.querySelector === 'function' ? document.querySelector('body') : null),
    };
  }
  if (lower === 'head') {
    return {
      selector: 'head',
      target: document.head || (typeof document.querySelector === 'function' ? document.querySelector('head') : null),
    };
  }

  if (typeof document.querySelector !== 'function') {
    return { selector, target: null };
  }

  try {
    return { selector, target: document.querySelector(selector) || null };
  } catch {
    return { selector, target: null };
  }
}

/**
 * Reports a missing `<@portal>` target selector at runtime (`AVX_R40`).
 * @param {string} selector - Selector that matched no element.
 * @param {string} [componentName] - Owning component name.
 * @param {object|null} [logContext] - Optional diagnostic log context.
 */
export function reportMissingPortalTarget(selector, componentName, logContext = null) {
  const message = formatMessage(
    AvenxErrorCodes.PORTAL_TARGET_NOT_FOUND,
    selector || '(empty)',
    componentName || 'AnonymousComponent',
  );
  if (logContext) {
    logger.error(message, logContext);
  } else {
    logger.error(message);
  }
}

/**
 * Returns whether a DOM node is a component host (`data-avenx-comp` or `data-avenx-comp-dynamic`)
 * or contains one. Uses separate single-attribute queries for `MockDOMElement` compatibility.
 * @param {Node} node - Root candidate node.
 * @returns {boolean} True when at least one child component host exists in `node`.
 */
export function hasPortalComponentHost(node) {
  if (!node || node.nodeType !== 1) return false;
  if (node.hasAttribute?.('data-avenx-comp') || node.hasAttribute?.('data-avenx-comp-dynamic')) {
    return true;
  }
  if (typeof node.querySelector === 'function') {
    return Boolean(node.querySelector('[data-avenx-comp]') || node.querySelector('[data-avenx-comp-dynamic]'));
  }
  return false;
}

/**
 * Unmounts any nested component instances hosted inside a removed portal subtree.
 * Safe to invoke repeatedly because `AvenxComponent#unmount` is idempotent.
 * @param {Node[]} nodes - Top-level DOM nodes owned by the portal.
 */
export function unmountPortalDescendants(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return;
  for (const root of nodes) {
    if (!root || root.nodeType !== 1) continue;
    if (root.__avenx_comp_instance && typeof root.__avenx_comp_instance.unmount === 'function') {
      root.__avenx_comp_instance.unmount();
    }
    if (typeof root.querySelectorAll === 'function') {
      const descendants = [
        ...Array.from(root.querySelectorAll('[data-avenx-comp]')),
        ...Array.from(root.querySelectorAll('[data-avenx-comp-dynamic]')),
      ];
      for (const el of descendants) {
        if (el.__avenx_comp_instance && typeof el.__avenx_comp_instance.unmount === 'function') {
          el.__avenx_comp_instance.unmount();
        }
      }
    }
  }
}
