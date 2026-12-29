/**
 * @file defer.js
 * @description Desugars `<@defer>` (with optional `<@placeholder>` / `<@loading>`) into DOM markers.
 */
import path from 'path';
import { AvenxErrorCodes } from '../../../core/runtime/AvenxError.js';
import { escapeTemplateMarkers } from '../../../core/utils/templateUtils.js';
import { TemplateValidationError } from '../../errors/index.js';
import { DEFER_LOAD_ATTR, parseDeferTriggers } from '../../utils/deferTriggers.js';
import { reportWarning } from '../../utils/warningReporter.js';
import { loadAvenxConfig } from '../projectConfig.js';

/** One CSS length or percentage, or a bare zero, as the browser accepts in rootMargin. */
const MARGIN_LENGTH = '(?:-?(?:\\d+\\.?\\d*|\\.\\d+)(?:px|%)|0)';
const ROOT_MARGIN_PATTERN = new RegExp(`^${MARGIN_LENGTH}(?:\\s+${MARGIN_LENGTH}){0,3}$`);
const THRESHOLD_PATTERN = /^(?:\d+\.?\d*|\.\d+)$/;

/**
 * Validates a `root-margin` or `threshold` option of a visible trigger.
 * @param {string} name - The authored attribute name.
 * @param {string} raw - The authored value.
 * @returns {{ value: string|null, detail: string|null }} The normalised value, or the reason it is invalid.
 */
function checkVisibleOption(name, raw) {
  const value = raw.trim();
  if (name === 'root-margin') {
    if (ROOT_MARGIN_PATTERN.test(value)) return { value, detail: null };
    return {
      value: null,
      detail: `invalid root-margin "${value}". Expected one to four lengths in px or %, such as "200px" or "200px 0".`,
    };
  }
  const number = Number(value);
  if (THRESHOLD_PATTERN.test(value) && number >= 0 && number <= 1) return { value: String(number), detail: null };
  return { value: null, detail: `invalid threshold "${value}". Expected a number from 0 to 1.` };
}

/**
 * Processes <@defer> tags, converting them to DOM markers with templates for deferred loading.
 * Supports triggers via when="<trigger>" (idle, visible, interaction, timer, expression),
 * optional name="..." and @load="..." attributes, and optional <@placeholder> and <@loading> sub-tags.
 * The visible trigger also takes root-margin="..." and threshold="..."; an invalid value, or one on
 * another trigger, is reported as AVX_W88 and dropped.
 * @param {string} template - The template string.
 * @param {string} [filePath] - The component file path for diagnostics.
 * @param {string} [componentName] - The component name for diagnostics.
 * @param {object} [options] - Parser state the pass reads.
 * @param {object|null} [options.config] - The parser's project configuration, for warning settings.
 *   When null, it is read from the avenx.config.json above `filePath`.
 * @returns {string} The processed template.
 */
export function processDefer(template, filePath = '', componentName = '', { config = null } = {}) {
  let currentTemplate = template;
  const activeConfig = config || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null);
  const deferRegex = /<@defer((?:\s+[@:\w-]+=(?:"[^"]*"|'[^']*'))*)\s*>([\s\S]*?)<\/ ?@defer>/i;
  while (true) {
    const match = currentTemplate.match(deferRegex);
    if (!match) break;

    const fullMatch = match[0];
    const attrsStr = match[1] || '';
    const attrs = {};
    for (const attr of attrsStr.matchAll(/([@:\w-]+)=(?:"([^"]*)"|'([^']*)')/g)) {
      attrs[attr[1].toLowerCase()] = attr[2] ?? attr[3];
    }
    const whenCondition = (attrs.when || 'idle').trim();
    let triggers;
    try {
      triggers = parseDeferTriggers(whenCondition);
    } catch (error) {
      // Without a file, a check limited to some files drops the error.
      if (filePath) error.filename = filePath;
      throw error;
    }
    const encodedWhen = (triggers && triggers.length > 1 ? triggers.join('; ') : whenCondition).replace(/"/g, '&quot;');
    const isVisible = (triggers || [whenCondition]).some((trigger) => trigger.trim().toLowerCase() === 'visible');
    const inner = match[2];

    const warnOption = (detail) => {
      const err = new TemplateValidationError(
        AvenxErrorCodes.COMPILER_DEFER_OPTION_INVALID,
        componentName || (filePath ? path.basename(filePath) : 'Component'),
        detail,
      );
      err.setLocation({
        source: currentTemplate,
        index: match.index,
        endIndex: match.index + fullMatch.indexOf('>') + 1,
        filename: filePath || undefined,
      });
      reportWarning(AvenxErrorCodes.COMPILER_DEFER_OPTION_INVALID, err, activeConfig);
    };

    let optionAttrs = '';
    for (const name of ['root-margin', 'threshold']) {
      if (attrs[name] === undefined) continue;
      if (!isVisible) {
        warnOption(`"${name}" applies only to when="visible", so it is ignored on when="${whenCondition}".`);
        continue;
      }
      const checked = checkVisibleOption(name, attrs[name]);
      if (checked.detail) {
        warnOption(checked.detail);
        continue;
      }
      optionAttrs += ` data-ax-defer-${name}="${checked.value.replace(/"/g, '&quot;')}"`;
    }

    let placeholderContent = '';
    let loadingContent = '';
    let deferredContent = inner;

    const placeholderMatch = inner.match(/<@placeholder>([\s\S]*?)<\/ ?@placeholder>/i);
    if (placeholderMatch) {
      placeholderContent = escapeTemplateMarkers(placeholderMatch[1]).trim();
      deferredContent = deferredContent.replace(placeholderMatch[0], '');
    }

    const loadingMatch = inner.match(/<@loading>([\s\S]*?)<\/ ?@loading>/i);
    if (loadingMatch) {
      loadingContent = escapeTemplateMarkers(loadingMatch[1]).trim();
      deferredContent = deferredContent.replace(loadingMatch[0], '');
    }

    deferredContent = escapeTemplateMarkers(deferredContent).trim();

    const placeholderTpl = placeholderContent
      ? `<template data-ax-defer-placeholder>${placeholderContent}</template>`
      : '';
    const loadingTpl = loadingContent ? `<template data-ax-defer-loading>${loadingContent}</template>` : '';
    const contentTpl = `<template data-ax-defer-content>${deferredContent}</template>`;

    const nameAttr =
      attrs.name && attrs.name.trim() ? ` data-ax-defer-name="${attrs.name.trim().replace(/"/g, '&quot;')}"` : '';
    const loadAttr =
      attrs[DEFER_LOAD_ATTR] && attrs[DEFER_LOAD_ATTR].trim()
        ? ` ${DEFER_LOAD_ATTR}="${attrs[DEFER_LOAD_ATTR].trim().replace(/"/g, '&quot;')}"`
        : '';

    const replacement = `<div data-ax-defer="true" data-ax-defer-when="${encodedWhen}"${nameAttr}${optionAttrs}${loadAttr}>${placeholderTpl}${loadingTpl}${contentTpl}</div>`;
    currentTemplate = currentTemplate.replace(fullMatch, replacement);
  }
  return currentTemplate;
}
