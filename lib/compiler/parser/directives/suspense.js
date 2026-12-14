/**
 * @file suspense.js
 * @description Desugars `<@suspense>` (with optional `delay`, `min-duration`, and `<@fallback>`) into DOM markers.
 */
import path from 'path';
import { AvenxErrorCodes } from '../../../core/runtime/AvenxError.js';
import { escapeTemplateMarkers } from '../../../core/utils/templateUtils.js';
import { tokenizeMarkup } from '../../../core/utils/markupLexer.js';
import { TemplateValidationError } from '../../errors/index.js';
import { reportWarning } from '../../utils/warningReporter.js';
import { loadAvenxConfig } from '../projectConfig.js';

const NON_NEGATIVE_NUMBER_RE = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

/**
 * Parses and validates a non-negative millisecond attribute on `<@suspense>`.
 * Reports `AVX_W81` with file and line when invalid and returns `null`.
 * @param {object} attr - Parsed markup attribute token.
 * @param {string} source - Original template source for location reporting.
 * @param {string} filePath - Component file path.
 * @param {string} componentName - Component class name.
 * @param {object|null} config - Resolved warning configuration.
 * @returns {number|null} Valid millisecond duration or `null`.
 */
function parseTimingAttribute(attr, source, filePath, componentName, config) {
  const raw = attr.value === null ? '' : String(attr.value).trim();
  const parsed = Number(raw);
  if (!NON_NEGATIVE_NUMBER_RE.test(raw) || !Number.isFinite(parsed) || parsed < 0) {
    const label = componentName || (filePath ? path.basename(filePath) : 'Component');
    const err = new TemplateValidationError(
      AvenxErrorCodes.COMPILER_SUSPENSE_INVALID_ATTRIBUTE,
      attr.name,
      raw,
      label,
    );
    err.setLocation({
      source,
      index: attr.start,
      endIndex: attr.end,
      filename: filePath || label,
      length: Math.max(1, attr.end - attr.start),
    });
    reportWarning(AvenxErrorCodes.COMPILER_SUSPENSE_INVALID_ATTRIBUTE, err, config);
    return null;
  }
  return parsed;
}

/**
 * Validates `delay` and `min-duration` attributes across all `<@suspense>` tags on
 * the unmodified template so line and column numbers point directly to the source.
 * @param {string} template - Template string.
 * @param {string} filePath - Component file path.
 * @param {string} componentName - Component class name.
 * @param {object|null} config - Resolved warning configuration.
 */
function validateSuspenseAttributes(template, filePath, componentName, config) {
  for (const token of tokenizeMarkup(template)) {
    if (token.type !== 'open' || token.unterminated) continue;
    if (String(token.name || '').toLowerCase() !== '@suspense') continue;

    for (const attr of token.attrs || []) {
      const lower = String(attr.name || '').toLowerCase();
      if (lower === 'delay' || lower === 'min-duration') {
        parseTimingAttribute(attr, template, filePath, componentName, config);
      }
    }
  }
}

/**
 * Reads valid `delay` / `min-duration` numbers off an open `@suspense` token without re-warning.
 * @param {object} token - Open `@suspense` markup token.
 * @returns {{ delay: number, minDuration: number }}
 */
function readValidTimings(token) {
  let delay = 0;
  let minDuration = 0;

  for (const attr of token.attrs || []) {
    const lower = String(attr.name || '').toLowerCase();
    if (lower !== 'delay' && lower !== 'min-duration') continue;
    const raw = attr.value === null ? '' : String(attr.value).trim();
    const parsed = Number(raw);
    if (!NON_NEGATIVE_NUMBER_RE.test(raw) || !Number.isFinite(parsed) || parsed < 0) continue;
    if (lower === 'delay') delay = parsed;
    else minDuration = parsed;
  }

  return { delay, minDuration };
}

/**
 * Locates the direct `<@fallback>` element inside a `<@suspense>` body, ignoring
 * fallbacks owned by nested boundaries.
 * @param {string} inner - Body markup inside `<@suspense>...</@suspense>`.
 * @returns {{ fallbackContent: string, suspenseContent: string }}
 */
function extractDirectFallback(inner) {
  const tokens = tokenizeMarkup(inner);
  let depth = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.type === 'open' && !tok.selfClosing) {
      const lower = String(tok.name || '').toLowerCase();
      if (depth === 0 && lower === '@fallback') {
        let fbDepth = 1;
        for (let j = i + 1; j < tokens.length; j++) {
          const closeTok = tokens[j];
          if (closeTok.type === 'open' && !closeTok.selfClosing && String(closeTok.name || '').toLowerCase() === '@fallback') {
            fbDepth += 1;
          } else if (closeTok.type === 'close' && String(closeTok.name || '').toLowerCase() === '@fallback') {
            fbDepth -= 1;
            if (fbDepth === 0) {
              const fallbackContent = escapeTemplateMarkers(inner.slice(tok.end, closeTok.start));
              const suspenseContent = inner.slice(0, tok.start) + inner.slice(closeTok.end);
              return { fallbackContent, suspenseContent };
            }
          }
        }
      }
      depth += 1;
    } else if (tok.type === 'close') {
      depth = Math.max(0, depth - 1);
    }
  }

  return { fallbackContent: '', suspenseContent: inner };
}

/**
 * Processes `<@suspense>` tags, converting them to DOM markers with optional timing attributes.
 * @param {string} template - The template string.
 * @param {string} [filePath] - Optional component file path for warning locations.
 * @param {string} [componentName] - Optional component name for diagnostics.
 * @param {object} [options] - Parser options.
 * @param {object|null} [options.config] - Resolved project configuration.
 * @returns {string} The processed template.
 */
export function processSuspense(template, filePath = '', componentName = '', { config = null } = {}) {
  if (typeof template !== 'string' || !/@suspense\b/i.test(template)) {
    return template;
  }

  const activeConfig = config || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null);
  validateSuspenseAttributes(template, filePath, componentName, activeConfig);

  let currentTemplate = template;
  let seq = 0;

  while (true) {
    const tokens = tokenizeMarkup(currentTemplate);
    const stack = [];
    let pair = null;

    for (const token of tokens) {
      if (token.unterminated) continue;
      if (String(token.name || '').toLowerCase() !== '@suspense') continue;

      if (token.type === 'open') {
        if (token.selfClosing) {
          pair = { open: token, close: null };
          break;
        }
        stack.push(token);
      } else if (token.type === 'close' && stack.length > 0) {
        pair = { open: stack.pop(), close: token };
        break;
      }
    }

    if (!pair) break;

    const { open, close } = pair;
    const inner = close ? currentTemplate.slice(open.end, close.start) : '';
    const { fallbackContent, suspenseContent } = extractDirectFallback(inner);
    const { delay, minDuration } = readValidTimings(open);

    const attrs = ['data-ax-suspense="true"'];
    if (delay > 0 || minDuration > 0) {
      attrs.push(`data-ax-suspense-id="s${seq++}"`);
    }
    if (delay > 0) {
      attrs.push(`data-ax-suspense-delay="${delay}"`);
    }
    if (minDuration > 0) {
      attrs.push(`data-ax-suspense-min-duration="${minDuration}"`);
    }

    const replacement = `<div ${attrs.join(' ')}><template data-ax-fallback>${fallbackContent}</template>${suspenseContent}</div>`;
    const endIdx = close ? close.end : open.end;
    currentTemplate = currentTemplate.slice(0, open.start) + replacement + currentTemplate.slice(endIdx);
  }

  return currentTemplate;
}
