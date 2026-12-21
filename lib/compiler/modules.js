/**
 * @file modules.js
 * @description Wraps what the compiler generates into real ES modules.
 *
 * ## Where the boundary is
 *
 * The compiler owns Avenx semantics: templates, declarations, expressions,
 * scoped CSS, Atlas, the shape of a generated component class. The bundler owns
 * modules: resolution, the dependency graph, dead-code elimination, emission.
 *
 * This file is the seam. It takes the class declaration `ComponentParser`
 * produces — unchanged, still a bare `class X extends AvenxComponent` — and
 * gives it the module framing a graph can read: an import of the runtime, the
 * developer's own imports verbatim, and a default export.
 *
 * Keeping the parser's output shape untouched is deliberate. It is what
 * `avenx-core/testing`, the Vite plugin and six test files consume, and there
 * is no reason a change to how modules are *linked* should change how a
 * component is *compiled*.
 *
 * ## Why the developer's imports are copied verbatim
 *
 * This is the fix for the defect that motivated the whole migration. The old
 * pipeline ran every module through `rewriteRuntimeImports`, which turned the
 * runtime import into destructuring and **deleted every other import**. A
 * component importing an npm package compiled to a green build and a
 * `ReferenceError` in the browser, because the import simply ceased to exist.
 *
 * Here an import statement is passed through untouched. If it names something
 * that does not exist, the bundler says so and the build fails. There is no
 * code path that removes one.
 * @module lib/compiler/modules
 */

import { parseRouteTable } from './atlas/routes.js';
import { findClosingParen, pathSpecifier, collectImportStatements } from './modules/scan.js';
import {
  PAGE_CHUNK_RUNTIME_NAMES,
  componentModule,
  pageChunkModule,
  bridgeModule,
  builtinComponentModule,
  stringGuardOwners,
} from './modules/units.js';
import {
  globalsModule,
  rewindConfigModule,
  devtoolsModule,
  interpreterModule,
  stringRendererModule,
} from './modules/runtime.js';

export {
  PAGE_CHUNK_RUNTIME_NAMES,
  pathSpecifier,
  collectImportStatements,
  componentModule,
  pageChunkModule,
  bridgeModule,
  builtinComponentModule,
  stringGuardOwners,
  globalsModule,
  rewindConfigModule,
  devtoolsModule,
  interpreterModule,
  stringRendererModule,
};

/**
 * Discovers `new AvenxApp(...)` declarations and maps routed pages/layouts to owning apps.
 * @param {string} source - The entry source text.
 * @returns {{appDecls: string[], defaultApp: string, pageReceivers: Map<string, Set<string>>}} Routing attribution.
 */
function collectAppAndRouteReceivers(source) {
  // Every `new AvenxApp(...)` in the file, in order. The first is the
  // historical default: anything that cannot be attributed to a router
  // lands there, exactly as before.
  const appDecls = [...source.matchAll(/(?:const|let|var)?\s*([\w$.]+)\s*=\s*new\s+AvenxApp\(/g)].map((m) => m[1]);
  const defaultApp = appDecls[0] || 'app';

  // Which pages each router names, per receiving app. A page a router names
  // is registered on the app that owns that router — and on every such app
  // when more than one router names it. A page no router names keeps the old
  // behaviour (first app), so it stays in the bundle and still participates
  // in the existing unreachable-page reasoning instead of disappearing.
  // Only receivers actually constructed in this file count: a router on an
  // app built elsewhere cannot be injected here.
  const pageReceivers = new Map();
  for (const route of parseRouteTable(source)) {
    if (!route.receiver || !appDecls.includes(route.receiver)) continue;
    for (const name of [route.page, route.layout]) {
      if (!name) continue;
      if (!pageReceivers.has(name)) pageReceivers.set(name, new Set());
      pageReceivers.get(name).add(route.receiver);
    }
  }

  return { appDecls, defaultApp, pageReceivers };
}

/**
 * Resolves the receiving app variables for a registration, in declaration order.
 * @param {object} entry - A registration entry.
 * @param {{appDecls: string[], defaultApp: string, pageReceivers: Map<string, Set<string>>}} routing - App and route attribution.
 * @returns {string[]} Receiving app variables.
 */
function receiversFor(entry, { appDecls, defaultApp, pageReceivers }) {
  if (entry.kind !== 'page') return [defaultApp];
  const receivers = pageReceivers.get(entry.name);
  if (!receivers || receivers.size === 0) return [defaultApp];
  return appDecls.filter((name) => receivers.has(name));
}

/**
 * Builds static imports and registration call descriptors for discovered units.
 * @param {Array<{name: string, file: string, kind: string, lazy: (boolean|undefined), chunkPath: (string|undefined)}>} registrations - Discovered units.
 * @param {{appDecls: string[], defaultApp: string, pageReceivers: Map<string, Set<string>>}} routing - App and route attribution.
 * @param {string[]} imports - Accumulator for import statements.
 * @returns {Array<{receiver: string, text: string}>} Registration calls in order.
 */
function buildUnitRegistrations(registrations, routing, imports) {
  // One call per (registration, receiving app), in registration order.
  const calls = [];
  registrations.forEach((entry, index) => {
    if (entry.lazy) {
      const chunkSpecifier = entry.chunkPath || `./pages/${entry.name.toLowerCase()}.page.js`;
      for (const receiver of receiversFor(entry, routing)) {
        calls.push({
          receiver,
          text: `${receiver}.registerPage(${JSON.stringify(entry.name)}, () => import(${JSON.stringify(chunkSpecifier)}));`,
        });
      }
    } else {
      const local = `__avx_${entry.kind}_${index}`;
      imports.push(`import ${local} from ${pathSpecifier(entry.file)};`);
      const method = entry.kind === 'page' ? 'registerPage' : entry.kind === 'bridge' ? 'registerBridge' : 'register';
      for (const receiver of receiversFor(entry, routing)) {
        calls.push({ receiver, text: `${receiver}.${method}(${JSON.stringify(entry.name)}, ${local});` });
      }
    }
  });
  return calls;
}

/**
 * Builds imports and per-receiver registration calls for string-named route guards.
 * @param {string} source - The entry source text.
 * @param {Array<{name: string, file: string}>} guards - Resolved guard descriptors.
 * @returns {{guardImports: string[], guardCallsByReceiver: Map<string, string[]>}} Guard imports and calls.
 */
function buildStringGuardRegistrations(source, guards) {
  // Guards a route names by string, resolved to their files by the compiler.
  // Each guard is imported once and registered on every app whose route table
  // names it. A guard the route tables never name by string is skipped: the
  // class form needs no registration, and an unused guard stays out of the
  // bundle.
  const guardOwners = stringGuardOwners(source);
  const guardImports = [];
  const guardCallsByReceiver = new Map();
  guards.forEach((guard, index) => {
    const owners = guardOwners.get(guard.name);
    if (!owners) return;
    const local = `__avx_guard_${index}`;
    guardImports.push(`import ${local} from ${pathSpecifier(guard.file)};`);
    for (const receiver of owners) {
      if (!guardCallsByReceiver.has(receiver)) guardCallsByReceiver.set(receiver, []);
      guardCallsByReceiver.get(receiver).push(`${receiver}.registerGuard(${JSON.stringify(guard.name)}, ${local});`);
    }
  });
  return { guardImports, guardCallsByReceiver };
}

/**
 * Inserts registration calls into the entry body at `@avenx-inject` or after app constructors.
 * @param {string} body - The entry body text.
 * @param {Array<{receiver: string, text: string}>} calls - Registration calls.
 * @param {string[]} appDecls - Declared app variable names in order.
 * @returns {string} Updated entry body.
 */
function injectRegistrationCalls(body, calls, appDecls) {
  if (calls.length === 0) return body;

  // Group by receiver, keeping registration order inside each group.
  const grouped = new Map();
  for (const call of calls) {
    if (!grouped.has(call.receiver)) grouped.set(call.receiver, []);
    grouped.get(call.receiver).push(call.text);
  }

  if (body.includes('// @avenx-inject')) {
    // The token wins, as before: every receiver's block goes where the
    // developer put it. Each call names its own receiver, so the block
    // still registers each page on the right app.
    const block = [...grouped.values()].map((texts) => texts.join('\n')).join('\n');
    return body.replace('// @avenx-inject', block);
  }

  if (appDecls.length <= 1) {
    // Zero or one app: the historical single-block insertion, unchanged.
    // Each call already names its receiver, so no renaming is needed.
    const block = [...grouped.values()].flat().join('\n');

    // The registrations go after the whole constructor call. The call's
    // closing parenthesis is found by balancing brackets, not by taking the
    // first `)`, which may sit inside a function in the options object.
    const declaration = /(?:const|let|var)?\s*[\w$.]+\s*=\s*new\s+AvenxApp\(/;
    const found = body.match(declaration);
    const close = found ? findClosingParen(body, found.index + found[0].length - 1) : -1;
    if (close !== -1) {
      let end = close + 1;
      if (body[end] === ';') {
        end += 1;
      }
      return `${body.slice(0, end)}\n${block}${body.slice(end)}`;
    }
    if (found) {
      // The call is not balanced by the scan, so fall back to the first `)`
      // after the constructor, as before, rather than moving the block above
      // the declaration it depends on.
      const firstClose = /((?:const|let|var)?\s*[\w$.]+\s*=\s*new\s+AvenxApp\([\s\S]*?\);?)/;
      return body.replace(firstClose, `$1\n${block}`);
    }
    return `${block}\n${body}`;
  }

  // Several apps: each receiver's block goes after its own constructor
  // call, so a page lands on the app whose router names it. Insertions
  // run from the last constructor backwards, so earlier offsets stay valid.
  let updated = body;
  const declMatches = [...updated.matchAll(/(?:const|let|var)?\s*([\w$.]+)\s*=\s*new\s+AvenxApp\(/g)];
  const insertions = [];
  for (const [receiver, texts] of grouped) {
    const decl = declMatches.find((m) => m[1] === receiver);
    if (!decl) continue;
    const block = texts.join('\n');
    const close = findClosingParen(updated, decl.index + decl[0].length - 1);
    if (close !== -1) {
      let end = close + 1;
      if (updated[end] === ';') {
        end += 1;
      }
      insertions.push({ end, block });
    } else {
      // Unbalanced constructor: fall back to the first `)` after this
      // receiver's declaration, as the single-app path does.
      const escaped = receiver.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const firstClose = new RegExp(`((?:const|let|var)?\\s*${escaped}\\s*=\\s*new\\s+AvenxApp\\([\\s\\S]*?\\);?)`);
      const replaced = updated.replace(firstClose, `$1\n${block}`);
      if (replaced !== updated) {
        updated = replaced;
      } else {
        insertions.push({ end: 0, block, prepend: true });
      }
    }
  }
  insertions.sort((a, b) => b.end - a.end);
  for (const { end, block, prepend } of insertions) {
    if (prepend) {
      updated = `${block}\n${updated}`;
    } else {
      updated = `${updated.slice(0, end)}\n${block}${updated.slice(end)}`;
    }
  }
  return updated;
}

/**
 * Inserts guard registration calls after each owning app's constructor call.
 * @param {string} body - The entry body text.
 * @param {Map<string, string[]>} guardCallsByReceiver - Guard calls grouped by receiver.
 * @returns {string} Updated entry body.
 */
function injectGuardCalls(body, guardCallsByReceiver) {
  if (guardCallsByReceiver.size === 0) return body;

  // A guard call must follow the declaration of the app it names, so it
  // cannot ride in the single block above when a second app owns the route.
  // Each receiver's guard block goes after its own constructor call, last
  // declaration first so earlier insertion points hold.
  let updated = body;
  const declarations = [];
  const declarationRegex = /(?:const|let|var)?\s*([\w$.]+)\s*=\s*new\s+AvenxApp\(/g;
  let declarationMatch;
  while ((declarationMatch = declarationRegex.exec(updated)) !== null) {
    declarations.push({
      name: declarationMatch[1].trim(),
      index: declarationMatch.index,
      length: declarationMatch[0].length,
    });
  }
  const declarationIndex = (receiver) => {
    const found = declarations.find((declaration) => declaration.name === receiver);
    return found ? found.index : Number.MAX_SAFE_INTEGER;
  };
  const receivers = [...guardCallsByReceiver.keys()].sort((a, b) => declarationIndex(b) - declarationIndex(a));
  for (const receiver of receivers) {
    const block = guardCallsByReceiver.get(receiver).join('\n');
    // A receiver with no declaration in this file (its app is created
    // elsewhere) still names a variable in scope; the block goes after the
    // first constructor, the earliest point it can run.
    const declaration = declarations.find((candidate) => candidate.name === receiver) || declarations[0] || null;
    if (!declaration) {
      updated = `${block}\n${updated}`;
      continue;
    }
    const close = findClosingParen(updated, declaration.index + declaration.length - 1);
    if (close !== -1) {
      let end = close + 1;
      if (updated[end] === ';') {
        end += 1;
      }
      updated = `${updated.slice(0, end)}\n${block}${updated.slice(end)}`;
    } else {
      updated = `${block}\n${updated}`;
    }
  }
  return updated;
}

/**
 * Builds the application entry module.
 *
 * `main.app.js` is the developer's file and stays theirs. The compiler adds
 * what it discovered for them — the pages under `src/pages/`, the bridges
 * something imports — as ordinary imports and registrations, in the place the
 * old pipeline injected them, so a project that worked before works now.
 * @param {object} options - Entry options.
 * @param {string} options.source - `main.app.js`, after env substitution.
 * @param {Array<{name: string, file: string, kind: string}>} options.registrations -
 *   Units to import and register.
 * @param {string[]} [options.prelude] - Ids of modules to import before
 *   anything else: the documented globals, the development tools, the Rewind
 *   configuration.
 * @param {Array<{name: string, file: string}>} [options.guards] - Guards a
 *   route names by string, resolved to their files: imported once and
 *   registered on every app whose route table names them.
 * @returns {string} The module source.
 */
export function entryModule({ source, registrations, prelude = [], guards = [] }) {
  const imports = prelude.map((id) => `import ${pathSpecifier(id)};`);
  const routing = collectAppAndRouteReceivers(source);
  const calls = buildUnitRegistrations(registrations, routing, imports);
  const { guardImports, guardCallsByReceiver } = buildStringGuardRegistrations(source, guards);

  let body = injectRegistrationCalls(source, calls, routing.appDecls);
  body = injectGuardCalls(body, guardCallsByReceiver);

  return [...guardImports, ...imports, body, ''].join('\n');
}
