/**
 * @file dependencies.js
 * @description Extracts root state identifiers referenced by a template for render skipping.
 * @module lib/compiler/parser/extract/dependencies
 */

import path from 'path';
import { AvenxErrorCodes } from '../../../core/runtime/AvenxError.js';
import { replaceEnvVariables } from '../../../env.js';
import { analyzeBridgeFile, findBridgeImports } from '../../BridgeParser.js';
import { BuildError } from '../../errors/index.js';
import { collectTemplateEvents } from '../../templateEvents.js';
import { EXCLUDED_IDENTIFIERS, extractRootIdentifiers } from '../identifiers.js';

/**
 * Extracts the root state identifiers referenced by the template for rendering.
 * Returns null if the template contains constructs that defeat static analysis.
 * @param {string} template - Authored template string.
 * @param {object|null} [state] - Extracted state declarations.
 * @param {object|null} [computed] - Extracted computed declarations.
 * @param {object|null} [methods] - Extracted action declarations.
 * @param {object|null} [resources] - Extracted resource declarations.
 * @param {string[]|null} [bridgeLocals] - Local names of imported bridges.
 * @param {(code: string) => string[]} [extractIdentifiers] - Identifier extractor callback.
 * @returns {string[]|null} Sorted root dependency identifiers, or null when static analysis is defeated.
 */
export function extractTemplateDependencies(
  template,
  // eslint-disable-next-line no-unused-vars
  state = null,
  // eslint-disable-next-line no-unused-vars
  computed = null,
  // eslint-disable-next-line no-unused-vars
  methods = null,
  // eslint-disable-next-line no-unused-vars
  resources = null,
  // eslint-disable-next-line no-unused-vars
  bridgeLocals = null,
  extractIdentifiers = extractRootIdentifiers,
) {
  if (typeof template !== 'string' || !template.trim()) {
    return [];
  }

  // 1. Constructs that defeat static analysis:
  // Dynamic attribute-name binding :[attr]="value"
  if (/:\[[^\]]+\]/.test(template)) {
    return null;
  }

  // data-ax-html with a non-empty expression
  if (/data-ax-html\s*=\s*["'][^"']+["']/.test(template)) {
    return null;
  }

  // Spread-like access or dynamic bracket indexing on state in template expressions
  if (/state\s*\[/.test(template)) {
    return null;
  }

  const deps = new Set();
  const events = collectTemplateEvents(template);

  for (const ev of events) {
    if (ev.type === 'event') {
      // Event handlers (@click="inc()") do not affect template DOM rendering.
      continue;
    }

    if (ev.type === 'loop_start') {
      const ids = extractIdentifiers(ev.list);
      for (const id of ids) {
        if (!EXCLUDED_IDENTIFIERS.has(id)) deps.add(id);
      }
      continue;
    }

    if (ev.expr) {
      const ids = extractIdentifiers(ev.expr);
      for (const id of ids) {
        if (!EXCLUDED_IDENTIFIERS.has(id)) deps.add(id);
      }
      const statePropRegex = /state\.([A-Za-z_$][\w$]*)/g;
      let m;
      while ((m = statePropRegex.exec(ev.expr)) !== null) {
        deps.add(m[1]);
      }
    }
  }

  // Also scan dynamic attribute bindings :attr="expr"
  const dynamicAttrRegex = /:([a-zA-Z0-9_-]+)="([^"]*)"/g;
  let attrMatch;
  while ((attrMatch = dynamicAttrRegex.exec(template)) !== null) {
    const expr = attrMatch[2];
    if (expr) {
      const ids = extractIdentifiers(expr);
      for (const id of ids) {
        if (!EXCLUDED_IDENTIFIERS.has(id)) deps.add(id);
      }
      const statePropRegex = /state\.([A-Za-z_$][\w$]*)/g;
      let m;
      while ((m = statePropRegex.exec(expr)) !== null) {
        deps.add(m[1]);
      }
    }
  }

  return Array.from(deps).sort();
}

/**
 * Resolves imported bridge files for a component and rejects bridges in isolated components.
 * @param {string} filePath - Component file path.
 * @param {string} content - Component source text.
 * @param {string} name - Component class name.
 * @param {Set<string>} contracts - Declared contracts.
 * @param {Map<string, object>} bridges - Bridge descriptor cache map.
 * @returns {Array<{local: string, binding: string, bridge: string}>} Resolved bridge bindings.
 */
export function resolveBridgeBindings(filePath, content, name, contracts, bridges) {
  const bindings = [];
  for (const entry of findBridgeImports(filePath, content)) {
    const key = path.resolve(entry.resolved);
    let descriptor = bridges.get(key);
    if (!descriptor) {
      descriptor = analyzeBridgeFile(key, replaceEnvVariables);
      if (!descriptor) continue;
      bridges.set(key, descriptor);
    }
    if (contracts && contracts.has('isolated')) {
      throw new BuildError(AvenxErrorCodes.COMPILER_BRIDGE_ISOLATED_IMPORT, name, descriptor.name);
    }
    bindings.push({ local: entry.local, binding: descriptor.binding, bridge: descriptor.name });
  }
  return bindings;
}
