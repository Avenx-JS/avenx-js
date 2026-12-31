import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { bold, cyan, gray, green, yellow } from '../colors.js';
import { checkGitStatus, createPromptSession, fail } from '../utils.js';
import { levenshtein } from '../../lib/config.js';
import { canAsk, colourDiff, unifiedDiff } from './checkFix.js';
import { OFFICIAL_PLUGINS, findPlugin } from '../plugins/registry.js';
import { isPackageName, printable, readPluginManifest, versionMismatch } from '../plugins/manifest.js';
import { mainAppSnippet, missingSideEffectImports, planMainApp, registersPlugin } from '../plugins/mainApp.js';
import { planConfig } from '../plugins/configFile.js';
import { compareVersions, installedManifest, parseVersion } from '../plugins/versions.js';
import {
  detectPackageManager,
  installArgs,
  runInstall,
  snapshotInstallFiles,
  viewPackage,
} from '../plugins/packageManager.js';

/** @typedef {import('../plugins/registry.js').OfficialPlugin} OfficialPlugin */
/** @typedef {import('../plugins/manifest.js').PluginWiring} PluginWiring */

/**
 * The plugin named on the command line.
 * @typedef {object} PluginRequest
 * @property {string} typed - The argument, to repeat in messages.
 * @property {string} packageName - The npm package.
 * @property {string|null} version - The version or tag after `@`, or null.
 * @property {Readonly<OfficialPlugin>|undefined} official - The row of an official plugin.
 */

const USAGE = 'Usage: avenx add <plugin or npm package>[@version] [--dry-run] [--yes] [--force], or avenx add --list';
const CONFIG_NAME = 'avenx.config.json';
const FLAGS = ['--list', '--dry-run', '-d', '--yes', '-y', '--force', '-f', '--no-color', '--no-colors'];
const MANIFEST_DOCS = 'https://docs.avenx-js.com/guides/plugin-authoring/#the-plugin-manifest';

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
  console.log(gray('Other plugins are not listed. Add one that has an Avenx manifest with "avenx add <npm package>".'));
}

/**
 * Reads the command line.
 * @param {string[]} args - Arguments after `add`.
 * @returns {PluginRequest|null} The plugin, or null when the mistake has been reported.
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
  const [typed] = names;
  const at = typed.indexOf('@', 1);
  const name = at === -1 ? typed : typed.slice(0, at);
  const version = at === -1 ? null : typed.slice(at + 1);

  if (name === 'vite' || name === '@avenx/vite') {
    fail(
      '@avenx/vite is a Vite build plugin. It goes in vite.config.js, not on the application: ' +
        'https://docs.avenx-js.com/cli-reference/vite-plugin/',
    );
    return null;
  }
  const official = findPlugin(name);
  // Both end up in the arguments of a package manager, so nothing but a name
  // and a version or tag gets through: no option, path, address or range.
  if (!official && !isPackageName(name)) {
    fail(`"${printable(typed)}" is neither an official plugin nor the name of an npm package.`);
    return null;
  }
  if (version !== null && !parseVersion(version) && !/^[a-z][a-z0-9.-]{0,49}$/i.test(version)) {
    fail(`"${printable(version)}" is neither an exact version nor a tag such as "latest".`);
    return null;
  }
  // One letter away from an official name is a typo far more often than another
  // package, and installing whatever has that name would be a bad surprise.
  const near = OFFICIAL_PLUGINS.find(({ id }) => levenshtein(name.replace(/^@avenx\//, ''), id) === 1);
  if (!official && near && version === null) {
    fail(`"${name}" is not an official plugin. Did you mean "avenx add ${near.id}"?`);
    console.error(gray(`   If you do mean the npm package of that name, run "avenx add ${name}@latest".`));
    return null;
  }
  return {
    typed,
    packageName: official?.packageName ?? name,
    version: parseVersion(version)?.text ?? version,
    official,
  };
}

/**
 * Reads the wiring from a package.json, and reports a package that has none.
 * @param {object} manifest - The package's package.json.
 * @param {PluginRequest} request - What the user asked for.
 * @returns {PluginWiring|null} The wiring, or null when the problem has been reported.
 */
function readWiring(manifest, request) {
  const { packageName, official } = request;
  const label = `${packageName} ${printable(manifest.version ?? '')}`.trim();
  if (manifest.name !== packageName) {
    fail(`The package.json of ${packageName} has another name. Nothing was changed.`);
    return null;
  }
  const result = readPluginManifest(manifest);
  if (result.wiring) return result.wiring;
  if (result.missing) {
    fail(`${label} has no "avenx.plugin" manifest in its package.json, so it cannot be wired. Nothing was changed.`);
    if (official) {
      console.error(gray('   It was published before the official plugins had one. Update avenx-core and the plugin,'));
      console.error(gray(`   or install and register it by hand: ${official.guide}#installation`));
    } else {
      console.error(gray('   If it is an Avenx plugin, install and register it as its README describes.'));
      console.error(gray(`   Its author can make this command work: ${MANIFEST_DOCS}`));
    }
    return null;
  }
  fail(`The "avenx.plugin" manifest of ${label} is not valid. Nothing was changed.`);
  for (const problem of result.problems.slice(0, 10)) console.error(gray(`   ${problem}.`));
  return null;
}

/**
 * Reads the wiring of a package that is not installed, and reports a failure.
 * @param {string} root - The project root.
 * @param {PluginRequest} request - What the user asked for.
 * @param {string} spec - The package and version to look up.
 * @returns {Promise<{plugin: PluginWiring, scripts: string[]}|null>} The wiring and the package's
 *   install scripts, or null when the problem has been reported.
 */
async function lookUpWiring(root, request, spec) {
  const { manifest, problem } = await viewPackage(root, spec);
  if (problem) {
    const by = request.official
      ? `see ${request.official.guide}#installation for installing it by hand`
      : 'install it by hand';
    fail(`${spec} could not be looked up: ${printable(problem).replace(/\.?$/, '.')} Nothing was changed.`);
    console.error(
      gray('   Its manifest has to be read before anything is installed. If the registry cannot be reached,'),
    );
    console.error(gray(`   ${by}, then run "avenx add ${request.typed}" again to wire it.`));
    return null;
  }
  const plugin = readWiring(manifest, request);
  if (!plugin) return null;
  const scripts = ['preinstall', 'install', 'postinstall'].filter((name) => manifest.scripts?.[name]);
  return { plugin, scripts };
}

/**
 * Finds a JavaScript file under `srcDir`, other than `main.app.js`, that registers the plugin.
 * @param {string} directory - The folder to search.
 * @param {string} mainPath - Absolute path of `main.app.js`.
 * @param {PluginWiring} plugin - The plugin.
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
 * @param {PluginWiring} plugin - The plugin.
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
 * @param {PluginWiring} plugin - The plugin.
 * @param {string} reason - Why it is printed.
 * @returns {void}
 */
function printConfigSnippet(plugin, reason) {
  console.log(yellow(`⚠️ ${CONFIG_NAME} was left alone: ${reason}. Add this to your Avenx configuration:`));
  printBlock(JSON.stringify(plugin.config, null, 2).split('\n'));
}

/**
 * Prints the code to add to `main.app.js` by hand.
 * @param {PluginWiring} plugin - The plugin.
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
 * @param {PluginWiring} project.plugin - The plugin.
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
 * Puts package.json and the lockfile back, and says so.
 * @param {string} root - The project root.
 * @param {function(): string[]} restore - From {@link snapshotInstallFiles}.
 * @param {string} problem - Why.
 * @param {string} packageName - The package that was not added.
 * @returns {boolean} False when a file could not be put back.
 */
function undoInstall(root, restore, problem, packageName) {
  let restored;
  try {
    restored = restore();
  } catch (err) {
    fail(`${problem} ${packageName} was not added, and package.json or the lockfile could not be put back.`);
    console.error(gray(`   ${err.message}`));
    return false;
  }
  fail(`${problem} ${packageName} was not added.`);
  if (restored.length > 0) {
    const names = restored.map((file) => path.relative(root, file).replace(/\\/g, '/'));
    console.error(gray(`   Put back as before the install: ${names.join(', ')}.`));
  }
  return true;
}

/**
 * Installs the plugin, and undoes the project-file changes of a failed install.
 * @param {string} root - The project root.
 * @param {PluginRequest} request - What the user asked for.
 * @param {{name: import('../plugins/packageManager.js').PackageManagerName, directory: string}} manager - The package manager.
 * @param {string[]} args - Its arguments.
 * @returns {Promise<(function(string): boolean)|null>} Undoes the install for the reason it is
 *   given, or null when the install failed and this has been reported.
 */
async function install(root, request, manager, args) {
  console.log(cyan(`📦 ${manager.name} ${args.join(' ')}\n`));
  const restore = snapshotInstallFiles([root, manager.directory]);
  const problem = await runInstall(root, manager.name, args);
  const undo = (reason) => undoInstall(root, restore, reason, request.packageName);
  if (!problem) return undo;

  console.error('');
  if (!undo(problem)) return null;
  console.error(gray(`   Your source and ${CONFIG_NAME} were not touched. node_modules may hold a partial install.`));
  const { guide } = request.official ?? {};
  console.error(gray(`   You can install the package by hand${guide ? ` (${guide}#installation)` : ''},`));
  console.error(gray(`   then run "avenx add ${request.typed}" again to wire it.`));
  return null;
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
 * The plugin as it is installed, when that is what the user asked for.
 * @param {string} root - The project root.
 * @param {PluginRequest} request - What the user asked for.
 * @param {object} manifest - The project's `package.json`.
 * @returns {object|null} The installed package.json, or null when the package has to be installed.
 */
function findInstalled(root, request, manifest) {
  const installed = installedManifest(root, request.packageName);
  if (!installed || !isDeclared(manifest, request.packageName)) return null;
  return request.version === null || request.version === installed.version ? installed : null;
}

/**
 * The package and version to look up and install.
 * @param {PluginRequest} request - What the user asked for.
 * @param {string} coreVersion - The installed `avenx-core` version.
 * @returns {string} The package with a version or tag.
 */
function specOf({ packageName, version, official }, coreVersion) {
  // The official plugins are released in step with the core, each requiring the
  // core it was built against, so the matching version is the core's own.
  return `${packageName}@${version ?? (official ? coreVersion : 'latest')}`;
}

/**
 * Handles `avenx add` in a project whose `avenx.config.json` is not valid JSON.
 *
 * The CLI stops on such a file before any command runs. Without it `srcDir` is
 * unknown, so nothing is installed or edited here either, but the author gets
 * the code and the settings to add.
 * @param {string} root - The project root.
 * @param {string[]} args - Arguments after `add`.
 * @returns {Promise<boolean>} True when the file is invalid and this has been reported.
 */
export async function reportUnreadableConfig(root, args) {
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
    const request = readPluginArgument(args);
    if (!request) return true;
    fail(`${CONFIG_NAME} does not parse: ${err.message}. Nothing was changed.`);
    console.error(gray(`   Fix it and run "avenx add ${request.typed}" again.`));
    const installed = installedManifest(root, request.packageName);
    const core = parseVersion(installedManifest(root, 'avenx-core')?.version);
    let plugin = null;
    if (installed) plugin = readWiring(installed, request);
    else if (core) plugin = (await lookUpWiring(root, request, specOf(request, core.text)))?.plugin;
    if (!plugin) return true;
    console.log(gray(`   Or install ${plugin.packageName} and add this yourself:`));
    printBlock(mainAppSnippet(plugin));
    if (Object.keys(plugin.config).length > 0) {
      console.log(gray(`\n   In ${CONFIG_NAME}:`));
      printBlock(JSON.stringify(plugin.config, null, 2).split('\n'));
    }
    return true;
  }
}

/**
 * Prints what is about to happen, before anything does.
 * @param {object} changes - The plan.
 * @param {PluginWiring} changes.plugin - The plugin.
 * @param {boolean} changes.dryRun - Show diffs, and say that nothing is done.
 * @param {string|null} changes.command - The install command, or null when the package is installed.
 * @param {string[]} changes.scripts - The install scripts of the package that will not run.
 * @param {Array<{name: string, before: string|null, after: string, added: string[]}>} changes.writes - The edits.
 * @returns {void}
 */
function printSummary({ plugin, dryRun, command, scripts, writes }) {
  const label = dryRun ? '🧪 [Dry Run] Would ' : '   ';
  const verb = (text) => label + (dryRun ? text : text[0].toUpperCase() + text.slice(1));
  if (!dryRun) console.log(bold(`${plugin.packageName} ${plugin.version} will be added:`));
  if (command) console.log(verb(`run: ${command}`));
  else console.log(`${dryRun ? '🧪 [Dry Run] ' : '   '}${plugin.packageName} ${plugin.version} is already installed.`);
  if (scripts.length > 0) {
    console.log(yellow(`⚠️ The package has install scripts (${scripts.join(', ')}). They will not be run.`));
  }
  for (const { name, before, after, added } of writes) {
    console.log(verb(`${before === null ? 'create' : 'update'}: ${name}`));
    if (dryRun) process.stdout.write(colourDiff(unifiedDiff(name, before ?? '', after)));
    else printBlock(added.join('\n').split(/\r?\n/), '     + ');
  }
}

/**
 * Asks before adding a plugin that is not an official one.
 *
 * Without a terminal nobody can answer, and the command goes on as the other
 * commands do: whoever wrote the script has named the package.
 * @param {string} packageName - The package.
 * @returns {Promise<boolean>} True to go on.
 */
async function confirmThirdParty(packageName) {
  if (!canAsk() && process.env.AVENX_FORCE_INTERACTIVE !== 'true') return true;
  console.log(`\n${packageName} is not an official plugin. Its code will be part of your application.`);
  const session = createPromptSession();
  const answer = await session.question('Do you want to proceed? (y/N) ');
  session.close();
  if ((answer ?? '').trim().toLowerCase() === 'y') return true;
  console.log(gray('Operation cancelled. Nothing was changed.'));
  return false;
}

/**
 * Checks that an install delivered the plugin whose manifest was shown.
 * @param {string} root - The project root.
 * @param {PluginWiring} plugin - What the registry said.
 * @param {string} coreVersion - The `avenx-core` version before the install.
 * @returns {string|null} The problem, or null.
 */
function checkDelivered(root, plugin, coreVersion) {
  const { wiring } = readPluginManifest(installedManifest(root, plugin.packageName));
  const mismatch = wiring && versionMismatch(wiring, installedManifest(root, 'avenx-core')?.version ?? coreVersion);
  if (mismatch) return mismatch;
  // The registry keeps a copy of the manifest beside the package, and nothing
  // makes the two agree. Only what was shown may be applied.
  if (isDeepStrictEqual(wiring, plugin)) return null;
  return `The installed ${plugin.packageName} has another manifest than the registry showed for it.`;
}

/**
 * Installs a plugin and wires it into the project, from the manifest it publishes.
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
  const request = readPluginArgument(args);
  if (!request) return;
  const { packageName, official } = request;
  const dryRun = args.includes('--dry-run') || args.includes('-d');
  const force = args.includes('--force') || args.includes('-f');
  const yes = args.includes('--yes') || args.includes('-y');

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
  const installed = findInstalled(root, request, manifest);
  let plugin;
  let scripts = [];
  if (installed) {
    plugin = readWiring(installed, request);
    if (!plugin) return;
  } else {
    if (!core) {
      fail("avenx-core is not installed in this project. Install the project's dependencies first, then try again.");
      return;
    }
    if (official && compareVersions(core.text, official.since) < 0) {
      fail(
        `Version mismatch: ${packageName} needs avenx-core ${official.since} or later, and this project has ` +
          `${core.text}. Update avenx-core first. Nothing was changed.`,
      );
      return;
    }
    const found = await lookUpWiring(root, request, specOf(request, core.text));
    if (!found) return;
    ({ plugin, scripts } = found);
  }
  const mismatch = core ? versionMismatch(plugin, core.text) : null;

  const srcDir = path.join(root, cli.config.srcDir);
  const mainPath = path.join(srcDir, 'main.app.js');
  const mainName = path.relative(root, mainPath).replace(/\\/g, '/');
  const mainBefore = readIfPresent(mainPath);
  const main =
    mainBefore === null ? { status: 'manual', reason: 'the file does not exist' } : planMainApp(mainBefore, plugin);
  const { before: configBefore, plan: config } = planProjectConfig(root, plugin);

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
  if (mismatch) {
    fail(`Version mismatch: ${mismatch} Nothing was changed.`);
    const fitting = official ? core.text : '<version>';
    console.error(gray(`   Add a version that fits with "avenx add ${packageName}@${fitting}", or change avenx-core.`));
    return;
  }
  const manager = installed ? null : detectPackageManager(root);
  if (manager?.conflict) {
    fail(
      `Cannot tell which package manager this project uses: it has ${manager.conflict.join(' and ')}. ` +
        'Delete the one you do not use, or set "packageManager" in package.json. Nothing was changed.',
    );
    return;
  }
  // The exact version whose manifest was read, not the tag it was found by.
  const spec = `${packageName}@${plugin.version}`;
  const how = { ignoreScripts: !official, directory: manager?.directory };
  const managerArgs = manager ? installArgs(manager.name, root, spec, how) : [];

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
      const why = plugin.guide ? `${plugin.guide} explains the setting.` : 'the plugin asks for another value.';
      console.log(yellow(`⚠️ ${CONFIG_NAME} already sets ${entry}. That was kept; ${why}`));
    }
    // Scripts can rely on 0 meaning that the plugin is wired.
    if (main.status === 'manual' || config.status === 'manual') process.exitCode = 1;
  };

  const command = manager ? `${manager.name} ${managerArgs.join(' ')}` : null;
  printSummary({ plugin, dryRun, command, scripts: official ? [] : scripts, writes });
  if (dryRun) {
    printRest();
    return;
  }

  if (!yes && !official && !(await confirmThirdParty(packageName))) {
    process.exitCode = 1;
    return;
  }
  if (!force && !yes && !(await checkGitStatus(root))) {
    process.exitCode = 1;
    return;
  }

  console.log('');
  if (manager) {
    const undo = await install(root, request, manager, managerArgs);
    if (!undo) return;
    if (!installedManifest(root, packageName)) {
      fail(
        `${manager.name} reported success, but ${packageName} is not in node_modules. ` +
          `The plugin was not wired; package.json and the lockfile keep what ${manager.name} wrote.`,
      );
      return;
    }
    const problem = checkDelivered(root, plugin, core.text);
    if (problem) {
      undo(problem);
      console.error(gray(`   The plugin was not wired. node_modules still holds the package until the next install.`));
      return;
    }
    console.log('');
  }

  const problem = writeAll(writes);
  if (problem) {
    fail(`${packageName} is installed but not wired: ${problem}. Run "avenx add ${request.typed}" again.`);
    return;
  }

  console.log(green(`✅ ${packageName} ${manager ? 'installed' : 'was already installed'}`));
  for (const { name, before } of writes) console.log(green(`✅ ${before === null ? 'Created' : 'Updated'} ${name}`));
  printRest();
  if (plugin.postInstall) console.log(`\n${bold('Next:')} ${plugin.postInstall}`);
  if (plugin.guide) console.log(gray(`   Guide: ${plugin.guide}`));
}
