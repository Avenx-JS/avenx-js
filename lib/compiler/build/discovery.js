import fs from 'fs';
import path from 'path';
import { parseRouteTable } from '../atlas/routes.js';
import { CodeMask } from '../../bundler/scanner.js';

/**
 * Per-run consumer discovery and source caches.
 * @typedef {object} ConsumerCache
 * @property {string[]|null} [files] - Discovered consumers.
 * @property {Map<string, string>|null} [sources] - Consumer source text.
 */

/**
 * Whether `filePath` is a component source (not a colocated test).
 * Matches the compiler's discovery: `widget.component.js` yes,
 * `widget.component.test.js` no.
 * @param {string} filePath - Absolute or relative path, or a basename.
 * @returns {boolean}
 */
export function isComponentSource(filePath) {
  return path.basename(filePath).endsWith('.component.js');
}

/**
 * Whether `filePath` is a page source (not a colocated test).
 * @param {string} filePath - Absolute or relative path, or a basename.
 * @returns {boolean}
 */
export function isPageSource(filePath) {
  return path.basename(filePath).endsWith('.page.js');
}

/**
 * Whether `filePath` is a bridge source (not a colocated test).
 * @param {string} filePath - Absolute or relative path, or a basename.
 * @returns {boolean}
 */
export function isBridgeSource(filePath) {
  return path.basename(filePath).endsWith('.bridge.js');
}

/**
 * Whether `filePath` is a guard source (not a colocated test).
 * @param {string} filePath - Absolute or relative path, or a basename.
 * @returns {boolean}
 */
export function isGuardSource(filePath) {
  return path.basename(filePath).endsWith('.guard.js');
}

/**
 * Finds bridge modules in the existing directory traversal order.
 * @param {string} srcDir - Source directory.
 * @returns {string[]} The result.
 */
export function findBridgeFiles(srcDir) {
  const files = [];
  const scan = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      const fullPath = path.join(dir, entry);
      if (fs.statSync(fullPath).isDirectory()) {
        scan(fullPath);
      } else if (isBridgeSource(entry)) {
        files.push(fullPath);
      }
    }
  };
  scan(path.join(srcDir, 'bridges'));
  scan(path.join(srcDir, 'global'));
  return files;
}

/**
 * Finds bridge consumers, reusing the supplied cached array.
 * @param {string} srcDir - Source directory.
 * @param {ConsumerCache} [consumerCache] - Cache populated in place.
 * @returns {string[]} The result.
 */
export function findBridgeConsumerFiles(srcDir, consumerCache = {}) {
  if (consumerCache.files) {
    return consumerCache.files;
  }
  const files = [];
  const scan = (dir, ext) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      const fullPath = path.join(dir, entry);
      if (fs.statSync(fullPath).isDirectory()) {
        scan(fullPath, ext);
      } else if (entry.endsWith(ext)) {
        files.push(fullPath);
      }
    }
  };
  scan(srcDir, '.component.js');
  scan(path.join(srcDir, 'pages'), '.page.js');
  // Guards import bridges too. Leaving them out of consumer discovery made a
  // bridge whose only importer was a guard look unreachable, so it was
  // tree-shaken out of the bundle and the guard's alias resolved to an
  // undefined identifier -- a ReferenceError that stopped the application
  // booting at all.
  scan(path.join(srcDir, 'guards'), '.guard.js');
  scan(path.join(srcDir, 'global'), '.guard.js');

  const mainFile = path.join(srcDir, 'main.app.js');
  if (fs.existsSync(mainFile)) {
    files.push(mainFile);
  }
  consumerCache.files = files;
  return files;
}

/**
 * Reads a consumer once per supplied source cache.
 * @param {string} filePath - Consumer path.
 * @param {ConsumerCache} [consumerCache] - Cache populated in place.
 * @returns {string} The result.
 */
export function readBridgeConsumer(filePath, consumerCache = {}) {
  if (!consumerCache.sources) {
    consumerCache.sources = new Map();
  }
  let source = consumerCache.sources.get(filePath);
  if (source === undefined) {
    source = fs.readFileSync(filePath, 'utf-8');
    consumerCache.sources.set(filePath, source);
  }
  return source;
}

/**
 * The layout pages each routed page is declared with, read from `main.app.js`.
 * @param {string} srcDir - Source directory.
 * @returns {Map<string, Set<string>>} Layout page names by page name.
 */
export function collectRouteLayouts(srcDir) {
  const byPage = new Map();
  const mainFile = path.join(srcDir, 'main.app.js');
  if (!fs.existsSync(mainFile)) return byPage;
  for (const { page, layout } of parseRouteTable(fs.readFileSync(mainFile, 'utf-8'))) {
    if (!page || !layout) continue;
    if (!byPage.has(page)) byPage.set(page, new Set());
    byPage.get(page).add(layout);
  }
  return byPage;
}

/**
 * Collects page route parameters from the application entry.
 * @param {string} srcDir - Source directory.
 * @returns {Map<string, Set<string>>} The result.
 */
export function collectRouteParams(srcDir) {
  /** @type {Map<string, Set<string>>} */
  const byPage = new Map();
  const mainFile = path.join(srcDir, 'main.app.js');
  if (!fs.existsSync(mainFile)) return byPage;

  let source;
  try {
    source = fs.readFileSync(mainFile, 'utf-8');
  } catch {
    return byPage;
  }

  for (const route of parseRouteTable(source)) {
    if (!route.page) continue;
    let names = byPage.get(route.page);
    if (!names) {
      names = new Set();
      byPage.set(route.page, names);
    }
    names.add('query');
    // A `*` in the pattern -- a segment wildcard or the catch-all -- puts
    // `wildcard` in scope the same way: compileRoute captures it into params
    // like any :name, and mountPage assigns params into state.
    if (String(route.pattern).includes('*')) names.add('wildcard');
    for (const match of String(route.pattern).matchAll(/:([A-Za-z_$][\w$]*)/g)) {
      names.add(match[1]);
    }
  }

  return byPage;
}

/**
 * Collects component and page names without mutating parser state.
 * @param {string} srcDir - Source directory.
 * @returns {Set<string>} The result.
 */
export function collectComponentNames(srcDir) {
  const names = new Set();

  const toClassName = (fileName, suffix) =>
    path
      .basename(fileName, suffix)
      .split(/[-_]/)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join('');

  const scan = (dir, suffix) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      const fullPath = path.join(dir, entry);
      if (fs.statSync(fullPath).isDirectory()) {
        scan(fullPath, suffix);
      } else if (entry.endsWith(suffix)) {
        names.add(toClassName(entry, suffix));
      }
    }
  };

  scan(srcDir, '.component.js');
  scan(path.join(srcDir, 'pages'), '.page.js');

  return names;
}

/**
 * Collects the names given to `app.validationRule('name', ...)` as a literal.
 * Rules are registered by the entry, a plugin or a module they import, so
 * components, pages and tests are not read. A name the source does not spell
 * out, or one a package registers, is declared with `validationRules` in
 * avenx.config.json.
 * @param {string} srcDir - Source directory.
 * @returns {Set<string>} The names as written.
 */
export function collectValidationRules(srcDir) {
  const names = new Set();
  const scan = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') scan(fullPath);
      } else if (/\.m?js$/.test(entry.name) && !/\.(?:component|page|test)\.js$/.test(entry.name)) {
        const source = fs.readFileSync(fullPath, 'utf-8');
        if (!source.includes('validationRule')) continue;
        const code = new CodeMask(source).withoutComments();
        for (const match of code.matchAll(/\bvalidationRule\s*\(\s*(['"`])([^'"`\s|:{}]+)\1/g)) names.add(match[2]);
      }
    }
  };
  scan(srcDir);
  return names;
}

/**
 * Whether `filePath` is an Avenx source file checked by `avenx check`.
 * @param {string} filePath - Absolute or relative path, or a basename.
 * @returns {boolean}
 */
export function isAvenxSourceFile(filePath) {
  const base = path.basename(filePath);
  return (
    isComponentSource(base) ||
    isPageSource(base) ||
    isBridgeSource(base) ||
    isGuardSource(base) ||
    base === 'main.app.js'
  );
}

/**
 * Whether a diagnostic or model file path belongs to `targetFiles`.
 * Returns true when no target filter is active (`targetFiles` is null/undefined).
 * @param {string|null|undefined} file - Diagnostic file path (absolute or root-relative).
 * @param {Set<string>|null|undefined} targetFiles - Resolved target file paths.
 * @param {string} [rootDir] - Project root used to resolve relative diagnostic paths.
 * @returns {boolean}
 */
export function matchesTargetFiles(file, targetFiles, rootDir = process.cwd()) {
  if (!targetFiles) return true;
  if (!file) return false;
  return targetFiles.has(path.resolve(rootDir, file));
}
