/**
 * @file deadlock.js
 * @description Desugars `<@deadlock>` boundaries into DOM markers.
 */
import path from 'path';
import { AvenxErrorCodes } from '../../../core/runtime/AvenxError.js';
import { escapeTemplateMarkers } from '../../../core/utils/templateUtils.js';
import loadConfig from '../../../config.js';
import { TemplateValidationError } from '../../errors/index.js';
import { reportWarning } from '../../utils/warningReporter.js';
import { getLineAndColumn } from '../htmlTree.js';
import { loadAvenxConfig } from '../projectConfig.js';

/**
 * Processes <@deadlock> tags, converting them to DOM boundary markers.
 * Supports attributes: name="...", maxDepth="...", action="abort|fallback|throw", isolated="true|false",
 * and optional inner <@fallback as="..."> tags for error recovery.
 *
 * Invalid attribute values are reported as AVX_W35 and dropped; the boundary
 * itself is still emitted.
 * @param {string} template - The template string.
 * @param {string} [filePath] - The component file path for source location tracking.
 * @param {string} [componentName] - The component name for diagnostics.
 * @param {object} [options] - Parser state the pass reads.
 * @param {object|null} [options.config] - The parser's explicit project configuration. When
 *   absent, the configuration is resolved from `filePath`.
 * @param {boolean} [options.production] - A production build emits no
 *   `data-ax-deadlock-loc`: nothing at runtime reads it, and it is a development aid.
 * @param {string|null} [options.rootDir] - The project root `data-ax-deadlock-loc` is
 *   relative to. When absent, it is found from `filePath`.
 * @param {string|null} [options.source] - The component file's text, so the recorded
 *   position is the boundary's position in the file rather than in the template.
 * @returns {string} The processed template.
 */
export function processDeadlock(
  template,
  filePath = '',
  componentName = '',
  { config = null, production = false, rootDir = null, source = null } = {},
) {
  let currentTemplate = template;
  const deadlockRegex = /<@deadlock\b([^>]*)>((?:(?!<@deadlock\b)[\s\S])*?)<\/ ?@deadlock>/i;
  const activeConfig = config || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null);

  // The template has had the declarations removed, so a position in it is not
  // a position in the file. Boundaries are paired with the file's by order,
  // and a pairing is used only where both opening tags read the same: an
  // earlier pass may have moved a boundary, and then the order is not the
  // file's.
  const openTag = /<@deadlock\b[^>]*>?/gi;
  const sourceTags = typeof source === 'string' ? [...source.matchAll(openTag)] : [];
  const templateTags = [...template.matchAll(openTag)];
  const paired = sourceTags.length === templateTags.length;
  const pending = templateTags.map((_, ordinal) => ordinal);
  const startsTag = /<@deadlock\b/gi;

  while (true) {
    const match = currentTemplate.match(deadlockRegex);
    if (!match) break;

    const fullMatch = match[0];
    const attrsStr = match[1] || '';
    const inner = match[2];

    const nameMatch = attrsStr.match(/\bname=["']([^"']*)["']/i);
    const name = nameMatch ? nameMatch[1].trim() : 'anonymous';

    // Located in the template; reportWarning moves it onto the component file.
    const matchIdx = match.index;
    const tagLength = '<@deadlock'.length + attrsStr.length + 1;
    const warnInvalid = (detail) => {
      const err = new TemplateValidationError(
        AvenxErrorCodes.COMPILER_DEADLOCK_PARSE_FAILED,
        componentName || (filePath ? path.basename(filePath) : 'Component'),
        detail,
      );
      err.setLocation({
        source: currentTemplate,
        index: matchIdx,
        endIndex: matchIdx + tagLength,
        filename: filePath || undefined,
      });
      reportWarning(AvenxErrorCodes.COMPILER_DEADLOCK_PARSE_FAILED, err, activeConfig);
    };

    const depthMatch = attrsStr.match(/\bmaxDepth=["']([^"']*)["']/i);
    let depthAttr = '';
    if (depthMatch) {
      const rawDepth = depthMatch[1].trim();
      const parsedDepth = Number(rawDepth);
      if (!/^\d+$/.test(rawDepth) || !Number.isInteger(parsedDepth) || parsedDepth <= 0) {
        warnInvalid(`invalid maxDepth "${rawDepth}". Expected a positive integer.`);
      } else {
        depthAttr = ` data-ax-deadlock-depth="${parsedDepth}"`;
      }
    }

    const actionMatch = attrsStr.match(/\baction=["']([^"']*)["']/i);
    let actionAttr = '';
    if (actionMatch) {
      const rawAction = actionMatch[1].trim().toLowerCase();
      if (!['abort', 'fallback', 'throw'].includes(rawAction)) {
        warnInvalid(`invalid action "${rawAction}". Expected "abort", "fallback", or "throw".`);
      } else {
        actionAttr = ` data-ax-deadlock-action="${rawAction}"`;
      }
    }

    const isolatedMatch = attrsStr.match(/\bisolated=["']([^"']*)["']/i);
    let isolatedAttr = '';
    if (isolatedMatch) {
      const rawIsolated = isolatedMatch[1].trim().toLowerCase();
      if (rawIsolated !== 'true' && rawIsolated !== 'false') {
        warnInvalid(`invalid isolated "${rawIsolated}". Expected "true" or "false".`);
      } else {
        isolatedAttr = ` data-ax-deadlock-isolated="${rawIsolated}"`;
      }
    }

    // The innermost boundary matches first, so its rank among the ones still
    // present is the number of opening tags before it.
    const rank = [...currentTemplate.slice(0, matchIdx).matchAll(startsTag)].length;
    const [ordinal] = pending.splice(rank, 1);

    // The location helps a developer find a boundary that tripped, so only a
    // development build carries it, and it names the file relative to the
    // project: a bundle must not ship the build machine's path (#2163).
    let locAttr = '';
    if (filePath && !production) {
      const sameTag = paired && sourceTags[ordinal][0] === templateTags[ordinal][0];
      const pos = sameTag
        ? getLineAndColumn(source, sourceTags[ordinal].index)
        : getLineAndColumn(currentTemplate, matchIdx);
      const loc = `${deadlockDisplayPath(filePath, rootDir)}:${pos.line}:${pos.column}`;
      locAttr = ` data-ax-deadlock-loc="${escapeAttributeValue(loc)}"`;
    }

    // Extract <@fallback as="...">
    let fallbackContent = '';
    let errorAs = 'error';
    let boundaryContent = inner;
    const fallbackMatch = inner.match(/<@fallback(?:\s+as="([^"]*)")?>([\s\S]*?)<\/ ?@fallback>/i);
    if (fallbackMatch) {
      errorAs = fallbackMatch[1] || 'error';
      fallbackContent = escapeTemplateMarkers(fallbackMatch[2]);
      boundaryContent = inner.replace(fallbackMatch[0], '');
    }

    const fallbackTpl = fallbackMatch
      ? `<template data-ax-deadlock-fallback="true" data-ax-error-as="${errorAs}"><div class="ax-deadlock-fallback">${fallbackContent}</div></template>`
      : '';

    const replacement = `<div data-ax-deadlock="true" data-ax-deadlock-name="${name}"${depthAttr}${actionAttr}${isolatedAttr}${locAttr}>${fallbackTpl}${boundaryContent}</div>`;
    currentTemplate = currentTemplate.replace(fullMatch, replacement);
  }
  return currentTemplate;
}

/**
 * The file as a developer reads it: relative to the project root, with forward
 * slashes. A path outside the project keeps only its file name, so no absolute
 * path reaches the output.
 * @param {string} filePath - The component file path.
 * @param {string|null} rootDir - The project root, or null to find it.
 * @returns {string} The display path.
 */
function deadlockDisplayPath(filePath, rootDir) {
  if (!path.isAbsolute(filePath)) {
    return filePath.split(path.sep).join('/');
  }
  const root = rootDir || loadConfig.findProjectRoot(path.dirname(filePath));
  const relative = root ? path.relative(path.resolve(root), filePath) : '';
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return path.basename(filePath);
  }
  return relative.split(path.sep).join('/');
}

/**
 * Escapes a value for a double-quoted HTML attribute.
 * @param {string} value - The raw value.
 * @returns {string} The escaped value.
 */
function escapeAttributeValue(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
