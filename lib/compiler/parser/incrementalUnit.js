/**
 * @file incrementalUnit.js
 * @description Per-unit incremental compilation cache key, baseline/delta capture,
 * and replay helpers.
 * @module lib/compiler/parser/incrementalUnit
 */

import fs from 'fs';
import path from 'path';
import loadConfig, { resolvePathAlias } from '../../config.js';
import { replaceEnvVariables } from '../../env.js';
import { logger, consoleTransport } from '../../core/runtime/AvenxLogger.js';
import { addCachedComponentUnit } from '../atlas/cache.js';
import { createEnvironmentFingerprint, createUnitKey } from '../incrementalCache.js';
import { loadAvenxConfig } from './projectConfig.js';

/**
 * Runs `compile` with every warning it emits collected as well as reported.
 *
 * A warning is part of what compiling a unit produces. Skipping the
 * compilation on a cache hit would otherwise skip the warning too, so the
 * second save of a file with a typo'd component tag would report less than the
 * first, and `check --watch` -- which exits non-zero on a warning -- would
 * disagree with itself between passes.
 *
 * Collected through a temporary transport rather than by replacing a method:
 * the logger already treats transports as its extension point, the extra one
 * sits alongside the real ones so the warning is still reported normally, and
 * the compiler is synchronous, so the window closes before anything else can
 * log through it.
 * @param {Array<any[]>} sink - Receives the arguments of each warning.
 * @param {Function} compile - The work to run.
 * @returns {*} Whatever `compile` returned.
 */
export function recordWarnings(sink, compile) {
  const previous = logger.config.transports;
  logger.configure({
    transports: [
      ...(Array.isArray(previous) ? previous : [consoleTransport]),
      (level, formatted, args) => {
        if (level === 'warn') sink.push(args);
      },
    ],
  });

  try {
    return compile();
  } finally {
    logger.configure({ transports: previous });
  }
}

/**
 * Computes this unit's compilation-cache key, or null when it cannot be read.
 *
 * The path and both file reads repeat what `compileUnit` does, because the key
 * has to name the file that will actually be read and the text that will
 * actually be compiled. Two reads of a file the OS has cached is not a cost
 * worth restructuring the compiler around, and on a hit they are the only
 * reads that happen.
 * @param {string} filePath - The path as the caller gave it.
 * @param {'component'|'page'} type - Which kind of unit it is.
 * @param {object} [options] - Explicit parser environment and session state.
 * @param {object|null} [options.config] - Project configuration override.
 * @param {string|null} [options.rootDir] - Project root directory.
 * @param {Map<string, object>|null} [options.bridges] - Bridge descriptors by path.
 * @param {Set<string>|null} [options.componentNames] - Registered component and page names.
 * @param {Set<string>|null} [options.validationRules] - Validation rules the application registers.
 * @param {Map<string, Set<string>>|null} [options.routeParams] - Route parameters by page name.
 * @param {boolean} [options.production] - Whether compiling in production mode.
 * @param {string[]} [options.customVoidTags] - Configured void tags.
 * @param {string|null} [options.sessionFingerprint] - Active session fingerprint.
 * @param {string|null} [options.environmentFingerprint] - Memoized environment fingerprint.
 * @returns {{key: string|null, environmentFingerprint: string|null}} The cache key and fingerprint.
 */
export function unitCacheKey(
  filePath,
  type,
  {
    config = null,
    rootDir = null,
    bridges = null,
    componentNames = null,
    validationRules = null,
    routeParams = null,
    production = false,
    customVoidTags = [],
    sessionFingerprint = null,
    environmentFingerprint = null,
  } = {},
) {
  const activeConfig = config || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null);
  const activeRootDir = rootDir || (filePath ? loadConfig.findProjectRoot(path.dirname(filePath)) : process.cwd());
  const resolved = resolvePathAlias(filePath, activeConfig, activeRootDir);

  let source;
  try {
    source = replaceEnvVariables(fs.readFileSync(resolved, 'utf-8'));
  } catch {
    return { key: null, environmentFingerprint };
  }

  const isPage = type === 'page';
  const stylePath = resolved.replace(/\.(component|page)?\.(js|html|avx)$/i, isPage ? '.page.css' : '.component.css');
  let styleSource = null;
  try {
    styleSource = fs.readFileSync(stylePath, 'utf-8');
  } catch {
    // A unit without a stylesheet. Distinguished from an empty one by
    // `createUnitKey`, so adding an empty stylesheet still invalidates.
  }

  const nextEnvironmentFingerprint =
    environmentFingerprint ||
    createEnvironmentFingerprint({
      bridges,
      componentNames,
      validationRules,
      routeParams,
      production: production === true,
      customVoidTags: customVoidTags || [],
    });

  return {
    key: createUnitKey({
      filePath: resolved,
      kind: isPage ? 'page' : 'component',
      source,
      styleSource,
      sessionFingerprint,
      environmentFingerprint: nextEnvironmentFingerprint,
    }),
    environmentFingerprint: nextEnvironmentFingerprint,
  };
}

/**
 * Records how large each of `compileUnit`'s output channels is before it runs.
 *
 * `compileUnit` reports most of its work by appending to parser-wide
 * collections rather than by returning it. Measuring them before and after is
 * how one unit's contribution is separated from the build's, without
 * `compileUnit` having to know that a cache exists.
 * @param {object} [channels] - Explicit output channels before compilation.
 * @param {object|null} [channels.styleProcessor] - Style processor instance.
 * @param {Set<string>|null} [channels.referencedComponents] - Referenced component names.
 * @param {Map<string, object>|null} [channels.locations] - Declaration locations map.
 * @param {Map<string, object>|null} [channels.moduleMeta] - Per-unit module metadata map.
 * @param {Array<object>|null} [channels.atlasUnits] - Atlas units list.
 * @param {Array<object>|null} [channels.renderFallbacks] - Render fallbacks list.
 * @param {Array<object>|null} [channels.expressionGaps] - Expression gaps list.
 * @returns {object} The baseline.
 */
export function captureBaseline({
  styleProcessor = null,
  referencedComponents = null,
  locations = null,
  moduleMeta = null,
  atlasUnits = null,
  renderFallbacks = null,
  expressionGaps = null,
} = {}) {
  return {
    style: styleProcessor ? styleProcessor.captureUnitBaseline() : null,
    referencedBefore: new Set(referencedComponents),
    locationKeys: new Set(locations ? locations.keys() : undefined),
    moduleMetaKeys: new Set(moduleMeta ? moduleMeta.keys() : undefined),
    atlasUnits: atlasUnits ? atlasUnits.length : 0,
    renderFallbacks: renderFallbacks ? renderFallbacks.length : 0,
    expressionGaps: expressionGaps ? expressionGaps.length : 0,
  };
}

/**
 * Collects everything one `compileUnit` call produced.
 *
 * Paired with {@link replayUnit}: every channel captured here must be replayed
 * there, and the two are adjacent so that a channel added to one and not the
 * other is visible rather than latent.
 *
 * `bridges` is deliberately not among them. `resolveBridgeBindings` does
 * populate it lazily, but only for a bridge the compiler did not discover, and
 * a project build refuses such an import outright (AVX_C07) before any unit is
 * parsed. The cache is only ever on during a project build, so the delta there
 * is always empty -- and carrying a channel that cannot fire would suggest a
 * guarantee this does not have.
 * @param {object} before - From {@link captureBaseline}.
 * @param {string} output - What `compileUnit` returned.
 * @param {Array<any[]>} warnings - The warnings it emitted, in order.
 * @param {object} [channels] - Explicit output channels after compilation.
 * @param {object|null} [channels.styleProcessor] - Style processor instance.
 * @param {Set<string>|null} [channels.referencedComponents] - Referenced component names.
 * @param {Map<string, object>|null} [channels.locations] - Declaration locations map.
 * @param {Map<string, object>|null} [channels.moduleMeta] - Per-unit module metadata map.
 * @param {Array<object>|null} [channels.atlasUnits] - Atlas units list.
 * @param {Array<object>|null} [channels.renderFallbacks] - Render fallbacks list.
 * @param {Array<object>|null} [channels.expressionGaps] - Expression gaps list.
 * @param {object|null} [channels.lastAtlasInput] - Most recent unit Atlas input.
 * @returns {object} The unit's product.
 */
export function captureUnit(
  before,
  output,
  warnings,
  {
    styleProcessor = null,
    referencedComponents = null,
    locations = null,
    moduleMeta = null,
    atlasUnits = null,
    renderFallbacks = null,
    expressionGaps = null,
    lastAtlasInput = null,
  } = {},
) {
  const added = (map, seen) => (map ? [...map.entries()].filter(([key]) => !seen.has(key)) : []);

  return {
    output,
    warnings,
    style: styleProcessor && before.style ? styleProcessor.sliceUnitContribution(before.style) : null,
    referencedComponents: referencedComponents
      ? [...referencedComponents].filter((name) => !before.referencedBefore.has(name))
      : [],
    locations: added(locations, before.locationKeys),
    moduleMeta: added(moduleMeta, before.moduleMetaKeys),
    atlasUnits: atlasUnits ? atlasUnits.slice(before.atlasUnits) : [],
    renderFallbacks: renderFallbacks ? renderFallbacks.slice(before.renderFallbacks) : [],
    expressionGaps: expressionGaps ? expressionGaps.slice(before.expressionGaps) : [],
    atlasInput: lastAtlasInput,
  };
}

/**
 * Whether a stored product can be replayed faithfully right now.
 *
 * Only the stylesheet half can refuse: its scope hashes are de-duplicated
 * across the build, so a contribution whose hash is already present would
 * append rules a cold build would have skipped. Refusing costs one
 * recompilation; replaying anyway would cost a wrong stylesheet.
 * @param {object} unit - A stored product.
 * @param {object} [options] - Replay target context.
 * @param {object|null} [options.styleProcessor] - Style processor instance.
 * @returns {boolean} True when {@link replayUnit} is safe.
 */
export function canReplayUnit(unit, { styleProcessor = null } = {}) {
  if (!unit.style) return true;
  return !styleProcessor || styleProcessor.canApplyUnitContribution(unit.style);
}

/**
 * Replays a cached unit's product onto explicit parser channels and the build's model.
 *
 * The inverse of {@link captureUnit}. The Atlas model is the one channel that
 * is not simply copied: the model belongs to this build, so the unit is added
 * to it through `atlas/cache.js`, which is keyed on a subset of what keyed this
 * entry and therefore hits alongside it.
 * @param {object} unit - A stored product.
 * @param {object} [channels] - Explicit output channels and model state to mutate.
 * @param {object|null} [channels.styleProcessor] - Style processor instance.
 * @param {Set<string>|null} [channels.referencedComponents] - Referenced component names.
 * @param {Map<string, object>|null} [channels.locations] - Declaration locations map.
 * @param {Map<string, object>|null} [channels.moduleMeta] - Per-unit module metadata map.
 * @param {Array<object>|null} [channels.renderFallbacks] - Render fallbacks list.
 * @param {Array<object>|null} [channels.expressionGaps] - Expression gaps list.
 * @param {object|null} [channels.model] - Active Atlas model.
 * @param {Map<string, object>|null} [channels.bridges] - Active bridge descriptors map.
 * @param {Array<object>|null} [channels.atlasUnits] - Atlas units list.
 * @returns {string} The class body `compileUnit` had returned.
 */
export function replayUnit(
  unit,
  {
    styleProcessor = null,
    referencedComponents = null,
    locations = null,
    moduleMeta = null,
    renderFallbacks = null,
    expressionGaps = null,
    model = null,
    bridges = null,
    atlasUnits = null,
  } = {},
) {
  if (unit.style && styleProcessor) {
    styleProcessor.applyUnitContribution(unit.style);
  }
  for (const args of unit.warnings) {
    logger.warn(...args);
  }
  if (referencedComponents) {
    for (const name of unit.referencedComponents) {
      referencedComponents.add(name);
    }
  }
  if (locations) {
    for (const [name, value] of unit.locations) {
      locations.set(name, value);
    }
  }
  if (moduleMeta) {
    for (const [file, value] of unit.moduleMeta) {
      moduleMeta.set(file, value);
    }
  }
  if (renderFallbacks) {
    for (const entry of unit.renderFallbacks) {
      renderFallbacks.push(entry);
    }
  }
  if (expressionGaps) {
    for (const entry of unit.expressionGaps) {
      expressionGaps.push(entry);
    }
  }
  if (model && unit.atlasInput) {
    addCachedComponentUnit(model, { ...unit.atlasInput, bridges });
  }
  if (atlasUnits) {
    for (const entry of unit.atlasUnits) {
      atlasUnits.push(entry);
    }
  }

  return unit.output;
}
