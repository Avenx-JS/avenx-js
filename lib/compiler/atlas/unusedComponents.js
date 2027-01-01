/**
 * @file unusedComponents.js
 * @description Finds components `main.app.js` registers and nothing uses (AVX_W108).
 *
 * This is an absence claim, so it follows the rule of `diagnostics.js`: when
 * the search cannot rule a component out, it is not reported. That decides
 * what counts as a use. Atlas `renders` edges alone are not enough, because a
 * component is also reached by name (`app.mount('Card')`, a layout, a plugin
 * option, a string held in state) or by its class, from files Atlas does not
 * model. So this reads every source file of the project and takes any mention
 * for a use:
 *
 * - in a component or page: a tag, the name as a whole quoted string, or an
 *   import of the component's file. Plain text does not count, or a heading
 *   reading "Card" would hide an unused `Card`.
 * - in any other JavaScript file: the name as a word, or that import.
 *
 * A mention only counts when the file it is in is itself in use. Files that no
 * registration refers to (pages, bridges, guards, helpers, `main.app.js`)
 * always are; the file of a registered component is in use once that component
 * is. What is left over is unused, and is reported from the roots of the
 * remaining graph.
 *
 * Something that picks a component at run time (`<Component :is>`,
 * `app.mount(name)`, reading the registry) counts as a mention of every
 * component, because any of them could be the one.
 *
 * Files are read from disk rather than taken from the compiled units, so the
 * answer is the same when `avenx check <path>` compiles only part of the
 * project, and when a file does not compile.
 * @module lib/compiler/atlas/unusedComponents
 */

import fs from 'fs';
import path from 'path';
import { resolvePathAlias } from '../../config.js';
import { CodeMask } from '../../bundler/scanner.js';
import { AvenxErrorCodes } from '../../core/runtime/AvenxError.js';
import { BuildError } from '../errors/index.js';
import { parse, parseExpressionAt } from '../parser/js/parser.js';
import { parseAttributes } from '../parser/htmlTree.js';
import { reportWarning } from '../utils/warningReporter.js';
import { lineIndex, positionAt } from './source.js';

/** Files whose text can refer to a component. */
const SOURCE_FILE = /\.(?:[cm]?js|ts|html|avx)$/;

/** Component and page files, which hold markup rather than JavaScript. */
const UNIT_FILE = /\.(?:component|page)\.(?:js|html|avx)$/;

/** Tests are not part of the application, so what only they use is unused. */
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]s$/;

/** Directories that hold no application source. */
const SKIPPED_DIRS = new Set(['node_modules', '__tests__']);

/** Run-time lookups that can name any registered component. */
const DYNAMIC_LOOKUPS = [
  // `mount()` with anything but one literal name.
  /\.mount\s*\(\s*(?!\)|(['"`])[^'"`$]*\1\s*[,)])/,
  // Reading the registry, to list the components or to pick one.
  /\.components\b|\{[^{}]*\bcomponents\b[^{}]*\}\s*=|\bgetRegisteredComponents\b/,
  // The attribute component tags compile to, unless it holds a plain name.
  /\bdata-(?:avenx|ax)-comp\b(?!\s*=\s*\\?(['"])[\w$]+\\?\1)/,
];

/**
 * A component as `main.app.js` registers it. Registering one class under two
 * names makes one component: it is used when either name is.
 * @typedef {object} RegisteredComponent
 * @property {string} name - The first name it is registered under.
 * @property {Set<string>} names - Every name a reference can use.
 * @property {string|null} file - Absolute path of its file, when it is in the project.
 * @property {number} start - Offset of the first `register()` call in `main.app.js`.
 * @property {number} end - Offset just past that call.
 */

/**
 * Calls `visit` for every node of a syntax tree.
 * @param {object} node - The root node.
 * @param {function(object): void} visit - Called once per node.
 * @returns {void}
 */
function walkTree(node, visit) {
  if (!node || typeof node.type !== 'string') return;
  visit(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach((item) => walkTree(item, visit));
    else if (value && typeof value === 'object') walkTree(value, visit);
  }
}

/**
 * Replaces a range with spaces, keeping line breaks and every other offset.
 * @param {string} text - The text.
 * @param {number} start - Start offset.
 * @param {number} end - End offset, exclusive.
 * @returns {string} The text, same length.
 */
function blankRange(text, start, end) {
  return text.slice(0, start) + text.slice(start, end).replace(/[^\n]/g, ' ') + text.slice(end);
}

/**
 * Resolves an import to a file in the project.
 * @param {string} fromFile - The importing file.
 * @param {string} specifier - The import specifier.
 * @param {object} project - The project.
 * @param {string} project.rootDir - Project root.
 * @param {object} project.config - Configuration; `alias` is read.
 * @returns {string|null} The file, or null for a package or a missing file.
 */
function resolveImport(fromFile, specifier, { rootDir, config }) {
  const target = specifier.startsWith('.')
    ? path.resolve(path.dirname(fromFile), specifier)
    : resolvePathAlias(specifier, config, rootDir);
  if (!path.isAbsolute(target)) return null;
  const candidates = [target, `${target}.js`, `${target}.component.js`, path.join(target, 'index.js')];
  return candidates.find((file) => fs.existsSync(file) && fs.statSync(file).isFile()) || null;
}

/**
 * Reads the component registrations of `main.app.js`.
 *
 * Only `app.register('Name', Name)` with a literal name and an imported class
 * is taken. Every other form stays in the returned text, where it counts as a
 * mention, so a component registered in a way this cannot read is never
 * reported.
 * @param {string} mainFile - Absolute path of `main.app.js`.
 * @param {string} source - Its text.
 * @param {object} project - `{rootDir, config}`.
 * @returns {{components: RegisteredComponent[], rest: string}} The components,
 *   and the source without its comments, imports and those registrations.
 */
function readRegistrations(mainFile, source, project) {
  let tree;
  try {
    tree = parse(source, { sourceType: 'module', ecmaVersion: 'latest' });
  } catch {
    // The bundler reports a syntax error; there is nothing to say about uses.
    return { components: [], rest: source };
  }

  let rest = new CodeMask(source).withoutComments();
  /** @type {Map<string, {key: string, file: string|null}>} */
  const imports = new Map();
  const appClasses = new Set(['AvenxApp']);
  for (const node of tree.body) {
    if (node.type !== 'ImportDeclaration') continue;
    rest = blankRange(rest, node.start, node.end);
    const file = resolveImport(mainFile, String(node.source.value), project);
    for (const spec of node.specifiers) {
      const imported = spec.imported ? spec.imported.name : spec.type;
      if (imported === 'AvenxApp') appClasses.add(spec.local.name);
      imports.set(spec.local.name, { key: `${file || node.source.value}#${imported}`, file });
    }
  }

  const apps = new Set();
  const calls = [];
  walkTree(tree, (node) => {
    if (node.type === 'VariableDeclarator' && node.init && node.init.type === 'NewExpression') {
      const callee = node.init.callee;
      const className = callee.type === 'MemberExpression' ? callee.property.name : callee.name;
      if (appClasses.has(className)) apps.add(node.id.name);
    }
    if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return;
    if (!node.callee.computed && node.callee.property.name === 'register') calls.push(node);
  });

  /** @type {Map<string, RegisteredComponent>} */
  const components = new Map();
  for (const call of calls.sort((a, b) => a.start - b.start)) {
    const [nameNode, classNode] = call.arguments;
    if (!nameNode || nameNode.type !== 'Literal' || typeof nameNode.value !== 'string') continue;
    if (!classNode || classNode.type !== 'Identifier' || !imports.has(classNode.name)) continue;
    const { key, file } = imports.get(classNode.name);
    // `register` is a common method name. The receiver has to be an app, or
    // the class one of the project's components.
    if (!apps.has(call.callee.object.name) && !(file && UNIT_FILE.test(file))) continue;

    rest = blankRange(rest, call.start, call.end);
    if (!components.has(key)) {
      components.set(key, { name: nameNode.value, names: new Set(), file, start: call.start, end: call.end });
    }
    components.get(key).names.add(nameNode.value).add(classNode.name);
  }
  return { components: [...components.values()], rest };
}

/**
 * Lists the source files under a directory.
 * @param {string} dir - The directory.
 * @returns {string[]} Absolute paths, tests left out.
 */
function listSources(dir) {
  const files = [];
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    // `statSync` rather than the entry, so a symlinked folder is followed the
    // way the compiler's own discovery follows it.
    if (entry.isDirectory() || (entry.isSymbolicLink() && fs.existsSync(full) && fs.statSync(full).isDirectory())) {
      if (!SKIPPED_DIRS.has(entry.name)) files.push(...listSources(full));
    } else if (SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

/**
 * Whether every value an expression can have is a string written in it.
 * `view ? 'Card' : 'List'` is; `view` is not.
 * @param {object} node - The expression node.
 * @returns {boolean} True when the expression names all its candidates.
 */
function namesItsCandidates(node) {
  if (node.type === 'Literal') return true;
  if (node.type === 'TemplateLiteral') return node.expressions.length === 0;
  if (node.type === 'ConditionalExpression') {
    return namesItsCandidates(node.consequent) && namesItsCandidates(node.alternate);
  }
  return false;
}

/**
 * Whether a text can pick a component by a name it does not spell out.
 * @param {string} text - File text without comments.
 * @returns {boolean} True when any registered component could be meant.
 */
function picksAtRunTime(text) {
  if (DYNAMIC_LOOKUPS.some((pattern) => pattern.test(text))) return true;
  for (const [, attributes] of text.matchAll(/<Component\b((?:"[^"]*"|'[^']*'|[^'">])*)/g)) {
    const attrs = parseAttributes(attributes.replace(/\/\s*$/, ''));
    const value = attrs[':is'] ?? attrs.is;
    if (value === undefined) continue;
    const expression = String(value)
      .trim()
      .replace(/^\{\{([\s\S]*)\}\}$/, '$1')
      .trim();
    try {
      // Names written in the expression are found as quoted strings.
      if (!namesItsCandidates(parseExpressionAt(expression, 0))) return true;
    } catch {
      return true;
    }
  }
  return false;
}

/**
 * Collects the names a file mentions.
 * @param {string} text - File text without comments.
 * @param {boolean} asWords - Whether any word counts, as in JavaScript, rather
 *   than only tags and quoted names.
 * @returns {Set<string>} The names.
 */
function mentionedNames(text, asWords) {
  const names = new Set();
  const collect = (pattern) => {
    for (const match of text.matchAll(pattern)) names.add(match[1]);
  };
  collect(/<([A-Za-z][\w$.:-]*)/g);
  // The lookahead leaves the closing quote in place, so that it can open the
  // next string: which quote opens and which closes is not known here.
  collect(/(?:["'`]|&quot;|&#39;)\s*([A-Za-z_$][\w$.:-]*)(?=\s*\\?(?:["'`]|&quot;|&#39;))/g);
  if (asWords) collect(/([A-Za-z_$][\w$]*)/g);
  return names;
}

/**
 * Groups an unused part of the graph into the components to report.
 *
 * A component no other unused component mentions is a root. A cycle has none,
 * so the first registered member of a cycle nothing else leads to stands for
 * all of it.
 * @param {RegisteredComponent[]} unused - The unused components, in registration order.
 * @param {Map<RegisteredComponent, Set<RegisteredComponent>>} uses - What each component mentions.
 * @returns {Array<{component: RegisteredComponent, cycle: string[], dependents: string[]}>}
 *   One entry per root: the other members of its cycle, and the components
 *   that are unused because of it.
 */
function findRoots(unused, uses) {
  const reachable = new Map();
  for (const component of unused) {
    const seen = new Set();
    const queue = [component];
    while (queue.length > 0) {
      for (const next of uses.get(queue.pop()) || []) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    reachable.set(component, seen);
  }

  const roots = [];
  const covered = new Set();
  for (const component of unused) {
    if (covered.has(component)) continue;
    const reached = reachable.get(component);
    const leadsHere = unused.filter((other) => other !== component && reachable.get(other).has(component));
    // Everything leading here is also led to from here: a cycle, or nothing.
    if (!leadsHere.every((other) => reached.has(other))) continue;
    leadsHere.forEach((other) => covered.add(other));
    const dependents = unused.filter(
      (other) => other !== component && reached.has(other) && !leadsHere.includes(other),
    );
    roots.push({
      component,
      cycle: leadsHere.map((other) => other.name),
      dependents: dependents.map((other) => other.name),
    });
  }
  return roots;
}

/**
 * Finds the components `main.app.js` registers and nothing in use mentions.
 * @param {object} project - The project.
 * @param {string} project.rootDir - Project root.
 * @param {string} project.srcDir - Source directory, absolute or relative to `rootDir`.
 * @param {object} [project.config] - Configuration; `publicComponents`, `alias`,
 *   `preprocessors` and `sourceOverrides` are read.
 * @param {string|null} [project.indexHtml] - Path of the host document, if any.
 * @returns {{file: string, source: string, findings: Array<object>}} The entry
 *   file, its text, and one finding per root, in registration order.
 */
export function findUnusedComponents({ rootDir, srcDir: sourceDir, config = {}, indexHtml = null }) {
  const project = { rootDir, config: config || {} };
  const srcDir = path.resolve(rootDir, sourceDir);
  const overrides = project.config.sourceOverrides;
  const read = (file) => {
    if (overrides && overrides.has(file)) return overrides.get(file);
    try {
      return fs.readFileSync(file, 'utf8');
    } catch {
      return '';
    }
  };

  const mainFile = path.join(srcDir, 'main.app.js');
  const source = read(mainFile);
  const { components, rest } = readRegistrations(mainFile, source, project);
  if (components.length === 0) return { file: mainFile, source, findings: [] };

  /** @type {Map<string, RegisteredComponent[]>} */
  const byName = new Map();
  const byFile = new Map();
  for (const component of components) {
    if (component.file) byFile.set(component.file, [...(byFile.get(component.file) || []), component]);
    for (const name of component.names) byName.set(name, [...(byName.get(name) || []), component]);
  }

  // A preprocessor may write its tags in any syntax, so only the bare name is
  // left to look for.
  const { preprocessors } = project.config;
  const preprocessed = typeof preprocessors === 'function' || Object.keys(preprocessors || {}).length > 0;

  /** @type {Map<RegisteredComponent, Set<RegisteredComponent>>} */
  const uses = new Map(components.map((component) => [component, new Set()]));
  const inUse = new Set(
    components.filter((component) => (project.config.publicComponents || []).some((name) => component.names.has(name))),
  );

  const files = [...listSources(srcDir), ...(indexHtml ? [indexHtml] : [])];
  const seen = new Set(files);
  for (const file of files) {
    const isUnit = UNIT_FILE.test(file);
    const isMarkup = isUnit || !/\.(?:[cm]?js|ts)$/.test(file);
    const content = file === mainFile ? rest : read(file);
    const text = isMarkup
      ? content.replace(/<!--[\s\S]*?-->/g, (comment) => ' '.repeat(comment.length))
      : new CodeMask(content).withoutComments();

    const mentioned = new Set();
    if (picksAtRunTime(text)) components.forEach((component) => mentioned.add(component));
    for (const name of mentionedNames(text, !isMarkup || (isUnit && preprocessed))) {
      (byName.get(name) || []).forEach((component) => mentioned.add(component));
    }
    // The imports of main.app.js are the registrations' own; only the files
    // they lead to matter.
    const importText = file === mainFile ? new CodeMask(source).withoutComments() : text;
    for (const [, specifier] of importText.matchAll(/\b(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      const imported = resolveImport(file, specifier, project);
      if (!imported) continue;
      if (file !== mainFile) (byFile.get(imported) || []).forEach((component) => mentioned.add(component));
      // A helper outside the source directory is part of the application too.
      if (!seen.has(imported) && SOURCE_FILE.test(imported) && !imported.split(path.sep).includes('node_modules')) {
        seen.add(imported);
        files.push(imported);
      }
    }

    const owners = byFile.get(file);
    for (const component of mentioned) {
      if (owners) owners.forEach((owner) => uses.get(owner).add(component));
      else inUse.add(component);
    }
  }

  for (const component of inUse) {
    // A Set keeps iterating over what is added while it is walked.
    uses.get(component).forEach((next) => inUse.add(next));
  }

  const unused = components.filter((component) => !inUse.has(component));
  const findings = findRoots(unused, uses).map(({ component, cycle, dependents }) => ({
    name: component.name,
    start: component.start,
    end: component.end,
    cycle,
    dependents,
  }));
  return { file: mainFile, source, findings };
}

/**
 * Reports AVX_W108 at the `register()` call of every unused component.
 * @param {object} project - As for {@link findUnusedComponents}.
 * @returns {number} The number of findings.
 */
export function reportUnusedComponents(project) {
  const { file, source, findings } = findUnusedComponents(project);
  const displayPath = path.relative(project.rootDir, file).split(path.sep).join('/');
  const starts = lineIndex(source);

  for (const { name, start, end, cycle, dependents } of findings) {
    const related = [
      cycle.length > 0 ? ` It and ${cycle.join(', ')} only use each other.` : '',
      dependents.length > 0 ? ` Unused along with it: ${dependents.join(', ')}.` : '',
    ].join('');
    const err = new BuildError(
      AvenxErrorCodes.ATLAS_UNUSED_COMPONENT,
      name,
      `${displayPath}:${positionAt(starts, start).line}`,
      related,
      // Repeated rather than reusing {0}: message formatting substitutes each
      // placeholder once.
      name,
      name,
    );
    err.setLocation({
      source,
      index: start,
      endIndex: end,
      length: source.slice(start, end).split('\n')[0].length,
      filename: file,
    });
    reportWarning(AvenxErrorCodes.ATLAS_UNUSED_COMPONENT, err, project.config);
  }
  return findings.length;
}

export default { findUnusedComponents, reportUnusedComponents };
