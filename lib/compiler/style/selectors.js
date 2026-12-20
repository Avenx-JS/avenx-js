/**
 * @file Scope selector lists and handle ::deep boundaries.
 */

/**
 * Transforms deep CSS pseudo-selectors (:deep(...) / ::v-deep(...) / ::v-deep / :deep)
 * into standard scoped selectors by removing the deep pseudo-selector wrappers/keywords.
 * @param {string} selector - The CSS selector string.
 * @returns {string} The transformed selector string.
 */
function transformDeepSelectors(selector) {
  let result = selector;

  // 1. Handle parenthesized :deep(...) and ::v-deep(...)
  let matchIndex;
  while ((matchIndex = result.search(/(?:::v-deep|:deep)\(/)) !== -1) {
    const pseudoStart = matchIndex;
    const openParenIdx = result.indexOf('(', pseudoStart);

    let depth = 1;
    let closeParenIdx = -1;
    for (let i = openParenIdx + 1; i < result.length; i++) {
      if (result[i] === '(') depth++;
      else if (result[i] === ')') {
        depth--;
        if (depth === 0) {
          closeParenIdx = i;
          break;
        }
      }
    }

    if (closeParenIdx === -1) {
      break;
    }

    let prefix = result.substring(0, pseudoStart);
    const innerContent = result.substring(openParenIdx + 1, closeParenIdx).trim();
    const suffix = result.substring(closeParenIdx + 1);

    const needsSpaceBefore = prefix.length > 0 && !/\s$/.test(prefix);

    if (/\s$/.test(prefix) && /^[\s]/.test(innerContent)) {
      prefix = prefix.trimEnd();
    }

    result = prefix + (needsSpaceBefore ? ' ' : '') + innerContent + suffix;
  }

  // 2. Handle non-parenthesized ::v-deep and :deep (e.g. .parent ::v-deep .child)
  result = result.replace(/\s*(?:::v-deep|:deep)(?=[\s>+~]|$)\s*/g, (match, offset, string) => {
    const before = string.substring(0, offset);
    const after = string.substring(offset + match.length);
    if (!before || /^[\s>+~]/.test(after) || /[\s>+~]$/.test(before)) {
      return '';
    }
    return ' ';
  });

  return result;
}

/**
 * Replaces CSS nesting ampersands outside quoted strings and CSS escapes.
 * @param {string} selector - The selector to transform.
 * @param {string} hashClass - The component scope class, including its leading dot.
 * @returns {{ selector: string, hasNestingAmpersand: boolean }} The transformed selector and nesting status.
 */
function replaceNestingAmpersands(selector, hashClass) {
  let result = '';
  let inString = null;
  let hasNestingAmpersand = false;

  for (let i = 0; i < selector.length; i++) {
    const char = selector[i];

    if (char === '\\') {
      result += char;
      if (i + 1 < selector.length) {
        result += selector[++i];
      }
      continue;
    }

    if (inString) {
      result += char;
      if (char === inString) inString = null;
      continue;
    }

    if (char === '"' || char === "'") {
      inString = char;
      result += char;
    } else if (char === '&') {
      result += hashClass;
      hasNestingAmpersand = true;
    } else {
      result += char;
    }
  }

  return { selector: result, hasNestingAmpersand };
}

/**
 * Applies a component hash to each selector in a selector list.
 * Commas inside functions, attribute selectors, strings, and escapes are not
 * selector delimiters and must be preserved.
 * @param {string} selectorList - The CSS selector list.
 * @param {string} hash - The component scope hash.
 * @returns {string} The scoped selector list.
 */
export function scopeSelectorList(selectorList, hash) {
  const selectors = [];
  let current = '';
  let inString = null;
  let parenthesisDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < selectorList.length; i++) {
    const char = selectorList[i];

    if (char === '\\') {
      current += char;
      if (i + 1 < selectorList.length) {
        current += selectorList[++i];
      }
      continue;
    }

    if (inString) {
      current += char;
      if (char === inString) inString = null;
      continue;
    }

    if (char === '"' || char === "'") {
      inString = char;
      current += char;
    } else if (char === '(') {
      parenthesisDepth++;
      current += char;
    } else if (char === ')') {
      parenthesisDepth = Math.max(0, parenthesisDepth - 1);
      current += char;
    } else if (char === '[') {
      bracketDepth++;
      current += char;
    } else if (char === ']') {
      bracketDepth = Math.max(0, bracketDepth - 1);
      current += char;
    } else if (char === ',' && parenthesisDepth === 0 && bracketDepth === 0) {
      selectors.push(current);
      current = '';
    } else {
      current += char;
    }
  }

  selectors.push(current);

  const hashClass = `.${hash}`;

  return selectors
    .map((selector) => selector.trim())
    .filter(Boolean)
    .map((selector) => {
      const { selector: transformedSelector, hasNestingAmpersand } = replaceNestingAmpersands(
        selector,
        hashClass,
      );
      let scoped;
      if (hasNestingAmpersand) {
        scoped = transformedSelector;
      } else if (transformedSelector.startsWith(hashClass) || transformedSelector.includes(hashClass)) {
        scoped = transformedSelector;
      } else {
        scoped = `${hashClass}${transformedSelector}`;
      }
      return transformDeepSelectors(scoped);
    })
    .join(', ');
}
