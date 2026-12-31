/**
 * @file accessibility.js
 * @description Static accessibility (a11y) lint rules for Avenx templates.
 *
 * Implements statically decidable, high-confidence accessibility checks
 * over the parsed template node tree.
 * @module lib/compiler/rules/accessibility
 */

import path from 'path';
import { parseHTML } from '../parser/htmlTree.js';
import { AvenxErrorCodes } from '../../core/runtime/AvenxError.js';
import { TemplateValidationError } from '../errors/TemplateValidationError.js';
import { isPropBinding, propertyName } from '../utils/propBindings.js';
import { reportWarning } from '../utils/warningReporter.js';
import { getClosestKey } from '../../config.js';
import {
  ARIA_ROLES,
  ARIA_ATTRIBUTES,
  ARIA_ATTRIBUTE_TYPES,
  isValidAriaValue,
} from './ariaVocabulary.js';

import {
  findProjectRoot,
  findRegisteredComponents,
  resolveComponentsDir,
} from '../../core/tooling/componentTagNaming.js';
import { ACCESSIBILITY_RULES } from '../../core/diagnostics/accessibilityRules.js';
export { ACCESSIBILITY_RULES, A11Y_WARNING_CODES } from '../../core/diagnostics/accessibilityRules.js';

/**
 * Elements that are naturally interactive in HTML.
 * @type {Set<string>}
 */
const NATURALLY_INTERACTIVE_ELEMENTS = new Set([
  'a',
  'button',
  'input',
  'select',
  'textarea',
  'details',
  'summary',
  'dialog',
  'option',
]);

/**
 * Form control element tag names.
 * @type {Set<string>}
 */
const FORM_CONTROL_TAGS = new Set(['input', 'select', 'textarea']);

/**
 * Input types that do not require an associated text label.
 * @type {Set<string>}
 */
const UNLABELED_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image']);

/**
 * Checks whether a tag name denotes a custom component or framework element.
 * Custom components are:
 * - PascalCase tags (e.g. `<UserProfileCard />`)
 * - Web components containing a hyphen (e.g. `<custom-widget />`)
 * - Directives and built-in control tags (e.g. `@for`, `slot`, `Component`)
 * @param {string} tag
 * @returns {boolean}
 */
export function isCustomComponent(tag) {
  if (!tag || typeof tag !== 'string') return false;
  if (tag.startsWith('@')) return true;
  if (tag === 'Component' || tag === 'slot') return true;
  if (/^[A-Z]/.test(tag)) return true;
  if (tag.includes('-')) return true;
  return false;
}

/**
 * Normalizes element attributes from either an object map, AST attributes array, or node object.
 * @param {any} attrs
 * @returns {Object<string, string>}
 */
function normalizeAttrs(attrs) {
  if (!attrs) return {};
  if (Array.isArray(attrs)) {
    const map = {};
    for (const item of attrs) {
      if (item && typeof item === 'object') {
        const k = item.name || item.key;
        if (k) map[k] = item.value !== undefined ? item.value : '';
      }
    }
    return normalizeAttrs(map);
  }
  if (attrs.attributes && Array.isArray(attrs.attributes)) {
    return normalizeAttrs(attrs.attributes);
  }
  if (attrs.attrs && typeof attrs.attrs === 'object') {
    return normalizeAttrs(attrs.attrs);
  }
  return Object.keys(attrs).some(isPropBinding) ? withReflectedAttributes(attrs) : attrs;
}

/**
 * Adds, for each `.prop` binding, the binding of the attribute that the property
 * reflects: `.alt` names an image as `:alt` does, and `.ariaLabel` as `:aria-label`.
 * @param {Object<string, string>} attrs - The attributes as written.
 * @returns {Object<string, string>} The attributes and what the properties stand for.
 */
function withReflectedAttributes(attrs) {
  const map = { ...attrs };
  for (const key of Object.keys(attrs)) {
    if (!isPropBinding(key)) continue;
    const property = propertyName(key);
    const attribute = property === 'htmlFor' ? 'for' : property.replace(/^aria(?=[A-Z])/, 'aria-').replace(/Elements?$/, '');
    map[`:${attribute.toLowerCase()}`] ??= attrs[key];
  }
  return map;
}

/**
 * Checks whether an attribute (static or dynamic) is present on an element.
 * Matches:
 *  - exact name (e.g. 'alt')
 *  - bound directive (e.g. ':alt')
 *  - dynamic modifier (e.g. 'alt.lazy')
 * @param {any} attrs
 * @param {string} name
 * @returns {boolean}
 */
export function hasAttribute(attrs, name) {
  const map = normalizeAttrs(attrs);
  if (!map || typeof map !== 'object') return false;
  if (map[name] !== undefined) return true;
  if (map[`:${name}`] !== undefined) return true;
  const boundPrefix = `:${name}`;
  for (const key of Object.keys(map)) {
    if (key === name || key === boundPrefix) return true;
    if (key.startsWith(`${name}.`) || key.startsWith(`${boundPrefix}.`)) return true;
    if (key.startsWith(`:[${name}]`)) return true;
  }
  return false;
}

/**
 * Returns attribute value if present, considering static and dynamic bindings.
 * @param {any} attrs
 * @param {string} name
 * @returns {string|undefined}
 */
export function getAttributeValue(attrs, name) {
  const map = normalizeAttrs(attrs);
  if (!map || typeof map !== 'object') return undefined;
  if (map[name] !== undefined) return map[name];
  if (map[`:${name}`] !== undefined) return map[`:${name}`];
  return undefined;
}

/**
 * Checks whether an attribute value string contains dynamic interpolations (e.g. {{ ... }}).
 * @param {any} val
 * @returns {boolean}
 */
function isInterpolatedValue(val) {
  if (typeof val !== 'string') return false;
  return val.includes('{{') && val.includes('}}');
}

/**
 * Returns static attribute value if present and non-dynamic.
 * Returns undefined if attribute is not present, or if it is dynamic
 * (directive prefix `:`, dynamic interpolations `{{ ... }}`, or listed in `data-ax-dyn-attrs`).
 * @param {any} attrs
 * @param {string} name
 * @returns {string|undefined}
 */
export function getStaticAttributeValue(attrs, name) {
  const map = normalizeAttrs(attrs);
  if (!map || typeof map !== 'object') return undefined;

  // Directives like :role or :aria-hidden
  if (map[`:${name}`] !== undefined) return undefined;
  for (const key of Object.keys(map)) {
    if (key.startsWith(`:[${name}]`) || key.startsWith(`:${name}.`)) return undefined;
  }

  // Check data-ax-dyn-attrs
  if (map['data-ax-dyn-attrs']) {
    const dynList = map['data-ax-dyn-attrs'].split(',').map((s) => s.trim().toLowerCase());
    if (dynList.includes(name.toLowerCase())) return undefined;
  }

  const val = map[name];
  if (val === undefined) return undefined;
  if (typeof val === 'string' && isInterpolatedValue(val)) return undefined;

  return val;
}

/**
 * Checks whether a node or its subtree contains accessible content.
 * Used for <button> accessible name validation.
 * @param {object} node
 * @returns {boolean}
 */
function hasAccessibleContent(node) {
  if (!node) return false;

  // Text nodes with content or interpolation
  if (node.type === 'text') {
    const text = typeof node.content === 'string' ? node.content.trim() : '';
    return text.length > 0;
  }

  if (node.type === 'interpolation') {
    return true;
  }

  if (node.type === 'element') {
    const tag = (node.tagName || '').toLowerCase();

    // Slots project dynamic caller content
    if (tag === 'slot') {
      return true;
    }

    // Custom components render their own content
    if (isCustomComponent(node.tagName)) {
      return true;
    }

    // Accessible attributes on child
    if (
      hasAttribute(node.attrs, 'aria-label') ||
      hasAttribute(node.attrs, 'aria-labelledby') ||
      hasAttribute(node.attrs, 'title')
    ) {
      return true;
    }

    // <img> with alt attribute
    if (tag === 'img' && hasAttribute(node.attrs, 'alt')) {
      return true;
    }

    // <svg> with aria-label or child <title>
    if (tag === 'svg') {
      if (hasAttribute(node.attrs, 'aria-label') || hasAttribute(node.attrs, 'aria-labelledby')) {
        return true;
      }
      if (Array.isArray(node.children) && node.children.some((c) => c.tagName && c.tagName.toLowerCase() === 'title')) {
        return true;
      }
    }

    // Check children recursively
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        if (hasAccessibleContent(child)) {
          return true;
        }
      }
    }
  }

  return false;
}

/**
 * Checks whether a node has keyboard event handlers.
 * @param {Object<string, string>} attrs
 * @returns {boolean}
 */
function hasKeyboardHandler(attrs) {
  if (!attrs) return false;
  for (const key of Object.keys(attrs)) {
    const clean = key.startsWith(':') ? key.slice(1) : key;
    if (
      clean.startsWith('@keydown') ||
      clean.startsWith('@keyup') ||
      clean.startsWith('@keypress') ||
      clean === 'onkeydown' ||
      clean === 'onkeyup' ||
      clean === 'onkeypress'
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a node has click handlers.
 * @param {Object<string, string>} attrs
 * @returns {boolean}
 */
function hasClickHandler(attrs) {
  if (!attrs) return false;
  for (const key of Object.keys(attrs)) {
    const clean = key.startsWith(':') ? key.slice(1) : key;
    if (clean.startsWith('@click') || clean.startsWith('@dblclick') || clean === 'onclick') {
      // External modifiers listen on document/window, not on this element.
      if (clean.startsWith('@')) {
        const mods = clean.split('.').slice(1);
        if (mods.includes('outside') || mods.includes('window') || mods.includes('document')) continue;
      }
      return true;
    }
  }
  return false;
}

/** Component tags the @avenx/charts plugin registers at runtime. */
const CHART_COMPONENT_TAG = /^Chart(?:Line|Bar|Area)$/;

/** Every name the plugin registers its charts under, for `data-avenx-comp` hosts. */
const CHART_COMPONENT_NAME = /^(?:Chart(?:Line|Bar|Area)|chart[.-](?:line|bar|area))$/;

/**
 * Checks whether the project has a component file of its own for a tag.
 * @param {string} tag - PascalCase component tag.
 * @param {Set<string>|null|undefined} componentNames - Components the caller knows of.
 * @param {string|undefined} filePath - File the tag is in, used to find the
 *   project's components when the caller has no list (ESLint, @avenx/vite).
 * @returns {boolean} True when the project declares the component.
 */
function isProjectComponent(tag, componentNames, filePath) {
  if (componentNames && componentNames.size > 0) return componentNames.has(tag);
  if (!filePath || !path.isAbsolute(filePath)) return false;
  const root = findProjectRoot(filePath, path.parse(filePath).root);
  return findRegisteredComponents(root, resolveComponentsDir(root)).has(tag);
}

/**
 * Returns the chart name of an element that mounts an @avenx/charts component:
 * `<ChartLine>`, the `<chart.line>` shorthand, or the `data-avenx-comp` host
 * the shorthand expands to. A hyphenated `<chart-line>` may be anybody's custom
 * element, and a project component of the same name is not the plugin's.
 * @param {object} node - Parsed element.
 * @param {object} options - Options of {@link findAccessibilityIssues}.
 * @returns {string|null} The name as written, or null when it is not a chart.
 */
function chartComponentName(node, options) {
  const tag = node.tagName || '';
  if (/^chart\.(?:line|bar|area)$/i.test(tag)) return tag;
  const host = node.attrs && node.attrs['data-avenx-comp'];
  const name = CHART_COMPONENT_TAG.test(tag) ? tag : CHART_COMPONENT_NAME.test(host || '') ? host : null;
  return name && !isProjectComponent(name, options.componentNames, options.filePath) ? name : null;
}

/**
 * Checks whether a chart is given a name, or may be given one that cannot be
 * read from the template: a bound value, a dynamic attribute name or a spread.
 * @param {Object<string, string>} attrs - Attributes of the chart tag.
 * @returns {boolean} False only when the chart certainly has no name.
 */
function mayHaveChartName(attrs) {
  return Object.entries(attrs || {}).some(([key, raw]) => {
    if (key.startsWith(':[') || key.includes('{') || key.startsWith('...')) return true;
    const isBound = /^(?::|\.|data-props-)/.test(key);
    const prop = key.replace(/^(?::|\.|data-props-)/, '').toLowerCase();
    if (!['title', 'aria-label', 'aria-labelledby', 'arialabel'].includes(prop)) return false;
    const value = String(raw ?? '').trim();
    // A constant expression is as readable as a plain attribute.
    const text = isBound ? value.replace(/^(['"`])\s*\1$/, '') : value;
    // A bare attribute, and these literals, reach the chart as non-text values.
    return text !== '' && !['true', 'false', 'null', 'undefined'].includes(text);
  });
}

/**
 * Scans a template node tree and returns all static accessibility issues found.
 * @param {string|object[]} templateOrNodes - Template HTML string or pre-parsed HTMLNode array.
 * @param {object} [options]
 * @param {string} [options.componentName] - Target component or page name.
 * @param {string} [options.filePath] - Source file path.
 * @param {string[]} [options.customVoidTags] - Custom void tags.
 * @param {Set<string>|null} [options.componentNames] - Every component and page the project declares.
 * @returns {Array<object>} Array of structured issue objects.
 */
export function findAccessibilityIssues(templateOrNodes, options = {}) {
  const opts = typeof options === 'string' ? { componentName: options } : (options || {});
  const customVoidTags = opts.customVoidTags || [];
  let nodes;

  if (typeof templateOrNodes === 'string') {
    try {
      nodes = parseHTML(templateOrNodes, customVoidTags);
    } catch {
      return [];
    }
  } else if (Array.isArray(templateOrNodes)) {
    nodes = templateOrNodes;
  } else {
    return [];
  }

  const componentName = opts.componentName || 'Component';
  const issues = [];

  // Pass 1: Collect label `for` targets across template to match with control IDs
  const labelForIds = new Set();
  const collectLabelFor = (nodeList) => {
    for (const node of nodeList) {
      if (node && node.type === 'element') {
        const tag = (node.tagName || '').toLowerCase();
        if (tag === 'label') {
          const forVal = getAttributeValue(node.attrs, 'for') || getAttributeValue(node.attrs, 'htmlFor');
          if (forVal) {
            labelForIds.add(forVal.trim());
          }
        }
        if (Array.isArray(node.children) && node.children.length > 0) {
          collectLabelFor(node.children);
        }
      }
    }
  };
  collectLabelFor(nodes);

  // Pass 2: Traverse elements and apply accessibility rules
  const walk = (nodeList, insideLabel = false, insideTrapFocusPortal = false) => {
    for (const node of nodeList) {
      if (!node || node.type !== 'element') {
        continue;
      }

      const rawTag = node.tagName || '';
      const tag = rawTag.toLowerCase();
      const isCustom = isCustomComponent(rawTag);
      const isLabelElement = tag === 'label';
      const currentInsideLabel = insideLabel || isLabelElement;
      const attrsForPortal = node.attrs || {};
      const trapFocusValue =
        tag === '@portal'
          ? getAttributeValue(attrsForPortal, 'trap-focus')
          : tag === 'template' && hasAttribute(attrsForPortal, 'data-ax-portal')
            ? getAttributeValue(attrsForPortal, 'data-ax-portal-trap-focus')
            : undefined;
      const isTrapFocusPortal =
        (tag === '@portal' && hasAttribute(attrsForPortal, 'trap-focus')) ||
        (tag === 'template' &&
          hasAttribute(attrsForPortal, 'data-ax-portal') &&
          hasAttribute(attrsForPortal, 'data-ax-portal-trap-focus'));
      const currentInsideTrapFocusPortal =
        insideTrapFocusPortal ||
        (isTrapFocusPortal && String(trapFocusValue ?? '').trim().toLowerCase() !== 'false');

      // Charts from @avenx/charts need a name (AVX_W95). Only the author knows it:
      // the plugin can say no more than "Line chart".
      const chart = chartComponentName(node, opts);
      if (chart && !mayHaveChartName(node.attrs)) {
        issues.push({
          code: ACCESSIBILITY_RULES.CHART_NAME.code,
          ruleId: ACCESSIBILITY_RULES.CHART_NAME.name,
          element: `<${chart}>`,
          component: componentName,
          componentName,
          remedy: 'Add a title saying what the chart shows, or provide aria-label or aria-labelledby.',
          message: `<${chart}> has no accessible name (in component <${componentName}>). Add a title saying what the chart shows.`,
          line: node.line || 1,
          column: node.column || 1,
          length: rawTag.length + 1,
          node,
        });
      }

      // Skip custom components from native HTML checks
      if (!isCustom) {
        const attrs = node.attrs || {};
        const line = node.line || 1;
        const column = node.column || 1;
        // The element's position is its `<`, so the span is `<` plus the name.
        const length = rawTag.length + 1;

        // Rule 1: <img> without alt attribute (AVX_W65)
        if (tag === 'img') {
          if (!hasAttribute(attrs, 'alt')) {
            issues.push({
              code: ACCESSIBILITY_RULES.IMAGE_ALT.code,
              ruleId: ACCESSIBILITY_RULES.IMAGE_ALT.name,
              element: '<img>',
              component: componentName,
              componentName,
              remedy: 'Provide an alt attribute describing the image, or alt="" if the image is decorative.',
              message: `<img> element is missing an alt attribute (in component <${componentName}>). Provide alt="..." or alt="" for decorative images.`,
              line,
              column,
              length,
              node,
            });
          }
        }

        // Rule 2: Interactive handlers on non-interactive elements without role and keyboard access (AVX_W66)
        if (!NATURALLY_INTERACTIVE_ELEMENTS.has(tag) && hasClickHandler(attrs)) {
          const hasRole = hasAttribute(attrs, 'role');
          const hasKeyboard = hasKeyboardHandler(attrs);
          if (!hasRole && !hasKeyboard) {
            issues.push({
              code: ACCESSIBILITY_RULES.INTERACTIVE_ROLE.code,
              ruleId: ACCESSIBILITY_RULES.INTERACTIVE_ROLE.name,
              element: `<${rawTag}>`,
              component: componentName,
              componentName,
              remedy: 'Use a native <button>, or add role="button" and a keyboard event handler (@keydown).',
              message: `Interactive handler on non-interactive element <${rawTag}> without role or keyboard access (in component <${componentName}>). Use a native <button> or add role="button" and a keyboard event handler (@keydown).`,
              line,
              column,
              length,
              node,
            });
          }
        }

        // Rule 3: <a> without href used as a button (AVX_W67)
        if (tag === 'a') {
          if (!hasAttribute(attrs, 'href')) {
            issues.push({
              code: ACCESSIBILITY_RULES.ANCHOR_HREF.code,
              ruleId: ACCESSIBILITY_RULES.ANCHOR_HREF.name,
              element: '<a>',
              component: componentName,
              componentName,
              remedy: 'Provide an href attribute, or use a <button> element if triggering an in-page action.',
              message: `<a> element is missing an href attribute (in component <${componentName}>). Anchors require an href to be accessible; use <button> if triggering an in-page action.`,
              line,
              column,
              length,
              node,
            });
          }
        }

        // Rule 4: Form controls with no associated label, aria-label or aria-labelledby (AVX_W68)
        if (FORM_CONTROL_TAGS.has(tag)) {
          let skipControl = false;
          if (tag === 'input') {
            const inputType = (getAttributeValue(attrs, 'type') || 'text').toLowerCase().trim();
            if (UNLABELED_INPUT_TYPES.has(inputType)) {
              skipControl = true;
            }
          }

          if (!skipControl) {
            const hasAriaLabel = hasAttribute(attrs, 'aria-label');
            const hasAriaLabelledby = hasAttribute(attrs, 'aria-labelledby');
            const hasTitle = hasAttribute(attrs, 'title');
            const idVal = getAttributeValue(attrs, 'id');
            const hasMatchingLabel = idVal && labelForIds.has(idVal.trim());

            if (!currentInsideLabel && !hasAriaLabel && !hasAriaLabelledby && !hasTitle && !hasMatchingLabel) {
              issues.push({
                code: ACCESSIBILITY_RULES.FORM_LABEL.code,
                ruleId: ACCESSIBILITY_RULES.FORM_LABEL.name,
                element: `<${rawTag}>`,
                component: componentName,
                componentName,
                remedy: 'Associate a <label for="..."> with the form control, wrap it in a <label>, or provide an aria-label or aria-labelledby attribute.',
                message: `Form control <${rawTag}> has no associated <label>, aria-label, or aria-labelledby (in component <${componentName}>). Associate a <label for="...">, wrap in a <label>, or provide an aria-label.`,
                line,
                column,
                length,
                node,
              });
            }
          }
        }

        // Rule 5: <button> with no accessible name (AVX_W69)
        if (tag === 'button') {
          const hasAriaLabel = hasAttribute(attrs, 'aria-label');
          const hasAriaLabelledby = hasAttribute(attrs, 'aria-labelledby');
          const hasTitle = hasAttribute(attrs, 'title');
          const hasContent = hasAccessibleContent(node);

          if (!hasAriaLabel && !hasAriaLabelledby && !hasTitle && !hasContent) {
            issues.push({
              code: ACCESSIBILITY_RULES.BUTTON_NAME.code,
              ruleId: ACCESSIBILITY_RULES.BUTTON_NAME.name,
              element: '<button>',
              component: componentName,
              componentName,
              remedy: 'Provide text content within the <button>, or add an aria-label or aria-labelledby attribute.',
              message: `<button> has no accessible name (in component <${componentName}>). Provide button text content or an aria-label.`,
              line,
              column,
              length,
              node,
            });
          }
        }

        // Iframes need a name unless explicitly hidden from assistive technology.
        // Accept dynamic names without trying to evaluate their runtime value.
        if (tag === 'iframe' && getStaticAttributeValue(attrs, 'aria-hidden') !== 'true') {
          const hasName = ['title', 'aria-label', 'aria-labelledby'].some((name) => {
            if (!hasAttribute(attrs, name)) return false;
            const value = getStaticAttributeValue(attrs, name);
            return value === undefined || String(value).trim().length > 0;
          });
          if (!hasName) {
            issues.push({
              code: ACCESSIBILITY_RULES.IFRAME_NAME.code,
              ruleId: ACCESSIBILITY_RULES.IFRAME_NAME.name,
              element: '<iframe>',
              component: componentName,
              componentName,
              remedy: 'Add a title describing the frame contents, or provide aria-label or aria-labelledby.',
              message: `<iframe> has no accessible name (in component <${componentName}>). Add a title describing the frame contents.`,
              line,
              column,
              length,
              node,
            });
          }
        }

        // Rule 6: Positive tabindex greater than zero (AVX_W70)
        const tabIndexVal = getAttributeValue(attrs, 'tabindex') ?? getAttributeValue(attrs, 'tabIndex');
        if (tabIndexVal !== undefined && typeof tabIndexVal === 'string') {
          const trimmed = tabIndexVal.trim();
          if (/^\+?[1-9]\d*$/.test(trimmed)) {
            issues.push({
              code: ACCESSIBILITY_RULES.POSITIVE_TABINDEX.code,
              ruleId: ACCESSIBILITY_RULES.POSITIVE_TABINDEX.name,
              element: `<${rawTag}>`,
              component: componentName,
              componentName,
              value: trimmed,
              remedy: 'Avoid positive tabindex values which disrupt document tab order; use tabindex="0" or tabindex="-1".',
              message: `Positive tabindex "${trimmed}" disrupts document navigation order (in component <${componentName}>). Use tabindex="0" or "-1".`,
              line,
              column,
              length,
              node,
            });
          }
        }

        // Rule 12: autofocus attribute (AVX_W84)
        // Inside <@portal trap-focus>, autofocus explicitly picks initial modal focus.
        if (!currentInsideTrapFocusPortal && (hasAttribute(attrs, 'autofocus') || hasAttribute(attrs, 'autoFocus'))) {
          issues.push({
            code: ACCESSIBILITY_RULES.AUTOFOCUS.code,
            ruleId: ACCESSIBILITY_RULES.AUTOFOCUS.name,
            element: `<${rawTag}>`,
            component: componentName,
            componentName,
            remedy: 'Remove autofocus and manage focus explicitly in onMount or an action when appropriate.',
            message: `Element <${rawTag}> uses the autofocus attribute (in component <${componentName}>). Moving focus on load can disorient screen-reader and keyboard users; manage focus explicitly in onMount or an action instead.`,
            line,
            column,
            length,
            node,
          });
        }

        // Rule 13: accesskey attribute (AVX_W85)
        if (hasAttribute(attrs, 'accesskey') || hasAttribute(attrs, 'accessKey')) {
          issues.push({
            code: ACCESSIBILITY_RULES.ACCESSKEY.code,
            ruleId: ACCESSIBILITY_RULES.ACCESSKEY.name,
            element: `<${rawTag}>`,
            component: componentName,
            componentName,
            remedy: 'Remove accesskey and prefer visible controls or an explicit @keydown handler.',
            message: `Element <${rawTag}> uses the accesskey attribute (in component <${componentName}>). Browser and assistive-technology shortcuts vary and often collide with accesskey; prefer visible controls or an explicit @keydown handler instead.`,
            line,
            column,
            length,
            node,
          });
        }

        // Rule 7: Unknown WAI-ARIA role (AVX_W72)
        const roleVal = getStaticAttributeValue(attrs, 'role');
        if (roleVal !== undefined && typeof roleVal === 'string') {
          const trimmedRole = roleVal.trim();
          const tokens = trimmedRole ? trimmedRole.split(/\s+/) : [''];
          for (const token of tokens) {
            if (!token || !ARIA_ROLES.has(token)) {
              const closest = token ? getClosestKey(token, [...ARIA_ROLES]) : null;
              const suggestion = closest ? ` Did you mean "${closest}"?` : '';
              issues.push({
                code: ACCESSIBILITY_RULES.ARIA_UNKNOWN_ROLE.code,
                ruleId: ACCESSIBILITY_RULES.ARIA_UNKNOWN_ROLE.name,
                element: `<${rawTag}>`,
                component: componentName,
                componentName,
                role: token,
                value: token,
                closest,
                suggestion: closest ? `Did you mean "${closest}"?` : null,
                remedy: closest
                  ? `Did you mean role="${closest}"? Use a valid non-abstract WAI-ARIA role.`
                  : 'Use a valid non-abstract WAI-ARIA role (such as role="button", role="dialog", role="status").',
                message: `Unknown ARIA role "${token}" on element <${rawTag}> (in component <${componentName}>).${suggestion} Specify a valid non-abstract WAI-ARIA role.`,
                line,
                column,
                length,
                node,
              });
            }
          }
        }

        // Rule 8: Unknown aria-* attribute (AVX_W73) & Rule 9: Invalid value for aria-* attribute (AVX_W74)
        const dynAttrsList = (attrs['data-ax-dyn-attrs'] || '')
          .split(',')
          .map((s) => s.trim().toLowerCase());

        for (const [attrName, attrVal] of Object.entries(attrs)) {
          if (typeof attrName !== 'string') continue;
          if (attrName.startsWith(':') || attrName.startsWith('@')) continue;
          if (attrName === 'data-ax-dyn-attrs') continue;
          if (isInterpolatedValue(attrVal)) continue;

          const lowerAttrName = attrName.toLowerCase().trim();
          if (dynAttrsList.includes(lowerAttrName)) continue;

          if (lowerAttrName.startsWith('aria-')) {
            if (!ARIA_ATTRIBUTES.has(lowerAttrName)) {
              // Rule 8: aria-unknown-attribute (AVX_W73)
              const closest = getClosestKey(lowerAttrName, [...ARIA_ATTRIBUTES]);
              const suggestion = closest ? ` Did you mean "${closest}"?` : '';
              issues.push({
                code: ACCESSIBILITY_RULES.ARIA_UNKNOWN_ATTRIBUTE.code,
                ruleId: ACCESSIBILITY_RULES.ARIA_UNKNOWN_ATTRIBUTE.name,
                element: `<${rawTag}>`,
                component: componentName,
                componentName,
                attribute: attrName,
                name: attrName,
                value: attrVal,
                closest,
                suggestion: closest ? `Did you mean "${closest}"?` : null,
                remedy: closest
                  ? `Did you mean "${closest}"? Verify spelling against the WAI-ARIA specification.`
                  : 'Specify a valid WAI-ARIA attribute.',
                message: `Unknown ARIA attribute "${attrName}" on element <${rawTag}> (in component <${componentName}>).${suggestion} Specify a valid WAI-ARIA attribute.`,
                line,
                column,
                length,
                node,
              });
            } else {
              // Rule 9: aria-invalid-value (AVX_W74)
              if (typeof attrVal === 'string' && !isValidAriaValue(lowerAttrName, attrVal)) {
                const def = ARIA_ATTRIBUTE_TYPES[lowerAttrName];
                const expectedStr = def?.values
                  ? `one of ${def.values.map((v) => `"${v}"`).join(', ')}`
                  : def?.type
                    ? `a valid ${def.type}`
                    : 'a valid value';
                issues.push({
                  code: ACCESSIBILITY_RULES.ARIA_INVALID_VALUE.code,
                  ruleId: ACCESSIBILITY_RULES.ARIA_INVALID_VALUE.name,
                  element: `<${rawTag}>`,
                  component: componentName,
                  componentName,
                  attribute: attrName,
                  value: attrVal,
                  expected: expectedStr,
                  remedy: `Provide a valid value for "${attrName}" (${expectedStr}).`,
                  message: `Invalid value "${attrVal}" for ARIA attribute "${attrName}" on element <${rawTag}> (in component <${componentName}>). Expected ${expectedStr}.`,
                  line,
                  column,
                  length,
                  node,
                });
              }
            }
          }
        }

        // Rule 10: aria-hidden="true" on focusable element (AVX_W75)
        const ariaHiddenVal = getStaticAttributeValue(attrs, 'aria-hidden');
        if (ariaHiddenVal === 'true') {
          const tabIndexVal = getStaticAttributeValue(attrs, 'tabindex') ?? getStaticAttributeValue(attrs, 'tabIndex');
          const isNegativeTabIndex = typeof tabIndexVal === 'string' && /^\s*-\d+\s*$/.test(tabIndexVal);

          let isFocusable = false;

          if (!isNegativeTabIndex) {
            if (tag === 'a' && hasAttribute(attrs, 'href')) {
              isFocusable = true;
            } else if (
              tag === 'button' ||
              tag === 'select' ||
              tag === 'textarea' ||
              tag === 'summary' ||
              tag === 'iframe'
            ) {
              isFocusable = true;
            } else if (tag === 'input') {
              const inputType = (getAttributeValue(attrs, 'type') || '').toLowerCase().trim();
              if (inputType !== 'hidden') {
                isFocusable = true;
              }
            } else if (typeof tabIndexVal === 'string') {
              const trimmedTab = tabIndexVal.trim();
              if (/^\+?\d+$/.test(trimmedTab)) {
                isFocusable = true;
              }
            }
          }

          if (isFocusable) {
            issues.push({
              code: ACCESSIBILITY_RULES.ARIA_HIDDEN_FOCUSABLE.code,
              ruleId: ACCESSIBILITY_RULES.ARIA_HIDDEN_FOCUSABLE.name,
              element: `<${rawTag}>`,
              component: componentName,
              componentName,
              remedy: 'Remove aria-hidden="true" from focusable elements or use tabindex="-1".',
              message: `Focusable element <${rawTag}> has aria-hidden="true" (in component <${componentName}>). Remove aria-hidden="true" or use tabindex="-1".`,
              line,
              column,
              length,
              node,
            });
          }
        }
      }

      if (Array.isArray(node.children) && node.children.length > 0) {
        walk(node.children, currentInsideLabel, currentInsideTrapFocusPortal);
      }
    }
  };

  walk(nodes, false, false);
  return issues;
}

/**
 * Returns the catalogue suggestion slot text for an ARIA issue, such as ` Did you mean "button"?`.
 * @param {object} issue - Accessibility issue.
 * @returns {string} Leading-space suggestion text, or an empty string when there is no close match.
 */
function suggestionText(issue) {
  return issue.suggestion ? ` ${issue.suggestion}` : '';
}

/**
 * Validates accessibility rules over a template and reports warnings.
 * @param {string|object[]} templateOrNodes - Template source string or parsed node array.
 * @param {string} filePath - Path to component file.
 * @param {string} componentName - Name of component.
 * @param {object} [config] - Project configuration with warning severity overrides.
 * @param {string} [sourceText] - Full authored template string for caret formatting.
 * @param {Set<string>|null} [componentNames] - Every component and page the project declares.
 * @returns {Array<object>} Found issues.
 */
export function validateAccessibility(
  templateOrNodes,
  filePath,
  componentName,
  config = {},
  sourceText = '',
  componentNames = null,
) {
  const customVoidTags = (config && config.customVoidTags) || [];
  const issues = findAccessibilityIssues(templateOrNodes, {
    filePath,
    componentName,
    customVoidTags,
    componentNames,
  });

  const source = typeof templateOrNodes === 'string' ? templateOrNodes : sourceText;

  for (const issue of issues) {
    let err;
    switch (issue.code) {
      case AvenxErrorCodes.COMPILER_A11Y_IMAGE_ALT:
      case AvenxErrorCodes.COMPILER_A11Y_ANCHOR_HREF:
      case AvenxErrorCodes.COMPILER_A11Y_BUTTON_NAME:
      case AvenxErrorCodes.COMPILER_A11Y_IFRAME_NAME:
        err = new TemplateValidationError(issue.code, componentName);
        break;
      case AvenxErrorCodes.COMPILER_A11Y_INTERACTIVE_ROLE:
      case AvenxErrorCodes.COMPILER_A11Y_FORM_LABEL:
      case AvenxErrorCodes.COMPILER_A11Y_CHART_NAME:
        err = new TemplateValidationError(issue.code, issue.element, componentName);
        break;
      case AvenxErrorCodes.COMPILER_A11Y_POSITIVE_TABINDEX:
        err = new TemplateValidationError(issue.code, issue.value || '1', componentName);
        break;
      case AvenxErrorCodes.COMPILER_A11Y_ARIA_UNKNOWN_ROLE:
        err = new TemplateValidationError(issue.code, issue.role || issue.value, issue.element, componentName, suggestionText(issue));
        break;
      case AvenxErrorCodes.COMPILER_A11Y_ARIA_UNKNOWN_ATTRIBUTE:
        err = new TemplateValidationError(issue.code, issue.attribute || issue.name, issue.element, componentName, suggestionText(issue));
        break;
      case AvenxErrorCodes.COMPILER_A11Y_ARIA_INVALID_VALUE:
        err = new TemplateValidationError(
          issue.code,
          issue.value,
          issue.attribute,
          issue.element,
          componentName,
          issue.expected ? ` Expected ${issue.expected}.` : '',
        );
        break;
      case AvenxErrorCodes.COMPILER_A11Y_ARIA_HIDDEN_FOCUSABLE:
      case AvenxErrorCodes.COMPILER_A11Y_AUTOFOCUS:
      case AvenxErrorCodes.COMPILER_A11Y_ACCESSKEY:
        err = new TemplateValidationError(issue.code, issue.element, componentName);
        break;
      default:
        err = new TemplateValidationError(issue.code, componentName);
    }

    if (filePath) {
      err.filePath = filePath;
      err.filename = filePath;
    }

    if (source && issue.line) {
      err.setLocation({
        source,
        line: issue.line,
        column: issue.column || 1,
        filename: filePath,
        // Without a known length the finding has a start only; a guessed
        // one-character end would claim a span nobody measured.
        length: issue.length || undefined,
      });
    }

    reportWarning(issue.code, err, config);
  }

  return issues;
}
