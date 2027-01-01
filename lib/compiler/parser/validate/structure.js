/**
 * @file structure.js
 * @description Template structure, reconciliation marker, and component tag validation.
 */
import path from 'path';
import { getClosestKey } from '../../../config.js';
import { AvenxErrorCodes } from '../../../core/runtime/AvenxError.js';
import { tokenizeMarkup } from '../../../core/utils/markupLexer.js';
import { TemplateValidationError } from '../../errors/index.js';
import { BUILTIN_COMPONENTS } from '../../builtinComponents.js';
import { reportWarning } from '../../utils/warningReporter.js';
import { loadAvenxConfig, getCustomVoidTags } from '../projectConfig.js';
import { parseHTML } from '../htmlTree.js';
import { normalizeSwitchCaseKey, splitSwitchCaseValues } from '../../ir/headers.js';
import { parse as parseJs } from '../js/parser.js';
import { EXCLUDED_IDENTIFIERS, extractRootIdentifiers } from '../identifiers.js';
import { frontEndLocation, UNTERMINATED_HINT } from './locations.js';

/**
 * Framework tags the compiler understands directly. These are never real
 * components, so a reference to one must not be reported as an unresolved
 * component (see {@link validateComponentTags} / AVX_W46).
 *
 * The `@`-prefixed directives (`@for`, `@if`, `@suspense`, …) are handled
 * separately: any tag beginning with `@` is skipped unconditionally, so it is
 * enough to list the non-prefixed framework tags here.
 * @type {Set<string>}
 */
const BUILTIN_TAGS = new Set([
  'slot',
  'resource',
  'state',
  'action',
  'transition',
  'template',
  'component',
  'script',
  'style',
  'provide',
  'inject',
]);

/**
 * A conservative set of known HTML and SVG element names. Element names are
 * lowercase, so a PascalCase tag can practically never collide with one; this
 * set exists only as a defensive net for an element written with an unusual
 * case. It is deliberately not exhaustive — anything lowercase is treated as an
 * ordinary element regardless of membership (see {@link validateComponentTags}).
 * @type {Set<string>}
 */
const KNOWN_ELEMENTS = new Set([
  // Common HTML
  'a',
  'abbr',
  'address',
  'article',
  'aside',
  'audio',
  'b',
  'bdi',
  'bdo',
  'blockquote',
  'body',
  'button',
  'canvas',
  'caption',
  'cite',
  'code',
  'colgroup',
  'data',
  'datalist',
  'dd',
  'del',
  'details',
  'dfn',
  'dialog',
  'div',
  'dl',
  'dt',
  'em',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'head',
  'header',
  'hgroup',
  'html',
  'i',
  'iframe',
  'ins',
  'kbd',
  'label',
  'legend',
  'li',
  'main',
  'map',
  'mark',
  'menu',
  'meter',
  'nav',
  'noscript',
  'object',
  'ol',
  'optgroup',
  'option',
  'output',
  'p',
  'picture',
  'pre',
  'progress',
  'q',
  'rp',
  'rt',
  'ruby',
  's',
  'samp',
  'section',
  'select',
  'small',
  'span',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'textarea',
  'tfoot',
  'th',
  'thead',
  'time',
  'tr',
  'u',
  'ul',
  'var',
  'video',
  // SVG
  'svg',
  'circle',
  'clippath',
  'defs',
  'ellipse',
  'foreignobject',
  'g',
  'image',
  'line',
  'lineargradient',
  'marker',
  'mask',
  'path',
  'pattern',
  'polygon',
  'polyline',
  'radialgradient',
  'rect',
  'stop',
  'symbol',
  'text',
  'tspan',
  'use',
]);

/**
 * Warns about compiler-owned reconciliation attributes in authored markup.
 * Runs before directive lowering and static subtree marking.
 * @param {string} template - Authored markup.
 * @param {string} content - Original component source.
 * @param {string} filePath - Source file path.
 * @param {string} name - Component name.
 * @param {object} [options] - Parser options.
 * @param {object|null} [options.config] - Warning configuration.
 */
export function validateReconciliationMarkers(template, content, filePath, name, { config = null } = {}) {
  const remedies = {
    'data-ax-static': 'Remove it; the compiler identifies and marks static subtrees automatically.',
    'data-ax-key': 'Use the key expression on <@for> instead; the compiler writes the reconciliation key.',
    'data-ax-skip': 'Remove it; update skipping is managed by the compiler and renderer.',
  };
  const settings = config || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null);
  for (const token of tokenizeMarkup(template)) {
    if (token.type !== 'open' || token.unterminated || token.directive) continue;
    const tagName = token.name.toLowerCase();
    for (const attr of token.attrs) {
      const marker = attr.name.toLowerCase();
      if (marker === 'data-ax-for' && tagName !== 'template') {
        const warning = new TemplateValidationError(
          AvenxErrorCodes.COMPILER_MISPLACED_FOR_ATTRIBUTE,
          name,
          attr.name,
          token.name,
        );
        warning.setLocation(frontEndLocation(content, template, attr.start, attr.name, filePath));
        reportWarning(AvenxErrorCodes.COMPILER_MISPLACED_FOR_ATTRIBUTE, warning, settings);
        continue;
      }
      if (!Object.hasOwn(remedies, marker)) continue;
      const warning = new TemplateValidationError(
        AvenxErrorCodes.COMPILER_RECONCILIATION_MARKER,
        name,
        attr.name,
        token.name,
        remedies[marker],
      );
      warning.setLocation(frontEndLocation(content, template, attr.start, attr.name, filePath, attr.end - attr.start));
      reportWarning(AvenxErrorCodes.COMPILER_RECONCILIATION_MARKER, warning, settings);
    }
  }
}

const DEFER_SUBSCRIPTION_PATTERN = /^(?:idle|visible|hover|click|interaction|timer\(\s*\d+\s*\)|\d+\s*ms)$/i;

const MEDIA_TYPE_PATTERN = /^(?:(?:not|only)\s+)?(?:all|screen|print|speech)$/i;
const MEDIA_FEATURE_PATTERN = /^(?:[a-z-][a-z0-9-]*\s*:\s*[^:;{}()]+|[a-z0-9.\s/%-]+\s*(?:<=|>=|<|>|=)\s*[a-z0-9.\s/%-]+(?:\s*(?:<=|>=|<|>|=)\s*[a-z0-9.\s/%-]+)?|[a-z-][a-z0-9-]*)$/i;

/**
 * Validates that a `media(...)` trigger has balanced parentheses and a
 * syntactically plausible, non-empty CSS media query.
 * @param {string} raw - Trimmed `when` attribute value.
 * @returns {boolean} True when the media trigger is valid.
 */
function isValidMediaTrigger(raw) {
  if (!/^media\(/i.test(raw) || !raw.endsWith(')')) return false;
  const inner = raw.slice(6, -1).trim();
  if (!inner || /[{}'"@!;]/.test(inner)) return false;

  // Verify parentheses inside the query are balanced and non-empty.
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth -= 1;
      if (depth < 0) return false;
    }
  }
  if (depth !== 0 || /\(\s*\)/.test(inner)) return false;

  // Bare single feature without parens (e.g. "min-width: 1024px" or "width >= 1024px")
  if (!inner.includes('(')) {
    if (MEDIA_TYPE_PATTERN.test(inner)) return true;
    if (/[:<>=]/.test(inner)) return MEDIA_FEATURE_PATTERN.test(inner);
    return false;
  }

  // Validate each parenthesized feature group and ensure no empty comma branches.
  const branches = inner.split(',').map((b) => b.trim());
  if (branches.some((b) => !b)) return false;
  const groupMatches = inner.match(/\(([^()]+)\)/g);
  if (!groupMatches) return false;
  for (const group of groupMatches) {
    const body = group.slice(1, -1).trim();
    if (!body || !MEDIA_FEATURE_PATTERN.test(body)) return false;
  }
  return true;
}

/**
 * Warns when a `<@for>` loop declares `transition="..."` without a stable `key="..."`.
 * @param {string} template - Authored template markup.
 * @param {string|null} content - Original component source for locations.
 * @param {string} filePath - Component file path.
 * @param {string} name - Component class name.
 * @param {object} [options] - Optional validation context.
 * @param {object|null} [options.config] - Resolved project config.
 */
export function validateForTransitions(template, content, filePath, name, { config = null } = {}) {
  if (!template) return;
  const settings = config || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null);
  for (const token of tokenizeMarkup(template)) {
    if (token.type !== 'open' || token.unterminated || !token.directive) continue;
    if (token.name.toLowerCase() !== '@for') continue;
    const header = template.slice(token.nameEnd, token.attrEnd).trim();
    const match = header.match(/(?:^|\s)transition\s*=\s*("([^"]*)"|'([^']*)')/);
    if (!match) continue;
    const tx = (match[2] !== undefined ? match[2] : match[3]).trim();
    if (!tx) continue;
    const keyMatch = header.match(/(?:^|\s)key\s*=\s*("([^"]*)"|'([^']*)')/);
    const key = keyMatch ? (keyMatch[2] !== undefined ? keyMatch[2] : keyMatch[3]).trim() : '';
    if (key && key !== 'index') continue;

    const warning = new TemplateValidationError(
      AvenxErrorCodes.COMPILER_FOR_TRANSITION_REQUIRES_KEY,
      tx,
      name || 'Component',
    );
    warning.setLocation(
      frontEndLocation(content || template, template, token.start, token.name, filePath, token.end - token.start),
    );
    reportWarning(AvenxErrorCodes.COMPILER_FOR_TRANSITION_REQUIRES_KEY, warning, settings);
  }
}

/**
 * Warns when a `<@defer when="...">` attribute is neither a known subscription
 * trigger nor a valid expression.
 * @param {string} template - Authored template markup.
 * @param {string|null} content - Original component source for locations.
 * @param {string} filePath - Component file path.
 * @param {string} name - Component class name.
 * @param {object} [options] - Optional validation context.
 * @param {object|null} [options.config] - Resolved project config.
 * @param {Set<string>|null} [options.declared] - Declared identifiers in scope.
 */
export function validateDeferTriggers(
  template,
  content,
  filePath,
  name,
  { config = null, declared = null } = {},
) {
  if (!template) return;
  const settings = config || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null);
  for (const token of tokenizeMarkup(template)) {
    if (token.type !== 'open' || token.unterminated || !token.directive) continue;
    if (token.name.toLowerCase() !== '@defer') continue;
    const whenAttr = token.attrs.find((attr) => attr.name.toLowerCase() === 'when');
    if (!whenAttr) continue;
    const raw = (whenAttr.value || '').trim();
    if (!raw || DEFER_SUBSCRIPTION_PATTERN.test(raw)) continue;
    // Semicolon-separated trigger lists are validated by parseDeferTriggers (AVX_C34).
    if (raw.includes(';')) continue;

    if (/^media\(/i.test(raw)) {
      if (isValidMediaTrigger(raw)) continue;
      const warning = new TemplateValidationError(
        AvenxErrorCodes.COMPILER_UNKNOWN_DEFER_TRIGGER,
        name || 'Component',
        raw,
      );
      warning.setLocation(
        frontEndLocation(content || template, template, whenAttr.start, whenAttr.name, filePath, whenAttr.end - whenAttr.start),
      );
      reportWarning(AvenxErrorCodes.COMPILER_UNKNOWN_DEFER_TRIGGER, warning, settings);
      continue;
    }

    let validExpression = true;
    try {
      parseJs(`(${raw})`, { ecmaVersion: 'latest', sourceType: 'module' });
    } catch {
      // Unparseable timer/duration attempts (e.g. "timer(2 s)") are reported
      // as AVX_W79; malformed JS expressions referencing declared identifiers
      // (e.g. "count +") are already reported by AVX_W48 / AVX_C27.
      const looksLikeTimer = /^(?:timer\(|.*\bms$)/i.test(raw);
      const hasDeclaredRef =
        declared && extractRootIdentifiers(raw).some((id) => !EXCLUDED_IDENTIFIERS.has(id) && declared.has(id));
      validExpression = !looksLikeTimer && Boolean(hasDeclaredRef);
    }

    if (validExpression && declared) {
      const ids = extractRootIdentifiers(raw);
      if (ids.some((id) => !EXCLUDED_IDENTIFIERS.has(id) && !declared.has(id))) {
        validExpression = false;
      }
    }

    if (validExpression) continue;

    const warning = new TemplateValidationError(
      AvenxErrorCodes.COMPILER_UNKNOWN_DEFER_TRIGGER,
      name || 'Component',
      raw,
    );
    warning.setLocation(
      frontEndLocation(content || template, template, whenAttr.start, whenAttr.name, filePath, whenAttr.end - whenAttr.start),
    );
    reportWarning(AvenxErrorCodes.COMPILER_UNKNOWN_DEFER_TRIGGER, warning, settings);
  }
}

/**
 * Fails the build when the template contains a tag or comment that never ends.
 *
 * Everything after an unterminated construct would be read as part of it:
 * an unclosed attribute quote swallows the rest of the template into one
 * attribute value. The tree parser has always read such input leniently, as
 * text, and emitted a program for it; the build now stops instead.
 * @param {string} template - The template, after preprocessing.
 * @param {string} content - The component source, for locations.
 * @param {string} filePath - The component path.
 * @param {string} name - The component class name.
 * @throws {TemplateValidationError} AVX_C26 when a construct is unterminated.
 */
export function assertWellFormedTemplate(template, content, filePath, name) {
  if (typeof template !== 'string' || template === '') return;
  for (const token of tokenizeMarkup(template)) {
    if (!token.unterminated || (token.type !== 'open' && token.type !== 'comment' && token.type !== 'close')) continue;
    const what =
      token.type === 'comment'
        ? 'a comment is opened with "<!--" and never closed with "-->"'
        : `the tag <${token.type === 'close' ? '/' : ''}${token.name}> is never closed with ">"`;
    const snippet = template.slice(token.start, Math.min(token.end, token.start + 80)).split('\n')[0];
    const error = new TemplateValidationError(AvenxErrorCodes.COMPILER_MALFORMED_TEMPLATE, name, what, snippet, UNTERMINATED_HINT);
    error.setLocation(frontEndLocation(content, template, token.start, snippet, filePath));
    throw error;
  }
}

/**
 * Reports PascalCase template tags that resolve to no registered component,
 * built-in tag, or known HTML/SVG element (AVX_W46).
 *
 * A misspelled or unimported component name is the most common template
 * mistake and, unlike an undeclared identifier, it currently escapes every
 * compile-time check — it surfaces only at runtime as AVX_R03 (or AVX_W13
 * inside a page). This walks the parsed node tree the other passes use, so no
 * new parse is added, and reports each unresolved tag with the file, the
 * line, the tag and the closest registered name when one is near enough.
 *
 * It is a warning, not an error: a component may legitimately be registered
 * at runtime through `app.register()`, which the compiler cannot see. The
 * check is skipped entirely when the registry is empty (a component parsed
 * standalone), so it never fires on a project the compiler did not scan whole.
 * @param {string} template - The processed template HTML.
 * @param {string} filePath - Absolute path of the file being compiled.
 * @param {string} name - The component/page name, for the diagnostic.
 * @param {object|null} config - Resolved project configuration.
 * @param {object} [options] - Parser state the check reads.
 * @param {Set<string>|null} [options.componentNames] - Every registered component and page name.
 * @param {string[]} [options.customVoidTags] - Void tags configured on the parser itself.
 * @returns {void}
 */
export function validateComponentTags(
  template,
  filePath,
  name,
  config,
  { componentNames = null, customVoidTags: parserVoidTags = [] } = {},
) {
  if (!componentNames || componentNames.size === 0) {
    return;
  }
  if (!template || template.trim() === '') {
    return;
  }

  const filename = filePath ? path.basename(filePath) : name || 'template';

  // The project's void tags share the identifier check's escape hatch: a tag
  // the project has declared as its own element is never reported as an
  // unresolved component, whatever its casing.
  const customVoidTags = [...(parserVoidTags || []), ...getCustomVoidTags(filePath)];
  const voidTagSet = new Set(customVoidTags.map((t) => String(t).toLowerCase()));

  let nodes;
  try {
    nodes = parseHTML(template, customVoidTags);
  } catch {
    // A template that will not even parse is a different problem, reported by
    // the passes that transform it. This check simply steps aside.
    return;
  }

  const isPascalCase = (tag) => /^[A-Z][A-Za-z0-9]*$/.test(tag);

  const walk = (list) => {
    for (const node of list) {
      if (node && node.type === 'element' && typeof node.tagName === 'string') {
        const tag = node.tagName;

        // A dash marks a Web Component custom element; the framework never
        // owns it, so it is never flagged (matches the identifier check's
        // escape hatch).
        const isCustomElement = tag.includes('-');
        // `<Component is="...">` is the dynamic-component built-in.
        const isDynamic = tag === 'Component';

        if (
          isPascalCase(tag) &&
          !isCustomElement &&
          !isDynamic &&
          !tag.startsWith('@') &&
          !BUILTIN_TAGS.has(tag.toLowerCase()) &&
          !BUILTIN_COMPONENTS.has(tag) &&
          !KNOWN_ELEMENTS.has(tag.toLowerCase()) &&
          !voidTagSet.has(tag.toLowerCase()) &&
          !componentNames.has(tag)
        ) {
          const suggestion = getClosestKey(tag, [...componentNames]);
          const hint = suggestion ? `\n\nDid you mean "<${suggestion}>"?` : '';
          const err = new TemplateValidationError(
            AvenxErrorCodes.COMPILER_UNRESOLVED_COMPONENT_REFERENCE,
            tag,
            filename,
            hint,
          );
          if (node.line) {
            err.setLocation({
              source: template,
              line: node.line,
              column: node.column || 1,
              filename: filePath || filename,
              // The node starts at its `<`; the span is `<` plus the tag name.
              length: tag.length + 1,
            });
          }
          reportWarning(AvenxErrorCodes.COMPILER_UNRESOLVED_COMPONENT_REFERENCE, err, config);
        }
      }

      if (node && Array.isArray(node.children) && node.children.length > 0) {
        walk(node.children);
      }
    }
  };

  walk(nodes);
}

const IMPLICIT_DOCUMENT_TARGETS = new Set(['body', 'head', 'html', ':root']);

/**
 * Splits a selector string on top-level commas or combinators outside `[...]` brackets.
 * @param {string} input - Raw selector string.
 * @returns {string[]} Comma-separated selector parts.
 */
function splitSelectorList(input) {
  const parts = [];
  let bracketDepth = 0;
  let parenDepth = 0;
  let quote = null;
  let start = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote && input[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '[') {
      bracketDepth += 1;
    } else if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
    } else if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (ch === ',' && bracketDepth === 0 && parenDepth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(input.slice(start).trim());
  return parts.filter(Boolean);
}

/**
 * Parses a single compound CSS selector (tag, `#id`, `.class`, `[attr(=val)]`).
 * Returns `null` when the selector contains constructs outside static AST matching.
 * @param {string} segment - Compound selector string.
 * @returns {object|null} Parsed matcher or `null` when dynamic/unrecognised.
 */
function parseCompoundSelector(segment) {
  let rest = segment.trim();
  if (!rest || rest.includes(':')) return null;

  let tag = null;
  const tagMatch = rest.match(/^([A-Za-z*][\w-]*)/);
  if (tagMatch) {
    tag = tagMatch[1].toLowerCase();
    rest = rest.slice(tagMatch[0].length);
  }

  let id = null;
  const classes = [];
  const attrs = [];

  while (rest.length > 0) {
    if (rest[0] === '#') {
      const m = rest.slice(1).match(/^([A-Za-z_-][\w-]*)/);
      if (!m) return null;
      if (id !== null && id !== m[1]) return { impossible: true };
      id = m[1];
      rest = rest.slice(1 + m[1].length);
    } else if (rest[0] === '.') {
      const m = rest.slice(1).match(/^([A-Za-z_-][\w-]*)/);
      if (!m) return null;
      classes.push(m[1]);
      rest = rest.slice(1 + m[1].length);
    } else if (rest[0] === '[') {
      const endBracket = rest.indexOf(']');
      if (endBracket === -1) return null;
      const inside = rest.slice(1, endBracket).trim();
      const eqMatch = inside.match(/^([A-Za-z_:][\w.:-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?$/);
      if (!eqMatch) return null;
      const val = eqMatch[2] ?? eqMatch[3] ?? eqMatch[4] ?? null;
      attrs.push({ name: eqMatch[1].toLowerCase(), value: val });
      rest = rest.slice(endBracket + 1);
    } else {
      return null;
    }
  }

  return { tag, id, classes, attrs, impossible: false };
}

/**
 * Tests whether an HTML AST element matches a parsed compound selector.
 * @param {object} node - Parsed HTML element node.
 * @param {object} spec - Parsed compound selector.
 * @returns {boolean} True when matched.
 */
function matchesCompound(node, spec) {
  if (!node || node.type !== 'element' || spec.impossible) return false;
  if (spec.tag && spec.tag !== '*' && String(node.tagName || '').toLowerCase() !== spec.tag) {
    return false;
  }
  const nodeAttrs = node.attrs || {};
  if (spec.id !== null && nodeAttrs.id !== spec.id) {
    return false;
  }
  if (spec.classes.length > 0) {
    const classSet = new Set(String(nodeAttrs.class || '').split(/\s+/).filter(Boolean));
    for (const cls of spec.classes) {
      if (!classSet.has(cls)) return false;
    }
  }
  for (const attr of spec.attrs) {
    const entry = Object.entries(nodeAttrs).find(([k]) => k.toLowerCase() === attr.name);
    if (!entry) return false;
    if (attr.value !== null && String(entry[1] ?? '') !== attr.value) return false;
  }
  return true;
}

/**
 * Parses a simple descendant/child selector chain, or returns null when unsupported.
 * @param {string} selector - Single selector branch.
 * @returns {Array<{combinator: string|null, compound: object}>|null} Chain from left to right.
 */
function parseSelectorChain(selector) {
  const tokens = [];
  let bracketDepth = 0;
  let quote = null;
  let current = '';

  const flushCurrent = () => {
    if (current.trim()) tokens.push(current.trim());
    current = '';
  };

  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (quote) {
      current += ch;
      if (ch === quote && selector[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === '[') {
      bracketDepth += 1;
      current += ch;
    } else if (ch === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      current += ch;
    } else if (bracketDepth === 0 && (ch === '+' || ch === '~')) {
      return null;
    } else if (bracketDepth === 0 && ch === '>') {
      flushCurrent();
      tokens.push('>');
    } else if (bracketDepth === 0 && /\s/.test(ch)) {
      flushCurrent();
    } else {
      current += ch;
    }
  }
  flushCurrent();

  const chain = [];
  let pendingCombinator = null;
  for (const tok of tokens) {
    if (tok === '>') {
      if (chain.length === 0 || pendingCombinator === '>') return null;
      pendingCombinator = '>';
      continue;
    }
    const compound = parseCompoundSelector(tok);
    if (!compound) return null;
    chain.push({ combinator: chain.length === 0 ? null : (pendingCombinator || ' '), compound });
    pendingCombinator = null;
  }

  return chain.length > 0 && pendingCombinator === null ? chain : null;
}

/**
 * Checks whether any parsed AST tree contains an element matching a single selector chain.
 * @param {Array<object[]>} trees - Parsed HTML/template node lists.
 * @param {Array<{combinator: string|null, compound: object}>} chain - Selector chain.
 * @returns {boolean} True when a match exists.
 */
function matchChainInTrees(trees, chain) {
  const matchAt = (node, ancestors, idx) => {
    if (!matchesCompound(node, chain[idx].compound)) return false;
    if (idx === 0) return true;
    const combinator = chain[idx].combinator;
    if (combinator === '>') {
      return ancestors.length > 0 && matchAt(ancestors[ancestors.length - 1], ancestors.slice(0, -1), idx - 1);
    }
    for (let a = ancestors.length - 1; a >= 0; a--) {
      if (matchAt(ancestors[a], ancestors.slice(0, a), idx - 1)) return true;
    }
    return false;
  };

  const visit = (nodes, ancestors) => {
    for (const node of nodes || []) {
      if (!node || node.type !== 'element') continue;
      if (matchAt(node, ancestors, chain.length - 1)) return true;
      if (node.children && node.children.length > 0) {
        ancestors.push(node);
        const found = visit(node.children, ancestors);
        ancestors.pop();
        if (found) return true;
      }
    }
    return false;
  };

  return trees.some((tree) => visit(tree, []));
}

/**
 * Collects static `<@portal to="...">` targets in an authored template for project-level validation.
 * Dynamic `:to` and interpolated `to="{{ ... }}"` attributes are skipped because their targets resolve at runtime.
 * @param {string} template - Authored template markup.
 * @param {object} [options] - Metadata options.
 * @param {string} [options.filePath] - Source file path.
 * @param {string} [options.name] - Component or page name.
 * @returns {Array<object>} Static portal target records.
 */
export function collectStaticPortalTargets(template, { filePath = '', name = '' } = {}) {
  const checks = [];
  if (typeof template !== 'string' || !/@portal\b/i.test(template)) {
    return checks;
  }

  for (const token of tokenizeMarkup(template)) {
    if (token.type !== 'open' || token.unterminated || !token.directive) continue;
    if (String(token.name || '').toLowerCase() !== '@portal') continue;
    const attrs = token.attrs || [];
    if (attrs.some((attr) => attr.name === ':to')) continue;

    const toAttr = attrs.find((attr) => attr.name.toLowerCase() === 'to');
    if (!toAttr || toAttr.value === null) continue;
    if (toAttr.value.includes('{{')) continue;

    checks.push({
      selector: toAttr.value.trim(),
      filePath,
      filename: filePath ? path.basename(filePath) : name || 'Component',
      template,
      index: toAttr.start,
      length: toAttr.end - toAttr.start,
    });
  }

  return checks;
}

/**
 * Returns true when `selector` resolves to an implicit document element, matches
 * an element in `trees`, or cannot be refuted statically without runtime evaluation.
 * @param {string} selector - Static target selector from `<@portal to="...">`.
 * @param {Array<object[]>} trees - Parsed `index.html` and compiled template ASTs.
 * @returns {boolean} True when present or unrefutable; false when demonstrably absent.
 */
export function hasStaticPortalTargetInTrees(selector, trees) {
  const trimmed = String(selector || '').trim();
  if (!trimmed) return false;
  if (IMPLICIT_DOCUMENT_TARGETS.has(trimmed.toLowerCase())) return true;

  const branches = splitSelectorList(trimmed);
  if (branches.length === 0) return false;

  for (const branch of branches) {
    if (IMPLICIT_DOCUMENT_TARGETS.has(branch.toLowerCase())) return true;
    const chain = parseSelectorChain(branch);
    // Unrecognised syntax / pseudo-selectors are not refuted statically.
    if (!chain) return true;
    if (matchChainInTrees(trees, chain)) return true;
  }

  return false;
}

/**
 * Validates `<@switch>`, `<@case>`, and `<@default>` structure and reports
 * `AVX_C38`, `AVX_C39`, and `AVX_W93` at build time.
 * @param {string} template - Authored template markup.
 * @param {string} filePath - Source file path.
 * @param {string} componentName - Component name for diagnostics.
 * @param {object} config - Project configuration.
 */
export function validateSwitchBlocks(template, filePath = '', componentName = '', config = {}) {
  if (typeof template !== 'string' || (!/@switch/i.test(template) && !/@case/i.test(template) && !/@default/i.test(template))) {
    return;
  }

  const filename = filePath ? path.basename(filePath) : componentName || 'Component';
  const stack = [];

  for (const token of tokenizeMarkup(template)) {
    if (token.type === 'open' && !token.unterminated) {
      const tag = String(token.name || '').toLowerCase();
      if (tag === '@switch') {
        const subject = template.slice(token.nameEnd, token.attrEnd).trim();
        if (!subject) {
          const err = new TemplateValidationError(
            AvenxErrorCodes.COMPILER_INVALID_SWITCH_BRANCH,
            filename,
            '<@switch> is missing a subject expression.',
          );
          err.setLocation({ source: template, index: token.start, endIndex: token.end, filename: filePath || filename });
          throw err;
        }
        if (!token.selfClosing) {
          stack.push({ seenKeys: new Set(), sawDefault: false });
        }
        continue;
      }

      if (tag === '@case' || tag === '@default') {
        const current = stack[stack.length - 1];
        if (!current) {
          const err = new TemplateValidationError(
            AvenxErrorCodes.COMPILER_ORPHAN_SWITCH_BRANCH,
            `<@${tag.slice(1)}>`,
            filename,
          );
          err.setLocation({ source: template, index: token.start, endIndex: token.end, filename: filePath || filename });
          throw err;
        }

        if (tag === '@default') {
          if (current.sawDefault) {
            const err = new TemplateValidationError(
              AvenxErrorCodes.COMPILER_INVALID_SWITCH_BRANCH,
              filename,
              'duplicate <@default> branch.',
            );
            err.setLocation({ source: template, index: token.start, endIndex: token.end, filename: filePath || filename });
            throw err;
          }
          current.sawDefault = true;
          continue;
        }

        if (current.sawDefault) {
          const err = new TemplateValidationError(
            AvenxErrorCodes.COMPILER_INVALID_SWITCH_BRANCH,
            filename,
            '<@default> must be the last branch in <@switch>.',
          );
          err.setLocation({ source: template, index: token.start, endIndex: token.end, filename: filePath || filename });
          throw err;
        }

        const header = template.slice(token.nameEnd, token.attrEnd).trim();
        const values = splitSwitchCaseValues(header);
        if (values.length === 0) {
          const err = new TemplateValidationError(
            AvenxErrorCodes.COMPILER_INVALID_SWITCH_BRANCH,
            filename,
            '<@case> is missing a match expression.',
          );
          err.setLocation({ source: template, index: token.start, endIndex: token.end, filename: filePath || filename });
          throw err;
        }

        for (const value of values) {
          const key = normalizeSwitchCaseKey(value);
          if (current.seenKeys.has(key)) {
            const err = new TemplateValidationError(AvenxErrorCodes.COMPILER_DUPLICATE_SWITCH_CASE, value, filename);
            err.setLocation({ source: template, index: token.start, endIndex: token.end, filename: filePath || filename });
            reportWarning(AvenxErrorCodes.COMPILER_DUPLICATE_SWITCH_CASE, err, config);
          } else {
            current.seenKeys.add(key);
          }
        }
      }
      continue;
    }

    if (token.type === 'close' && !token.unterminated) {
      const wanted = template
        .slice(token.start + 2, token.end - 1)
        .replace(/\s+/g, '')
        .toLowerCase();
      if (wanted === '@switch' && stack.length > 0) {
        stack.pop();
      }
    }
  }
}

