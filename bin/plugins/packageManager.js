import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

/** @typedef {'npm'|'pnpm'|'yarn'|'bun'} PackageManagerName */

/**
 * The lockfiles each package manager writes.
 * @type {Readonly<Record<PackageManagerName, string[]>>}
 */
const LOCKFILES = Object.freeze({
  npm: ['package-lock.json', 'npm-shrinkwrap.json'],
  pnpm: ['pnpm-lock.yaml'],
  yarn: ['yarn.lock'],
  bun: ['bun.lock', 'bun.lockb'],
});

/**
 * The project files an install may write besides `node_modules`.
 * @type {ReadonlyArray<string>}
 */
const INSTALL_FILES = Object.freeze([
  'package.json',
  'pnpm-workspace.yaml',
  '.pnp.cjs',
  '.pnp.loader.mjs',
  ...Object.values(LOCKFILES).flat(),
]);

/**
 * Reads a directory's `package.json`.
 * @param {string} dir - The directory.
 * @returns {object} The manifest, or an empty object when it is missing or invalid.
 */
function readManifest(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) ?? {};
  } catch {
    return {};
  }
}

/**
 * Whether a directory is the root of a workspace.
 * @param {string} dir - The directory.
 * @returns {boolean} True for npm, Yarn, Bun and pnpm workspaces.
 */
function isWorkspaceRoot(dir) {
  return Boolean(readManifest(dir).workspaces) || fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'));
}

/**
 * Finds the package manager a project uses.
 *
 * The lockfile decides. A workspace keeps its lockfile at the root, so the
 * folders above count when they are a workspace root, up to the end of the Git
 * repository; an unrelated lockfile further up does not. `packageManager` in
 * `package.json` settles several lockfiles, or none.
 * @param {string} root - The project root.
 * @returns {{name: PackageManagerName, directory: string}|{conflict: string[]}} The package
 *   manager and the folder that holds the lockfile, or the lockfiles that contradict each other.
 */
export function detectPackageManager(root) {
  const start = path.resolve(root);
  for (let dir = start; ; dir = path.dirname(dir)) {
    const workspace = isWorkspaceRoot(dir);
    if (dir === start || workspace) {
      const field = /^(npm|pnpm|yarn|bun)(?:@|$)/.exec(readManifest(dir).packageManager ?? '')?.[1];
      const found = Object.entries(LOCKFILES)
        .map(([name, files]) => ({ name, files: files.filter((file) => fs.existsSync(path.join(dir, file))) }))
        .filter(({ files }) => files.length > 0);
      if (found.length === 1) return { name: found[0].name, directory: dir };
      if (field) return { name: field, directory: dir };
      if (found.length > 1) return { conflict: found.flatMap(({ files }) => files) };
    }
    if ((workspace && dir !== start) || fs.existsSync(path.join(dir, '.git')) || path.dirname(dir) === dir) {
      return { name: 'npm', directory: start };
    }
  }
}

/**
 * The arguments that add a package to a project.
 *
 * Without install scripts, an install only unpacks files. The flag covers every
 * package the command installs, so the plugin's dependencies cannot run one either.
 * @param {PackageManagerName} name - The package manager.
 * @param {string} root - The project root, where the command runs.
 * @param {string} spec - The package and version, both checked by the caller.
 * @param {object} [options] - How to install.
 * @param {boolean} [options.ignoreScripts] - Do not run the install scripts of any package.
 * @param {string} [options.directory] - The folder that holds the lockfile.
 * @returns {string[]} The arguments.
 */
export function installArgs(name, root, spec, { ignoreScripts = false, directory = root } = {}) {
  const modernYarn = name === 'yarn' && [root, directory].some(isModernYarn);
  const flags = [];
  // pnpm and Yarn 1 refuse to add to a workspace root unless told it is meant.
  if (name === 'pnpm' && fs.existsSync(path.join(root, 'pnpm-workspace.yaml'))) flags.push('-w');
  if (name === 'yarn' && readManifest(root).workspaces && !modernYarn) flags.push('-W');
  // Yarn 2 and later refuse --ignore-scripts, so a wrong guess fails and runs nothing.
  if (ignoreScripts) flags.push(modernYarn ? '--mode=skip-build' : '--ignore-scripts');
  return [name === 'npm' ? 'install' : 'add', ...flags, spec];
}

/**
 * Whether a folder uses Yarn 2 or later, which has other flags than Yarn 1.
 * @param {string} root - The project root or the workspace root.
 * @returns {boolean} True for Yarn 2 and later.
 */
function isModernYarn(root) {
  if (fs.existsSync(path.join(root, '.yarnrc.yml'))) return true;
  if (/^yarn@(?:[2-9]|\d\d)/.test(readManifest(root).packageManager ?? '')) return true;
  try {
    return /^__metadata:/m.test(fs.readFileSync(path.join(root, 'yarn.lock'), 'utf8'));
  } catch {
    return false;
  }
}

/**
 * The program and arguments that start a package manager.
 *
 * On Windows npm, pnpm and Yarn are `.cmd` files, which Node refuses to start
 * directly, so `cmd.exe` is started with them as arguments. That is only safe
 * because no argument contains a character `cmd.exe` interprets: the program and
 * the flags are fixed, and the package's name and version are checked first.
 * @param {PackageManagerName} name - The package manager.
 * @param {string[]} args - Its arguments.
 * @param {string} [platform] - `process.platform`.
 * @param {NodeJS.ProcessEnv} [env] - The environment.
 * @returns {{file: string, args: string[]}} What to spawn, without a shell.
 */
export function installCommand(name, args, platform = process.platform, env = process.env) {
  if (platform !== 'win32') return { file: name, args };
  return { file: env.ComSpec || env.COMSPEC || 'cmd.exe', args: ['/d', '/s', '/c', name, ...args] };
}

/**
 * Runs a package manager in the project and waits for it.
 * @param {string} root - The project root.
 * @param {PackageManagerName} name - The package manager.
 * @param {string[]} args - Its arguments.
 * @returns {Promise<string|null>} Null on success, otherwise what went wrong.
 */
export function runInstall(root, name, args) {
  const command = installCommand(name, args);
  // Ctrl+C reaches the package manager too. Staying alive until it has stopped
  // is what lets the caller put package.json and the lockfile back.
  const wait = () => {};
  process.on('SIGINT', wait);
  return new Promise((resolve) => {
    const child = spawn(command.file, command.args, {
      cwd: root,
      stdio: 'inherit',
      shell: false,
      // Without this, cmd.exe would prefer an npm.cmd lying in the project.
      env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' },
    });
    child.on('error', (err) => {
      resolve(err.code === 'ENOENT' ? `${name} was not found. Is it installed?` : err.message);
    });
    child.on('close', (code, signal) => {
      if (code === 0) resolve(null);
      else resolve(signal ? `${name} was stopped by ${signal}.` : `${name} exited with code ${code}.`);
    });
  }).finally(() => process.off('SIGINT', wait));
}

/** What `avenx add` reads of a package before it installs it. */
const VIEW_FIELDS = ['name', 'version', 'avenx', 'peerDependencies', 'scripts'];
const VIEW_TIMEOUT_MS = 60_000;
const VIEW_MAX_BYTES = 1_000_000;

/**
 * Reads a package's published package.json from the registry, without
 * downloading or installing the package.
 *
 * npm is asked whatever the project's package manager is, because it comes with
 * Node and `npm view` prints the same everywhere. It follows the project's .npmrc.
 * @param {string} root - The project root.
 * @param {string} spec - The package and its version or tag, both checked by the caller.
 * @returns {Promise<{manifest: object}|{problem: string}>} The fields `avenx add` needs, or what
 *   went wrong. The problem can contain text from the registry.
 */
export function viewPackage(root, spec) {
  const command = installCommand('npm', ['view', spec, ...VIEW_FIELDS, '--json']);
  return new Promise((resolve) => {
    const child = spawn(command.file, command.args, {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
      env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' },
      timeout: VIEW_TIMEOUT_MS,
    });
    const chunks = [];
    let size = 0;
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size <= VIEW_MAX_BYTES) chunks.push(chunk);
      else child.kill();
    });
    child.on('error', (err) => {
      resolve({ problem: err.code === 'ENOENT' ? 'npm was not found. Is it installed?' : err.message });
    });
    child.on('close', (code, signal) => {
      if (size > VIEW_MAX_BYTES) return resolve({ problem: 'the answer of the registry is too large.' });
      if (signal) return resolve({ problem: 'npm did not answer in time.' });
      let answer;
      try {
        answer = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        // npm prints nothing for a version that does not exist, or a plain-text error.
      }
      if (Array.isArray(answer) && answer.length === 1) [answer] = answer;
      if (answer?.error) return resolve({ problem: `npm says: ${answer.error.summary ?? answer.error.code}` });
      if (code !== 0) return resolve({ problem: `npm exited with code ${code}.` });
      if (typeof answer?.name !== 'string') return resolve({ problem: 'the registry has no such version.' });
      return resolve({ manifest: answer });
    });
  });
}

/**
 * Remembers the project files an install may write.
 * @param {string[]} directories - The project root and the workspace root.
 * @returns {function(): string[]} Puts changed files back, deletes the ones that did not exist,
 *   and returns the absolute paths it touched.
 */
export function snapshotInstallFiles(directories) {
  const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file) : null);
  const files = [...new Set(directories)].flatMap((dir) => INSTALL_FILES.map((name) => path.join(dir, name)));
  const before = new Map(files.map((file) => [file, read(file)]));
  return () => {
    const restored = [];
    for (const [file, content] of before) {
      const now = read(file);
      if (content === null ? now === null : now !== null && content.equals(now)) continue;
      if (content === null) fs.rmSync(file);
      else fs.writeFileSync(file, content);
      restored.push(file);
    }
    return restored;
  };
}
