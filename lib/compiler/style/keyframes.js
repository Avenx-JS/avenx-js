/**
 * @file Scope keyframe names and rewrite animation references.
 */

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
export function collectKeyframes(cssContent, hash) {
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
export function scopeKeyframes(cssContent, hash, existingMap = null) {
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
