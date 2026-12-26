import fs from 'node:fs';
import path from 'node:path';
import { bold, cyan, gray, green, yellow } from '../colors.js';
import { checkGitStatus, fail } from '../utils.js';
import { getClosestKey } from '../../lib/config.js';
import { OFFICIAL_PLUGINS, findPlugin } from '../plugins/registry.js';
import { mainAppSnippet, missingSideEffectImports, planMainApp, registersPlugin } from '../plugins/mainApp.js';
import { planConfig } from '../plugins/configFile.js';
import { compareVersions, installedManifest, parseVersion, satisfies } from '../plugins/versions.js';
import { detectPackageManager, installArgs, runInstall, snapshotInstallFiles } from '../plugins/packageManager.js';

/** @typedef {import('../plugins/registry.js').OfficialPlugin} OfficialPlugin */

const USAGE = 'Usage: avenx add <plugin> [--dry-run] [--force], or avenx add --list';
const CONFIG_NAME = 'avenx.config.json';
const FLAGS = ['--list', '--dry-run', '-d', '--force', '-f', '--no-color', '--no-colors'];

/**
 * Reads a file that may not exist.
 * @param {string} file - Absolute path.
 * @returns {string|null} Its contents, or null.
 */
function readIfPresent(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

/**
 * Prints lines indented below a message.
 * @param {string[]} lines - The lines.
 * @param {string} [prefix] - What to put in front of each.
 * @returns {void}
 */
function printBlock(lines, prefix = '     ') {
  for (const line of lines) console.log(gray(`${prefix}${line}`.trimEnd()));
}

/**
 * Prints the official plugins, one line each.
 * @returns {void}
 */
function listPlugins() {
  const width = Math.max(...OFFICIAL_PLUGINS.map(({ id }) => id.length));
  console.log(bold(cyan('Official plugins:')));
  for (const { id, packageName, description } of OFFICIAL_PLUGINS) {
    console.log(`  ${green(id.padEnd(width))}  ${description} ${gray(`(${packageName})`)}`);
  }
  console.log(gray('\nAdd one with "avenx add <plugin>".'));
}

/**
 * Reads the command line.
 * @param {string[]} args - Arguments after `add`.
 * @returns {Readonly<OfficialPlugin>|null} The plugin, or null when the mistake has been reported.
 */
function readPluginArgument(args) {
  const unknown = args.find((arg) => arg.startsWith('-') && !FLAGS.includes(arg));
  if (unknown) {
    fail(`Unknown option "${unknown}". ${USAGE}`);
    return null;
  }
  const names = args.filter((arg) => !arg.startsWith('-'));
  if (names.length !== 1) {
    fail(`${names.length === 0 ? 'Name the plugin to add.' : 'Add one plugin at a time.'} ${USAGE}`);
    return null;
  }
  const [name] = names;
  const plugin = findPlugin(name);
  if (plugin) return plugin;

  if (name === 'vite' || name === '@avenx/vite') {
    fail(
      '@avenx/vite is a Vite build plugin. It goes in vite.config.js, not on the application: ' +
        'https://docs.avenx-js.com/cli-reference/vite-plugin/',
    );
    return null;
  }
  const ids = OFFICIAL_PLUGINS.map(({ id }) => id);
  const closest = getClosestKey(name, ids);
  fail(`"${name}" is not an official plugin. Expected one of: ${ids.join(', ')}.`);
  if (closest) console.error(gray(`   Did you mean "avenx add ${closest}"?`));
  return null;
}

/**
 * Finds a JavaScript file under `srcDir`, other than `main.app.js`, that registers the plugin.
 * @param {string} directory - The folder to search.
 * @param {string} mainPath - Absolute path of `main.app.js`.
 * @param {OfficialPlugin} plugin - The plugin.
 * @returns {string|null} The file's absolute path, or null.
 */
function findRegistration(directory, mainPath, plugin) {
  if (!fs.existsSync(directory)) return null;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      const found = entry.name === 'node_modules' ? null : findRegistration(target, mainPath, plugin);
      if (found) return found;
    } else if (entry.isFile() && /(?<!\.test)\.m?js$/.test(entry.name) && target !== mainPath) {
      if (registersPlugin(fs.readFileSync(target, 'utf8'), plugin)) return target;
    }
  }
  return null;
}

/**
 * Compares the plugin a project has with the core it has.
 * @param {object|null} manifest - The installed plugin's `package.json`.
 * @param {string} coreVersion - The installed `avenx-core` version.
 * @returns {string|null} The mismatch, or null when there is none to report.
 */
function versionMismatch(manifest, coreVersion) {
  const range = manifest?.peerDependencies?.['avenx-core'];
  if (range === undefined || satisfies(range, coreVersion) !== false) return null;
  return `${manifest.name} ${manifest.version} needs avenx-core ${range}, and this project has ${coreVersion}.`;
}

/**
 * Whether the project's own `package.json` lists a package.
 * @param {object} manifest - The project's `package.json`.
 * @param {string} name - The package.
 * @returns {boolean} True for any kind of dependency.
 */
function isDeclared(manifest, name) {
  return ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].some(
    (field) => manifest[field]?.[name] !== undefined,
  );
}

/**
 * Plans the configuration edit, or leaves it to the author when the project
 * does not configure Avenx in `avenx.config.json`.
 * @param {string} root - The project root.
 * @param {OfficialPlugin} plugin - The plugin.
 * @returns {{before: string|null, plan: import('../plugins/configFile.js').ConfigPlan}} The file's
 *   contents and the plan.
 */
function planProjectConfig(root, plugin) {
  const before = readIfPresent(path.join(root, CONFIG_NAME));
  const plan = planConfig(before, plugin.config);
  if (before === null && plan.status === 'edit') {
    // With @avenx/vite the configuration is an option in vite.config.js, and a
    // new avenx.config.json would be read by nothing.
    const other = fs.readdirSync(root).find((name) => /^(?:vite|avenx)\.config\.[cm]?[jt]s$/.test(name));
    if (other) plan.status = 'manual';
    if (other) plan.reason = `the project has ${other} and no ${CONFIG_NAME}`;
  }
  return { before, plan };
}

/**
 * Prints the configuration to add by hand.
 * @param {OfficialPlugin} plugin - The plugin.
 * @param {string} reason - Why it is printed.
 * @returns {void}
 */
function printConfigSnippet(plugin, reason) {
  console.log(yellow(`⚠️ ${CONFIG_NAME} was left alone: ${reason}. Add this to your Avenx configuration:`));
  printBlock(JSON.stringify(plugin.config, null, 2).split('\n'));
}

/**
 * Prints the code to add to `main.app.js` by hand.
 * @param {OfficialPlugin} plugin - The plugin.
 * @param {string} mainName - The file's name in messages.
 * @param {string} reason - Why it is printed.
 * @returns {void}
 */
function printMainAppSnippet(plugin, mainName, reason) {
  console.log(yellow(`⚠️ ${mainName} was left alone: ${reason}. Add this yourself:`));
  printBlock(mainAppSnippet(plugin));
}

/**
 * Reports a plugin that is already registered, and what its setup still lacks.
 * Nothing is changed: how a plugin the author registered is set up is theirs.
 * @param {object} project - What is known about the project.
 * @param {OfficialPlugin} project.plugin - The plugin.
 * @param {string} project.where - The file that registers it.
 * @param {string|null} project.mismatch - A version mismatch.
 * @param {string[]} project.missingImports - Modules `main.app.js` does not import.
 * @param {import('../plugins/configFile.js').ConfigPlan} project.config - The configuration plan.
 * @returns {void}
 */
function reportRegistered({ plugin, where, mismatch, missingImports, config }) {
  console.log(green(`✅ ${plugin.packageName} is already registered in ${where}. Nothing was changed.`));
  for (const entry of config.kept) console.log(gray(`   ${CONFIG_NAME} sets ${entry}.`));
  if (mismatch) console.log(yellow(`⚠️ Version mismatch: ${mismatch}`));
  if (missingImports.length > 0) {
    console.log(yellow('⚠️ Its setup is incomplete. The application still has to import:'));
    printBlock(missingImports.map((specifier) => `import '${specifier}';`));
  }
  if (config.status !== 'complete') {
    console.log(yellow(`⚠️ Its setup is incomplete. ${CONFIG_NAME} still needs:`));
    printBlock(JSON.stringify(plugin.config, null, 2).split('\n'));
  }
  if (mismatch || missingImports.length > 0 || config.status !== 'complete') process.exitCode = 1;
}

/**
 * Installs the plugin, and undoes the project-file changes of a failed install.
 * @param {string} root - The project root.
 * @param {OfficialPlugin} plugin - The plugin.
 * @param {{name: import('../plugins/packageManager.js').PackageManagerName, directory: string}} manager - The package manager.
 * @param {string[]} args - Its arguments.
 * @returns {Promise<boolean>} True when the package is installed.
 */
async function install(root, plugin, manager, args) {
  console.log(cyan(`📦 ${manager.name} ${args.join(' ')}\n`));
  const restore = snapshotInstallFiles([root, manager.directory]);
  const problem = await runInstall(root, manager.name, args);
  if (!problem) return true;

  console.error('');
  let restored;
  try {
    restored = restore();
  } catch (err) {
    fail(`${problem} ${plugin.packageName} was not added, and package.json or the lockfile could not be put back.`);
    console.error(gray(`   ${err.message}`));
    return false;
  }
  fail(`${problem} ${plugin.packageName} was not added.`);
  if (restored.length > 0) {
    const names = restored.map((file) => path.relative(root, file).replace(/\\/g, '/'));
    console.error(gray(`   Put back as before the install: ${names.join(', ')}.`));
  }
  console.error(gray(`   Your source and ${CONFIG_NAME} were not touched. node_modules may hold a partial install.`));
  console.error(gray(`   If the package was not found, see ${plugin.guide}#installation for installing it by hand,`));
  console.error(gray(`   then run "avenx add ${plugin.id}" again to wire it.`));
  return false;
}

/**
 * Writes the planned files. If one cannot be written, the ones before it are put back.
 * @param {Array<{file: string, name: string, before: string|null, after: string}>} writes - The planned files.
 * @returns {string|null} What went wrong, or null.
 */
function writeAll(writes) {
  // The install ran in between, and an editor may have saved in that time.
  const changed = writes.find(({ file, before }) => readIfPresent(file) !== before);
  if (changed) return `${changed.name} changed during the install`;
  const done = [];
  try {
    for (const write of writes) {
      done.push(write);
      fs.writeFileSync(write.file, write.after);
    }
    return null;
  } catch (err) {
    for (const { file, before } of done) {
      try {
        if (before === null) fs.rmSync(file, { force: true });
        else fs.writeFileSync(file, before);
      } catch {
        // The first error is the one to report.
      }
    }
    return err.message;
  }
}

/**
 * Handles `avenx add` in a project whose `avenx.config.json` is not valid JSON.
 *
 * The CLI stops on such a file before any command runs. Without it `srcDir` is
 * unknown, so nothing is installed or edited here either, but the author gets
 * the code and the settings to add.
 * @param {string} root - The project root.
 * @param {string[]} args - Arguments after `add`.
 * @returns {boolean} True when the file is invalid and this has been reported.
 */
export function reportUnreadableConfig(root, args) {
  const text = readIfPresent(path.join(root, CONFIG_NAME));
  if (text === null) return false;
  try {
    JSON.parse(text);
    return false;
  } catch (err) {
    if (args.includes('--list') && args.every((arg) => FLAGS.includes(arg))) {
      listPlugins();
      return true;
    }
    const plugin = readPluginArgument(args);
    if (!plugin) return true;
    fail(`${CONFIG_NAME} does not parse: ${err.message}. Nothing was changed.`);
    console.log(
      gray(`   Fix it and run "avenx add ${plugin.id}" again, or install ${plugin.packageName} and add this yourself:`),
    );
    printBlock(mainAppSnippet(plugin));
    if (Object.keys(plugin.config).length > 0) {
      console.log(gray(`\n   In ${CONFIG_NAME}:`));
      printBlock(JSON.stringify(plugin.config, null, 2).split('\n'));
    }
    return true;
  }
}

/**
 * Installs an official plugin and wires it into the project.
 *
 * Every edit is worked out before the package manager runs, and written after
 * it has succeeded, so a failed install leaves the source and the configuration
 * as they were.
 * @param {object} cli - AvenxCLI instance.
 * @param {string[]} args - Arguments after `add`.
 * @returns {Promise<void>}
 */
export async function runAdd(cli, args) {
  if (args.includes('--list') && args.every((arg) => FLAGS.includes(arg))) {
    listPlugins();
    return;
  }
  const plugin = readPluginArgument(args);
  if (!plugin) return;
  const dryRun = args.includes('--dry-run') || args.includes('-d');
  const force = args.includes('--force') || args.includes('-f');

  const root = cli.baseDir;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) ?? {};
  } catch (err) {
    fail(
      err.code === 'ENOENT'
        ? 'No package.json was found. Run this in an Avenx project, or create one with "avenx init".'
        : `package.json cannot be read: ${err.message}`,
    );
    return;
  }

  const core = parseVersion(installedManifest(root, 'avenx-core')?.version);

  const srcDir = path.join(root, cli.config.srcDir);
  const mainPath = path.join(srcDir, 'main.app.js');
  const mainName = path.relative(root, mainPath).replace(/\\/g, '/');
  const mainBefore = readIfPresent(mainPath);
  const main =
    mainBefore === null ? { status: 'manual', reason: 'the file does not exist' } : planMainApp(mainBefore, plugin);
  const { before: configBefore, plan: config } = planProjectConfig(root, plugin);
  const installed = installedManifest(root, plugin.packageName);
  const mismatch = core ? versionMismatch(installed, core.text) : null;

  const elsewhere = main.status === 'registered' ? null : findRegistration(srcDir, mainPath, plugin);
  if (main.status === 'registered' || elsewhere) {
    reportRegistered({
      plugin,
      where: elsewhere ? path.relative(root, elsewhere).replace(/\\/g, '/') : mainName,
      mismatch,
      missingImports: elsewhere ? [] : missingSideEffectImports(mainBefore, plugin),
      config,
    });
    return;
  }

  if (!core) {
    fail("avenx-core is not installed in this project. Install the project's dependencies first, then try again.");
    return;
  }
  if (compareVersions(core.text, plugin.since) < 0) {
    fail(
      `Version mismatch: ${plugin.packageName} needs avenx-core ${plugin.since} or later, and this project has ` +
        `${core.text}. Update avenx-core first. Nothing was changed.`,
    );
    return;
  }

  // The plugins are released in step with the core, each requiring the core it
  // was built against, so the matching version is the core's own.
  const spec = `${plugin.packageName}@${core.text}`;
  const needsInstall = !installed || !isDeclared(manifest, plugin.packageName);
  if (!needsInstall && mismatch) {
    fail(`Version mismatch: ${mismatch} Install ${spec}, then try again. Nothing was changed.`);
    return;
  }
  const manager = needsInstall ? detectPackageManager(root) : null;
  if (manager?.conflict) {
    fail(
      `Cannot tell which package manager this project uses: it has ${manager.conflict.join(' and ')}. ` +
        'Delete the one you do not use, or set "packageManager" in package.json. Nothing was changed.',
    );
    return;
  }
  const managerArgs = manager ? installArgs(manager.name, root, spec) : [];

  const writes = [];
  if (main.status === 'edit') {
    writes.push({ file: mainPath, name: mainName, before: mainBefore, after: main.after, added: main.added });
  }
  if (config.status === 'edit') {
    const file = path.join(root, CONFIG_NAME);
    writes.push({ file, name: CONFIG_NAME, before: configBefore, after: config.after, added: config.added });
  }
  const printRest = () => {
    if (main.status === 'manual') printMainAppSnippet(plugin, mainName, main.reason);
    if (config.status === 'manual') printConfigSnippet(plugin, config.reason);
    for (const entry of config.kept) {
      console.log(
        yellow(`⚠️ ${CONFIG_NAME} already sets ${entry}. That was kept; ${plugin.guide} explains the setting.`),
      );
    }
    // Scripts can rely on 0 meaning that the plugin is wired.
    if (main.status === 'manual' || config.status === 'manual') process.exitCode = 1;
  };

  if (dryRun) {
    const label = '🧪 [Dry Run]';
    if (manager) console.log(`${label} Would run: ${manager.name} ${managerArgs.join(' ')}`);
    else console.log(`${label} ${plugin.packageName} ${installed.version} is already installed.`);
    for (const { name, before, added } of writes) {
      console.log(`${label} Would ${before === null ? 'create' : 'update'}: ${name}`);
      printBlock(added.join('\n').split(/\r?\n/), '     + ');
    }
    printRest();
    return;
  }

  if (!force && !(await checkGitStatus(root))) {
    process.exitCode = 1;
    return;
  }

  if (manager) {
    if (!(await install(root, plugin, manager, managerArgs))) return;
    const added = installedManifest(root, plugin.packageName);
    const problem = added
      ? versionMismatch(added, installedManifest(root, 'avenx-core')?.version ?? core.text)
      : `${manager.name} reported success, but ${plugin.packageName} is not in node_modules.`;
    if (problem) {
      fail(`${problem} The plugin was not wired; package.json and the lockfile keep what ${manager.name} wrote.`);
      return;
    }
    console.log('');
  }

  const problem = writeAll(writes);
  if (problem) {
    fail(`${plugin.packageName} is installed but not wired: ${problem}. Run "avenx add ${plugin.id}" again.`);
    return;
  }

  console.log(green(`✅ ${plugin.packageName} ${needsInstall ? 'installed' : 'was already installed'}`));
  for (const { name, before, added } of writes) {
    console.log(green(`✅ ${before === null ? 'Created' : 'Updated'} ${name}`));
    printBlock(added.join('\n').split(/\r?\n/), '     + ');
  }
  printRest();
  console.log(`\n${bold('Next:')} ${plugin.next}`);
  console.log(gray(`   Guide: ${plugin.guide}`));
}
