import path from 'path';
import { fileURLToPath } from 'url';
import loadConfig, { getClosestKey } from '../lib/config.js';
import { loadEnv } from '../lib/env.js';
import { checkGitStatus, fail, validateComponentName } from './utils.js';
import { createSeverityFormatter, cyan, gray, red } from './colors.js';
import { initProject } from './commands/init.js';
import { runAdd } from './commands/add.js';
import { generateComponent, generatePage, generateBridge, generateGuard, generateTest } from './commands/generate.js';
import { destroyComponent, destroyPage, destroyBridge, destroyGuard } from './commands/destroy.js';
import { buildProject, cleanProject, checkProject } from './commands/build.js';
import { runFormat } from './commands/format.js';
import { serveProject, watchProject } from './commands/serve.js';
import { printHelp } from './commands/help.js';
import { runDoctor } from './commands/doctor.js';
import { runInspect } from './commands/inspect.js';
import { runStats } from './commands/stats.js';
import { runEnv } from './commands/env.js';
import { explainDiagnostic, listDiagnostics } from './commands/explain.js';
import { runTrace } from './commands/trace.js';
import { runAtlas, runQuery } from './commands/atlas.js';
import { SCAFFOLD_KINDS } from './scaffoldPaths.js';

/**
 * The scaffold kinds `generate` and `destroy` accept as their first argument.
 * @type {string[]}
 */
const SCAFFOLD_TYPES = ['component', 'c', 'page', 'p', 'bridge', 'guard'];
const GENERATE_TYPES = [...SCAFFOLD_TYPES, 'test'];

/**
 * Refuses a scaffold command whose type is not one this CLI knows.
 *
 * `avenx g <name>` is the documented shorthand for generating a component, so
 * an unrecognised first argument is normally a name. It cannot be a name when a
 * second positional argument follows it: `avenx g pge home` can only have meant
 * `avenx g page home`, and reading it as the shorthand created a component
 * called "pge", registered it in `src/main.app.js`, discarded "home" and exited
 * 0.
 * @param {string} command - The command being run, for the message.
 * @param {string} type - The first positional argument.
 * @param {string|undefined} name - The second positional argument, if any.
 * @returns {boolean} True when the command should not proceed.
 */
function refuseUnknownScaffoldType(command, type, name) {
  const isDestroy = command === 'd' || command === 'destroy';
  const types = isDestroy ? SCAFFOLD_TYPES : GENERATE_TYPES;
  if (!name || types.includes(type)) return false;

  const verb = isDestroy ? 'remove' : 'scaffold';
  const closest = getClosestKey(type, types);

  console.error(red(`❌ Error: Unknown type "${type}".`));
  console.error(gray(`   Expected one of: component, page, bridge, guard${isDestroy ? '' : ', test'}.`));
  if (closest) {
    console.error(gray(`   Did you mean "avenx ${command} ${closest} ${name}"?`));
  }
  console.error(
    gray(`   To ${verb} a component called "${type}", run "avenx ${command} ${type}" with no second argument.`),
  );
  process.exitCode = 1;
  return true;
}
/**
 * Refuses a scaffold command whose name is invalid, contains whitespace,
 * starts with a digit, or attempts directory traversal.
 * @param {string} command The command being run ('g' or 'd').
 * @param {string} name The component/item name to validate.
 * @returns {boolean} True when the command should not proceed.
 */
function refuseInvalidScaffoldName(command, name) {
  if (!name) return false;

  const result = validateComponentName(name);
  if (!result.valid) {
    console.error(red(`❌ Error: Invalid name "${name}".`));
    console.error(gray(`   ${result.reason}`));
    process.exitCode = 1;
    return true;
  }

  return false;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const findProjectRoot = loadConfig.findProjectRoot;

/**
 * Every command name and alias the CLI dispatches on.
 *
 * Used only to suggest a correction for a mistyped command, so an entry missing
 * here costs a suggestion rather than a command.
 * @type {string[]}
 */
export const KNOWN_COMMANDS = [
  'init',
  'generate',
  'g',
  'destroy',
  'd',
  'add',
  'build',
  'b',
  'clean',
  'check',
  'lint',
  'doctor',
  'env',
  'explain',
  'inspect',
  'i',
  'stats',
  's',
  'atlas',
  'impact',
  'why',
  'trace',
  'serve',
  'watch',
  'w',
  'format',
  'help',
];

/**
 * Commands from other tools that people type out of habit, mapped to the Avenx
 * command that does the same job. Edit distance cannot find these: `dev` is
 * closer to `env` (and to the one-letter `d`) than to `serve`.
 * @type {Record<string, string>}
 */
const COMMAND_SYNONYMS = {
  dev: 'serve',
};

/**
 * Picks the command to suggest for one the CLI does not recognise.
 *
 * One-letter aliases are only considered when the typed command is itself one
 * letter. A single character is within edit distance of almost any short word,
 * so ranking `d` against `dev` offered the alias for `destroy` — a command that
 * deletes files — as the fix for a typo.
 * @param {string} command - The command as typed.
 * @returns {string|null} The suggested command, or null when nothing is close.
 */
export function suggestCommand(command) {
  const typed = command.toLowerCase();
  if (Object.hasOwn(COMMAND_SYNONYMS, typed)) return COMMAND_SYNONYMS[typed];
  const candidates = typed.length > 1 ? KNOWN_COMMANDS.filter((name) => name.length > 1) : KNOWN_COMMANDS;
  return getClosestKey(typed, candidates);
}

/**
 * Reports a command the CLI does not recognise, with a correction when one is near.
 * @param {string} command - The command as typed.
 * @returns {void}
 */
function reportUnknownCommand(command) {
  const closest = suggestCommand(command);
  console.error(red(`Unknown command: "${command}"`));
  if (closest) {
    console.error(gray(`Did you mean "avenx ${closest}"?`));
  }
  console.error('');
}

/**
 * Avenx CLI - Command Line Interface router for Avenx-JS.
 */
export class AvenxCLI {
  /**
   * Creates an instance of AvenxCLI.
   * Initializes the base directory and framework directory paths.
   * @param {object} [options]
   */
  constructor(options = {}) {
    this.baseDir = options.baseDir || findProjectRoot(process.cwd());
    // Snapshot before loading so `env --json` can tell process values from .env values.
    this.preloadedEnvKeys = new Set(Object.keys(process.env));
    loadEnv(this.baseDir);
    this.frameworkDir = path.join(__dirname, '..');
    this.loadedProjectConfig = loadConfig(this.baseDir);
    this.config = { ...this.loadedProjectConfig, ...options };
    // Tint compiler warnings yellow and errors red for every command that compiles
    // (build, check, watch, serve). Stays inert when colors are unsupported.
    this.config.logging = { ...this.config.logging, formatter: createSeverityFormatter() };
  }

  /**
   * Serves the project on specified port and host.
   * @param {number} port
   * @param {string} host
   * @param {boolean|string} [open] - Whether to open the browser, or a path to open.
   */
  serveProject(port, host, open) {
    return serveProject(this, port, host, open);
  }

  /**
   * Executes a given CLI command with provided arguments.
   * @param {string} command - The command to run (e.g., 'init', 'generate', 'build', 'serve', 'help').
   * @param {string[]} args - Additional arguments for the command.
   */
  async run(command, args = []) {
    if (args.includes('--help')) {
      printHelp();
      return;
    }

    const dryRun = args.includes('--dry-run') || args.includes('-d');
    const force = args.includes('--force') || args.includes('-f');
    const withTest = args.includes('--with-test') || (this.config.scaffold?.test ?? false);
    const noTest = args.includes('--no-test');
    const noStyle = args.includes('--no-style') || this.config.scaffold?.style === false;

    if (['build', 'b', 'check', 'lint'].includes(command) && (args.includes('--quiet') || args.includes('-q'))) {
      // Keep warnings visible: the error threshold would hide them as well.
      this.config.logging = { ...this.config.logging, level: 'warn' };
    }

    // `avenx build` is production by default; `--dev` opts out. `--prod` is
    // accepted so a script can state the intent it relies on. `serve` and
    // `watch` are development unless the flag says otherwise.
    const explicitDev = args.includes('--dev') || args.includes('--development');
    const explicitProd = args.includes('--prod') || args.includes('--production');

    // `--csp-strict` is additive to the mode rather than a mode of its own. A
    // CSP-strict development build is the case that makes the flag worth
    // having: `avenx serve` is where the interpreter -- and with it the last
    // `new Function` -- used to be unavoidable, and a developer whose target
    // deployment forbids 'unsafe-eval' wants to find out at their desk rather
    // than in a staging security review.
    if (args.includes('--csp-strict')) {
      this.config.csp = { ...(this.config.csp || {}), strict: true };
    }
    if (explicitDev) {
      this.config.mode = 'development';
    } else if (explicitProd) {
      this.config.mode = 'production';
    } else if (command === 'serve' || command === 'watch' || command === 'w') {
      this.config.mode = 'development';
    }

    let templateName = this.config.scaffold?.template ?? null;
    const templateIndex = args.findIndex((arg) => arg === '--template' || arg === '-t');
    if (templateIndex !== -1 && templateIndex + 1 < args.length) {
      templateName = args[templateIndex + 1];
    } else {
      const templateInline = args.find((arg) => arg.startsWith('--template=') || arg.startsWith('-t='));
      if (templateInline) {
        templateName = templateInline.split('=').slice(1).join('=');
      }
    }

    // `--dir <path>` / `--dir=<path>`: the folder generate and destroy use. Read
    // for those commands only, so no other command starts ignoring a `--dir`.
    const scaffoldCommand = ['generate', 'g', 'destroy', 'd'].includes(command);
    const dirFlags = scaffoldCommand
      ? args.flatMap((arg, idx) => (arg === '--dir' || arg.startsWith('--dir=') ? [idx] : []))
      : [];
    const dirArgs = new Set(dirFlags);
    let scaffoldDir = null;
    let scaffoldDirProblem = null;
    for (const idx of dirFlags) {
      const inline = args[idx] !== '--dir';
      const value = inline ? args[idx].slice('--dir='.length) : args[idx + 1];
      if (!inline && value !== undefined && !value.startsWith('-')) dirArgs.add(idx + 1);
      if (!value || (!inline && value.startsWith('-'))) {
        scaffoldDirProblem =
          '--dir needs a folder, relative to the project root (for example --dir src/features/checkout).';
      } else {
        scaffoldDir = value;
      }
    }
    if (dirFlags.length > 1) {
      scaffoldDirProblem = '--dir can only be given once.';
    }

    const filteredArgs = args.filter(
      (arg, idx) =>
        !dirArgs.has(idx) &&
        arg !== '--dry-run' &&
        arg !== '-d' &&
        arg !== '--force' &&
        arg !== '-f' &&
        arg !== '--no-color' &&
        arg !== '--no-colors' &&
        arg !== '--quiet' &&
        arg !== '-q' &&
        arg !== '--dev' &&
        arg !== '--development' &&
        arg !== '--prod' &&
        arg !== '--production' &&
        arg !== '--template' &&
        arg !== '-t' &&
        !(templateIndex !== -1 && idx === templateIndex + 1) &&
        !arg.startsWith('--template=') &&
        !arg.startsWith('-t=') &&
        arg !== '--with-test' &&
        arg !== '--csp-strict' &&
        arg !== '--no-test' &&
        arg !== '--no-style',
    );
    const type = filteredArgs[0];
    const name = filteredArgs[1];

    switch (command) {
      case 'init':
        if (!force && !dryRun) {
          const proceed = await checkGitStatus(this.baseDir);
          if (!proceed) {
            // Declining is a refusal to run, not a successful no-op. Exiting 0
            // here made `avenx build && deploy` deploy whatever was already in
            // dist/, which contradicts the documented contract that build exits
            // 0 only on a successful build.
            process.exit(1);
          }
        }
        await initProject(this, args, dryRun, args.includes('--git'));
        break;
      case 'generate':
      case 'g': {
        if (!force) {
          const proceed = await checkGitStatus(this.baseDir);
          if (!proceed) {
            process.exit(1);
          }
        }
        if (refuseUnknownScaffoldType('g', type, name)) {
          break;
        }

        if (type === 'test' && filteredArgs.length > 3) {
          fail('Too many arguments. Usage: avenx generate test [<kind>] <name>.');
          break;
        }
        const testKind = type === 'test' && filteredArgs.length === 3 ? name : null;
        if (testKind !== null && !SCAFFOLD_KINDS.includes(testKind)) {
          fail(`Unknown test kind "${testKind}". Expected one of: ${SCAFFOLD_KINDS.join(', ')}.`);
          break;
        }
        const targetName = testKind !== null ? filteredArgs[2] : GENERATE_TYPES.includes(type) ? name : type;
        if (refuseInvalidScaffoldName('g', targetName)) {
          break;
        }
        if (scaffoldDirProblem) {
          fail(scaffoldDirProblem);
          break;
        }

        try {
          if (type === 'test') {
            generateTest(this, targetName, dryRun, force, templateName, testKind, scaffoldDir);
          } else if (type === 'bridge') {
            generateBridge(this, name, dryRun, force, templateName, scaffoldDir);
          } else if (type === 'guard') {
            generateGuard(this, name, dryRun, force, templateName, scaffoldDir);
          } else if (type === 'page' || type === 'p') {
            generatePage(this, name, dryRun, force, templateName, noStyle, withTest, noTest, scaffoldDir);
          } else if (type === 'component' || type === 'c') {
            generateComponent(this, name, dryRun, force, templateName, withTest, noTest, noStyle, scaffoldDir);
          } else {
            generateComponent(this, type, dryRun, force, templateName, withTest, noTest, noStyle, scaffoldDir);
          }
        } catch (err) {
          // A named template that does not exist, or a --dir the generator refuses, is a user error:
          // report it and exit 1, nothing was written.
          if (err?.code !== 'AVENX_TEMPLATE_NOT_FOUND' && err?.code !== 'AVENX_SCAFFOLD_DIR') throw err;
          fail(err.message);
        }
        break;
      }
      case 'destroy':
      case 'd': {
        if (!force) {
          const proceed = await checkGitStatus(this.baseDir);
          if (!proceed) {
            process.exit(1);
          }
        }
        if (refuseUnknownScaffoldType('d', type, name)) {
          break;
        }

        const targetDestroyName = SCAFFOLD_TYPES.includes(type) ? name : name || type;
        if (refuseInvalidScaffoldName('d', targetDestroyName)) {
          break;
        }
        if (scaffoldDirProblem) {
          fail(scaffoldDirProblem);
          break;
        }

        try {
          if (type === 'bridge') {
            destroyBridge(this, name, dryRun, force, scaffoldDir);
          } else if (type === 'guard') {
            destroyGuard(this, name, dryRun, force, scaffoldDir);
          } else if (type === 'page' || type === 'p') {
            destroyPage(this, name, dryRun, force, scaffoldDir);
          } else if (type === 'component' || type === 'c') {
            destroyComponent(this, name, dryRun, force, scaffoldDir);
          } else {
            destroyComponent(this, name || type, dryRun, force, scaffoldDir);
          }
        } catch (err) {
          // A --dir that destroy refuses is a user error: report it and exit 1, nothing was deleted.
          if (err?.code !== 'AVENX_SCAFFOLD_DIR') throw err;
          fail(err.message);
        }
        break;
      }
      case 'add':
        await runAdd(this, args);
        break;
      case 'build':
      case 'b':
        if (!force) {
          const proceed = await checkGitStatus(this.baseDir);
          if (!proceed) {
            // Declining is a refusal to run, not a successful no-op. Exiting 0
            // here made `avenx build && deploy` deploy whatever was already in
            // dist/, which contradicts the documented contract that build exits
            // 0 only on a successful build.
            process.exit(1);
          }
        }
        buildProject(this, {
          codeSplitting: args.includes('--code-splitting') || args.includes('--split') ? true : undefined,
        });
        break;
      case 'clean':
        cleanProject(this, dryRun);
        break;
      case 'check':
      case 'lint':
        await checkProject(this, args);
        break;
      case 'doctor':
        if (
          args.some(
            (arg) => !['--json', '-j', '--fix', '--dry-run', '-d', '--no-color', '--no-colors'].includes(arg),
          ) ||
          (dryRun && !args.includes('--fix'))
        ) {
          console.error('Usage: avenx doctor [--json] [--fix [--dry-run]]');
          process.exitCode = 1;
          break;
        }
        runDoctor(this, args.includes('--json') || args.includes('-j'), { fix: args.includes('--fix'), dryRun });
        break;
      case 'env':
        runEnv(this, args);
        break;
      case 'inspect':
      case 'i':
        runInspect(this, args);
        break;
      case 'stats':
      case 's':
        await runStats(this, args);
        break;
      case 'serve': {
        // Recording is opt-in and development-only. It is read here rather
        // than from config alone so that turning it on is always a visible,
        // deliberate act at the command line.
        this.traceEnabled = args.includes('--trace');
        const portIdx = args.findIndex(
          (a) => a === '--port' || a === '-p' || a.startsWith('--port=') || a.startsWith('-p='),
        );
        const hostIdx = args.findIndex(
          (a) => a === '--host' || a === '-h' || a.startsWith('--host=') || a.startsWith('-h='),
        );
        const certIdx = args.findIndex((a) => a === '--cert' || a.startsWith('--cert='));
        const keyIdx = args.findIndex((a) => a === '--key' || a.startsWith('--key='));
        if (args.includes('--https')) this.config.server.https = true;
        for (const [name, idx] of [
          ['cert', certIdx],
          ['key', keyIdx],
        ]) {
          if (idx === -1) continue;
          const value = args[idx].includes('=') ? args[idx].slice(args[idx].indexOf('=') + 1) : args[idx + 1];
          if (!value || value.startsWith('--') || value.trim() === '') {
            throw new Error(`--${name} requires a file path`);
          }
          this.config.server[name] = value;
        }
        // `--open` opens the root; a value opens that URL fragment instead, so
        // a developer working on one route does not click back to it on each
        // restart. A bare flag followed by the positional port stays valid:
        // `serve 8080 --open` must not read "8080" as a path.
        const openIdx = args.findIndex(
          (a) => a === '--open' || a === '-o' || a.startsWith('--open=') || a.startsWith('-o='),
        );
        let open = this.config.server?.open ?? false;
        let openValueIdx = -1;
        if (openIdx !== -1) {
          const arg = args[openIdx];
          const inline = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : '';
          const next = args[openIdx + 1];
          const value =
            inline || (next && !next.startsWith('-') && !/^\d+$/.test(next) ? next : '');
          open = value || true;
          if (value && !inline) openValueIdx = openIdx + 1;
        }

        if (args.includes('--no-live-reload') || args.includes('--live-reload=false')) {
          this.config.server.liveReload = false;
        }

        // The overlay rides on the live-reload channel, so turning live reload
        // off turns the overlay off with it; the flag is for keeping the
        // reloads while silencing the overlay.
        if (args.includes('--no-error-overlay') || args.includes('--error-overlay=false')) {
          this.config.server.errorOverlay = false;
        }

        // The positional port is the first bare argument that is not itself the
        // value of a flag. Only args[0] used to be considered, so any leading
        // flag — `serve --trace 8080`, `serve --open 8080` — silently fell back
        // to the default port.
        const flagValueIndexes = new Set();
        for (const idx of [portIdx, hostIdx, certIdx, keyIdx, openValueIdx]) {
          if (idx !== -1 && !args[idx].includes('=')) {
            flagValueIndexes.add(idx + 1);
          }
        }
        const positionalPort = args.find(
          (arg, idx) => !arg.startsWith('-') && !flagValueIndexes.has(idx) && /^\d+$/.test(arg.trim()),
        );

        const rawPortVal =
          portIdx !== -1
            ? args[portIdx].includes('=')
              ? args[portIdx].split('=').slice(1).join('=')
              : args[portIdx + 1]
            : (positionalPort ?? null);
        const rawPort = rawPortVal?.replace(/[^0-9]/g, '');
        const port = rawPort
          ? parseInt(rawPort, 10)
          : (process.env.PORT ? parseInt(String(process.env.PORT).replace(/[^0-9]/g, ''), 10) : null) ||
            this.config.server?.port ||
            3000;

        const rawHostVal =
          hostIdx !== -1
            ? args[hostIdx].includes('=')
              ? args[hostIdx].split('=').slice(1).join('=')
              : args[hostIdx + 1]
            : (this.config.server?.host ?? null);
        const host = rawHostVal ? String(rawHostVal).trim().replace(/\/+$/g, '') : 'localhost';

        this.serveProject(port, host, open);
        break;
      }
      case 'watch':
      case 'w':
        console.log(cyan(`👀 Watching for changes in ${this.config.srcDir}/...\n`));
        buildProject(this, { watch: true });
        watchProject(this, { mode: 'watch' });
        process.on('SIGINT', () => {
          console.log(`\n${gray('Stopping watch...')}`);
          process.exit(0);
        });
        break;
      case 'format':
        runFormat(this, args);
        break;
      case 'trace':
        runTrace(this, args);
        break;
      case 'atlas':
        runAtlas(this, args);
        break;
      case 'impact':
        runQuery(this, args, 'in');
        break;
      case 'why':
        runQuery(this, args, 'out');
        break;
      case 'explain': {
        const asJson = args.includes('--json');
        if (args.includes('--list')) {
          listDiagnostics(args, asJson);
          break;
        }
        const codeArg = args.find((a) => !a.startsWith('-'));
        explainDiagnostic(this, codeArg, asJson);
        break;
      }
      case 'help':
        printHelp();
        break;
      default:
        // No command at all is a request for help, and exits 0. An
        // *unrecognised* command is a mistake, and used to do the same thing --
        // so `avenx buidl` printed the help text and exited 0, which meant
        // `avenx buidl && deploy` deployed whatever was already in dist/. A
        // mistyped command now says so and exits non-zero.
        if (!command || command.startsWith('-')) {
          printHelp();
          break;
        }
        reportUnknownCommand(command);
        printHelp();
        process.exit(1);
    }
  }
}
