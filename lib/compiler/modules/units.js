/**
 * @file units.js
 * @description Module emitters for compiled components, pages, bridges, built-ins, and route guards.
 * @module lib/compiler/modules/units
 */

import { RUNTIME_IMPORT_NAMES, runtimeImportStatement } from '../codegen/expression.js';
import { findClosingBrace, splitTopLevelEntries } from './scan.js';

/**
 * The runtime names a lazily loaded page chunk resolves at load time.
 *
 * A chunk is emitted outside the bundle and imports nothing, so these have to
 * be reachable on the namespace object when the chunk runs. The compiler
 * publishes exactly this list there for a split build; see `pageChunkModule`.
 * @type {string[]}
 */
export const PAGE_CHUNK_RUNTIME_NAMES = ['AvenxPage', ...RUNTIME_IMPORT_NAMES];

/**
 * Builds the ES module for a compiled component or page.
 * @param {object} options - Module options.
 * @param {string} options.className - The generated class name.
 * @param {string} options.body - The class declaration `ComponentParser` produced.
 * @param {boolean} options.isPage - Whether the unit is a page.
 * @param {string[]} options.imports - The developer's own import statements.
 * @param {Array<{local: string, binding: string}>} options.bridgeBindings - Bridges
 *   the unit imported, so the class body's binding names resolve.
 * @returns {string} The module source.
 */
export function componentModule({ className, body, isPage, imports, bridgeBindings }) {
  const base = isPage ? 'AvenxPage' : 'AvenxComponent';

  // The class body refers to bridges by their stable binding name so that the
  // generated code is the same whatever the developer called the import. One
  // alias per bridge reconciles the two without touching either.
  const aliases = bridgeBindings
    .filter((entry) => entry.local !== entry.binding)
    .map((entry) => `const ${entry.binding} = ${entry.local};`);

  // The base class plus the expression primitives the compiled closures call.
  // Imported unconditionally rather than only when the class body has a table:
  // an unused named import is removed by the bundler's tree shaker, and making
  // the import conditional would mean the emitter has to know what the
  // generator did.
  return [
    runtimeImportStatement(base),
    ...imports,
    ...aliases,
    body,
    `export default ${className};`,
    `export { ${className} };`,
    '',
  ].join('\n');
}

/**
 * Builds the standalone ES module chunk for a lazy-loaded page component.
 *
 * ## How a chunk reaches the runtime
 *
 * A chunk is not part of the bundle graph: it is fetched by `import()` after
 * the bundle has run, and it carries no import of its own. The base class and
 * the expression helpers the compiled closures call are therefore looked up at
 * load time, name by name, on the namespace object the bundle published. A
 * split build publishes `PAGE_CHUNK_RUNTIME_NAMES` there for exactly this
 * reason, without widening the bare globals.
 *
 * The dynamic import of `avenx-core/runtime` is a fallback for a chunk loaded
 * where no bundle ran first -- the Node-side system test imports a chunk
 * directly -- and it is consulted only for the names still missing. It used to
 * be gated on `AvenxPage` alone, which is a bare global in every build, so in a
 * browser the fallback never ran and every helper stayed `undefined`: the page
 * mounted, and each expression failed with AVX_R08 "axGet is not a function".
 * A browser cannot resolve the bare specifier anyway, so the names must be on
 * the namespace for the chunk to work there at all.
 * @param {object} options - Chunk module options.
 * @param {string} options.className - The component class name.
 * @param {string} options.body - The compiled class declaration.
 * @param {string[]} [options.imports] - Custom imports from component.
 * @param {Array<{local: string, binding: string}>} [options.bridgeBindings] - Bridge bindings.
 * @returns {string} The page chunk module source.
 */
export function pageChunkModule({ className, body, imports = [], bridgeBindings = [] }) {
  const aliases = bridgeBindings
    .filter((entry) => entry.local !== entry.binding)
    .map((entry) => `const ${entry.binding} = ${entry.local};`);

  const names = PAGE_CHUNK_RUNTIME_NAMES;
  const prelude = [
    "const _Avenx = typeof globalThis !== 'undefined' ? (globalThis.Avenx || globalThis) : {};",
    ...names.map((name) => `let ${name} = _Avenx.${name};`),
    '',
    `if ([${names.join(', ')}].some((value) => value === undefined)) {`,
    '  try {',
    "    const _rt = await import('avenx-core/runtime');",
    ...names.map((name) => `    ${name} = ${name} === undefined ? _rt.${name} : ${name};`),
    '  } catch {}',
    '}',
  ].join('\n');

  return [prelude, ...imports, ...aliases, body, `export default ${className};`, `export { ${className} };`, ''].join(
    '\n',
  );
}

/**
 * Builds the ES module for a bridge.
 *
 * A bridge file is already valid JavaScript, so almost nothing happens to it:
 * its default export is named so the runtime can be told what to call it, and
 * that is all. Its own imports — the runtime, other bridges — stay as they were
 * written and become real edges in the graph, which is what replaced the old
 * alias-and-concatenate scheme.
 * @param {object} options - Module options.
 * @param {string} options.name - The bridge's declared name.
 * @param {string} options.binding - The stable binding name for the bridge.
 * @param {string} options.source - The bridge source, after env substitution.
 * @returns {string} The module source.
 */
export function bridgeModule({ name, binding, source }) {
  const named = source.replace(/export\s+default\s+/, `const ${binding} = `);

  return [
    "import { defineBridgeName as __avx_defineBridgeName } from 'avenx-core/runtime';",
    named.trimEnd(),
    `__avx_defineBridgeName(${JSON.stringify(name)}, ${binding});`,
    `export default ${binding};`,
    '',
  ].join('\n');
}

/**
 * A module that registers a built-in component.
 *
 * Added to the entry graph only when a template in the build references the
 * tag. `<VirtualList>` drags the template renderer and the DOM patcher with it,
 * which is roughly 60 KB an application that never writes the tag has no reason
 * to carry.
 * @param {string} specifier - The published entry point that registers it.
 * @param {string} tag - The tag name, for the comment.
 * @returns {string} The module source.
 */
export function builtinComponentModule(specifier, tag) {
  return [
    `// Registers <${tag}>, because a template in this build references it.`,
    '//',
    '// A build with no such template imports nothing here, and the component',
    '// and everything it drives leave the graph.',
    `import '${specifier}';`,
    '',
  ].join('\n');
}

/**
 * Reads every `receiver.initRouter({...})` call in a source file and maps
 * each guard name given as a string to the receivers whose route table names
 * it, in order. A guard entry is a name string only when it is quoted --
 * `guards: ['AuthGuard']` — while a bare `AuthGuard` is the class the
 * developer imported, which the router already receives directly and needs
 * no registration.
 * @param {string} source - The file contents.
 * @returns {Map<string, string[]>} Guard name to owning receivers.
 */
export function stringGuardOwners(source) {
  const owners = new Map();
  const callRegex = /([\w$.]+)\s*\.\s*initRouter\s*\(\s*\{/g;
  let call;
  while ((call = callRegex.exec(source)) !== null) {
    const receiver = call[1];
    const open = source.indexOf('{', call.index);
    const close = findClosingBrace(source, open);
    if (close === -1) continue;
    const body = source.slice(open + 1, close);
    for (const entry of splitTopLevelEntries(body)) {
      const keyMatch = entry.match(/^\s*(?:(['"])([^'"]*)\1|([A-Za-z0-9_$]+))\s*:/);
      if (!keyMatch) continue;
      const valueText = entry.slice(keyMatch[0].length).trim();
      if (!valueText.startsWith('{')) continue;
      const guardsMatch = valueText.match(/\bguards\s*:\s*\[([^\]]*)\]/);
      if (!guardsMatch) continue;
      for (const item of guardsMatch[1].split(',')) {
        const quoted = item.trim().match(/^(['"])([A-Za-z_$][\w$]*)\1$/);
        if (!quoted) continue;
        const name = quoted[2];
        if (!owners.has(name)) owners.set(name, []);
        const list = owners.get(name);
        if (!list.includes(receiver)) list.push(receiver);
      }
    }
  }
  return owners;
}
