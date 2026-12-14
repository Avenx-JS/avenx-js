import {
  captureUnitBaseline,
  sliceUnitContribution,
  canApplyUnitContribution,
  applyUnitContribution,
} from './style/unitCache.js';
import { processMediaQueries, scopeAtRules } from './style/atRules.js';
import { addVariable, applyVariables } from './style/variables.js';
import { StylePreprocessors, preprocessBlock } from './style/preprocessors.js';
import { registerSourceFile, appendGeneratedLine, getSourceMap, inlineSourceMapComment } from './style/sourceMap.js';
import { resolveStyleDirectives } from './style/directives.js';
import { buildClassEdits, mergeClassIntoTag, getHash } from './style/classEmit.js';
import { unknownStyleBlockDiagnostic, unusedStyleBlocksDiagnostic, filterScopedRules } from './style/report.js';
import { applyEdits } from '../core/utils/markupLexer.js';

/**
 * Strips CSS comments (/* ... *\/) from a CSS string, taking care not to touch comments within quoted strings.
 * @param {string} css - The CSS string.
 * @returns {string} The CSS string without comments.
 */
function stripCssComments(css) {
  let result = '';
  let inString = null; // null, '"', or "'"
  let i = 0;
  while (i < css.length) {
    const char = css[i];
    const nextChar = css[i + 1];

    if (inString) {
      result += char;
      if (char === '\\') {
        if (i + 1 < css.length) {
          result += css[i + 1];
          i += 2;
          continue;
        }
      } else if (char === inString) {
        inString = null;
      }
      i++;
    } else {
      if (char === '/' && nextChar === '*') {
        // Start of comment - preserve newlines to maintain line number alignment
        i += 2;
        while (i < css.length) {
          if (css[i] === '*' && css[i + 1] === '/') {
            i += 2;
            break;
          }
          if (css[i] === '\n') {
            result += '\n';
          } else {
            result += ' ';
          }
          i++;
        }
      } else {
        if (char === '"' || char === "'") {
          inString = char;
        }
        result += char;
        i++;
      }
    }
  }
  return result;
}

/**
 * Scopes custom CSS properties (variables) defined within a component's stylesheet.
 * Rewrites custom property declarations (e.g. --primary: red;) and usages (e.g. var(--primary))
 * by appending the component's unique hash (e.g. --ax-<hashId>-primary).
 * @param {string} cssContent - The CSS content (with comments stripped).
 * @param {string} hash - The component scope hash (e.g. 'avenx-12345678').
 * @returns {string} The CSS content with scoped custom properties.
 */
function scopeCustomProperties(cssContent, hash) {
  if (!cssContent || !hash) return cssContent;

  const hashId = hash.replace(/^avenx-/, '');
  const localPropNames = new Set();

  // 1. Scan CSS while ignoring text within string quotes ("..." or '...') to collect custom property declarations
  let inString = null;
  let i = 0;
  while (i < cssContent.length) {
    const char = cssContent[i];

    if (inString) {
      if (char === '\\') {
        i += 2;
        continue;
      }
      if (char === inString) {
        inString = null;
      }
      i++;
      continue;
    }

    if (char === '"' || char === "'") {
      inString = char;
      i++;
      continue;
    }

    // Look for custom property declaration starting with '--'
    if (char === '-' && cssContent[i + 1] === '-') {
      const prevChar = i > 0 ? cssContent[i - 1] : ' ';
      if (/[\s;{}]/.test(prevChar)) {
        let j = i + 2;
        let name = '';
        while (j < cssContent.length && /[\w-]/.test(cssContent[j])) {
          name += cssContent[j];
          j++;
        }
        while (j < cssContent.length && /\s/.test(cssContent[j])) {
          j++;
        }
        if (j < cssContent.length && cssContent[j] === ':') {
          if (name.length > 0) {
            localPropNames.add(name);
          }
        }
      }
    }
    i++;
  }

  if (localPropNames.size === 0) return cssContent;

  // 2. Sort names by length descending to prevent substring collision issues
  const sortedPropNames = Array.from(localPropNames).sort((a, b) => b.length - a.length);

  // 3. Replace property declarations and usages while preserving string literals
  const chunks = [];
  inString = null;
  let lastIndex = 0;
  i = 0;

  while (i < cssContent.length) {
    const char = cssContent[i];
    if (inString) {
      if (char === '\\') {
        i += 2;
        continue;
      }
      if (char === inString) {
        chunks.push({ isString: true, text: cssContent.substring(lastIndex, i + 1) });
        inString = null;
        lastIndex = i + 1;
      }
      i++;
      continue;
    }

    if (char === '"' || char === "'") {
      if (i > lastIndex) {
        chunks.push({ isString: false, text: cssContent.substring(lastIndex, i) });
      }
      inString = char;
      lastIndex = i;
      i++;
      continue;
    }

    i++;
  }

  if (lastIndex < cssContent.length) {
    chunks.push({ isString: inString !== null, text: cssContent.substring(lastIndex) });
  }

  for (const chunk of chunks) {
    if (chunk.isString) continue;

    for (const propName of sortedPropNames) {
      const scopedVarName = `--ax-${hashId}-${propName}`;
      const escapedPropName = propName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

      const declarationPattern = new RegExp(`(^|[\\s;{}])--${escapedPropName}(\\s*:)`, 'g');
      chunk.text = chunk.text.replace(declarationPattern, `$1${scopedVarName}$2`);

      const varPattern = new RegExp(`(var\\(\\s*)--${escapedPropName}(?=[\\s,)]|$)`, 'g');
      chunk.text = chunk.text.replace(varPattern, `$1${scopedVarName}`);
    }
  }

  return chunks.map((c) => c.text).join('');
}

const CSS_ANIMATION_KEYWORDS = new Set([
  'none',
  'normal',
  'reverse',
  'alternate',
  'alternate-reverse',
  'forwards',
  'backwards',
  'both',
  'running',
  'paused',
  'infinite',
  'linear',
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'step-start',
  'step-end',
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
]);

const TIMING_OR_NUMBER_OR_DIMENSION = /^[-+]?(?:\d*\.?\d+)(?:[a-zA-Z%]+)?$/;

/**
 * Splits CSS animation property value into comma-separated layers outside parentheses and quotes.
 * @param {string} value - The animation property value.
 * @returns {string[]} Array of animation layers.
 */
function splitLayers(value) {
  const layers = [];
  let current = '';
  let parenDepth = 0;
  let inString = null;

  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (inString) {
      current += char;
      if (char === '\\') {
        if (i + 1 < value.length) current += value[++i];
      } else if (char === inString) {
        inString = null;
      }
      continue;
    }

    if (char === '"' || char === "'") {
      inString = char;
      current += char;
    } else if (char === '(') {
      parenDepth++;
      current += char;
    } else if (char === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      current += char;
    } else if (char === ',' && parenDepth === 0) {
      layers.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  layers.push(current);
  return layers;
}

/**
 * Tokenizes a single animation layer by whitespace outside parentheses and quotes.
 * @param {string} layer - A single animation layer string.
 * @returns {string[]} Tokens within the layer.
 */
function tokenizeLayer(layer) {
  const tokens = [];
  let current = '';
  let parenDepth = 0;
  let inString = null;

  for (let i = 0; i < layer.length; i++) {
    const char = layer[i];
    if (inString) {
      current += char;
      if (char === '\\') {
        if (i + 1 < layer.length) current += layer[++i];
      } else if (char === inString) {
        inString = null;
      }
      continue;
    }

    if (char === '"' || char === "'") {
      inString = char;
      current += char;
    } else if (char === '(') {
      parenDepth++;
      current += char;
    } else if (char === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
      current += char;
    } else if (/\s/.test(char) && parenDepth === 0) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += char;
    }
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

/**
 * Rewrites a single token in an animation shorthand declaration if it matches a scoped keyframe.
 * @param {string} token - The animation token.
 * @param {Map<string, string>} keyframeMap - Map of declared keyframe names to scoped names.
 * @returns {string} The rewritten or unchanged token.
 */
function rewriteAnimationToken(token, keyframeMap) {
  if (token.includes('(')) return token;

  if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) {
    const quote = token[0];
    const unquoted = token.slice(1, -1);
    if (keyframeMap.has(unquoted)) {
      return `${quote}${keyframeMap.get(unquoted)}${quote}`;
    }
    return token;
  }

  const lower = token.toLowerCase();
  if (CSS_ANIMATION_KEYWORDS.has(lower)) return token;
  if (TIMING_OR_NUMBER_OR_DIMENSION.test(token)) return token;

  if (keyframeMap.has(token)) {
    return keyframeMap.get(token);
  }

  return token;
}

/**
 * Rewrites animation or -webkit-animation shorthand property value.
 * @param {string} value - The animation shorthand property value.
 * @param {Map<string, string>} keyframeMap - Map of declared keyframe names to scoped names.
 * @returns {string} The rewritten animation property value.
 */
function rewriteAnimationShorthandValue(value, keyframeMap) {
  const layers = splitLayers(value);
  return layers
    .map((layer) => {
      let important = '';
      const importantMatch = layer.match(/\s*!\s*important\s*$/i);
      let core = layer;
      if (importantMatch) {
        important = importantMatch[0];
        core = layer.slice(0, importantMatch.index);
      }
      const leadingWs = core.match(/^\s*/)[0];
      const trailingWs = core.match(/\s*$/)[0];
      const tokens = tokenizeLayer(core.trim());
      const rewritten = tokens.map((t) => rewriteAnimationToken(t, keyframeMap)).join(' ');
      return `${leadingWs}${rewritten}${trailingWs}${important}`;
    })
    .join(',');
}

/**
 * Rewrites animation-name or -webkit-animation-name property value.
 * @param {string} value - The animation-name property value.
 * @param {Map<string, string>} keyframeMap - Map of declared keyframe names to scoped names.
 * @returns {string} The rewritten animation-name property value.
 */
function rewriteAnimationNameValue(value, keyframeMap) {
  const layers = splitLayers(value);
  return layers
    .map((layer) => {
      let important = '';
      const importantMatch = layer.match(/\s*!\s*important\s*$/i);
      let core = layer;
      if (importantMatch) {
        important = importantMatch[0];
        core = layer.slice(0, importantMatch.index);
      }
      const leadingWs = core.match(/^\s*/)[0];
      const trailingWs = core.match(/\s*$/)[0];
      const trimmed = core.trim();
      let rewritten = trimmed;

      if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
        const quote = trimmed[0];
        const unquoted = trimmed.slice(1, -1);
        if (keyframeMap.has(unquoted)) {
          rewritten = `${quote}${keyframeMap.get(unquoted)}${quote}`;
        }
      } else if (!CSS_ANIMATION_KEYWORDS.has(trimmed.toLowerCase()) && keyframeMap.has(trimmed)) {
        rewritten = keyframeMap.get(trimmed);
      }

      return `${leadingWs}${rewritten}${trailingWs}${important}`;
    })
    .join(',');
}

/**
 * Collects all @keyframes and @-webkit-keyframes declared in a CSS string outside string literals.
 * @param {string} cssContent - CSS content (comments stripped).
 * @param {string} hash - Scope hash (e.g. 'avenx-ddfa3ca0').
 * @returns {Map<string, string>} Map of keyframe name to scoped name.
 */
function collectKeyframes(cssContent, hash) {
  const map = new Map();
  if (!cssContent || !hash) return map;
  const scopeHash = hash.replace(/^avenx-/, '');
  let inString = null;
  let i = 0;

  while (i < cssContent.length) {
    const char = cssContent[i];
    if (inString) {
      if (char === '\\') {
        i += 2;
        continue;
      }
      if (char === inString) {
        inString = null;
      }
      i++;
      continue;
    }

    if (char === '"' || char === "'") {
      inString = char;
      i++;
      continue;
    }

    if (char === '@') {
      const rest = cssContent.substring(i);
      const match = rest.match(/^@(-webkit-)?keyframes\s+([^{]+)/i);
      if (match) {
        const rawName = match[2].trim();
        let unquotedName = rawName;
        if ((rawName.startsWith('"') && rawName.endsWith('"')) || (rawName.startsWith("'") && rawName.endsWith("'"))) {
          unquotedName = rawName.slice(1, -1);
        }
        if (unquotedName.length > 0) {
          map.set(unquotedName, `${unquotedName}-${scopeHash}`);
        }
        i += match[0].length;
        continue;
      }
    }
    i++;
  }
  return map;
}

/**
 * Scopes @keyframes declarations and animation references in a CSS block.
 * @param {string} cssContent - CSS content (comments stripped).
 * @param {string} hash - Scope hash (e.g. 'avenx-ddfa3ca0').
 * @param {Map<string, string>} [existingMap] - Optional shared keyframe map.
 * @returns {string} The CSS with scoped keyframes and animation declarations.
 */
function scopeKeyframes(cssContent, hash, existingMap = null) {
  if (!cssContent || !hash) return cssContent;
  const collected = collectKeyframes(cssContent, hash);
  const keyframeMap = existingMap || new Map();
  for (const [name, scopedName] of collected) {
    if (!keyframeMap.has(name)) {
      keyframeMap.set(name, scopedName);
    }
  }
  if (keyframeMap.size === 0) return cssContent;

  let result = '';
  let inString = null;
  let i = 0;

  while (i < cssContent.length) {
    const char = cssContent[i];

    if (inString) {
      result += char;
      if (char === '\\') {
        if (i + 1 < cssContent.length) {
          result += cssContent[++i];
        }
      } else if (char === inString) {
        inString = null;
      }
      i++;
      continue;
    }

    if (char === '"' || char === "'") {
      inString = char;
      result += char;
      i++;
      continue;
    }

    // 1. Rewrite @keyframes / @-webkit-keyframes header
    if (char === '@') {
      const rest = cssContent.substring(i);
      const match = rest.match(/^@((-webkit-)?keyframes)\s+([^{]+)\{/i);
      if (match) {
        const atRuleKeyword = match[1];
        const rawName = match[3].trim();
        let unquoted = rawName;
        let quote = '';
        if ((rawName.startsWith('"') && rawName.endsWith('"')) || (rawName.startsWith("'") && rawName.endsWith("'"))) {
          quote = rawName[0];
          unquoted = rawName.slice(1, -1);
        }
        if (keyframeMap.has(unquoted)) {
          const scoped = keyframeMap.get(unquoted);
          result += `@${atRuleKeyword} ${quote ? quote + scoped + quote : scoped} {`;
          i += match[0].length;
          continue;
        }
      }
    }

    // 2. Rewrite animation / animation-name / -webkit-animation / -webkit-animation-name declaration
    const prevChar = i > 0 ? cssContent.slice(0, i).trim().slice(-1) : ';';
    if (prevChar === '' || prevChar === ';' || prevChar === '{' || prevChar === '}') {
      const rest = cssContent.substring(i);
      const declMatch = rest.match(/^((-webkit-)?animation(-name)?)\s*:/i);
      if (declMatch) {
        const propName = declMatch[1];
        const colonIdx = i + declMatch[0].length;
        let valEnd = colonIdx;
        let valParenDepth = 0;
        let valInString = null;

        while (valEnd < cssContent.length) {
          const c = cssContent[valEnd];
          if (valInString) {
            if (c === '\\') {
              valEnd += 2;
              continue;
            }
            if (c === valInString) {
              valInString = null;
            }
            valEnd++;
            continue;
          }
          if (c === '"' || c === "'") {
            valInString = c;
            valEnd++;
            continue;
          }
          if (c === '(') {
            valParenDepth++;
            valEnd++;
            continue;
          }
          if (c === ')') {
            valParenDepth = Math.max(0, valParenDepth - 1);
            valEnd++;
            continue;
          }
          if (valParenDepth === 0 && (c === ';' || c === '}')) {
            break;
          }
          valEnd++;
        }

        const rawVal = cssContent.substring(colonIdx, valEnd);
        const isNameOnly = /name$/i.test(propName);
        const rewrittenVal = isNameOnly
          ? rewriteAnimationNameValue(rawVal, keyframeMap)
          : rewriteAnimationShorthandValue(rawVal, keyframeMap);

        result += `${propName}:${rewrittenVal}`;
        if (valEnd < cssContent.length && cssContent[valEnd] === ';') {
          result += ';';
          i = valEnd + 1;
        } else {
          i = valEnd;
        }
        continue;
      }
    }

    result += char;
    i++;
  }

  return result;
}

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
 * Applies a component hash to each selector in a selector list.
 * Commas inside functions, attribute selectors, strings, and escapes are not
 * selector delimiters and must be preserved.
 * @param {string} selectorList - The CSS selector list.
 * @param {string} hash - The component scope hash.
 * @returns {string} The scoped selector list.
 */
function scopeSelectorList(selectorList, hash) {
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
      let scoped;
      if (selector.includes('&')) {
        scoped = selector.replace(/&/g, hashClass);
      } else if (selector.startsWith(hashClass) || selector.includes(hashClass)) {
        scoped = selector;
      } else {
        scoped = `${hashClass}${selector}`;
      }
      return transformDeepSelectors(scoped);
    })
    .join(', ');
}

/**
 * StyleProcessor is responsible for handling all CSS-related logic during the build process.
 * This includes managing global CSS variables, scoping component-specific styles using hashes,
 * and extracting CSS rules into a global stylesheet.
 */
class StyleProcessor {
  /**
   * Explicit state shared with incremental stylesheet bookkeeping.
   * @returns {object} Current collections and scalar stylesheet text.
   */
  #unitCacheState() {
    return {
      sourcesCache: this.sourcesCache,
      rawGlobalCSS: this.rawGlobalCSS,
      cssVariables: this.cssVariables,
      rawGlobalCSSSourceInfo: this.rawGlobalCSSSourceInfo,
      scopedStyles: this.scopedStyles,
      scopedRules: this.scopedRules,
      addedHashes: this.#addedHashes,
    };
  }

  /** @type {StylePreprocessors} Optional package cache and warning deduplication. */
  #preprocessors = new StylePreprocessors();

  /**
   * Tracks which hashes have already been added to globalStyles to prevent duplicates.
   * @type {Set<string>}
   * @private
   */
  #addedHashes = new Set();

  /**
   * Creates an instance of StyleProcessor.
   * @param {object} [options] - Configuration options.
   * @param {object} [config] - Project configuration object.
   */
  constructor(options = {}, config = null) {
    this.options = options;
    this.config = config || (options && options.config ? options.config : null);
    this.reset();
  }

  /**
   * Resets the processor state, clearing all accumulated styles and variables.
   */
  reset() {
    /**
     * The accumulated global stylesheet content.
     * @type {string}
     */
    this.globalStyles = '';

    /**
     * A map of CSS variable names to their values.
     * @type {Object<string, string>}
     */
    this.cssVariables = {};

    /**
     * Raw global CSS rules added via addGlobalCSS.
     * @type {Set<string>}
     */
    this.rawGlobalCSS = new Set();

    /**
     * Raw global CSS rules metadata mapping.
     * @type {object[]}
     */
    this.rawGlobalCSSSourceInfo = [];

    /**
     * Scoped CSS rules.
     * @type {string}
     */
    this.scopedStyles = '';

    this.#addedHashes = new Set();
    this.#preprocessors.resetWarnings();

    /**
     * Cache mapping original CSS file path to its content string.
     * @type {Map<string, string>}
     */
    this.sourcesCache = new Map();

    /**
     * List of scoped CSS rules to build the source map lines.
     * @type {object[]}
     */
    this.scopedRules = [];

    /**
     * Accumulated list of all generated CSS lines with their mapping metadata.
     * @type {object[]}
     */
    this.generatedLines = [];

    /**
     * Component-level keyframe map for scoping animation declarations.
     * @type {Map<string, string>|null}
     */
    this.currentKeyframeMap = null;
  }

  /**
   * Snapshots how much has been accumulated, so one unit's contribution can be
   * told apart from the build's.
   *
   * The compilation cache in `incrementalCache.js` reuses a unit's whole
   * compilation product, and a unit's stylesheet is part of that product: the
   * scoped rules it produced have to land in the same place in the output as
   * they would have on a cold build. Capturing that from outside is not
   * possible without the private de-duplication set. The delegate passes that
   * set explicitly to the stylesheet contribution helpers.
   * @returns {object} A baseline for {@link StyleProcessor#sliceUnitContribution}.
   */
  captureUnitBaseline() {
    return captureUnitBaseline(this.#unitCacheState());
  }

  /**
   * Collects everything added since a baseline.
   *
   * Every field this processor accumulates per unit is append-only, so the
   * difference from a baseline is exactly one unit's contribution.
   * @param {object} baseline - From {@link StyleProcessor#captureUnitBaseline}.
   * @returns {object} The contribution, for {@link StyleProcessor#applyUnitContribution}.
   */
  sliceUnitContribution(baseline) {
    return sliceUnitContribution(this.#unitCacheState(), baseline);
  }

  /**
   * Whether a stored contribution can be replayed into the current state.
   *
   * `extractRules` ignores a scope hash it has already seen, so a contribution
   * whose hash is present would have produced nothing on a cold build while
   * replaying it would append the rules a second time. Two units do not share a
   * scope hash in practice, so this is a guard rather than a code path -- but
   * "in practice" is not the standard for something that decides what reaches a
   * stylesheet, and the caller can always compile the unit instead.
   * @param {object} contribution - From {@link StyleProcessor#sliceUnitContribution}.
   * @returns {boolean} True when replaying reproduces a cold build.
   */
  canApplyUnitContribution(contribution) {
    return canApplyUnitContribution(this.#unitCacheState(), contribution);
  }

  /**
   * Replays a stored contribution, in the position a cold build would have put it.
   * @param {object} contribution - From {@link StyleProcessor#sliceUnitContribution}.
   * @returns {void}
   */
  applyUnitContribution(contribution) {
    this.scopedStyles = applyUnitContribution(this.#unitCacheState(), contribution);
  }

  /**
   * Registers a source stylesheet content for source map generation.
   * @param {string} filePath - Absolute file path of the style source.
   * @param {string} content - CSS content of the source.
   */
  registerSourceFile(filePath, content) {
    return registerSourceFile(this.sourcesCache, filePath, content);
  }

  /**
   * Adds a global CSS variable to the processor.
   * @param {string} name - The name of the variable (without the @ prefix).
   * @param {string} value - The value of the variable.
   */
  addVariable(name, value) {
    return addVariable(this.cssVariables, name, value);
  }

  /**
   * Adds raw global CSS rules to the stylesheet.
   * @param {string} css - The raw CSS string.
   * @param {string} [sourceFile] - Source file path.
   * @param {number} [startLine] - Start line number in the source file.
   */
  addGlobalCSS(css, sourceFile = '', startLine = 1) {
    this.rawGlobalCSS.add(css);
    this.rawGlobalCSSSourceInfo.push({ css, sourceFile, startLine });
  }

  /**
   * Generates a base64 inline source map comment.
   * @param {string} [distDir] - Output directory.
   * @param {string} [cssFileName] - Output CSS filename.
   * @returns {string} The base64 inline source map comment string.
   */
  getInlineSourceMapComment(distDir = '', cssFileName = 'bundle.css') {
    if (!this.generatedLines || this.generatedLines.length === 0) {
      this.getGlobalStyles();
    }
    return inlineSourceMapComment(this.getSourceMap(distDir, cssFileName));
  }

  /**
   * Retrieves the accumulated global styles.
   * @param {object|boolean} [options] - Options or boolean indicating if dev inline source maps should be included.
   * @param {Set<string>} [options.includeSources] - Stylesheet paths that reached
   *   the bundle. When given, styles from any other source file are left out.
   * @returns {string} The complete CSS string for the application.
   */
  getGlobalStyles(options = {}) {
    this.generatedLines = [];

    // Header comment
    this.appendGeneratedLine('/* Generated by Avenx-JS */');

    // Which stylesheets reached the bundle. Every component is compiled so that
    // Atlas can describe the project as written, but a component the bundler
    // shook out must not leave its CSS behind -- that would be dead weight the
    // old pipeline did not ship, because it only ever parsed the components it
    // kept.
    const included = options && options.includeSources instanceof Set ? options.includeSources : null;
    const wanted = (sourceFile) => !included || !sourceFile || included.has(sourceFile);

    // 1. Global CSS rules
    for (const css of this.rawGlobalCSS) {
      const info = this.rawGlobalCSSSourceInfo.find((item) => item.css === css);
      const sourceFile = info ? info.sourceFile : '';
      const startLine = info ? info.startLine : 1;

      if (!wanted(sourceFile)) {
        continue;
      }

      const appliedCss = this.applyVariables(css, sourceFile);
      const lines = appliedCss.split('\n');
      lines.forEach((line, idx) => {
        this.appendGeneratedLine(line, sourceFile, sourceFile ? startLine + idx : null);
      });
    }

    // Divider comment
    this.appendGeneratedLine('/* Scoped Styles */');

    // 2. Scoped styles
    for (const item of this.scopedRules) {
      if (!wanted(item.sourceFile)) {
        continue;
      }
      this.appendGeneratedLine(item.text, item.sourceFile, item.sourceLine, item.segments || null);
    }

    let cssOutput = this.generatedLines.map((l) => l.text).join('\n');

    const opts = typeof options === 'boolean' ? { dev: options } : options || {};
    const isDevMode =
      opts.dev === true ||
      opts.inlineSourceMap === true ||
      opts.sourceMap === 'inline' ||
      (this.options &&
        (this.options.dev === true || this.options.inlineSourceMap === true || this.options.sourceMap === 'inline')) ||
      (this.config &&
        (this.config.dev === true ||
          (this.config.style && (this.config.style.dev === true || this.config.style.sourceMap === 'inline'))));

    if (isDevMode) {
      const distDir = opts.distDir || '';
      const cssFileName = opts.cssFileName || 'bundle.css';
      const inlineComment = this.getInlineSourceMapComment(distDir, cssFileName);
      cssOutput += `\n${inlineComment}\n`;
    }

    return cssOutput;
  }

  /**
   * Helper to append a generated CSS line.
   * @param {string} text - Line contents.
   * @param {string|null} [sourceFile] - Original stylesheet file path.
   * @param {number|null} [sourceLine] - Original line number (1-based).
   * @param {Array<{genCol: number, sourceFile?: string|null, sourceLine: number, sourceCol?: number}>|null} [segments]
   *   Optional column-granular mapping segments for this line.
   */
  appendGeneratedLine(text, sourceFile = null, sourceLine = null, segments = null) {
    return appendGeneratedLine(this.generatedLines, text, sourceFile, sourceLine, segments);
  }

  /**
   * Generates the Source Map v3 JSON object.
   * @param {string} distDir - The absolute directory path of the output bundle.
   * @param {string} cssFileName - The name of the CSS bundle file (e.g., 'bundle.css').
   * @returns {object} The source map object.
   */
  getSourceMap(distDir, cssFileName = 'bundle.css') {
    return getSourceMap(this.generatedLines, this.sourcesCache, this.config, distDir, cssFileName);
  }

  /**
   * Applies scoped style blocks to a template.
   *
   * Two spellings name a block declared inside `<@css>` in the component
   * stylesheet:
   *
   * - the attribute `<div @css card>`, which styles that element;
   * - the tag `<@css card />`, which styles the element it is the first child
   *   of, or the element it immediately follows (styling.md, section 2).
   *
   * The template is read with the shared markup lexer and edited by the spans
   * it reports, so a `>` or `<!--` inside an attribute value can never be
   * mistaken for markup. Every other character of the template is left exactly
   * as written.
   *
   * Problems are not thrown from here, because a stylesheet processor does not
   * know which file or source line a template came from. They are recorded on
   * {@link StyleProcessor#lastDiagnostics} for the component parser to report
   * with a location.
   * @param {string} html - The template.
   * @param {object} [desBlocks] - Style blocks by name.
   * @param {string} [componentName] - The component name, part of the hash.
   * @param {string} [desPath] - The stylesheet path, for source maps.
   * @param {string[]} [customVoidTags] - Additional void tag names.
   * @returns {string} The template with every style directive applied.
   */
  process(html, desBlocks = {}, componentName = '', desPath = '', customVoidTags = []) {
    /** @type {Array<{severity: string, code: string, args: string[], offset: number, snippet: string}>} */
    this.lastDiagnostics = [];

    if (typeof html !== 'string' || !html.includes('@css')) {
      const unused = unusedStyleBlocksDiagnostic(desBlocks, new Set(), componentName, desPath);
      if (unused) this.lastDiagnostics.push(unused);
      return html;
    }

    const blocks = desBlocks || {};
    this.#buildKeyframeMap(blocks, componentName);

    /** @type {Map<object, string[]>} */
    const targetHashes = new Map();
    const { edits, tagRemovals, used } = resolveStyleDirectives(html, {
      componentName,
      customVoidTags,
      onDiagnostic: (diag) => this.lastDiagnostics.push(diag),
      onBlockUse: (blockName, directiveToken, targetToken) => {
        const cssContent = blocks[blockName];
        if (!cssContent) {
          this.lastDiagnostics.push(
            unknownStyleBlockDiagnostic(
              componentName,
              blockName,
              desPath,
              directiveToken,
              html.slice(directiveToken.start, directiveToken.end),
            ),
          );
          return;
        }
        const metadata = blocks._sourceMapInfo && blocks._sourceMapInfo[blockName];
        const sourceFile = metadata ? metadata.sourceFile : desPath;
        const startLine = metadata ? metadata.startLine : 1;
        const hash = this.getHash(cssContent, componentName);
        this.extractRules(this.applyVariables(cssContent, sourceFile), hash, sourceFile, startLine);

        let hashes = targetHashes.get(targetToken);
        if (!hashes) {
          hashes = [];
          targetHashes.set(targetToken, hashes);
        }
        hashes.push(hash);
      },
    });

    const unused = unusedStyleBlocksDiagnostic(blocks, used, componentName, desPath);
    if (unused) this.lastDiagnostics.push(unused);

    for (const token of new Set([...tagRemovals.keys(), ...targetHashes.keys()])) {
      edits.push(
        ...buildClassEdits(html, token, {
          removals: tagRemovals.get(token) || [],
          hashes: targetHashes.get(token) || [],
        }),
      );
    }

    const result = applyEdits(html, edits);
    this.currentKeyframeMap = null;
    return result;
  }

  /**
   * Collects scoped `@keyframes` names across all declared style blocks.
   * @param {object} blocks - Declared style blocks by name.
   * @param {string} componentName - The component name, part of the hash.
   * @private
   */
  #buildKeyframeMap(blocks, componentName) {
    this.currentKeyframeMap = new Map(blocks._topLevelKeyframes || []);
    if (!blocks || typeof blocks !== 'object') return;

    for (const [blockName, blockCss] of Object.entries(blocks)) {
      if (blockName.startsWith('_') || typeof blockCss !== 'string') continue;
      const blockHash = this.getHash(blockCss, componentName);
      for (const [name, scopedName] of collectKeyframes(blockCss, blockHash)) {
        if (!this.currentKeyframeMap.has(name)) {
          this.currentKeyframeMap.set(name, scopedName);
        }
      }
    }
  }

  /**
   * Merges a CSS class hash into an existing tag string, handling existing class attributes.
   * @param {string} tagContent - The content of the tag (e.g., "div id='foo'").
   * @param {string} hash - The CSS class hash to merge.
   * @returns {string} The updated tag content.
   * @private
   */
  mergeClassIntoTag(tagContent, hash) {
    return mergeClassIntoTag(tagContent, hash);
  }

  /**
   * Replaces CSS variables (e.g., @primary) with their values.
   * @param {string} cssContent - The CSS content to process.
   * @param {string} [sourceFile] - Source file path for error reporting.
   * @returns {string} The CSS content with variables replaced.
   */
  applyVariables(cssContent, sourceFile = '') {
    return applyVariables(this.cssVariables, this.config, cssContent, sourceFile);
  }

  /**
   * Generates a unique hash for a CSS block.
   * @param {string} cssContent - The CSS content.
   * @param {string} componentName - The name of the component.
   * @returns {string} The generated hash.
   */
  getHash(cssContent, componentName) {
    return getHash(cssContent, componentName);
  }

  /**
   * Processes CSS rules inside an @media block cleanly in a single AST pass,
   * injecting component scope hash classes onto root element selectors without duplication.
   * @param {string} selector - The @media query header (e.g. "@media (max-width: 600px)").
   * @param {string} body - The CSS content inside the @media block.
   * @param {number} originalLine - Source line number.
   * @param {number} bodyStartLine - Source line number for body.
   * @param {Function} scopeRulesFn - Function reference for scoping rules inside the media block.
   * @returns {object[]} Array of scoped rule objects.
   * @private
   */
  _processMediaQueries(selector, body, originalLine, bodyStartLine, scopeRulesFn) {
    return processMediaQueries(selector, body, originalLine, bodyStartLine, scopeRulesFn);
  }

  /**
   * Extracts CSS rules from a content string, scopes them using the provided hash,
   * and appends them to the global stylesheet.
   * @param {string} cssContent - The CSS content to extract rules from.
   * @param {string} hash - The hash to use for scoping.
   * @param {string} [sourceFile] - Source file path.
   * @param {number} [startLine] - Start line number in the source file.
   * @param {Map<string, string>} [keyframeMap] - Optional keyframe map for scoping animation declarations.
   * @private
   */
  extractRules(cssContent, hash, sourceFile = '', startLine = 1, keyframeMap = null) {
    if (this.#addedHashes.has(hash)) return;
    this.#addedHashes.add(hash);

    const activeMap = keyframeMap || this.currentKeyframeMap || null;
    const cleanCss = scopeKeyframes(scopeCustomProperties(stripCssComments(cssContent), hash), hash, activeMap);

    const scoped = scopeAtRules(
      cleanCss,
      startLine,
      hash,
      (selector) => scopeSelectorList(selector, hash),
      (...args) => this._processMediaQueries(...args),
    );
    scoped.forEach((r) => {
      this.scopedStyles += r.cssLine + '\n';
      this.scopedRules.push({
        text: r.cssLine,
        sourceFile: sourceFile,
        sourceLine: r.sourceLine,
        ...(r.segments ? { segments: r.segments } : {}),
      });
    });
  }

  /**
   * Preprocesses CSS content using the configured preprocessor.
   * @param {string} cssContent - The raw CSS/SCSS content.
   * @param {string} type - The preprocessor type.
   * @returns {string} The compiled CSS.
   */
  preprocessCss(cssContent, type) {
    return this.#preprocessors.preprocessCss(cssContent, type, this.config);
  }

  /**
   * Preprocesses an individual CSS block by wrapping it and compiling.
   * @param {string} rawGlobalCss - The raw global CSS content.
   * @param {string} blockBody - The raw CSS block body.
   * @param {string} preprocessor - The preprocessor type.
   * @returns {string} The preprocessed and filtered CSS block body.
   */
  preprocessBlock(rawGlobalCss, blockBody, preprocessor) {
    return preprocessBlock(
      rawGlobalCss,
      blockBody,
      preprocessor,
      (css, type) => this.preprocessCss(css, type),
      (css, placeholder) => this.filterScopedRules(css, placeholder),
    );
  }

  /**
   * Filters compiled CSS rules to keep only those targeting the placeholder class.
   * @param {string} compiledCss - The compiled CSS.
   * @param {string} placeholder - The placeholder class name.
   * @returns {string} The filtered rules with placeholder replaced by parent selector &.
   */
  filterScopedRules(compiledCss, placeholder) {
    return filterScopedRules(compiledCss, placeholder);
  }
}

export { encodeVLQ, encodeMapping } from './style/sourceMap.js';

export { collectKeyframes, scopeKeyframes };
export default StyleProcessor;
