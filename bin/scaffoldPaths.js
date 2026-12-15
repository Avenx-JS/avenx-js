import fs from 'node:fs';
import path from 'node:path';
import { parseName } from './utils.js';

/** @typedef {'component'|'page'|'bridge'|'guard'} ScaffoldKind */

/** @type {ReadonlyArray<ScaffoldKind>} */
export const SCAFFOLD_KINDS = Object.freeze(['component', 'page', 'bridge', 'guard']);

/**
 * The folder under srcDir each kind is written to when no directory is given.
 * @type {Readonly<Record<ScaffoldKind, string>>}
 */
const DEFAULT_FOLDERS = Object.freeze({ component: 'components', page: 'pages', bridge: 'global', guard: 'guards' });

/**
 * The folders under srcDir the compiler finds bridges in (`findBridgeFiles` in
 * lib/compiler/build/discovery.js). A bridge anywhere else fails the build with
 * AVX_C07 as soon as something imports it.
 * @type {ReadonlyArray<string>}
 */
const BRIDGE_FOLDERS = Object.freeze(['global', 'bridges']);

/**
 * A destination `generate` or `destroy` refuses. `refusedKind` is set when the
 * folder itself is fine but that kind cannot live in it.
 * @param {string} message - What to tell the user.
 * @param {ScaffoldKind|null} [refusedKind] - The kind the refusal applies to.
 * @returns {Error & {code: string, refusedKind: ScaffoldKind|null}} The error.
 */
function scaffoldDirError(message, refusedKind = null) {
  return Object.assign(new Error(message), { code: 'AVENX_SCAFFOLD_DIR', refusedKind });
}

/**
 * Whether `target` is `parent` or a path inside it.
 * @param {string} parent - Absolute directory.
 * @param {string} target - Absolute path.
 * @returns {boolean} True when `target` does not leave `parent`.
 */
function isWithin(parent, target) {
  const relative = path.relative(parent, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * Resolves the folder a scaffold of `kind` is written to and removed from.
 *
 * With no directory, every kind keeps its folder under srcDir. A directory comes
 * from `--dir` or, for components only, from `scaffold.componentsDir`; it is read
 * from the project root and has to stay inside srcDir. Pages refuse it, because
 * the compiler finds pages in `<srcDir>/pages` only, and a bridge has to stay in
 * a folder bridges are found in.
 * @param {{baseDir: string, config: {srcDir: string, scaffold?: {componentsDir?: string|null}}}} cli - Project paths.
 * @param {ScaffoldKind} kind - Scaffold kind.
 * @param {string|null} [dir] - The `--dir` value, if one was given.
 * @returns {{directory: string, display: string, custom: boolean}} The absolute folder, the
 *   project-relative name messages print, and whether it is not the kind's default folder.
 */
export function resolveScaffoldDir(cli, kind, dir = null) {
  const { srcDir } = cli.config;
  const hasFlag = dir !== null && dir !== undefined;
  const configured = kind === 'component' ? cli.config.scaffold?.componentsDir : null;
  if (!hasFlag && !configured) {
    return {
      directory: path.join(cli.baseDir, srcDir, DEFAULT_FOLDERS[kind]),
      display: `${srcDir}/${DEFAULT_FOLDERS[kind]}`,
      custom: false,
    };
  }

  const source = hasFlag ? '--dir' : 'scaffold.componentsDir';
  const value = hasFlag ? dir : configured;
  if (kind === 'page') {
    throw scaffoldDirError(
      `Pages cannot take --dir: the compiler finds pages in ${srcDir}/pages/ only, so a page anywhere else would never be routed.`,
      'page',
    );
  }

  const sourceRoot = path.resolve(cli.baseDir, srcDir);
  const directory = path.resolve(cli.baseDir, value);
  const display = path.relative(cli.baseDir, directory).replace(/\\/g, '/') || '.';
  if (!isWithin(sourceRoot, directory)) {
    throw scaffoldDirError(`${source} "${value}" is outside the source directory. Use a folder inside ${srcDir}/.`);
  }
  if (kind === 'bridge' && !BRIDGE_FOLDERS.some((folder) => isWithin(path.join(sourceRoot, folder), directory))) {
    throw scaffoldDirError(
      `Bridges are only found in ${srcDir}/global/ and ${srcDir}/bridges/, so a bridge in ${display}/ would not build ` +
        `(AVX_C07). Use a folder inside one of them, such as ${srcDir}/global/<feature>.`,
      'bridge',
    );
  }
  // The deepest part of the path that exists decides two things: a file there
  // means the folder can never be created, and a symbolic link there can lead
  // out of srcDir although the path itself stays inside it.
  let existing = directory;
  while (!fs.existsSync(existing)) existing = path.dirname(existing);
  if (!fs.statSync(existing).isDirectory()) {
    const file = path.relative(cli.baseDir, existing).replace(/\\/g, '/');
    throw scaffoldDirError(
      existing === directory
        ? `${source} "${value}" is a file, not a folder.`
        : `${source} "${value}" goes through ${file}, which is a file, not a folder.`,
    );
  }
  if (fs.existsSync(sourceRoot) && !isWithin(fs.realpathSync(sourceRoot), fs.realpathSync(existing))) {
    throw scaffoldDirError(
      `${source} "${value}" leads outside the source directory through a symbolic link. Use a folder inside ${srcDir}/.`,
    );
  }
  return { directory, display, custom: true };
}

/**
 * A file's path from srcDir with forward slashes, which is how src/main.app.js
 * imports it: `components/card/card.component.js`.
 * @param {{baseDir: string, config: {srcDir: string}}} cli - Project paths.
 * @param {string} filePath - Absolute path.
 * @returns {string} The srcDir-relative path.
 */
export function sourceRelative(cli, filePath) {
  return path.relative(path.resolve(cli.baseDir, cli.config.srcDir), filePath).replace(/\\/g, '/');
}

/**
 * The specifier src/main.app.js imports `className` from, if it imports it.
 * @param {{baseDir: string, config: {srcDir: string}}} cli - Project paths.
 * @param {string} className - A generated class name (letters and digits only).
 * @returns {string|null} The specifier, such as `./components/card/card.component.js`.
 */
export function mainAppImport(cli, className) {
  const mainPath = path.join(cli.baseDir, cli.config.srcDir, 'main.app.js');
  if (!fs.existsSync(mainPath)) return null;
  const importRegex = new RegExp(
    `^\\s*import\\s+(?:${className}|\\{\\s*${className}\\s*\\})\\s+from\\s+['"]([^'"]+)['"]`,
    'm',
  );
  const match = fs.readFileSync(mainPath, 'utf-8').match(importRegex);
  return match ? match[1] : null;
}

/**
 * Describes scaffold paths without changing the filesystem.
 * @param {{baseDir: string, config: {srcDir: string}}} cli - Project paths.
 * @param {ScaffoldKind} kind - Scaffold kind.
 * @param {string} name - Name accepted by generate and destroy.
 * @param {string|null} [dir] - The `--dir` value, if one was given (see resolveScaffoldDir).
 * @returns {{kind: ScaffoldKind, capitalizedName: string, lowerName: string, directory: string, display: string, custom: boolean, sourcePath: string, testPath: string}} Paths and normalized names.
 */
export function getScaffoldPaths(cli, kind, name, dir = null) {
  const { capitalizedName, folderFileName: lowerName } = parseName(name);
  const folder = resolveScaffoldDir(cli, kind, dir);
  const directory = kind === 'component' ? path.join(folder.directory, lowerName) : folder.directory;
  const display = kind === 'component' ? `${folder.display}/${lowerName}` : folder.display;
  const stem = path.join(directory, `${lowerName}.${kind}`);
  return {
    kind,
    capitalizedName,
    lowerName,
    directory,
    display,
    custom: folder.custom,
    sourcePath: `${stem}.js`,
    testPath: `${stem}.test.js`,
  };
}
