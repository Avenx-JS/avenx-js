/**
 * @file Scope CSS custom property declarations and references.
 */

/**
 * Scopes custom CSS properties (variables) defined within a component's stylesheet.
 * Rewrites custom property declarations (e.g. --primary: red;) and usages (e.g. var(--primary))
 * by appending the component's unique hash (e.g. --ax-<hashId>-primary).
 * @param {string} cssContent - The CSS content (with comments stripped).
 * @param {string} hash - The component scope hash (e.g. 'avenx-12345678').
 * @returns {string} The CSS content with scoped custom properties.
 */
export function scopeCustomProperties(cssContent, hash) {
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
