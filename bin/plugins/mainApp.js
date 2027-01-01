import { parse } from '../../lib/compiler/parser/js/parser.js';
import { isRuntimeSpecifier } from '../../lib/bundler/resolve.js';
import { printable } from './manifest.js';

/** @typedef {import('./manifest.js').PluginWiring} PluginWiring */

/**
 * What to do with `main.app.js`.
 * @typedef {object} MainAppPlan
 * @property {'registered'|'edit'|'manual'} status - Already done, can be edited, or left to the author.
 * @property {string} [after] - The edited source, for `edit`.
 * @property {string[]} [added] - The statements the edit inserts, for `edit`.
 * @property {string} [reason] - Why the file is not edited, for `manual`.
 */

/**
 * Parses a module the way the compiler does.
 * @param {string} source - Module source.
 * @returns {object} An ESTree Program node.
 */
function parseModule(source) {
  return parse(source, { sourceType: 'module', allowHashBang: true });
}

/**
 * Calls `visit` for a node and everything below it.
 * @param {object} node - An ESTree node.
 * @param {function(object): void} visit - Called for each node.
 * @returns {void}
 */
function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit);
    return;
  }
  if (typeof node.type !== 'string') return;
  visit(node);
  for (const value of Object.values(node)) walk(value, visit);
}

/**
 * The name a member expression reads, `a.b` and `a['b']` alike.
 * @param {object} node - A MemberExpression.
 * @returns {string|null} The property name, or null when it is computed at runtime.
 */
function memberName(node) {
  if (!node.computed) return node.property.name ?? null;
  return typeof node.property.value === 'string' ? node.property.value : null;
}

/**
 * The local names a module binds a package's exports to.
 * @param {object} tree - A Program node.
 * @param {function(string): boolean} isPackage - Whether a specifier names the package.
 * @returns {{named: Map<string, string>, namespaces: Set<string>}} Local name to exported name
 *   (`default` for a default import), and the names of namespace imports.
 */
function importedNames(tree, isPackage) {
  const named = new Map();
  const namespaces = new Set();
  for (const node of tree.body) {
    if (node.type !== 'ImportDeclaration' || !isPackage(node.source.value)) continue;
    for (const spec of node.specifiers) {
      if (spec.type === 'ImportNamespaceSpecifier') namespaces.add(spec.local.name);
      else if (spec.type === 'ImportDefaultSpecifier') named.set(spec.local.name, 'default');
      else named.set(spec.local.name, spec.imported.name ?? spec.imported.value);
    }
  }
  return { named, namespaces };
}

/**
 * Whether a specifier is a package or a module inside it.
 * @param {unknown} specifier - The specifier.
 * @param {string} packageName - The package.
 * @returns {boolean} True for `name` and `name/path`.
 */
function isFrom(specifier, packageName) {
  return specifier === packageName || String(specifier).startsWith(`${packageName}/`);
}

/**
 * Whether a parsed module already passes the plugin to `use()`.
 *
 * Aliased, default and namespace imports count, and so do the factory and the
 * script build's global. A string or a comment that looks like a call does not,
 * because neither is a call in the tree.
 * @param {object} tree - A Program node.
 * @param {PluginWiring} plugin - The plugin to look for.
 * @returns {boolean} True when a registration is found.
 */
function registers(tree, plugin) {
  const { named, namespaces } = importedNames(tree, (from) => isFrom(from, plugin.packageName));
  const exportOf = (node) => {
    if (node?.type === 'Identifier') return named.get(node.name) ?? null;
    if (node?.type !== 'MemberExpression' || node.object.type !== 'Identifier') return null;
    const { name } = node.object;
    return namespaces.has(name) || (plugin.globalName && name === plugin.globalName) ? memberName(node) : null;
  };
  let found = false;
  walk(tree, (node) => {
    if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return;
    if (memberName(node.callee) !== 'use') return;
    const [value] = node.arguments;
    const called = value?.type === 'CallExpression';
    const name = exportOf(called ? value.callee : value);
    if (name === null) return;
    found ||= name === plugin.exported || name === (called ? plugin.factory : 'default');
  });
  return found;
}

/**
 * Whether a source file registers the plugin. A file that does not parse as a
 * module, as component templates do not, registers nothing.
 * @param {string} source - File contents.
 * @param {PluginWiring} plugin - The plugin to look for.
 * @returns {boolean} True when a registration is found.
 */
export function registersPlugin(source, plugin) {
  if (![plugin.packageName, plugin.globalName].some((name) => name && source.includes(name))) return false;
  try {
    return registers(parseModule(source), plugin);
  } catch {
    return false;
  }
}

/**
 * The modules a `main.app.js` still has to import besides the plugin itself.
 * @param {string} source - File contents.
 * @param {PluginWiring} plugin - The plugin.
 * @returns {string[]} The missing specifiers; all of them when the file does not parse.
 */
export function missingSideEffectImports(source, plugin) {
  let imported = [];
  try {
    imported = parseModule(source)
      .body.filter((node) => node.type === 'ImportDeclaration')
      .map((node) => node.source.value);
  } catch {
    // Nothing can be ruled out, so every import is listed.
  }
  return plugin.sideEffectImports.filter((specifier) => !imported.includes(specifier));
}

/**
 * Where a new line can start after a statement: the end of its line, behind a
 * trailing comment.
 * @param {string} source - The source.
 * @param {number} end - Where the statement ends.
 * @returns {number|null} The offset, or null when more code or a comment that
 *   runs over several lines follows on the same line.
 */
function endOfLine(source, end) {
  let pos = end;
  while (pos < source.length) {
    if (/[\n\r\u2028\u2029]/.test(source[pos])) return pos;
    if (source.startsWith('//', pos)) {
      while (pos < source.length && !/[\n\r\u2028\u2029]/.test(source[pos])) pos++;
      return pos;
    }
    if (source.startsWith('/*', pos)) {
      const close = source.indexOf('*/', pos + 2) + 2;
      if (/[\n\r\u2028\u2029]/.test(source.slice(pos, close))) return null;
      pos = close;
    } else if (/\s/.test(source[pos])) {
      pos++;
    } else {
      return null;
    }
  }
  return pos;
}

/**
 * The line break used at an offset, or the file's first one at the end of the file.
 * @param {string} source - The source.
 * @param {number} pos - An offset {@link endOfLine} returned.
 * @returns {string} `\r\n` or `\n`.
 */
function lineBreakAt(source, pos) {
  const at = pos < source.length ? pos : Math.max(source.search(/\r?\n/), 0);
  return source.startsWith('\r\n', at) ? '\r\n' : '\n';
}

/**
 * Finds the application, when there is exactly one and it is a top-level variable.
 * @param {object} tree - A Program node.
 * @returns {{name: string, index: number}|string} The variable and the index of its
 *   statement, or the reason it cannot be told.
 */
function findApp(tree) {
  const { named, namespaces } = importedNames(tree, isRuntimeSpecifier);
  const isApp = (node) => {
    if (node?.type !== 'NewExpression') return false;
    const { callee } = node;
    if (callee.type === 'Identifier') return named.get(callee.name) === 'AvenxApp';
    return (
      callee.type === 'MemberExpression' && namespaces.has(callee.object.name) && memberName(callee) === 'AvenxApp'
    );
  };
  let count = 0;
  walk(tree, (node) => {
    if (isApp(node)) count++;
  });
  if (count === 0) return 'it creates no AvenxApp imported from avenx-core/runtime';
  if (count > 1) return 'it creates more than one AvenxApp';

  for (const [index, statement] of tree.body.entries()) {
    const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (node?.type !== 'VariableDeclaration') continue;
    const declarator = node.declarations.find((item) => isApp(item.init) && item.id.type === 'Identifier');
    if (!declarator) continue;
    const { name } = declarator.id;
    let reassigned = false;
    walk(tree, (item) => {
      if (item.type === 'AssignmentExpression' && item.left.name === name) reassigned = true;
    });
    return reassigned ? `it assigns "${name}" more than once` : { name, index };
  }
  return 'the AvenxApp is not assigned to a variable at the top level of the file';
}

/**
 * The object a statement calls `use()` on, for `app.use(x);` and `await app.use(x);`.
 * @param {object} statement - A statement.
 * @returns {string|null} The object's name, or null for any other statement.
 */
function useTarget(statement) {
  if (statement?.type !== 'ExpressionStatement') return null;
  let call = statement.expression;
  if (call.type === 'AwaitExpression') call = call.argument;
  if (call.type !== 'CallExpression' || call.callee.type !== 'MemberExpression') return null;
  return memberName(call.callee) === 'use' ? (call.callee.object.name ?? null) : null;
}

/**
 * Writes a JSON value as a JavaScript literal on one line.
 *
 * The value comes from a manifest, so the text is made from the parsed value and
 * every character that could end a string, or act on an editor or a terminal, is
 * escaped.
 * @param {unknown} value - A parsed JSON value.
 * @param {string} quote - The quote character.
 * @returns {string} The literal.
 */
function literal(value, quote) {
  if (typeof value === 'string') {
    const text = JSON.stringify(value).slice(1, -1);
    return quote + printable(quote === "'" ? text.replace(/\\"/g, '"').replace(/'/g, "\\'") : text) + quote;
  }
  if (Array.isArray(value)) return `[${value.map((item) => literal(item, quote)).join(', ')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const entries = properties(value, quote);
  return entries.length === 0 ? '{}' : `{ ${entries.join(', ')} }`;
}

/**
 * Writes the entries of an object literal.
 * @param {object} value - A parsed JSON object.
 * @param {string} quote - The quote character.
 * @returns {string[]} `key: value` for each entry.
 */
function properties(value, quote) {
  return Object.entries(value).map(
    ([key, item]) => `${/^[A-Za-z_$][\w$]*$/.test(key) ? key : literal(key, quote)}: ${literal(item, quote)}`,
  );
}

/**
 * Writes the `use()` call.
 * @param {PluginWiring} plugin - The plugin.
 * @param {object} [style] - How to write it.
 * @param {string} [style.app] - The application variable.
 * @param {string} [style.value] - The local name of the plugin.
 * @param {string} [style.quote] - The quote character.
 * @param {string} [style.semi] - `;` or nothing.
 * @param {string} [style.eol] - The line break.
 * @returns {string} The statement.
 */
function useStatement(plugin, { app = 'app', value = plugin.local, quote = "'", semi = ';', eol = '\n' } = {}) {
  const passed = plugin.args ? `${value}(${plugin.args.map((item) => literal(item, quote)).join(', ')})` : value;
  if (!plugin.options) return `${app}.use(${passed})${semi}`;
  const lines = properties(plugin.options, quote).map((line) => `  ${line},`);
  return [`${app}.use(${passed}, {`, ...lines, `})${semi}`].join(eol);
}

/**
 * Writes the import of the plugin.
 * @param {PluginWiring} plugin - The plugin.
 * @param {string} [quote] - The quote character.
 * @param {string} [semi] - `;` or nothing.
 * @returns {string} The statement.
 */
function importStatement(plugin, quote = "'", semi = ';') {
  const binding = plugin.exported === 'default' ? plugin.local : `{ ${plugin.local} }`;
  return `import ${binding} from ${quote}${plugin.from}${quote}${semi}`;
}

/**
 * The code to paste when the file is left alone.
 * @param {PluginWiring} plugin - The plugin.
 * @returns {string[]} The lines.
 */
export function mainAppSnippet(plugin) {
  return [
    importStatement(plugin),
    ...plugin.sideEffectImports.map((specifier) => `import '${specifier}';`),
    '',
    '// After the application is created, before it is mounted:',
    ...useStatement(plugin).split('\n'),
  ];
}

/**
 * Whether an edit only added the statements it was meant to add: every original
 * statement is still there, unchanged and in order.
 * @param {object} tree - The original Program node.
 * @param {string} source - The original source.
 * @param {string} after - The edited source.
 * @param {string[]} added - The inserted statements.
 * @returns {boolean} True when the edit is what was intended.
 */
function isCleanEdit(tree, source, after, added) {
  let body;
  try {
    ({ body } = parseModule(after));
  } catch {
    return false;
  }
  const original = tree.body.map((node) => source.slice(node.start, node.end));
  const pending = [...added];
  for (const node of body) {
    const text = after.slice(node.start, node.end);
    if (text === pending[0]) pending.shift();
    else if (text === original[0]) original.shift();
    else return false;
  }
  return original.length === 0 && pending.length === 0;
}

/**
 * Works out how to register a plugin in `main.app.js` without writing anything.
 *
 * The file belongs to the author, so it is only edited when the parse tree
 * leaves one place for each statement: the import behind the last import above
 * the application, and the call behind the application and the `use()` calls that
 * directly follow it. That is above any `mount()`, `initRouter()` or bridge read,
 * which matters to `@avenx/persistence`. Anything else is `manual`.
 * @param {string} source - The file's contents.
 * @param {PluginWiring} plugin - The plugin to register.
 * @returns {MainAppPlan} What to do.
 */
export function planMainApp(source, plugin) {
  const manual = (reason) => ({ status: 'manual', reason });
  let tree;
  try {
    tree = parseModule(source);
  } catch (err) {
    return manual(`it does not parse: ${err.message}`);
  }
  if (registers(tree, plugin)) return { status: 'registered' };

  // The plugin may be registered in a way the tree does not show, such as
  // through a variable or a list. A second use() call would be wrong then.
  const { named, namespaces } = importedNames(tree, (from) => isFrom(from, plugin.packageName));
  const known = new Set([plugin.exported, plugin.factory, 'default']);
  const locals = new Set([...namespaces, ...[...named].filter(([, name]) => known.has(name)).map(([local]) => local)]);
  let conflict = null;
  for (const statement of tree.body) {
    if (statement.type === 'ImportDeclaration' && isFrom(statement.source.value, plugin.packageName)) continue;
    walk(statement, (node) => {
      if (node.type === 'Identifier' && (locals.has(node.name) || node.name === plugin.local)) {
        conflict ??= `it already uses the name "${node.name}"`;
      }
      if (node.type === 'Literal' && isFrom(node.value, plugin.packageName)) {
        conflict ??= `it already refers to "${node.value}"`;
      }
    });
  }
  if (conflict) return manual(conflict);

  const app = findApp(tree);
  if (typeof app === 'string') return manual(app);

  const imports = tree.body.filter((node) => node.type === 'ImportDeclaration');
  const lastImport = imports.filter((node) => node.start < tree.body[app.index].start).pop() ?? imports.pop();
  let anchorIndex = app.index;
  while (useTarget(tree.body[anchorIndex + 1]) === app.name) anchorIndex++;
  const anchor = tree.body[anchorIndex];
  const importPos = endOfLine(source, lastImport.end);
  const usePos = endOfLine(source, anchor.end);
  if (importPos === null || usePos === null) return manual('other code shares a line with the place to edit');

  const quote = source[lastImport.source.start];
  const importSemi = source[lastImport.end - 1] === ';' ? ';' : '';
  const importLines = missingSideEffectImports(source, plugin).map(
    (specifier) => `import ${quote}${specifier}${quote}${importSemi}`,
  );
  // Imported already, but not registered.
  const same = importedNames(tree, (from) => from === plugin.from).named;
  let value = [...same].find(([, name]) => name === plugin.exported)?.[0];
  if (!value) {
    value = plugin.local;
    importLines.unshift(importStatement(plugin, quote, importSemi));
  }
  const eol = lineBreakAt(source, usePos);
  const semi = source[anchor.end - 1] === ';' ? ';' : '';
  const use = useStatement(plugin, { app: app.name, value, quote, semi, eol });

  const importEol = lineBreakAt(source, importPos);
  const edits = [
    { pos: importPos, text: importLines.map((line) => importEol + line).join('') },
    { pos: usePos, text: `${anchorIndex === app.index ? eol : ''}${eol}${use}` },
  ].sort((a, b) => b.pos - a.pos);
  let after = source;
  for (const { pos, text } of edits) after = after.slice(0, pos) + text + after.slice(pos);

  const added = lastImport.start < anchor.start ? [...importLines, use] : [use, ...importLines];
  if (!isCleanEdit(tree, source, after, added)) return manual('the edit could not be checked');
  return { status: 'edit', after, added };
}

/**
 * Parses a module, or returns null if it does not parse.
 * @param {string} source - Module source.
 * @returns {object|null} An ESTree Program node.
 */
function tryParse(source) {
  try {
    return parseModule(source);
  } catch {
    return null;
  }
}

/**
 * Inserts lines behind a line. If the source does not parse any more, because that
 * is in the middle of a statement, they go behind the whole statement.
 * @param {string} source - The source.
 * @param {number} index - The line to insert behind, -1 for the top of the file.
 * @param {string[]} added - The lines to insert.
 * @returns {string} The edited source.
 */
function insertBehind(source, index, added) {
  const lines = source.split('\n');
  const insertAt = (line) => [...lines.slice(0, line + 1), ...added, ...lines.slice(line + 1)].join('\n');
  // Every list of statements, outer ones first.
  const lists = [];
  walk(tryParse(source), (node) => lists.push(...[node.body, node.consequent].filter(Array.isArray)));

  let line = index;
  while (tryParse(insertAt(line)) === null) {
    const pos = lines.slice(0, line + 1).join('\n').length;
    const statement = lists.flatMap((list) => list.filter((item) => item.start < pos && pos < item.end)).at(-1);
    // Something else is wrong, for example a syntax error that was there before.
    if (!statement) break;
    line = source.slice(0, statement.end).split('\n').length - 1;
  }
  return insertAt(line);
}

/**
 * Adds the import and the `app.register()` call of a generated component to `main.app.js`.
 *
 * The import goes behind the last import, the call behind the last `app.register()`
 * or, without one, behind `new AvenxApp()`. In a file that imports the component
 * already, only a missing `app.register()` call is added.
 * @param {string} source - The file's contents.
 * @param {string} className - The component's class name, which is also its tag.
 * @param {string} importPath - The specifier to import it from.
 * @returns {{after: string, added: string[]}} The edited source, and the statements that are new in it.
 */
export function addComponent(source, className, importPath) {
  const body = tryParse(source)?.body ?? [];
  const imports = body.filter((node) => node.type === 'ImportDeclaration');
  const imported = imports.flatMap((node) => node.specifiers.map((spec) => spec.local.name));
  const isImported = imported.includes(className);
  const code = body.filter((node) => !imports.includes(node));
  let isUsed = false;
  let isRegistered = false;
  walk(code, (node) => {
    if (node.type === 'Identifier' && node.name === className) isUsed = true;
    if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return;
    const { object } = node.callee;
    // `app` or, for example, `this.app`.
    if (memberName(node.callee) !== 'register' || (object.name ?? object.property?.name) !== 'app') return;
    const [name, component] = node.arguments;
    const isOther = component?.name !== className && imported.includes(component?.name);
    // A computed name, as in a loop, can be this one, but not with another import behind it.
    if (name?.value === className || (typeof name?.value !== 'string' && !isOther)) isRegistered = true;
  });
  if (isImported && isUsed && isRegistered) return { after: source, added: [] };

  const importStatement = `import ${className} from '${importPath}';`;
  const registerStatement = `app.register('${className}', ${className});`;
  let after = source;
  const lastLine = (test) => after.split('\n').findLastIndex(test);
  const lastImport = lastLine((line) => line.startsWith('import '));
  if (!isImported) after = insertBehind(after, lastImport, [importStatement]);

  const registration = lastLine((line) => line.includes('app.register('));
  const creation = lastLine((line) => line.includes('new AvenxApp'));
  if (registration !== -1) after = insertBehind(after, registration, [registerStatement]);
  else after = insertBehind(after, creation === -1 ? after.split('\n').length - 1 : creation, ['', registerStatement]);
  return { after, added: isImported ? [registerStatement] : [importStatement, registerStatement] };
}
