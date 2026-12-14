import { AvenxErrorCodes } from '../../core/runtime/AvenxError.js';
import { tokenizeMarkup, leadingSpaceStart } from '../../core/utils/markupLexer.js';
import { buildVoidTagsSet } from '../parser/htmlTree.js';

/**
 * Finds the element a `<@css />` tag at `index` styles.
 *
 * Looking back past whitespace and other `<@css />` tags: an open tag is the
 * host (the directive is its first child) or a preceding void or self-closing
 * sibling; a close tag means the directive follows that element, which is
 * styled. Anything else -- text, an interpolation, a comment, a directive --
 * leaves the tag without a target.
 * @param {object[]} tokens - The template tokens.
 * @param {number} index - Index of the `<@css />` token.
 * @param {Map<object, object>} openerOf - Close token to its open token.
 * @param {string} html - The template.
 * @returns {object|null} The open token to style, or null.
 */
export function findStyleTarget(tokens, index, openerOf, html) {
  for (let k = index - 1; k >= 0; k--) {
    const previous = tokens[k];
    if (previous.type === 'text' && html.slice(previous.start, previous.end).trim() === '') continue;
    if (previous.type === 'open' && previous.name === '@css') continue;
    if (previous.type === 'close' && previous.name.toLowerCase() === '@css') continue;

    const candidate = previous.type === 'open' ? previous : previous.type === 'close' ? openerOf.get(previous) : null;
    if (candidate && !candidate.unterminated && /^[A-Za-z][A-Za-z0-9-]*$/.test(candidate.name)) {
      return candidate;
    }
    return null;
  }
  return null;
}

/**
 * Resolves `@css` attribute directives and `<@css />` tags in a template.
 *
 * Scans the markup, records edits that strip directive syntax, reports
 * malformed directives (`AVX_C24`) and targetless `<@css />` tags (`AVX_W50`),
 * and invokes `onBlockUse` for each valid reference in source order
 * (attribute uses first, then tag uses).
 * @param {string} html - The component template markup.
 * @param {object} options - Directive resolution inputs and callbacks.
 * @param {string} options.componentName - Component name for diagnostics.
 * @param {string[]} [options.customVoidTags] - Additional void tag names.
 * @param {function(object): void} options.onDiagnostic - Receives recorded diagnostics.
 * @param {function(string, object, object): void} options.onBlockUse - Called with
 *   `(blockName, directiveToken, targetToken)` for each valid block reference.
 * @returns {{edits: Array<{start: number, end: number, text: string}>, tagRemovals: Map<object, Array<{start: number, end: number}>>, used: Set<string>}}
 *   Removal edits, per-tag attribute removal ranges, and all referenced block names.
 */
export function resolveStyleDirectives(html, { componentName, customVoidTags = [], onDiagnostic, onBlockUse }) {
  const tokens = tokenizeMarkup(html);
  const voidTags = buildVoidTagsSet(customVoidTags);
  const edits = [];
  /** @type {Map<object, Array<{start: number, end: number}>>} */
  const tagRemovals = new Map();
  const attributeUses = [];
  const elementUses = [];

  const record = (severity, code, token, args) => {
    onDiagnostic({
      severity,
      code,
      args,
      offset: token.start,
      snippet: html.slice(token.start, token.end),
    });
  };

  const addRemoval = (token, range) => {
    let list = tagRemovals.get(token);
    if (!list) {
      list = [];
      tagRemovals.set(token, list);
    }
    list.push(range);
  };

  // Pass 1: find every use, and which open tag each close tag closes. The
  // matching mirrors the tree parser: a close tag pops to the nearest open
  // tag of the same name, and void or self-closing tags never open a scope.
  const openStack = [];
  /** @type {Map<object, object>} */
  const openerOf = new Map();
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];

    if (token.type === 'close') {
      const name = token.name.toLowerCase();
      if (name === '@css') {
        edits.push({ start: token.start, end: token.end, text: '' });
        continue;
      }
      for (let j = openStack.length - 1; j >= 0; j--) {
        if (openStack[j].name.toLowerCase() === name) {
          openerOf.set(token, openStack[j]);
          openStack.length = j;
          break;
        }
      }
      continue;
    }

    if (token.type !== 'open' || token.unterminated) continue;

    if (token.name === '@css') {
      elementUses.push({ token, index });
      continue;
    }

    for (let a = 0; a < token.attrs.length; a++) {
      const attr = token.attrs[a];
      if (attr.name !== '@css') continue;

      if (attr.value !== null) {
        record('error', AvenxErrorCodes.COMPILER_INVALID_STYLE_DIRECTIVE, token, [
          componentName,
          '@css takes the block name as the next word, not as a value',
        ]);
        continue;
      }
      const nameAttr = token.attrs[a + 1];
      if (!nameAttr || nameAttr.value !== null || !/^[\w-]+$/.test(nameAttr.name)) {
        record('error', AvenxErrorCodes.COMPILER_INVALID_STYLE_DIRECTIVE, token, [
          componentName,
          '@css must be followed by a style block name',
        ]);
        continue;
      }
      attributeUses.push({ token, blockName: nameAttr.name });
      addRemoval(token, { start: leadingSpaceStart(html, attr.start), end: nameAttr.end });
      a++;
    }

    if (!token.selfClosing && !token.directive && !voidTags.has(token.name.toLowerCase())) {
      openStack.push(token);
    }
  }

  // Attribute uses first, then tag uses, each in source order: the order the
  // blocks are first emitted into the stylesheet is unchanged from the
  // previous implementation.
  for (const use of attributeUses) {
    onBlockUse(use.blockName, use.token, use.token);
  }

  for (const { token, index } of elementUses) {
    edits.push({ start: token.start, end: token.end, text: '' });

    const nameAttr = token.attrs[0];
    if (!nameAttr && !token.selfClosing) {
      // `<@css> rules </@css>` written in the template rather than in the
      // stylesheet. It was never read as styles: the template fell back to
      // the string renderer, which printed the rules into the page as text.
      record('error', AvenxErrorCodes.COMPILER_INVALID_STYLE_DIRECTIVE, token, [
        componentName,
        '<@css> blocks belong in the component stylesheet (the matching .component.css or .page.css file), not in the template',
      ]);
      continue;
    }
    if (!nameAttr || nameAttr.value !== null || !/^[\w-]+$/.test(nameAttr.name)) {
      record('error', AvenxErrorCodes.COMPILER_INVALID_STYLE_DIRECTIVE, token, [
        componentName,
        '<@css /> must name a style block',
      ]);
      continue;
    }

    const target = findStyleTarget(tokens, index, openerOf, html);
    if (!target) {
      record('warning', AvenxErrorCodes.COMPILER_STYLE_DIRECTIVE_NO_TARGET, token, [componentName, nameAttr.name]);
      continue;
    }
    onBlockUse(nameAttr.name, token, target);
  }

  const used = new Set([
    ...attributeUses.map((use) => use.blockName),
    ...elementUses.map(({ token }) => token.attrs[0] && token.attrs[0].name).filter(Boolean),
  ]);

  return { edits, tagRemovals, used };
}
