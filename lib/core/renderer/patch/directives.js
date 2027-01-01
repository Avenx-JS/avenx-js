/**
 * @file directives.js
 * @description Built-in and custom directive evaluation and recursive directive tree application.
 * Handles data-ax-html, data-ax-show, data-ax-class, dynamic attribute names, custom directives,
 * and scoped slot expression resolution.
 * @module lib/core/renderer/patch/directives
 */

import { AvenxErrorCodes, formatMessage } from '../../runtime/AvenxError.js';
import { logger } from '../../runtime/AvenxLogger.js';
import { isBooleanAttribute, RESERVED_DIRECTIVE_NAMES } from '../constants.js';
import { sanitizeUrlAttribute } from '../../security/urlPolicy.js';
import { isEventHandlerAttribute } from '../../security/eventAttributes.js';
import { isRefusedProperty } from '../../security/refusedProperties.js';
import { findScope } from '../bindingScope.js';
import { formatRenderDiagnostic } from '../../diagnostics/renderDiagnostics.js';
import { syncBinding } from '../controlValue.js';
import { applyProperty } from '../domProperty.js';
import { applyHtmlDirective } from '../htmlDirective.js';
import { keepTransitionClasses, setAuthorClass } from '../transitions.js';
import { enter, leave, getTransitionName, isNodeInPatchTree } from './transitionControl.js';
import { flushLifecycleHooks } from './unmount.js';

/**
 * Resolves the scope an element's bindings belong to.
 * @param {Element} el - The element a binding is attached to.
 * @returns {object|null} The nearest enclosing derived scope, or null.
 */
export function getSlotScope(el) {
  return findScope(el);
}

/**
 * Logs a directive evaluation error, surfacing bridge setup failures directly as AVX_R24.
 * @param {string} code - Diagnostic error code for directive/template evaluation.
 * @param {string} expr - Directive expression that failed.
 * @param {Error|any} err - Thrown error.
 * @param {object} logCtx - Component log context.
 * @param {string} type - Directive expression type for location lookup.
 */
function reportDirectiveError(code, expr, err, logCtx, type) {
  if (err && err.code === AvenxErrorCodes.BRIDGE_SETUP_FAILED) {
    logger.error(err.message, logCtx);
    return;
  }
  const formatted = formatRenderDiagnostic(code, expr, err.message || err, logCtx, { type });
  logger.warn(formatted, logCtx);
}

/**
 * Evaluates and applies directives on a single element.
 * @param {Element} el - The element to evaluate directives on.
 * @param {function(string, object=): any} resolveExpression - The expression evaluator.
 * @param {object} [app] - The application context.
 * @param {object} [context] - Evaluation context (patchRoot, component, logContext, sessionElements).
 * @returns {boolean} Whether children evaluation/diffing should be skipped.
 */
export function applyDirectivesOnElement(el, resolveExpression, app, context = {}) {
  if (!resolveExpression || el.nodeType !== Node.ELEMENT_NODE) {
    return false;
  }
  const slotScope = getSlotScope(el);
  const localResolve = slotScope ? (expr) => resolveExpression(expr, slotScope) : resolveExpression;
  let skipChildren = false;

  const comp =
    el.__avenx_comp_instance ||
    context.patchRoot?.__avenx_comp_instance ||
    context.component ||
    context.options?.component ||
    null;
  const logCtx =
    comp?.$logContext || context.logContext || context.options?.logContext || (comp ? { component: comp } : {});

  // The binding owns the children. Diffing them against the original
  // template would undo edits and move the caret even when the text matches.
  if (el.hasAttribute('data-avenx-editable')) {
    const expr = el.getAttribute('data-avenx-editable');
    skipChildren = true;
    try {
      syncBinding(el, localResolve(expr), expr, logCtx);
    } catch (err) {
      reportDirectiveError(AvenxErrorCodes.TEMPLATE_RENDER_ERROR, expr, err, logCtx, 'editable');
    }
  } else if (el.hasAttribute('data-ax-html')) {
    const expr = el.getAttribute('data-ax-html');
    try {
      applyHtmlDirective(el, localResolve(expr));
      skipChildren = true;
    } catch (err) {
      reportDirectiveError(AvenxErrorCodes.DIRECTIVE_HTML_EVALUATION_FAILED, expr, err, logCtx, 'html');
    }
  }

  // 2. data-ax-show
  if (el.hasAttribute('data-ax-show')) {
    const expr = el.getAttribute('data-ax-show');
    try {
      const value = !!localResolve(expr);
      if (typeof el.__originalDisplay === 'undefined') {
        el.__originalDisplay = el.style.display || '';
      }
      // Remembered rather than read from `style.display`, because the attribute patch that
      // runs before this has already put the author's `style` back: true, false, or null
      // while the element leaves.
      const shown = el.__axShown;
      const transitionName = shown !== undefined && value !== !!shown ? getTransitionName(el, resolveExpression) : null;
      const hide = () => {
        el.__axShown = false;
        if (el.style.display !== 'none') el.style.display = 'none';
      };
      if (value) {
        // Before the display is set: `enter` finishes a leave that is still running, which hides.
        if (transitionName) enter(el, transitionName);
        el.__axShown = true;
        if (el.style.display === 'none') el.style.display = el.__originalDisplay;
      } else if (transitionName) {
        el.__axShown = null;
        leave(el, transitionName, hide);
        // The element is only hidden, not removed, so it must keep being patched. A patch
        // that skipped it would add a second copy.
        delete el._isLeaving;
      } else if (shown !== null) {
        hide();
      }
      el.axShowInitialized = true;
    } catch (err) {
      reportDirectiveError(AvenxErrorCodes.DIRECTIVE_SHOW_EVALUATION_FAILED, expr, err, logCtx, 'show');
    }
  }

  // 3. data-ax-class
  if (el.hasAttribute('data-ax-class')) {
    const expr = el.getAttribute('data-ax-class');
    try {
      const value = localResolve(expr);
      if (el.__lastAxClasses) {
        for (const cls of el.__lastAxClasses) {
          setAuthorClass(el, cls, false);
        }
      }
      const newClasses = [];
      if (typeof value === 'string') {
        newClasses.push(...value.split(/\s+/).filter(Boolean));
      } else if (value && typeof value === 'object') {
        for (const [cls, enabled] of Object.entries(value)) {
          if (enabled) newClasses.push(cls);
        }
      }
      for (const cls of newClasses) {
        setAuthorClass(el, cls, true);
      }
      el.__lastAxClasses = newClasses;
    } catch (err) {
      reportDirectiveError(AvenxErrorCodes.DIRECTIVE_CLASS_EVALUATION_FAILED, expr, err, logCtx, 'class');
    }
  }

  // 4. Dynamic Attribute Name Binding (:[attrName]="attrValue")
  const elAttrs = Array.from(el.attributes || []);
  const currentDynAttrs = [];
  let hasDynAttrDirective = false;
  for (const attr of elAttrs) {
    const match = attr.name.match(/^:\[(.*)\]$/);
    if (match) {
      hasDynAttrDirective = true;
      const nameExpr = match[1];
      const valExpr = attr.value;
      let resolvedName = null;
      try {
        resolvedName = localResolve(nameExpr);
      } catch (err) {
        reportDirectiveError(AvenxErrorCodes.TEMPLATE_RENDER_ERROR, nameExpr, err, logCtx, 'attr_name');
      }

      if (resolvedName != null && String(resolvedName).trim() !== '') {
        const attrName = String(resolvedName).trim();
        if (isEventHandlerAttribute(attrName)) {
          logger.warn(formatMessage(AvenxErrorCodes.SECURITY_BLOCKED_EVENT_ATTRIBUTE, attrName));
          continue;
        }
        let resolvedVal = null;
        if (valExpr) {
          try {
            resolvedVal = localResolve(valExpr);
          } catch (err) {
            reportDirectiveError(AvenxErrorCodes.TEMPLATE_RENDER_ERROR, valExpr, err, logCtx, 'attr_value');
          }
        }

        if (resolvedVal !== false && resolvedVal != null) {
          currentDynAttrs.push(attrName);
          if (resolvedVal === true) {
            el.setAttribute(attrName, 'true');
            if (isBooleanAttribute(attrName)) el[attrName] = true;
          } else {
            const next = keepTransitionClasses(el, attrName, String(resolvedVal));
            el.setAttribute(attrName, sanitizeUrlAttribute(attrName, next));
          }
        } else {
          currentDynAttrs.push(attrName);
          if (el.hasAttribute(attrName)) {
            el.removeAttribute(attrName);
            if (isBooleanAttribute(attrName)) el[attrName] = false;
          }
        }
      }
      el.removeAttribute(attr.name);
    }
  }

  if (hasDynAttrDirective) {
    const prevDynAttrs = el.__avenxDynAttrs || [];
    for (const oldName of prevDynAttrs) {
      if (!currentDynAttrs.includes(oldName)) {
        if (el.hasAttribute(oldName)) {
          el.removeAttribute(oldName);
          if (isBooleanAttribute(oldName)) el[oldName] = false;
        }
      }
    }
    el.__avenxDynAttrs = currentDynAttrs;
  }

  // 5. Property bindings (.prop="expr")
  const domProps = el.getAttribute('data-ax-dom-props');
  if (domProps) {
    // What the element has now is the template's. An attribute or a child it adds later,
    // often in answer to a property, is its own, and patching must leave that alone.
    el.__axTemplate ??= { attrs: new Set(el.getAttributeNames()), empty: !el.hasChildNodes() };
    for (const [name, expr] of Object.entries(JSON.parse(domProps))) {
      if (isRefusedProperty(name)) {
        logger.warn(formatMessage(AvenxErrorCodes.SECURITY_BLOCKED_EVENT_ATTRIBUTE, name));
        continue;
      }
      try {
        applyProperty(el, name, localResolve(expr));
      } catch (err) {
        // A pending resource or a failure belongs to the block around the element.
        const selector = err instanceof Promise ? '[data-ax-suspense]' : '[data-ax-error-boundary]';
        const inTree = el.closest(selector);
        const outside = context.anchor?.closest?.(selector);
        // The framework's own refusal of a write during a render is not the block's to handle.
        if (err?.code === AvenxErrorCodes.STATE_MUTATION_IN_UPDATE) throw err;
        if ((inTree || outside) && context.fail) context.fail(err, inTree, outside);
        else reportDirectiveError(AvenxErrorCodes.TEMPLATE_RENDER_ERROR, expr, err, logCtx, 'dom_prop');
      }
    }
  }

  // 6. Custom Directives
  if (app && app.directives) {
    const attrs = Array.from(el.attributes || []);
    for (const attr of attrs) {
      if (attr.name.startsWith('data-ax-')) {
        const attrKey = attr.name.slice(8);
        const parts = attrKey.split('.');
        const dirName = parts[0];
        if (RESERVED_DIRECTIVE_NAMES.has(dirName)) continue;
        if (app.directives.has(dirName)) {
          const expr = attr.value;
          let value;
          if (expr) {
            try {
              value = localResolve(expr);
            } catch (err) {
              logger.warn(`Failed to evaluate custom directive ${dirName} expression "${expr}": ${err.message || err}`);
            }
          }

          if (!el.__avenx_directives) {
            el.__avenx_directives = new Map();
          }

          const oldInfo = el.__avenx_directives.get(attrKey);
          if (!oldInfo) {
            const modifiers = {};
            for (let i = 1; i < parts.length; i++) {
              if (parts[i]) modifiers[parts[i]] = true;
            }

            el.__avenx_directives.set(attrKey, {
              name: dirName,
              value,
              oldValue: undefined,
              expression: expr,
              modifiers,
              mountedCalled: false,
              valueChanged: false,
            });
          } else {
            const oldValue = oldInfo.value;
            if (value !== oldValue) {
              oldInfo.oldValue = oldValue;
              oldInfo.value = value;
              oldInfo.expression = expr;
              oldInfo.valueChanged = true;
            } else {
              oldInfo.valueChanged = false;
            }
          }

          if (context.sessionElements) {
            context.sessionElements.add(el);
          }
        }
      }
    }
  }

  return skipChildren;
}

/**
 * Recursively applies directives to an element and its children.
 * @param {Element} element - The target element.
 * @param {function(string, object=): any} resolveExpression - Expression resolver callback.
 * @param {object} [app] - The application context.
 * @param {object} [context] - Context containing sessionElements and patchRoot.
 */
export function applyDirectivesInternal(element, resolveExpression, app, context = {}) {
  const skip = applyDirectivesOnElement(element, resolveExpression, app, context);
  if (!skip) {
    const children = Array.from(element.childNodes);
    for (const child of children) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        applyDirectivesInternal(child, resolveExpression, app, context);
      }
    }
  }
}

/**
 * Recursively applies custom directives to an element and its children and flushes lifecycle hooks.
 * @param {Element} element - The element tree root.
 * @param {function(string, object=): any} resolveExpression - The expression evaluator.
 * @param {object} [app] - The application context.
 * @param {object} [options] - Optional settings (patchRoot, logContext, component).
 */
export function applyDirectives(element, resolveExpression, app, options = {}) {
  const sessionElements = new Set();
  const patchRoot = options.patchRoot || element;
  const context = { ...options, patchRoot, sessionElements };

  try {
    applyDirectivesInternal(element, resolveExpression, app, context);
    flushLifecycleHooks(sessionElements, (el) => isNodeInPatchTree(el, patchRoot), app);
  } finally {
    sessionElements.clear();
  }
}
