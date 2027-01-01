import fs from 'fs';
import path from 'path';
import { WARNING_GROUP_KEYS } from './core/diagnostics/warningOptions.js';
import { logger } from './core/runtime/AvenxLogger.js';
import { AvenxErrorCodes } from './core/runtime/AvenxError.js';
import { setDebugReactivity } from './core/reactive/watcher.js';
import { setExpressionCacheCapacity } from './core/expression/compile.js';
import { validateBudgets } from './compiler/build/budgets.js';

/**
 * Find the project root directory by scanning upwards from startDir.
 * Looks for package.json or index.html.
 * @param {string} startDir
 * @returns {string}
 */
function findProjectRoot(startDir = process.cwd()) {
  let currentDir = startDir;

  while (true) {
    const packageJsonPath = path.join(currentDir, 'package.json');
    const indexHtmlPath = path.join(currentDir, 'index.html');

    if (fs.existsSync(packageJsonPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
        if (pkg && (pkg.name !== 'avenx-core' || process.env.NODE_ENV === 'test')) {
          return currentDir;
        }
      } catch {
        return currentDir;
      }
    } else if (fs.existsSync(indexHtmlPath)) {
      return currentDir;
    }

    const parentDir = path.dirname(currentDir);

    if (parentDir === currentDir) {
      break;
    }

    currentDir = parentDir;
  }

  return startDir;
}

/**
 * Computes the Levenshtein distance between two strings.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function levenshtein(a, b) {
  const tmp = [];
  let i, j;
  for (i = 0; i <= a.length; i++) {
    tmp.push([i]);
  }
  for (j = 0; j <= b.length; j++) {
    tmp[0][j] = j;
  }
  for (i = 1; i <= a.length; i++) {
    for (j = 1; j <= b.length; j++) {
      tmp[i][j] = Math.min(
        tmp[i - 1][j] + 1,
        tmp[i][j - 1] + 1,
        tmp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return tmp[a.length][b.length];
}

/**
 * Returns the closest match from allowedKeys based on Levenshtein distance,
 * if it is within a threshold.
 * @param {string} key
 * @param {string[]} allowedKeys
 * @returns {string|null}
 */
export function getClosestKey(key, allowedKeys) {
  let closest = null;
  let minDistance = Infinity;
  for (const allowed of allowedKeys) {
    const dist = levenshtein(key.toLowerCase(), allowed.toLowerCase());
    if (dist < minDistance) {
      minDistance = dist;
      closest = allowed;
    }
  }
  if (minDistance <= 3) {
    return closest;
  }
  return null;
}

/**
 * Every diagnostic code the framework can emit, and the subset a `warnings`
 * entry in avenx.config.json can actually steer.
 *
 * `AvenxErrorCodes` (lib/core/runtime/AvenxError.js) is the registry of real
 * codes — see "Diagnostic Codes" in CONTRIBUTING.md. A severity override is
 * only ever consulted for the `AVX_W*` warning codes (see reportWarning and
 * the compiler's warning path): the `AVX_C*` / `AVX_R*` diagnostics are
 * thrown or reported directly, never warned through the `warnings` map, so an
 * override naming one could never take effect.
 * @type {Set<string>}
 */
const KNOWN_DIAGNOSTIC_CODES = new Set(Object.values(AvenxErrorCodes));

/** @type {string[]} */
const KNOWN_WARNING_CODES = [...KNOWN_DIAGNOSTIC_CODES].filter((code) => code.startsWith('AVX_W'));

/**
 * Normalizes a `warnings` key the way `avenx explain` normalizes the code it
 * is given (see normalizeCode in lib/core/diagnostics/catalogue.js):
 * upper-cased, with the `AVX_` prefix restored when it is missing or run
 * together. "W55", "avx_w55" and "AVXW55" all normalize to "AVX_W55".
 * @param {string} code
 * @returns {string}
 */
function normalizeWarningCode(code) {
  const clean = code.trim().toUpperCase();
  if (clean.startsWith('AVX_')) return clean;
  if (clean.startsWith('AVX')) return `AVX_${clean.slice(3)}`;
  return `AVX_${clean}`;
}

/**
 * Reports a `warnings` key that names no warning, the way loadConfig already
 * reports an unknown configuration key: a warning, not an error, because a
 * stale code left over from an upgrade should not stop a build — but never
 * silence, because an entry that does nothing is indistinguishable from a
 * fix that is not working. When the key is a recognisable variant of a real
 * warning code, the canonical spelling is suggested; the entry itself is not
 * applied, so only the canonical spelling takes effect.
 * @param {string} code - The `warnings` key as written in avenx.config.json.
 */
function reportUnknownWarningCode(code) {
  if (!/^(?:AVX_?)?[A-Z]\d/i.test(code)) {
    const closest = getClosestKey(code, WARNING_GROUP_KEYS);
    const suggestion = closest ? ` Did you mean "${closest}"?` : '';
    logger.warn(`Unknown warning category or rule "${code}" in avenx.config.json.${suggestion} This entry has no effect.`);
    return;
  }
  const normalized = normalizeWarningCode(code);

  if (KNOWN_DIAGNOSTIC_CODES.has(normalized) && !KNOWN_WARNING_CODES.includes(normalized)) {
    // The code exists, but it is not a warning: its entry can never apply.
    logger.warn(
      `Warning severity for "${code}" in avenx.config.json has no effect: "${normalized}" is not a warning code. The "warnings" map only overrides warning codes (AVX_W*).`
    );
    return;
  }

  if (KNOWN_WARNING_CODES.includes(normalized)) {
    logger.warn(`Unknown warning code "${code}" in avenx.config.json. Did you mean "${normalized}"?`);
    return;
  }

  const completions = KNOWN_WARNING_CODES.filter((known) => known.startsWith(normalized)).sort();
  if (completions.length === 1) {
    logger.warn(`Unknown warning code "${code}" in avenx.config.json. Did you mean "${completions[0]}"?`);
    return;
  }
  if (completions.length > 1) {
    logger.warn(
      `Unknown warning code "${code}" in avenx.config.json. Did you mean one of: ${completions.map((known) => `"${known}"`).join(', ')}?`
    );
    return;
  }

  const near = KNOWN_WARNING_CODES.filter((known) => levenshtein(normalized.toLowerCase(), known.toLowerCase()) === 1);
  if (near.length === 1) {
    logger.warn(`Unknown warning code "${code}" in avenx.config.json. Did you mean "${near[0]}"?`);
    return;
  }

  logger.warn(`Unknown warning code "${code}" in avenx.config.json. No diagnostic uses this code, so this entry has no effect.`);
}

/**
 * The configuration keys avenx.config.json accepts.
 *
 * Exported so that every consumer validates against one list. `avenx doctor`
 * kept a second copy and drifted from this one, reporting valid options as
 * unrecognised.
 * @type {{topLevel: string[], server: string[], style: string[], debug: string[], logging: string[], hooks: string[], scaffold: string[], i18n: string[], budgets: string[], trace: string[], rewind: string[], csp: string[]}}
 */
export const CONFIG_SCHEMA = {
  topLevel: [
    '$schema',
    'srcDir',
    'distDir',
    'templatesDir',
    'scaffold',
    'mode',
    'server',
    'style',
    'debug',
    'outputName',
    'logging',
    'voidTags',
    'i18n',
    'templateGlobals',
    'validationRules',
    'publicComponents',
    'warnings',
    'treeShakeComponents',
    'codeSplitting',
    'preprocessors',
    'alias',
    'hooks',
    'trace',
    'rewind',
    'csp',
    'expressionCacheCapacity',
    'sourceMap',
    'sourcesContent',
    'incremental',
    'bundleSizeWarningKb',
    'budgets',
  ],
  server: ['port', 'host', 'https', 'cert', 'key', 'liveReload', 'errorOverlay', 'open', 'headers'],
  style: ['preprocessor', 'sourceMap', 'inlineSourceMap', 'dev'],
  debug: ['debugReactivity'],
  trace: ['redact', 'maxNodes'],
  rewind: ['onConflict', 'maxSnapshotItems'],
  csp: ['strict'],
  logging: ['level', 'silent'],
  hooks: ['prebuild', 'postbuild'],
  scaffold: ['test', 'style', 'template', 'componentsDir'],
  i18n: ['defaultLocale', 'locales'],
  budgets: ['total', 'css', 'pages', 'warnAtPercent'],
};

/** Enumerations shared by validation and the generated editor schema. */
export const CONFIG_ENUMS = {
  severity: ['off', 'ignore', 'warn', 'warning', 'error'],
  onConflict: ['safe', 'force', 'abort'],
};

/**
 * Recursively traverses string values in an object/array/value and replaces
 * $VAR_NAME or ${VAR_NAME} placeholders with process.env.VAR_NAME values.
 * @param {*} val
 * @returns {*}
 */
export function interpolateEnv(val) {
  if (typeof val === 'string') {
    return val.replace(/\$\{?([A-Z0-9_]+)\}?/gi, (_, key) => (process.env[key] !== undefined ? process.env[key] : ''));
  }
  if (Array.isArray(val)) {
    return val.map(interpolateEnv);
  }
  if (val && typeof val === 'object') {
    const result = {};
    for (const [k, v] of Object.entries(val)) {
      result[k] = interpolateEnv(v);
    }
    return result;
  }
  return val;
}

/**
 * Load the Avenx configuration from avenx.config.json file.
 * @param {string} [baseDir] - The base directory of the project.
 */
function loadConfig(baseDir) {
  const defaults = {
    srcDir: 'src',
    distDir: 'dist',
    templatesDir: '.avenxtemplates',
    scaffold: { test: false, style: true, template: null },
    alias: {},
    hooks: {},
    expressionCacheCapacity: 1000,
    // Off by default. Reusing a previous compilation is only safe while the key
    // covers everything a unit was derived from, and the test that demonstrates
    // that -- an edit sequence whose incremental output is byte-identical to a
    // cold build -- is younger than the code it checks. A project opts in; a
    // project that does not is unaffected.
    incremental: false,
    server: {
      port: 3000,
      host: 'localhost',
      https: false,
      liveReload: true,
      // `true` opens the root, a string opens that URL fragment. Off by
      // default: starting a server should not take over the browser.
      open: false,
      // The build-diagnostic overlay belongs to the development server and
      // nothing else: `avenx serve` injects it, `avenx build` never emits a
      // trace of it. On by default, because a compile error the developer
      // cannot see is the problem it exists to solve.
      errorOverlay: true,
      headers: {},
    },
    style: {
      preprocessor: 'none',
    },
    debug: {
      debugReactivity: false,
    },
    voidTags: [],
    templateGlobals: [],
    validationRules: [],
    publicComponents: [],
    warnings: {},
    preprocessors: {},
    trace: {
      redact: [],
      maxNodes: 0,
    },
    rewind: {
      onConflict: 'safe',
      maxSnapshotItems: 10000,
    },
    // Off by default, and that is the whole backward-compatibility story: a
    // project that says nothing about CSP gets byte-identical output to the
    // build before this option existed. Turning it on is a statement about the
    // deployment -- "this application is served under a policy without
    // 'unsafe-eval'" -- and the build then holds itself to it in both modes
    // rather than only in production.
    csp: {
      strict: false,
    },
  };

  const rootDir = baseDir || findProjectRoot(process.cwd());
  const configPath = path.join(rootDir, 'avenx.config.json');

  if (!fs.existsSync(configPath)) {
    setDebugReactivity(defaults.debug.debugReactivity);
    return defaults;
  }

  try {
    const userConfigRaw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const userConfig = interpolateEnv(userConfigRaw);

    // templateGlobals holds identifier names, not values, and JavaScript
    // identifiers may start with `$` — which env interpolation would read as a
    // placeholder and blank out, making a name like `$i18n` impossible to
    // declare. Nothing in this option could ever want to be an environment
    // reference, so it is taken verbatim from the file.
    if (userConfigRaw && Array.isArray(userConfigRaw.templateGlobals)) {
      userConfig.templateGlobals = userConfigRaw.templateGlobals;
    }

    if (userConfig && typeof userConfig === 'object' && !Array.isArray(userConfig)) {
      if (
        userConfig.server &&
        typeof userConfig.server.port === 'string' &&
        /^\d+$/.test(userConfig.server.port) &&
        typeof userConfigRaw.server?.port === 'string' &&
        userConfigRaw.server.port.includes('$')
      ) {
        userConfig.server.port = Number(userConfig.server.port);
      }
      const allowedTopLevel = CONFIG_SCHEMA.topLevel;
      for (const key of Object.keys(userConfig)) {
        if (!allowedTopLevel.includes(key)) {
          const closest = getClosestKey(key, allowedTopLevel);
          const suggestion = closest ? `. Did you mean "${closest}"?` : '.';
          logger.warn(`Unknown configuration option "${key}" in avenx.config.json${suggestion} Supported top-level options are: ${allowedTopLevel.join(', ')}.`);
        } else {
          if (key === 'server' && userConfig.server && typeof userConfig.server === 'object' && !Array.isArray(userConfig.server)) {
            const allowedServerKeys = CONFIG_SCHEMA.server;
            for (const subKey of Object.keys(userConfig.server)) {
              if (!allowedServerKeys.includes(subKey)) {
                const closest = getClosestKey(subKey, allowedServerKeys);
                const suggestion = closest ? `. Did you mean "server.${closest}"?` : '.';
                logger.warn(`Unknown configuration option "server.${subKey}" in avenx.config.json${suggestion} Supported options for "server" are: ${allowedServerKeys.join(', ')}.`);
              }
            }
          }
          if (key === 'style' && userConfig.style && typeof userConfig.style === 'object' && !Array.isArray(userConfig.style)) {
            const allowedStyleKeys = CONFIG_SCHEMA.style;
            for (const subKey of Object.keys(userConfig.style)) {
              if (!allowedStyleKeys.includes(subKey)) {
                const closest = getClosestKey(subKey, allowedStyleKeys);
                const suggestion = closest ? `. Did you mean "style.${closest}"?` : '.';
                logger.warn(`Unknown configuration option "style.${subKey}" in avenx.config.json${suggestion} Supported options for "style" are: ${allowedStyleKeys.join(', ')}.`);
              }
            }
          }
          if (key === 'trace' && userConfig.trace && typeof userConfig.trace === 'object' && !Array.isArray(userConfig.trace)) {
            const allowedTraceKeys = CONFIG_SCHEMA.trace;
            for (const subKey of Object.keys(userConfig.trace)) {
              if (!allowedTraceKeys.includes(subKey)) {
                const closest = getClosestKey(subKey, allowedTraceKeys);
                const suggestion = closest ? `. Did you mean "trace.${closest}"?` : '.';
                logger.warn(`Unknown configuration option "trace.${subKey}" in avenx.config.json${suggestion} Supported options for "trace" are: ${allowedTraceKeys.join(', ')}.`);
              }
            }
            if (userConfig.trace.redact !== undefined && !Array.isArray(userConfig.trace.redact)) {
              logger.warn('Configuration option "trace.redact" must be an array of property-path patterns. Ignoring it.');
              delete userConfig.trace.redact;
            }
          }
          if (key === 'rewind' && userConfig.rewind && typeof userConfig.rewind === 'object' && !Array.isArray(userConfig.rewind)) {
            const allowedRewindKeys = CONFIG_SCHEMA.rewind;
            for (const subKey of Object.keys(userConfig.rewind)) {
              if (!allowedRewindKeys.includes(subKey)) {
                const closest = getClosestKey(subKey, allowedRewindKeys);
                const suggestion = closest ? `. Did you mean "rewind.${closest}"?` : '.';
                logger.warn(`Unknown configuration option "rewind.${subKey}" in avenx.config.json${suggestion} Supported options for "rewind" are: ${allowedRewindKeys.join(', ')}.`);
              }
            }
          }
          if (key === 'csp' && userConfig.csp && typeof userConfig.csp === 'object' && !Array.isArray(userConfig.csp)) {
            const allowedCspKeys = CONFIG_SCHEMA.csp;
            for (const subKey of Object.keys(userConfig.csp)) {
              if (!allowedCspKeys.includes(subKey)) {
                const closest = getClosestKey(subKey, allowedCspKeys);
                const suggestion = closest ? `. Did you mean "csp.${closest}"?` : '.';
                logger.warn(`Unknown configuration option "csp.${subKey}" in avenx.config.json${suggestion} Supported options for "csp" are: ${allowedCspKeys.join(', ')}.`);
              }
            }
          }
          if (key === 'debug' && userConfig.debug && typeof userConfig.debug === 'object' && !Array.isArray(userConfig.debug)) {
            const allowedDebugKeys = CONFIG_SCHEMA.debug;
            for (const subKey of Object.keys(userConfig.debug)) {
              if (!allowedDebugKeys.includes(subKey)) {
                const closest = getClosestKey(subKey, allowedDebugKeys);
                const suggestion = closest ? `. Did you mean "debug.${closest}"?` : '.';
                logger.warn(`Unknown configuration option "debug.${subKey}" in avenx.config.json${suggestion} Supported options for "debug" are: ${allowedDebugKeys.join(', ')}.`);
              }
            }
          }
          if (key === 'logging' && userConfig.logging && typeof userConfig.logging === 'object' && !Array.isArray(userConfig.logging)) {
            const allowedLoggingKeys = CONFIG_SCHEMA.logging;
            for (const subKey of Object.keys(userConfig.logging)) {
              if (!allowedLoggingKeys.includes(subKey)) {
                const closest = getClosestKey(subKey, allowedLoggingKeys);
                const suggestion = closest ? `. Did you mean "logging.${closest}"?` : '.';
                logger.warn(`Unknown configuration option "logging.${subKey}" in avenx.config.json${suggestion} Supported options for "logging" are: ${allowedLoggingKeys.join(', ')}.`);
              }
            }
          }
          if (key === 'hooks' && userConfig.hooks && typeof userConfig.hooks === 'object' && !Array.isArray(userConfig.hooks)) {
            const allowedHooksKeys = CONFIG_SCHEMA.hooks;
            for (const subKey of Object.keys(userConfig.hooks)) {
              if (!allowedHooksKeys.includes(subKey)) {
                const closest = getClosestKey(subKey, allowedHooksKeys);
                const suggestion = closest ? `. Did you mean "hooks.${closest}"?` : '.';
                logger.warn(`Unknown configuration option "hooks.${subKey}" in avenx.config.json${suggestion} Supported options for "hooks" are: ${allowedHooksKeys.join(', ')}.`);
              }
            }
          }
          if (key === 'scaffold' && userConfig.scaffold && typeof userConfig.scaffold === 'object' && !Array.isArray(userConfig.scaffold)) {
            const allowedScaffoldKeys = CONFIG_SCHEMA.scaffold;
            for (const subKey of Object.keys(userConfig.scaffold)) {
              if (!allowedScaffoldKeys.includes(subKey)) {
                const closest = getClosestKey(subKey, allowedScaffoldKeys);
                const suggestion = closest ? `. Did you mean "scaffold.${closest}"?` : '.';
                logger.warn(`Unknown configuration option "scaffold.${subKey}" in avenx.config.json${suggestion} Supported options for "scaffold" are: ${allowedScaffoldKeys.join(', ')}.`);
              }
            }
          }
          if (key === 'budgets' && userConfig.budgets && typeof userConfig.budgets === 'object' && !Array.isArray(userConfig.budgets)) {
            const allowedBudgetKeys = CONFIG_SCHEMA.budgets;
            for (const subKey of Object.keys(userConfig.budgets)) {
              if (!allowedBudgetKeys.includes(subKey)) {
                const closest = getClosestKey(subKey, allowedBudgetKeys);
                const suggestion = closest ? `. Did you mean "budgets.${closest}"?` : '.';
                logger.warn(`Unknown configuration option "budgets.${subKey}" in avenx.config.json${suggestion} Supported options for "budgets" are: ${allowedBudgetKeys.join(', ')}.`);
              }
            }
          }
        }
      }
    }

    if (userConfig.warnings !== undefined) {
      if (typeof userConfig.warnings !== 'object' || userConfig.warnings === null || Array.isArray(userConfig.warnings)) {
        throw new Error('warnings must be an object');
      }
    }

    if (userConfig.budgets !== undefined) {
      validateBudgets(userConfig.budgets);
    }

    if (userConfig.alias !== undefined) {
      if (typeof userConfig.alias !== 'object' || userConfig.alias === null || Array.isArray(userConfig.alias)) {
        throw new Error('alias must be an object');
      }
    }

    if (userConfig.hooks !== undefined) {
      if (typeof userConfig.hooks !== 'object' || userConfig.hooks === null || Array.isArray(userConfig.hooks)) {
        throw new Error('hooks must be an object');
      }
      if (userConfig.hooks.prebuild !== undefined && typeof userConfig.hooks.prebuild !== 'string') {
        throw new Error('hooks.prebuild must be a string');
      }
      if (userConfig.hooks.postbuild !== undefined && typeof userConfig.hooks.postbuild !== 'string') {
        throw new Error('hooks.postbuild must be a string');
      }
    }

    if (userConfig.scaffold !== undefined) {
      if (typeof userConfig.scaffold !== 'object' || userConfig.scaffold === null || Array.isArray(userConfig.scaffold)) {
        throw new Error('scaffold must be an object');
      }
      for (const key of ['test', 'style']) {
        if (userConfig.scaffold[key] !== undefined && typeof userConfig.scaffold[key] !== 'boolean') {
          throw new Error(`scaffold.${key} must be a boolean`);
        }
      }
      if (userConfig.scaffold.template !== undefined && userConfig.scaffold.template !== null && typeof userConfig.scaffold.template !== 'string') {
        throw new Error('scaffold.template must be a string or null');
      }
      const componentsDir = userConfig.scaffold.componentsDir;
      if (componentsDir !== undefined && componentsDir !== null) {
        if (typeof componentsDir !== 'string' || componentsDir.trim() === '') {
          throw new Error('scaffold.componentsDir must be a non-empty string or null');
        }
        if (path.isAbsolute(componentsDir)) {
          throw new Error('scaffold.componentsDir must be a relative path');
        }
      }
    }

    if (userConfig.preprocessors !== undefined) {
      if (
        (typeof userConfig.preprocessors !== 'object' || userConfig.preprocessors === null || Array.isArray(userConfig.preprocessors)) &&
        typeof userConfig.preprocessors !== 'function'
      ) {
        throw new Error('preprocessors must be an object or function');
      }
    }

    let preprocessors = defaults.preprocessors;
    if (typeof userConfig.preprocessors === 'function') {
      preprocessors = userConfig.preprocessors;
    } else if (userConfig.preprocessors) {
      preprocessors = { ...defaults.preprocessors, ...userConfig.preprocessors };
    }

    const config = {
      ...defaults,
      ...userConfig,
      server: {
        ...defaults.server,
        ...(userConfig.server || {}),
      },
      style: {
        ...defaults.style,
        ...(userConfig.style || {}),
      },
      debug: {
        ...defaults.debug,
        ...(userConfig.debug || {}),
      },
      warnings: {
        ...defaults.warnings,
        ...(userConfig.warnings || {}),
      },
      hooks: {
        ...defaults.hooks,
        ...(userConfig.hooks || {}),
      },
      scaffold: {
        ...defaults.scaffold,
        ...(userConfig.scaffold || {}),
      },
      rewind: {
        ...defaults.rewind,
        ...(userConfig.rewind || {}),
      },
      csp: {
        ...defaults.csp,
        ...(userConfig.csp || {}),
      },
      preprocessors,
    };

    if (typeof config.debug.debugReactivity !== 'boolean') {
      throw new Error('debug.debugReactivity must be a boolean');
    }

    setDebugReactivity(config.debug.debugReactivity);

    if (typeof config.srcDir !== 'string' || config.srcDir.trim() === '') {
      throw new Error('srcDir must be a non-empty string');
    }
    if (path.isAbsolute(config.srcDir)) {
      throw new Error('srcDir must be a relative path');
    }

    if (typeof config.distDir !== 'string' || config.distDir.trim() === '') {
      throw new Error('distDir must be a non-empty string');
    }
    if (path.isAbsolute(config.distDir)) {
      throw new Error('distDir must be a relative path');
    }

    if (typeof config.incremental !== 'boolean') {
      throw new Error('incremental must be a boolean');
    }

    if (typeof config.templatesDir !== 'string' || config.templatesDir.trim() === '') {
      throw new Error('templatesDir must be a non-empty string');
    }
    if (path.isAbsolute(config.templatesDir)) {
      throw new Error('templatesDir must be a relative path');
    }

    if (!Array.isArray(config.voidTags) || config.voidTags.some((tag) => typeof tag !== 'string' || tag.trim() === '')) {
      throw new Error('voidTags must be an array of non-empty strings');
    }

    // Identifiers a plugin publishes into every component's template scope —
    // `app.mixin()` members, most often. Template validation has no way to see
    // those: they are contributed at runtime, by code the compiler never reads.
    // Declaring them here is how a project says "this name is provided", so a
    // template using it is checked rather than either warned about wrongly or
    // exempted by switching the whole check off.
    if (
      !Array.isArray(config.templateGlobals) ||
      config.templateGlobals.some((name) => typeof name !== 'string' || name.trim() === '')
    ) {
      throw new Error('templateGlobals must be an array of non-empty identifier names');
    }

    // Rules registered with `app.validationRule()` where the compiler does not
    // look, in an installed plugin for example.
    if (
      !Array.isArray(config.validationRules) ||
      config.validationRules.some((name) => typeof name !== 'string' || name.trim() === '')
    ) {
      throw new Error('validationRules must be an array of non-empty rule names');
    }

    // Components registered for code outside the project, which the unused
    // component check (AVX_W108) would otherwise report.
    if (
      !Array.isArray(config.publicComponents) ||
      config.publicComponents.some((name) => typeof name !== 'string' || name.trim() === '')
    ) {
      throw new Error('publicComponents must be an array of non-empty component names');
    }

    if (config.i18n !== undefined) {
      const { defaultLocale, locales } = config.i18n || {};
      for (const key of Object.keys(config.i18n || {})) {
        if (!CONFIG_SCHEMA.i18n.includes(key)) {
          logger.warn(`Unknown configuration option "i18n.${key}" in avenx.config.json. Supported options for "i18n" are: ${CONFIG_SCHEMA.i18n.join(', ')}.`);
        }
      }
      if (!locales || typeof locales !== 'object' || Array.isArray(locales) ||
          Object.entries(locales).some(([locale, file]) => !locale.trim() || typeof file !== 'string' || !file.trim())) {
        throw new Error('i18n.locales must map locale names to JSON file paths');
      }
      if (typeof defaultLocale !== 'string' || !Object.hasOwn(locales, defaultLocale)) {
        throw new Error('i18n.defaultLocale must name a locale in i18n.locales');
      }
    }

    const allowedSeverities = CONFIG_ENUMS.severity;
    for (const [code, severity] of Object.entries(config.warnings)) {
      if (typeof severity !== 'string') {
        throw new Error(`warnings.${code} must be a string severity ("off", "ignore", "warn", "warning", "error")`);
      }
      const normSeverity = severity.trim().toLowerCase();
      if (!allowedSeverities.includes(normSeverity)) {
        throw new Error(`Invalid severity "${severity}" for warning "${code}". Allowed values: "off", "ignore", "warn", "warning", "error"`);
      }
      if (!KNOWN_WARNING_CODES.includes(code) && !WARNING_GROUP_KEYS.includes(code)) {
        reportUnknownWarningCode(code);
      }
    }

    const allowedConflictPolicies = CONFIG_ENUMS.onConflict;
    if (!allowedConflictPolicies.includes(config.rewind.onConflict)) {
      throw new Error(
        `Invalid rewind.onConflict "${config.rewind.onConflict}". Allowed values: ${allowedConflictPolicies.map((p) => `"${p}"`).join(', ')}`,
      );
    }
    if (
      typeof config.rewind.maxSnapshotItems !== 'number' ||
      !Number.isInteger(config.rewind.maxSnapshotItems) ||
      config.rewind.maxSnapshotItems <= 0
    ) {
      throw new Error('rewind.maxSnapshotItems must be a positive integer');
    }

    if (userConfig.csp !== undefined) {
      if (typeof userConfig.csp !== 'object' || userConfig.csp === null || Array.isArray(userConfig.csp)) {
        throw new Error('csp must be an object');
      }
    }
    if (typeof config.csp.strict !== 'boolean') {
      throw new Error('csp.strict must be a boolean');
    }

    if (typeof config.server.port !== 'number' || config.server.port < 0 || config.server.port > 65535) {
      throw new Error('server.port must be a valid port number (0-65535)');
    }

    if (typeof config.server.host !== 'string' || config.server.host.trim() === '') {
      throw new Error('server.host must be a non-empty string');
    }

    if (typeof config.server.https !== 'boolean') {
      throw new Error('server.https must be a boolean');
    }
    for (const name of ['cert', 'key']) {
      const value = config.server[name];
      if (value !== undefined && (typeof value !== 'string' || value.trim() === '')) {
        throw new Error(`server.${name} must be a non-empty file path`);
      }
    }

    if (typeof config.server.liveReload !== 'boolean') {
      throw new Error('server.liveReload must be a boolean');
    }

    if (typeof config.server.errorOverlay !== 'boolean') {
      throw new Error('server.errorOverlay must be a boolean');
    }

    if (
      typeof config.server.headers !== 'object' ||
      config.server.headers === null ||
      Array.isArray(config.server.headers)
    ) {
      throw new Error('server.headers must be an object');
    }
    if (
      typeof config.server.open !== 'boolean' &&
      !(typeof config.server.open === 'string' && config.server.open.trim() !== '')
    ) {
      throw new Error('server.open must be a boolean or a non-empty path string');
    }
    if (
      config.expressionCacheCapacity !== undefined &&
      (typeof config.expressionCacheCapacity !== 'number' ||
        config.expressionCacheCapacity <= 0 ||
        !Number.isInteger(config.expressionCacheCapacity))
    ) {
      throw new Error('expressionCacheCapacity must be a positive integer');
    }

    // The compiled-expression cache is a build-time cache: it holds the parsed
    // form of every expression the build compiled, so its capacity is set from
    // the config the build runs with.
    if (config.expressionCacheCapacity !== undefined) {
      setExpressionCacheCapacity(config.expressionCacheCapacity);
    }

    return config;
  } catch (err) {
    logger.error(`Invalid avenx.config.json: ${err.message}`);
    if (process.env.NODE_ENV === 'test') {
      throw err;
    }
    process.exit(1);
  }
}

loadConfig.findProjectRoot = findProjectRoot;
loadConfig.interpolateEnv = interpolateEnv;

export default loadConfig;

/**
 * Resolves a path alias (e.g., "@/components/Header") to its absolute or root-relative path.
 * @param {string} importPath - The import string to resolve.
 * @param {object} [config] - The parsed Avenx config object.
 * @param {string} [rootDir] - The root project directory.
 * @returns {string} The resolved file path or original string if no alias matched.
 */
export function resolvePathAlias(importPath, config = {}, rootDir = process.cwd()) {
  if (!importPath || typeof importPath !== 'string') return importPath;
  const safeConfig = config || {};
  const aliases = safeConfig.alias || {};

  for (const [alias, target] of Object.entries(aliases)) {
    if (importPath === alias || importPath.startsWith(alias + '/')) {
      const relativePart = importPath.slice(alias.length);
      const targetPath = path.isAbsolute(target) ? target : path.join(rootDir, target);
      return path.normalize(path.join(targetPath, relativePart));
    }
  }

  return importPath;
}
