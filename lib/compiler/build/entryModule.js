import fs from 'fs';
import path from 'path';
import { resolvePathAlias } from '../../config.js';
import { logger } from '../../core/runtime/AvenxLogger.js';
import { fileURLToPath } from 'node:url';
import { AvenxErrorCodes, AvenxErrorMessages } from '../../core/runtime/AvenxError.js';
import { DIAGNOSTIC_CATALOGUE } from '../../core/diagnostics/catalogue.js';
import { NAMESPACE_GLOBAL, PUBLIC_GLOBALS, ROUTER_GLOBALS, NAMESPACE_MEMBERS } from '../../core/globals.js';
import { BuildError } from '../errors/index.js';
import { findGuards } from '../atlas/routes.js';
import { replaceEnvVariables } from '../../env.js';
import { routingReason } from '../routerCapability.js';
import {
  PAGE_CHUNK_RUNTIME_NAMES,
  devtoolsModule,
  interpreterModule,
  stringRendererModule,
  builtinComponentModule,
  entryModule,
  globalsModule,
  rewindConfigModule,
  stringGuardOwners,
} from '../modules.js';
import {
  bundle,
  ResolveError,
  BindingError,
  DynamicImportError,
  ImportMetaError,
  EmitError,
  ModuleParseError,
} from '../../bundler/index.js';

const BUILTIN_COMPONENT_MODULES = [['VirtualList', 'avenx-core/runtime/virtual-list']];

/**
 * Checks whether a registered class component requires string rendering.
 * @param {string} mainFile
 * @param {string} source
 * @param {object} config
 * @param {string} rootDir
 * @returns {boolean}
 */
function registeredClassNeedsStringRenderer(mainFile, source, config, rootDir) {
  const resolveFile = (fromFile, specifier) => {
    const target = specifier.startsWith('.')
      ? path.resolve(path.dirname(fromFile), specifier)
      : resolvePathAlias(specifier, config, rootDir);
    if (target === specifier) return null;
    const candidates = [
      target,
      ...['.js', '.mjs', '.cjs'].map((ext) => `${target}${ext}`),
      ...['index.js', 'index.mjs', 'index.cjs'].map((name) => path.join(target, name)),
    ];
    return candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile()) || null;
  };
  const moduleCache = new Map();
  const inspect = (file) => {
    if (moduleCache.has(file)) return moduleCache.get(file);
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const imports = [];
    for (const match of text.matchAll(/(?:import|export)\s+([\s\S]*?)\s+from\s*['"]([^'"]+)['"]/g)) {
      const [, clause, specifier] = match;
      const importedFile = resolveFile(file, specifier);
      const named = clause.match(/\{([^}]+)\}/)?.[1];
      for (const item of (named || '').split(',')) {
        if (!item.trim()) continue;
        const [name, local] = item.trim().split(/\s+as\s+/);
        imports.push({ local: local || name, file: importedFile, name });
      }
      const defaultName = clause.match(/^\s*([\w$]+)/)?.[1];
      if (defaultName && defaultName !== 'type')
        imports.push({ local: defaultName, file: importedFile, name: 'default' });
    }
    const result = { text, imports };
    moduleCache.set(file, result);
    return result;
  };
  const derivesFromComponent = (file, binding, seen = new Set()) => {
    const key = `${file}:${binding}`;
    if (seen.has(key)) return false;
    seen.add(key);
    const module = inspect(file);
    if (binding === 'default') {
      const defaultClass = module.text.match(/\bexport\s+default\s+class(?:\s+\w+)?\s+extends\s+([\w$]+)/);
      if (defaultClass) return derivesFromComponent(file, defaultClass[1], seen);
    }
    const imported = module.imports.find((item) => item.local === binding);
    if (imported)
      return (
        imported.name === 'AvenxComponent' ||
        (imported.file && derivesFromComponent(imported.file, imported.name, seen))
      );
    const escaped = binding.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const classMatch = module.text.match(new RegExp(`\\bclass\\s+${escaped}\\s+extends\\s+([\\w$]+)`));
    if (classMatch) return derivesFromComponent(file, classMatch[1], seen);
    return (
      new RegExp(`\\bclass\\s+${escaped}\\b`).test(module.text) && /\bextends\s+AvenxComponent\b/.test(module.text)
    );
  };
  const entry = inspect(mainFile);
  const registered = [...source.matchAll(/\bapp\s*\.\s*register\s*\(\s*[^,]+,\s*([\w$]+)/g)].map((match) => match[1]);
  return registered.some((binding) => {
    const imported = entry.imports.find((item) => item.local === binding);
    return imported ? derivesFromComponent(imported.file, imported.name) : derivesFromComponent(mainFile, binding);
  });
}

/**
 * Returns non-default Rewind journal settings.
 * @param {object} config
 * @returns {object|null}
 */
export function rewindSettings(config) {
  const rewind = config && config.rewind;
  if (!rewind) return null;

  const settings = {};
  if (rewind.onConflict && rewind.onConflict !== 'safe') {
    settings.onConflict = rewind.onConflict;
  }
  if (typeof rewind.maxSnapshotItems === 'number' && rewind.maxSnapshotItems !== 10000) {
    settings.maxSnapshotItems = rewind.maxSnapshotItems;
  }
  return Object.keys(settings).length > 0 ? settings : null;
}

/**
 * Translates bundler failures into located build errors.
 * @param {string} rootDir
 * @param {Error} error
 * @returns {Error}
 */
export function describeBundleFailure(rootDir, error) {
  const relative = (file) =>
    file && path.isAbsolute(file) ? path.relative(rootDir, file).split(path.sep).join('/') : file || 'the bundle';

  if (error instanceof ResolveError) {
    return new BuildError(
      AvenxErrorCodes.COMPILER_UNRESOLVED_IMPORT,
      error.specifier,
      relative(error.importer),
      error.reason,
    );
  }
  if (error instanceof BindingError) {
    return new BuildError(
      AvenxErrorCodes.COMPILER_MISSING_EXPORT,
      relative(error.importer),
      error.message,
      relative(error.importer),
    );
  }
  if (error instanceof DynamicImportError) {
    return new BuildError(
      AvenxErrorCodes.COMPILER_UNRESOLVED_IMPORT,
      'a computed dynamic import',
      relative(error.importer),
      error.message,
    );
  }
  if (error instanceof ImportMetaError) {
    const location = error.line ? `${relative(error.file)}:${error.line}` : relative(error.file);
    return new BuildError(AvenxErrorCodes.COMPILER_IMPORT_META, location, error.excerpt, error.message);
  }
  if (error instanceof ModuleParseError) {
    return new BuildError(AvenxErrorCodes.COMPILER_MODULE_UNREADABLE, relative(error.file), error.message);
  }
  if (error instanceof EmitError) {
    if (error.kind === 'live-binding-collision') {
      return new BuildError(
        AvenxErrorCodes.COMPILER_DUPLICATE_BUNDLE_BINDING,
        error.binding,
        relative(error.firstFile),
        relative(error.file),
      );
    }

    const bridgeCycle = (error.cycles || []).find(
      (cycle) => cycle.length > 1 && cycle.every((id) => id.endsWith('.bridge.js')),
    );
    if (bridgeCycle) {
      const names = bridgeCycle.map((id) => path.basename(id, '.bridge.js'));
      return new BuildError(AvenxErrorCodes.COMPILER_BRIDGE_CIRCULAR_IMPORT, names.join(' -> '));
    }

    return new BuildError(AvenxErrorCodes.COMPILER_BUNDLE_CYCLE, error.message, relative(error.file));
  }
  return error;
}

/**
 * Builds a virtual error module for production browsers. Node keeps the
 * complete tables for check, build and explain.
 * @param {string} file - Absolute path of the runtime error module.
 * @returns {string} Source with only browser-reachable diagnostic tables.
 */
function browserDiagnostics(file) {
  const codes = {};
  const messages = {};
  for (const [name, code] of Object.entries(AvenxErrorCodes)) {
    const entry = DIAGNOSTIC_CATALOGUE[code];
    if (!entry.runtime && ['compiler', 'accessibility', 'styling'].includes(entry.category)) {
      continue;
    }
    codes[name] = code;
    messages[code] = AvenxErrorMessages[code];
  }
  return fs.readFileSync(file, 'utf8').replace(
    /export const (AvenxErrorCodes|AvenxErrorMessages) = \{[\s\S]*?\n\};/g,
    (_, name) => `export const ${name} = ${JSON.stringify(name === 'AvenxErrorCodes' ? codes : messages)};`,
  );
}

/**
 * Bundles the entry graph and translates linking failures.
 * @param {object} context
 * @param {object} context.config
 * @param {boolean} context.production
 * @param {string} context.rootDir
 * @param {object} options
 * @param {string} options.entryId
 * @param {Map<string, string>} options.virtualModules
 * @param {boolean} options.sourceMap
 * @param {string} options.file
 * @param {string[]} [options.externalDynamicImports]
 * @returns {object}
 */
export function runBundler(
  { config, production, rootDir },
  { entryId, virtualModules, sourceMap, file, externalDynamicImports = [] },
) {
  const treeShake = !(config && (config.treeShake === false || config.treeShakeComponents === false));
  const shouldMinify = config && typeof config.minify === 'boolean' ? config.minify : production;

  const sourcesContent = config ? config.sourcesContent : undefined;

  if (production) {
    const file = fileURLToPath(new URL('../../core/runtime/AvenxError.js', import.meta.url));
    virtualModules = new Map(virtualModules);
    virtualModules.set(file, browserDiagnostics(file));
  }

  try {
    return bundle({
      entries: [entryId],
      virtualModules,
      rootDir: rootDir,
      config: config,
      treeShake,
      minify: shouldMinify,
      sourceMap,
      sourcesContent,
      file,
      externalDynamicImports,
    });
  } catch (error) {
    throw describeBundleFailure(rootDir, error);
  }
}

/**
 * Assembles virtual entry modules in their existing prelude order.
 * @param {object} options
 * @param {string} options.srcDir
 * @param {boolean} options.production
 * @param {object} options.config
 * @param {string} options.rootDir
 * @param {boolean} options.codeSplitting
 * @param {string|null} options.routerCapabilityReason
 * @param {boolean} options.cspStrict
 * @param {object[]} options.renderFallbacks
 * @param {Set<string>} options.referencedComponents
 * @param {function((string|null)): void} options.onRouterCapabilityReason
 * @param {Map<string, string>} virtualModules
 * @param {object[]} registrations
 * @returns {string}
 */
export function buildEntryModule(
  {
    srcDir,
    production,
    config,
    rootDir,
    codeSplitting,
    routerCapabilityReason,
    cspStrict,
    renderFallbacks,
    referencedComponents,
    onRouterCapabilityReason,
  },
  virtualModules,
  registrations,
) {
  const prelude = [];
  const mainFile = path.join(srcDir, 'main.app.js');
  const mainSource = fs.existsSync(mainFile) ? fs.readFileSync(mainFile, 'utf-8') : '';
  try {
    routerCapabilityReason = !production
      ? 'development builds keep routing available'
      : routingReason({ mainFile, virtualModules, registrations, config: config, rootDir: rootDir });
    onRouterCapabilityReason(routerCapabilityReason);
  } catch (error) {
    throw describeBundleFailure(rootDir, error);
  }

  const namespaceOnly = codeSplitting ? [...NAMESPACE_MEMBERS, ...PAGE_CHUNK_RUNTIME_NAMES] : NAMESPACE_MEMBERS;
  const globalsId = path.join(srcDir, '__avenx_globals__.js');
  const publicGlobals = routerCapabilityReason ? [...PUBLIC_GLOBALS, ...ROUTER_GLOBALS] : PUBLIC_GLOBALS;
  virtualModules.set(globalsId, globalsModule(publicGlobals, NAMESPACE_GLOBAL, namespaceOnly));
  prelude.push(globalsId);

  if (routerCapabilityReason) {
    const routerId = path.join(srcDir, '__avenx_router__.js');
    virtualModules.set(routerId, "import 'avenx-core/runtime/router';\n");
    prelude.push(routerId);
  }

  if (!production) {
    const devtoolsId = path.join(srcDir, '__avenx_devtools__.js');
    virtualModules.set(devtoolsId, devtoolsModule(NAMESPACE_GLOBAL));
    prelude.push(devtoolsId);

    if (!cspStrict) {
      const interpreterId = path.join(srcDir, '__avenx_interpreter__.js');
      virtualModules.set(interpreterId, interpreterModule(NAMESPACE_GLOBAL));
      prelude.push(interpreterId);
    }
  }

  const hasRegisteredClassComponent = registeredClassNeedsStringRenderer(mainFile, mainSource, config, rootDir);
  if (renderFallbacks.length > 0 || hasRegisteredClassComponent) {
    const stringRendererId = path.join(srcDir, '__avenx_string_renderer__.js');
    virtualModules.set(stringRendererId, stringRendererModule());
    prelude.push(stringRendererId);
  }

  for (const [tag, specifier] of BUILTIN_COMPONENT_MODULES) {
    if (!referencedComponents.has(tag)) continue;
    const builtinId = path.join(srcDir, `__avenx_builtin_${tag}__.js`);
    virtualModules.set(builtinId, builtinComponentModule(specifier, tag));
    prelude.push(builtinId);
  }

  const settings = rewindSettings(config);
  if (settings) {
    const rewindId = path.join(srcDir, '__avenx_rewind__.js');
    virtualModules.set(rewindId, rewindConfigModule(settings));
    prelude.push(rewindId);
  }

  const source = fs.existsSync(mainFile)
    ? replaceEnvVariables(mainSource, path.relative(rootDir, mainFile), config)
    : '';

  const stringGuards = [];
  if (source) {
    const declared = findGuards(srcDir);
    for (const name of stringGuardOwners(source).keys()) {
      const found = declared.find((guard) => guard.name === name);
      if (found) {
        stringGuards.push({ name, file: found.filePath });
      } else {
        logger.warn(
          `Route guard "${name}" has no guard file in src/guards/ or src/global/ -- navigation to a route naming it will be denied.`,
        );
      }
    }
  }

  const entryId = fs.existsSync(mainFile) ? mainFile : path.join(srcDir, '__avenx_entry__.js');
  virtualModules.set(entryId, entryModule({ source, registrations, prelude, guards: stringGuards }));
  return entryId;
}
