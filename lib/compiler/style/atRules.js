export const NESTING_AT_RULE_PREFIXES = [
  '@media',
  '@supports',
  '@document',
  '@container',
  '@layer',
  '@starting-style',
  '@scope',
];

export const NESTING_AT_RULES = new Set(NESTING_AT_RULE_PREFIXES);

/**
 * Checks whether a CSS at-rule header is a nesting at-rule whose body contains rules.
 * @param {string} header - At-rule prelude without trailing brace.
 * @returns {boolean} True for nesting at-rules whose contents should be scoped.
 */
export function isNestingAtRuleHeader(header) {
  const match = String(header)
    .trim()
    .toLowerCase()
    .match(/^@[a-z-]+(?=$|[\s(])/);
  return match ? NESTING_AT_RULES.has(match[0]) : false;
}

/**
 * Rewrites a `@scope` at-rule header so prelude-less `@scope` binds to the block's
 * scoped root class and any `&` nesting reference in the prelude resolves to it.
 * @param {string} header - At-rule header without trailing brace.
 * @param {string} baseSelector - Scoped block class selector (e.g. `.avenx-1234abcd`).
 * @returns {string} Resolved `@scope` header.
 */
function resolveScopeAtRuleHeader(header, baseSelector) {
  const trimmed = header.trim();
  const lower = trimmed.toLowerCase();
  if (lower === '@scope') {
    return `@scope (${baseSelector})`;
  }
  if ((lower.startsWith('@scope ') || lower.startsWith('@scope(')) && trimmed.includes('&')) {
    return trimmed.replace(/&/g, baseSelector);
  }
  return header;
}

/**
 * Splits a CSS declaration list outside quotes and parentheses while tracking source lines.
 * @param {string} body - Declaration list text.
 * @param {number} baseLine - One-based source line where `body` begins.
 * @returns {Array<{text: string, sourceLine: number}>} Ordered declaration records.
 */
function splitDeclarations(body, baseLine) {
  if (!body.includes(';')) {
    const trimmed = body.trim();
    return trimmed.length > 0 ? [{ text: trimmed, sourceLine: baseLine }] : [];
  }

  const declarations = [];
  let current = '';
  let inString = null;
  let parenDepth = 0;
  let lineOffset = 0;
  let declStartLineOffset = null;

  const flush = () => {
    const trimmed = current.trim().replace(/;+$/, '').trim();
    if (trimmed.length > 0) {
      declarations.push({
        text: trimmed,
        sourceLine: baseLine + (declStartLineOffset !== null ? declStartLineOffset : lineOffset),
      });
    }
    current = '';
    declStartLineOffset = null;
  };

  for (let i = 0; i < body.length; i++) {
    const char = body[i];
    if (char === '\n') {
      lineOffset++;
    }

    if (inString) {
      current += char;
      if (char === '\\') {
        if (i + 1 < body.length) {
          current += body[++i];
          if (body[i] === '\n') lineOffset++;
        }
      } else if (char === inString) {
        inString = null;
      }
      continue;
    }

    if (declStartLineOffset === null && !/\s/.test(char) && char !== ';') {
      declStartLineOffset = lineOffset;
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
    } else if (char === ';' && parenDepth === 0) {
      flush();
    } else {
      current += char;
    }
  }

  flush();
  return declarations;
}

/**
 * Serializes one grouped rule into a single CSS line and column-granular source segments.
 * @param {string} selector - Resolved CSS selector.
 * @param {number} ruleStartLine - One-based source line of the rule or first declaration.
 * @param {Array<{text: string, sourceLine: number}>} declarations - Ordered declarations.
 * @returns {{cssLine: string, sourceLine: number, segments: Array<{genCol: number, sourceLine: number, sourceCol: number}>}}
 *   Serialized rule entry.
 */
function serializeGroupedRule(selector, ruleStartLine, declarations) {
  if (declarations.length === 0) {
    return {
      cssLine: `${selector} { }`,
      sourceLine: ruleStartLine,
      segments: [{ genCol: 0, sourceLine: ruleStartLine, sourceCol: 0 }],
    };
  }

  if (declarations.length === 1) {
    const decl = declarations[0];
    const result = { cssLine: `${selector} { ${decl.text}; }`, sourceLine: ruleStartLine };
    if (decl.sourceLine !== ruleStartLine) {
      result.segments = [
        { genCol: 0, sourceLine: ruleStartLine, sourceCol: 0 },
        { genCol: selector.length + 3, sourceLine: decl.sourceLine, sourceCol: 0 },
      ];
    }
    return result;
  }

  const segments = [{ genCol: 0, sourceLine: ruleStartLine, sourceCol: 0 }];
  let col = selector.length + 3; // "<selector> { "
  const parts = new Array(declarations.length);
  for (let i = 0; i < declarations.length; i++) {
    const decl = declarations[i];
    segments.push({ genCol: col, sourceLine: decl.sourceLine, sourceCol: 0 });
    parts[i] = decl.text;
    col += decl.text.length + 2; // "; "
  }

  return {
    cssLine: `${selector} { ${parts.join('; ')}; }`,
    sourceLine: ruleStartLine,
    segments,
  };
}

/**
 * Coalesces adjacent identical nesting at-rule wrappers and adjacent same-selector rules,
 * serializing each merged rule once.
 * @param {object[]} items - Unserialized rule and wrapper entries.
 * @param {boolean} hasAtRules - Whether `items` contains any at-rule wrapper tokens.
 * @returns {object[]} Serialized rule entries with cascade order preserved.
 */
function finalizeEntries(items, hasAtRules) {
  if (!hasAtRules) {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === 'rule') {
        items[i] = serializeGroupedRule(item.selector, item.sourceLine, item.declarations);
      }
    }
    return items;
  }

  const stack = [];
  const collapsed = [];
  let i = 0;
  while (i < items.length) {
    const item = items[i];
    if (item.atRuleClose && i + 1 < items.length && items[i + 1].atRuleOpen) {
      const opening = stack[stack.length - 1];
      const next = items[i + 1];
      if (
        opening &&
        opening.header === next.header &&
        isNestingAtRuleHeader(next.header) &&
        next.header.trim().toLowerCase() !== '@layer'
      ) {
        i += 2;
        continue;
      }
    }
    if (item.atRuleOpen) {
      stack.push({ header: item.header });
    } else if (item.atRuleClose && stack.length > 0) {
      stack.pop();
    }
    collapsed.push(item);
    i++;
  }
  const stream = collapsed;

  const output = [];
  let pendingSelector = null;
  let pendingSourceLine = 0;
  let pendingDecls = null;

  const flushPending = () => {
    if (pendingSelector !== null) {
      output.push(serializeGroupedRule(pendingSelector, pendingSourceLine, pendingDecls));
      pendingSelector = null;
      pendingDecls = null;
    }
  };

  for (let i = 0; i < stream.length; i++) {
    const item = stream[i];
    if (item.kind === 'rule') {
      if (pendingSelector === item.selector) {
        for (let j = 0; j < item.declarations.length; j++) {
          pendingDecls.push(item.declarations[j]);
        }
      } else {
        flushPending();
        pendingSelector = item.selector;
        pendingSourceLine = item.sourceLine;
        pendingDecls = item.declarations.slice();
      }
    } else {
      flushPending();
      output.push(item);
    }
  }
  flushPending();
  return output;
}

/**
 * Retains media wrapper lines and their source mapping.
 * @param {string} selector - At-rule header.
 * @param {string} body - Nested CSS.
 * @param {number} originalLine - Header line.
 * @param {number} bodyStartLine - Body line.
 * @param {Function} scopeRulesFn - Nested-rule processor.
 * @returns {object[]} The result.
 */
export function processMediaQueries(selector, body, originalLine, bodyStartLine, scopeRulesFn) {
  const rules = [];
  rules.push({ cssLine: `${selector} {`, sourceLine: originalLine, atRuleOpen: true, header: selector });
  const scopedBodyRules = scopeRulesFn(body, bodyStartLine);
  for (let i = 0; i < scopedBodyRules.length; i++) {
    const r = scopedBodyRules[i];
    rules.push({
      ...r,
      sourceLine: r.sourceLine !== null ? r.sourceLine : originalLine,
    });
  }
  rules.push({ cssLine: `}`, sourceLine: originalLine, atRuleClose: true });
  return rules;
}

/**
 * Walks nested and passthrough at-rules while grouping adjacent same-selector declarations.
 * @param {string} content - CSS after variable and keyframe processing.
 * @param {number} startLine - First source line.
 * @param {string} hash - Scope class for base properties.
 * @param {Function} scopeSelector - Selector rewriting callback.
 * @param {Function} processMedia - Media processing callback.
 * @returns {object[]} The result.
 */
export function scopeAtRules(content, startLine, hash, scopeSelector, processMedia) {
  const baseSelector = `.${hash}`;
  let hasAtRules = false;

  const collectScopedEntries = (chunk, currentBaseLine) => {
    const rawItems = [];
    let current = '';
    let depth = 0;
    let parenDepth = 0;
    let inString = null;
    let currentLineOffset = 0;
    let ruleStartLineOffset = null;

    const pushRule = (selector, sourceLine, declarations) => {
      const prev = rawItems[rawItems.length - 1];
      if (prev && prev.kind === 'rule' && prev.selector === selector) {
        for (let j = 0; j < declarations.length; j++) {
          prev.declarations.push(declarations[j]);
        }
      } else {
        rawItems.push({ kind: 'rule', selector, sourceLine, declarations });
      }
    };

    const processPart = (part, originalLineOffset) => {
      const rule = part.trim();
      if (!rule) return;

      const lineOffset = originalLineOffset !== null ? originalLineOffset : currentLineOffset;
      const originalLine = currentBaseLine + lineOffset;

      if (rule.includes('{')) {
        const openBraceIdx = rule.indexOf('{');
        const closeBraceIdx = rule.lastIndexOf('}');
        if (openBraceIdx !== -1 && closeBraceIdx !== -1) {
          let selector = rule.substring(0, openBraceIdx).trim();
          const rawBody = rule.substring(openBraceIdx + 1, closeBraceIdx);

          if (selector.startsWith('@')) {
            hasAtRules = true;
            const body = rawBody.trim();
            const headerLines = rule.substring(0, openBraceIdx + 1).split('\n').length - 1;
            const leadingBodyLines =
              rawBody.slice(0, rawBody.length - rawBody.trimStart().length).split('\n').length - 1;
            const bodyStartLine = originalLine + headerLines + leadingBodyLines;

            if (selector.startsWith('@media')) {
              const mediaRules = processMedia(selector, body, originalLine, bodyStartLine, collectScopedEntries);
              for (let i = 0; i < mediaRules.length; i++) {
                rawItems.push(mediaRules[i]);
              }
            } else if (isNestingAtRuleHeader(selector)) {
              const resolvedHeader = resolveScopeAtRuleHeader(selector, baseSelector);
              const scopedBodyRules = collectScopedEntries(body, bodyStartLine);
              rawItems.push({
                cssLine: `${resolvedHeader} {`,
                sourceLine: originalLine,
                atRuleOpen: true,
                header: resolvedHeader,
              });
              for (let i = 0; i < scopedBodyRules.length; i++) {
                const r = scopedBodyRules[i];
                rawItems.push({
                  ...r,
                  sourceLine: r.sourceLine !== null ? r.sourceLine : originalLine,
                });
              }
              rawItems.push({ cssLine: `}`, sourceLine: originalLine, atRuleClose: true });
            } else {
              // Non-nesting at-rule (like @keyframes, @font-face) - keep body unchanged
              rawItems.push({ cssLine: `${selector} {`, sourceLine: originalLine });
              body.split('\n').forEach((line, idx) => {
                rawItems.push({ cssLine: line, sourceLine: originalLine + idx });
              });
              rawItems.push({ cssLine: `}`, sourceLine: originalLine });
            }
          } else {
            // Regular selector rule
            const openBraceIdxInPart = part.indexOf('{');
            const headerLines = part.substring(0, openBraceIdxInPart + 1).split('\n').length - 1;
            const bodyStartLine = originalLine + headerLines;
            selector = scopeSelector(selector);
            const declarations = splitDeclarations(rawBody, bodyStartLine);
            pushRule(selector, originalLine, declarations);
          }
        }
      } else if (rule.startsWith('@')) {
        // Statement-form at-rule (e.g. `@layer a, b;`) — keep unchanged
        hasAtRules = true;
        rawItems.push({ cssLine: rule, sourceLine: originalLine });
      } else {
        // One or more base properties (e.g. "color: red; margin: 0;")
        const declarations = splitDeclarations(rule, originalLine);
        if (declarations.length > 0) {
          pushRule(baseSelector, declarations[0].sourceLine, declarations);
        }
      }
    };

    for (let i = 0; i < chunk.length; i++) {
      const char = chunk[i];
      if (char === '\n') {
        currentLineOffset++;
      }
      if (inString) {
        current += char;
        if (char === '\\') {
          if (i + 1 < chunk.length) {
            current += chunk[i + 1];
            if (chunk[i + 1] === '\n') currentLineOffset++;
            i++;
          }
        } else if (char === inString) {
          inString = null;
        }
      } else {
        current += char;
        if (ruleStartLineOffset === null && current.trim().length > 0) {
          ruleStartLineOffset = currentLineOffset;
        }

        if (char === '"' || char === "'") {
          inString = char;
        } else if (char === '(') {
          parenDepth++;
        } else if (char === ')') {
          parenDepth = Math.max(0, parenDepth - 1);
        } else if (char === '{') {
          depth++;
        } else if (char === '}') {
          depth--;
        }

        if (depth === 0 && parenDepth === 0 && (char === ';' || char === '}')) {
          processPart(current, ruleStartLineOffset);
          current = '';
          ruleStartLineOffset = null;
        }
      }
    }

    if (current.trim()) {
      processPart(current, ruleStartLineOffset);
    }

    return rawItems;
  };

  const rawItems = collectScopedEntries(content, startLine);
  return finalizeEntries(rawItems, hasAtRules);
}
