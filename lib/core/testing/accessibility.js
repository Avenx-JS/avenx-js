import { findAccessibilityIssues } from '../../compiler/rules/accessibility.js';
import { ARIA_ATTRIBUTE_TYPES, ARIA_ROLES, IDREF_ATTRIBUTES } from '../../compiler/rules/ariaVocabulary.js';
import { ACCESSIBILITY_RULES } from '../diagnostics/accessibilityRules.js';
import { AvenxErrorCodes } from '../runtime/AvenxError.js';

const CONTENT_NAME_ROLES = new Set([
  'alert',
  'article',
  'blockquote',
  'button',
  'caption',
  'cell',
  'checkbox',
  'code',
  'columnheader',
  'definition',
  'deletion',
  'emphasis',
  'figure',
  'gridcell',
  'heading',
  'link',
  'listitem',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
  'paragraph',
  'radio',
  'rowheader',
  'strong',
  'subscript',
  'superscript',
  'tab',
  'term',
  'time',
  'treeitem',
]);

const GLOBAL_ARIA_ATTRIBUTES = new Set([
  'aria-atomic',
  'aria-braillelabel',
  'aria-brailleroledescription',
  'aria-busy',
  'aria-controls',
  'aria-current',
  'aria-describedby',
  'aria-description',
  'aria-details',
  'aria-disabled',
  'aria-dropeffect',
  'aria-errormessage',
  'aria-flowto',
  'aria-grabbed',
  'aria-haspopup',
  'aria-hidden',
  'aria-invalid',
  'aria-keyshortcuts',
  'aria-label',
  'aria-labelledby',
  'aria-live',
  'aria-owns',
  'aria-relevant',
  'aria-roledescription',
]);

// These role-specific states and properties cover the common widget roles.
// Compatibility for other roles is intentionally reported as a skipped check
// until Avenx maintains the complete WAI-ARIA role/property matrix.
const ROLE_ARIA_ATTRIBUTES = {
  alertdialog: new Set(['aria-modal']),
  button: new Set(['aria-expanded', 'aria-pressed']),
  checkbox: new Set(['aria-checked', 'aria-readonly', 'aria-required']),
  combobox: new Set(['aria-activedescendant', 'aria-autocomplete', 'aria-expanded', 'aria-required', 'aria-readonly']),
  dialog: new Set(['aria-modal']),
  heading: new Set(['aria-level']),
  listbox: new Set(['aria-activedescendant', 'aria-multiselectable', 'aria-orientation', 'aria-required']),
  meter: new Set(['aria-valuemax', 'aria-valuemin', 'aria-valuenow', 'aria-valuetext']),
  option: new Set(['aria-checked', 'aria-posinset', 'aria-selected', 'aria-setsize']),
  progressbar: new Set(['aria-valuemax', 'aria-valuemin', 'aria-valuenow', 'aria-valuetext']),
  radio: new Set(['aria-checked', 'aria-readonly', 'aria-required']),
  searchbox: new Set(['aria-autocomplete', 'aria-multiline', 'aria-placeholder', 'aria-readonly', 'aria-required']),
  slider: new Set(['aria-orientation', 'aria-valuemax', 'aria-valuemin', 'aria-valuenow', 'aria-valuetext']),
  spinbutton: new Set([
    'aria-readonly',
    'aria-required',
    'aria-valuemax',
    'aria-valuemin',
    'aria-valuenow',
    'aria-valuetext',
  ]),
  switch: new Set(['aria-checked', 'aria-readonly', 'aria-required']),
  tab: new Set(['aria-selected']),
  tablist: new Set(['aria-activedescendant', 'aria-orientation']),
  textbox: new Set(['aria-autocomplete', 'aria-multiline', 'aria-placeholder', 'aria-readonly', 'aria-required']),
  treeitem: new Set(['aria-checked', 'aria-expanded', 'aria-level', 'aria-posinset', 'aria-selected', 'aria-setsize']),
};

const NAMED_DIALOG_ROLES = new Set(['alertdialog', 'dialog']);
const UNLABELED_INPUT_TYPES = new Set(['hidden', 'submit', 'button', 'reset']);

/**
 * Normalizes whitespace in an accessible name or text alternative.
 * @param {string} value
 * @returns {string}
 */
function normalizeName(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Reads an attribute without depending on a particular DOM implementation.
 * @param {Element} element
 * @param {string} name
 * @returns {string|null}
 */
function attribute(element, name) {
  if (!element || typeof element.getAttribute !== 'function') return null;
  return element.getAttribute(name);
}

/**
 * @param {Element} element
 * @returns {string}
 */
function tagName(element) {
  return String(element?.localName || element?.tagName || '').toLowerCase();
}

/**
 * @param {Element} element
 * @returns {string|null}
 */
function explicitRole(element) {
  const value = attribute(element, 'role');
  if (!value) return null;
  return (
    value
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .find((token) => ARIA_ROLES.has(token)) || null
  );
}

/**
 * Returns the explicit or common implicit WAI-ARIA role for an element.
 * Context-sensitive landmark roles and roles which require browser layout are
 * returned using their common HTML mapping; this is not an accessibility tree.
 * @param {Element} element
 * @returns {string|null}
 */
export function getAccessibleRole(element) {
  if (!element || element.nodeType !== 1) {
    throw new TypeError('getAccessibleRole requires a DOM Element.');
  }

  const authoredRole = explicitRole(element);
  if (authoredRole) return authoredRole;

  const tag = tagName(element);
  if (/^h[1-6]$/.test(tag)) return 'heading';

  if (tag === 'input') {
    const type = String(attribute(element, 'type') || 'text').toLowerCase();
    if (type === 'hidden') return null;
    if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button';
    if (type === 'checkbox') return 'checkbox';
    if (type === 'radio') return 'radio';
    if (type === 'range') return 'slider';
    if (type === 'number') return 'spinbutton';
    if (type === 'search') return 'searchbox';
    return 'textbox';
  }

  const roles = {
    a: attribute(element, 'href') !== null ? 'link' : 'generic',
    area: attribute(element, 'href') !== null ? 'link' : 'generic',
    article: 'article',
    aside: 'complementary',
    blockquote: 'blockquote',
    button: 'button',
    code: 'code',
    dd: 'definition',
    del: 'deletion',
    details: 'group',
    dialog: 'dialog',
    dl: 'list',
    dt: 'term',
    em: 'emphasis',
    figure: 'figure',
    footer: 'contentinfo',
    form: 'form',
    hgroup: 'group',
    header: 'banner',
    hr: 'separator',
    img: attribute(element, 'alt') === '' ? 'none' : 'img',
    ins: 'insertion',
    li: 'listitem',
    main: 'main',
    math: 'math',
    menu: 'list',
    meter: 'meter',
    nav: 'navigation',
    ol: 'list',
    optgroup: 'group',
    option: 'option',
    output: 'status',
    p: 'paragraph',
    progress: 'progressbar',
    section: 'region',
    select: attribute(element, 'multiple') === null ? 'combobox' : 'listbox',
    strong: 'strong',
    sub: 'subscript',
    summary: 'button',
    sup: 'superscript',
    table: 'table',
    tbody: 'rowgroup',
    td: 'cell',
    textarea: 'textbox',
    tfoot: 'rowgroup',
    th: String(attribute(element, 'scope') || '').toLowerCase() === 'row' ? 'rowheader' : 'columnheader',
    thead: 'rowgroup',
    time: 'time',
    tr: 'row',
    ul: 'list',
  };

  return roles[tag] || 'generic';
}

/**
 * Checks an element and its ancestors for hidden state that the DOM exposes
 * without a layout engine.
 * @param {Element} element
 * @returns {boolean}
 */
function isHidden(element) {
  let visibility = null;
  for (let current = element; current && current.nodeType === 1; current = current.parentElement) {
    if (current.hidden || String(attribute(current, 'aria-hidden')).toLowerCase() === 'true') return true;
    const style = String(attribute(current, 'style') || '').toLowerCase();
    if (/\bdisplay\s*:\s*none\b|\bcontent-visibility\s*:\s*hidden\b/.test(style)) return true;
    if (visibility === null) {
      const match = style.match(/\bvisibility\s*:\s*(visible|hidden|collapse)\b/);
      if (match) visibility = match[1];
    }
  }
  return visibility === 'hidden' || visibility === 'collapse';
}

/**
 * @param {Element} root
 * @returns {Element[]}
 */
function descendants(root) {
  const result = [];
  const stack = [];
  if (root?.nodeType === 1) stack.push(root);
  else if (root?.childNodes) {
    for (let i = root.childNodes.length - 1; i >= 0; i--) stack.push(root.childNodes[i]);
  }
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) continue;
    if (node.nodeType === 1) result.push(node);
    const children = node.childNodes;
    if (!children) continue;
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return result;
}

/**
 * Finds an id in a connected document, or in a detached mount tree.
 * @param {string} id
 * @param {Element|Document|DocumentFragment} root
 * @returns {Element|null}
 */
function findById(id, root) {
  const doc = root?.nodeType === 9 ? root : root?.ownerDocument;
  const connected = root?.nodeType === 9 || root?.isConnected === true;
  if (connected && typeof doc?.getElementById === 'function') {
    const found = doc.getElementById(id);
    if (found) return found;
  }
  const local = descendants(root).find((element) => attribute(element, 'id') === id);
  if (local) return local;
  return null;
}

/**
 * Returns text for a subtree, retaining accessible alternatives on images and
 * labelled descendants while ignoring hidden content unless it was referenced.
 * @param {Element} element
 * @param {object} state
 * @returns {string}
 */
function contentAlternative(element, state) {
  let result = '';
  const visit = (node) => {
    if (!node) return;
    if (node.nodeType === 3) {
      result += ` ${node.nodeValue || node.textContent || ''}`;
      return;
    }
    if (node.nodeType !== 1) return;

    const tag = tagName(node);
    if (tag === 'script' || tag === 'style') return;
    if (!state.includeHidden && isHidden(node)) return;

    const ariaLabel = normalizeName(attribute(node, 'aria-label'));
    if (ariaLabel) {
      result += ` ${ariaLabel}`;
      return;
    }
    const labelledBy = normalizeName(attribute(node, 'aria-labelledby'));
    if (labelledBy) {
      const childName = computeAccessibleName(node, {
        root: state.root,
        referenced: true,
        seen: state.seen,
      });
      if (childName) {
        result += ` ${childName}`;
        return;
      }
    }
    if (tag === 'img' || tag === 'area') {
      const alt = attribute(node, 'alt');
      if (alt !== null) result += ` ${alt}`;
      return;
    }
    if (tag === 'input') {
      const type = String(attribute(node, 'type') || 'text').toLowerCase();
      if (['button', 'submit', 'reset'].includes(type)) result += ` ${attribute(node, 'value') || ''}`;
      return;
    }
    if (tag === 'svg') {
      const title = Array.from(node.children || []).find((child) => tagName(child) === 'title');
      if (title) {
        result += ` ${title.textContent || ''}`;
        return;
      }
    }
    for (const child of Array.from(node.childNodes || [])) visit(child);
  };

  for (const child of Array.from(element.childNodes || [])) visit(child);
  return normalizeName(result);
}

/**
 * Returns associated label elements for native labelable controls.
 * @param {Element} element
 * @param {Element|Document|DocumentFragment} root
 * @returns {Element[]}
 */
function associatedLabels(element, root) {
  if (element.labels && typeof element.labels.length === 'number') {
    const nativeLabels = Array.from(element.labels);
    if (nativeLabels.length > 0) return nativeLabels;
  }

  const labels = [];
  const id = attribute(element, 'id');
  for (const candidate of descendants(root)) {
    if (tagName(candidate) !== 'label') continue;
    if ((id && attribute(candidate, 'for') === id) || candidate.contains?.(element)) labels.push(candidate);
  }
  return labels;
}

/**
 * @param {Element} element
 * @param {object} options
 * @returns {string}
 */
function computeAccessibleName(element, options = {}) {
  if (!element || element.nodeType !== 1) return '';
  const root = options.root || element.getRootNode?.() || element.ownerDocument;
  const seen = options.seen || new Set();
  if (seen.has(element)) return '';
  if (!options.referenced && isHidden(element)) return '';
  const nextSeen = new Set(seen);
  nextSeen.add(element);

  const labelledBy = normalizeName(attribute(element, 'aria-labelledby'));
  if (labelledBy) {
    const names = labelledBy
      .split(/\s+/)
      .map((id) => findById(id, root))
      .filter(Boolean)
      .map((referenced) => computeAccessibleName(referenced, { root, referenced: true, seen: nextSeen }))
      .filter(Boolean);
    if (names.length > 0) return normalizeName(names.join(' '));
  }

  const ariaLabel = normalizeName(attribute(element, 'aria-label'));
  if (ariaLabel) return ariaLabel;

  const tag = tagName(element);
  if (['input', 'select', 'textarea'].includes(tag)) {
    const type = tag === 'input' ? String(attribute(element, 'type') || 'text').toLowerCase() : '';
    if (tag !== 'input' || !UNLABELED_INPUT_TYPES.has(type)) {
      const labels = associatedLabels(element, root);
      const labelNames = labels
        .map((label) => contentAlternative(label, { root, seen: nextSeen, includeHidden: options.referenced }))
        .filter(Boolean);
      if (labelNames.length > 0) return normalizeName(labelNames.join(' '));
    }
  }

  if (tag === 'img' || tag === 'area') {
    const alt = attribute(element, 'alt');
    if (alt !== null) return normalizeName(alt);
  }
  if (tag === 'iframe') {
    const title = attribute(element, 'title');
    if (title !== null) return normalizeName(title);
  }
  if (tag === 'input') {
    const type = String(attribute(element, 'type') || 'text').toLowerCase();
    if (['button', 'submit', 'reset'].includes(type)) {
      const value = attribute(element, 'value');
      if (value !== null) return normalizeName(value);
    }
    if (type === 'image') {
      const alt = attribute(element, 'alt');
      if (alt !== null) return normalizeName(alt);
    }
  }

  const role = getAccessibleRole(element);
  const canNameFromContent =
    tag === 'label' ||
    tag === 'legend' ||
    tag === 'caption' ||
    tag === 'figcaption' ||
    tag === 'summary' ||
    tag === 'title' ||
    CONTENT_NAME_ROLES.has(role);
  if (canNameFromContent || options.referenced) {
    const content = contentAlternative(element, {
      root,
      seen: nextSeen,
      includeHidden: options.referenced,
    });
    if (content) return content;
  }

  const title = attribute(element, 'title');
  return normalizeName(title);
}

/**
 * Computes a practical accessible name for common HTML and ARIA patterns.
 * Supports aria-labelledby, aria-label, native form labels, image alternatives,
 * common name-from-content roles and title fallback. It does not implement the
 * complete Accessible Name and Description Computation specification; CSS
 * generated content, SVG text alternatives beyond <title>, browser-localized
 * control defaults and all hidden-content edge cases are not modeled.
 * @param {Element} element
 * @returns {string}
 */
export function getAccessibleName(element) {
  if (!element || element.nodeType !== 1) {
    throw new TypeError('getAccessibleName requires a DOM Element.');
  }
  return computeAccessibleName(element, { root: element.getRootNode?.() || element.ownerDocument });
}

/**
 * Error thrown when {@link expectNoViolations} finds accessibility findings.
 */
export class AccessibilityAssertionError extends Error {
  /**
   * @param {object} report
   */
  constructor(report) {
    const summary = report.violations.map((item) => `[${item.code}] ${item.message}`).join('\n');
    super(`Accessibility assertion failed with ${report.violations.length} violation(s):\n${summary}`);
    this.name = 'AccessibilityAssertionError';
    this.violations = report.violations;
    this.report = report;
  }
}

/**
 * @param {Element} element
 * @returns {string}
 */
function describeElement(element) {
  const tag = tagName(element) || 'element';
  const id = attribute(element, 'id');
  return `<${tag}${id ? `#${id}` : ''}>`;
}

/**
 * @param {Element} element
 * @returns {object}
 */
function toTemplateNode(element) {
  const attrs = {};
  for (const item of Array.from(element.attributes || [])) attrs[item.name] = item.value;
  const children = [];
  for (const child of Array.from(element.childNodes || [])) {
    if (child.nodeType === 1) children.push(toTemplateNode(child));
    else if (child.nodeType === 3) children.push({ type: 'text', content: child.nodeValue || '' });
  }
  return {
    type: 'element',
    tagName: element.tagName || tagName(element),
    attrs,
    children,
    renderedElement: element,
  };
}

/**
 * @param {Element|Document|DocumentFragment|object} target
 * @returns {Element|Document|DocumentFragment}
 */
function resolveRoot(target) {
  if (target?.nodeType === 1 || target?.nodeType === 9 || target?.nodeType === 11) return target;
  if (target?.container?.nodeType === 1) return target.container;
  if (target?.element?.nodeType === 1) return target.element;
  throw new TypeError(
    'expectNoViolations requires an Element, Document, DocumentFragment, or mountTestComponent result.',
  );
}

/**
 * @param {string} code
 * @param {string} ruleId
 * @param {Element} element
 * @param {string} message
 * @returns {object}
 */
function violation(code, ruleId, element, message) {
  return {
    code,
    ruleId,
    element: describeElement(element),
    node: element,
    message,
  };
}

/**
 * Runs the repository's template accessibility rules over rendered nodes, then
 * checks live id references, duplicate ids and computed names which depend on
 * the rendered tree.
 * @param {Element|Document|DocumentFragment|object} target
 * @returns {{passed:boolean, checkedRules:string[], skippedRules:string[], violations:object[]}}
 */
function collectAccessibilityReport(target) {
  const root = resolveRoot(target);
  const elements = descendants(root);
  const nodes =
    root.nodeType === 1
      ? [toTemplateNode(root)]
      : elements.filter((el) => el.parentNode?.nodeType !== 1).map(toTemplateNode);
  const staticIssues = findAccessibilityIssues(nodes, { componentName: 'Rendered DOM' });
  const nameCodes = new Set([
    AvenxErrorCodes.COMPILER_A11Y_FORM_LABEL,
    AvenxErrorCodes.COMPILER_A11Y_BUTTON_NAME,
    AvenxErrorCodes.COMPILER_A11Y_IFRAME_NAME,
  ]);
  const violations = staticIssues
    .filter((issue) => {
      const element = issue.node?.renderedElement;
      return !element || !nameCodes.has(issue.code) || !getAccessibleName(element);
    })
    .map((issue) => ({
      code: issue.code,
      ruleId: issue.ruleId,
      element: issue.element,
      node: issue.node?.renderedElement || null,
      message: issue.message,
    }));
  const hasExistingViolation = (code, element) =>
    violations.some((item) => item.code === code && item.node === element);
  const ids = new Map();

  for (const element of elements) {
    const id = normalizeName(attribute(element, 'id'));
    if (id) {
      if (!ids.has(id)) ids.set(id, []);
      ids.get(id).push(element);
    }

    const tag = tagName(element);
    for (const name of IDREF_ATTRIBUTES) {
      if (name === 'for' && !['label', 'output'].includes(tag)) continue;
      const value = attribute(element, name);
      if (!value) continue;
      const refType = ARIA_ATTRIBUTE_TYPES[name]?.type;
      const tokens = refType === 'id' || refType === 'idlist' || name === 'for' ? value.trim().split(/\s+/) : [];
      for (const token of tokens.filter(Boolean)) {
        if (findById(token, root)) continue;
        violations.push(
          violation(
            AvenxErrorCodes.COMPILER_A11Y_IDREF_MISSING,
            ACCESSIBILITY_RULES.IDREF_TARGET.name,
            element,
            `${name}="${value}" on ${describeElement(element)} references id "${token}", which is not present in the rendered document.`,
          ),
        );
      }
    }

    const role = getAccessibleRole(element);
    const allowed = ROLE_ARIA_ATTRIBUTES[role];
    if (allowed) {
      for (const item of Array.from(element.attributes || [])) {
        const name = String(item.name).toLowerCase();
        if (!name.startsWith('aria-') || GLOBAL_ARIA_ATTRIBUTES.has(name) || allowed.has(name)) continue;
        violations.push(
          violation(
            AvenxErrorCodes.A11Y_ARIA_ROLE_ATTRIBUTE,
            ACCESSIBILITY_RULES.ARIA_ROLE_ATTRIBUTE.name,
            element,
            `${name} is not supported by role="${role}" on ${describeElement(element)}.`,
          ),
        );
      }
    }

    const name = getAccessibleName(element);
    const inputType = String(attribute(element, 'type') || 'text').toLowerCase();
    let requiredNameCode = null;
    let requiredRule = null;
    let requiredMessage = '';
    const browserLocalizedButtonDefault =
      tag === 'input' && ['submit', 'reset'].includes(inputType) && attribute(element, 'value') === null;
    if ((tag === 'button' || role === 'button') && !browserLocalizedButtonDefault) {
      requiredNameCode = AvenxErrorCodes.COMPILER_A11Y_BUTTON_NAME;
      requiredRule = ACCESSIBILITY_RULES.BUTTON_NAME.name;
      requiredMessage = `Button ${describeElement(element)} has no accessible name after rendering. Add text, aria-label, or a valid aria-labelledby reference.`;
    } else if (
      ['input', 'select', 'textarea'].includes(tag) &&
      !(tag === 'input' && UNLABELED_INPUT_TYPES.has(inputType))
    ) {
      requiredNameCode = AvenxErrorCodes.COMPILER_A11Y_FORM_LABEL;
      requiredRule = ACCESSIBILITY_RULES.FORM_LABEL.name;
      requiredMessage = `Form control ${describeElement(element)} has no accessible name after rendering. Associate a non-empty label or provide a valid aria-label or aria-labelledby reference.`;
    } else if (tag === 'iframe') {
      requiredNameCode = AvenxErrorCodes.COMPILER_A11Y_IFRAME_NAME;
      requiredRule = ACCESSIBILITY_RULES.IFRAME_NAME.name;
      requiredMessage = `Iframe ${describeElement(element)} has no accessible name after rendering.`;
    }

    if (requiredNameCode && !name) {
      if (!hasExistingViolation(requiredNameCode, element)) {
        violations.push(violation(requiredNameCode, requiredRule, element, requiredMessage));
      }
    }

    if (NAMED_DIALOG_ROLES.has(role) && !name) {
      violations.push(
        violation(
          AvenxErrorCodes.A11Y_DIALOG_NAME,
          ACCESSIBILITY_RULES.DIALOG_NAME.name,
          element,
          `Dialog ${describeElement(element)} has no accessible name. Add aria-label or aria-labelledby that resolves to a non-empty name.`,
        ),
      );
    }
  }

  for (const [id, matches] of ids) {
    if (matches.length < 2) continue;
    violations.push(
      violation(
        AvenxErrorCodes.COMPILER_DUPLICATE_ID_ATTRIBUTE,
        'duplicate-id',
        matches[1],
        `Rendered id="${id}" appears ${matches.length} times (${matches.map(describeElement).join(', ')}). Give repeated elements distinct ids.`,
      ),
    );
  }

  const checkedRules = [...new Set(Object.values(ACCESSIBILITY_RULES).map((rule) => rule.name))];
  checkedRules.push('duplicate-id');
  const skippedRules = [
    'Layout-dependent contrast, focus order, size and geometry checks require a real browser and are not run.',
    `ARIA role/property compatibility is checked for ${Object.keys(ROLE_ARIA_ATTRIBUTES).join(', ')}; other roles are not covered.`,
    'Accessible-name computation is practical, not a complete implementation of the W3C AccName specification.',
  ];

  return {
    passed: violations.length === 0,
    checkedRules,
    skippedRules,
    violations,
  };
}

/**
 * Asserts that a rendered subtree has no findings from the supported Avenx
 * accessibility rules. On success, returns the coverage report. On failure,
 * throws an Error with `.violations` and `.report` for test-runner inspection.
 * @param {Element|Document|DocumentFragment|object} target
 * @returns {{passed:true, checkedRules:string[], skippedRules:string[], violations:[]}}
 * @throws {Error & {violations:object[], report:object}}
 */
export function expectNoViolations(target) {
  const report = collectAccessibilityReport(target);
  if (report.violations.length === 0) return report;
  throw new AccessibilityAssertionError(report);
}
