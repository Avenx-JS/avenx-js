import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { validateComponentName } from '../utils.js';
import loadConfig from '../../lib/config.js';
import { runWizard } from '../wizard.js';
import { CONFIG_SCHEMA_REF, readScaffoldFile } from './scaffoldFiles.js';
import { bold, cyan, green, red, gray } from '../colors.js';
import { failProcess } from '../fatal.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));

/**
 * Reads the optional project name from the arguments of `avenx init`.
 *
 * `avenx init` scaffolds into the current directory; `avenx init my-app`
 * creates `./my-app` and scaffolds into it, as other scaffolders do. Any
 * further word is refused rather than discarded: `init` used to accept and
 * ignore extra words, which scattered a project across the current directory
 * and exited 0.
 * @param {string[]} args - The arguments passed after `init`.
 * @returns {string|null} The project name, or null to use the current directory.
 * @throws {never} Exits the process with code 1 when more than one name is given.
 */
function projectNameFrom(args) {
  const flagsWithValues = ['--layout', '--style'];
  const names = [];

  for (let i = 0; i < (args || []).length; i++) {
    const arg = args[i];
    if (arg.startsWith('-')) {
      // If it is a flag that takes a value in the next argument, skip the next argument.
      if (flagsWithValues.includes(arg)) {
        i++;
      }
    } else {
      names.push(arg);
    }
  }

  if (names.length > 1) {
    console.error(red(`avenx init takes at most one project name (got "${names.join('", "')}").`));
    process.exit(1);
  }

  return names[0] || null;
}

/**
 * Checks the directory `avenx init <name>` will create before anything is
 * written: the name must follow the rules of the other scaffold commands, and
 * an existing directory must be empty unless `--force` is given.
 * @param {string} name - The project name.
 * @param {boolean} force - Whether `--force` was given.
 * @returns {string} The absolute path of the project directory.
 * @throws {never} Exits the process with code 1 when the name or the target is refused.
 */
function projectDirectoryFor(name, force) {
  const result = validateComponentName(name);
  if (!result.valid) {
    console.error(red(`❌ Error: Invalid project name "${name}".`));
    console.error(gray(`   ${result.reason}`));
    process.exit(1);
  }

  const target = path.resolve(process.cwd(), name);
  if (fs.existsSync(target)) {
    if (!fs.statSync(target).isDirectory()) {
      console.error(red(`❌ Error: "${name}" already exists and is not a directory.`));
      process.exit(1);
    }
    if (!force && fs.readdirSync(target).length > 0) {
      console.error(red(`❌ Error: "${name}" already exists and is not empty.`));
      console.error(gray('   Pass --force to scaffold into it anyway.'));
      process.exit(1);
    }
  }
  return target;
}

/**
 * Probes whether `cwd` is already inside a git work tree.
 * @param {string} cwd - Directory to inspect.
 * @returns {{missing: boolean, inside: boolean}}
 */
function gitWorkTreeState(cwd) {
  // --dry-run does not create a named project directory, so probe its parent.
  const probe = fs.existsSync(cwd) ? cwd : path.dirname(cwd);
  try {
    const output = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: probe,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return { missing: false, inside: output.trim() === 'true' };
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.status === 127)) {
      return { missing: true, inside: false };
    }
    return { missing: false, inside: false };
  }
}

/**
 * Initializes a repository in the scaffolded project, or explains why not.
 *
 * Git being absent, or the directory already being inside a repository, is a
 * note rather than an error: scaffolding has already succeeded. `--dry-run`
 * reports the commands and runs none of them.
 * @param {string} cwd - Project directory.
 * @param {(message: string) => void} report - Writes a progress line, including dry-run labels.
 * @param {boolean} dryRun - Preview without running git.
 * @returns {void}
 */
function initializeGitRepository(cwd, report, dryRun) {
  const state = gitWorkTreeState(cwd);
  if (state.missing) {
    report(gray('   Git is unavailable; skipped initializing a repository.'));
    return;
  }
  if (state.inside) {
    report(gray('   Already inside a git repository; skipped initializing one.'));
    return;
  }
  if (dryRun) {
    report('Would run: git init');
    report('Would run: git add -A');
    report('Would run: git commit -m "Initial commit from avenx init"');
    return;
  }
  try {
    const options = { cwd, stdio: 'ignore' };
    execFileSync('git', ['init'], options);
    execFileSync('git', ['add', '-A'], options);
    execFileSync('git', ['commit', '-m', 'Initial commit from avenx init'], options);
    report('  Created: git repository');
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.status === 127)) {
      report(gray('   Git is unavailable; skipped initializing a repository.'));
      return;
    }
    report(gray('   Could not complete the git commit; set user.name and user.email, then commit.'));
  }
}

/**
 * Initializes a new Avenx project structure.
 * @param {object} cli - AvenxCLI instance.
 * @param {string[]} [args] - CLI arguments.
 * @param {boolean} [dryRun] - Preview the scaffold without writing files.
 * @param {boolean} [gitFlag] - Whether `--git` was passed.
 */
export async function initProject(cli, args = [], dryRun = false, gitFlag = false) {
  const writeFile = (target, content) => {
    if (!dryRun) fs.writeFileSync(target, typeof content === 'string' ? content.replace(/\r\n/g, '\n') : content);
  };
  const makeDirectory = (target) => (dryRun ? !fs.existsSync(target) : fs.mkdirSync(target, { recursive: true }));
  const report = (message) =>
    console.log(
      dryRun
        ? `🧪 [Dry Run] ${message.trim().replace('Created:', 'Would create:').replace('Updated:', 'Would update:')}`
        : message,
    );

  const projectName = projectNameFrom(args);
  const projectDir = projectName
    ? projectDirectoryFor(projectName, args.includes('--force') || args.includes('-f'))
    : null;

  if (
    !dryRun &&
    !args.includes('--force') &&
    !args.includes('-f') &&
    fs.existsSync(path.join(projectDir || cli.baseDir, 'avenx.config.json'))
  ) {
    console.error(
      red('avenx.config.json already exists. Use --force to reinitialize it, or avenx init <name> for a new project.'),
    );
    failProcess();
    return;
  }

  const { stylePreprocessor, layoutTemplate, isInteractive, initGit: wizardGit } = await runWizard(args);
  const initGit = gitFlag || wizardGit;

  if (projectDir) {
    // Everything below writes under cli.baseDir, and the package.json name is
    // taken from its last segment, so it matches the directory.
    if (makeDirectory(projectDir) && dryRun) report(`Created: ${projectName}/`);
    cli.baseDir = projectDir;
    cli.config = loadConfig(projectDir);
  }

  report(
    bold(cyan(`🚀 Initializing new Avenx-JS project (Style: ${stylePreprocessor}, Layout: ${layoutTemplate})...`)),
  );

  // Write avenx.config.json if preprocessor option is configured
  const configPath = path.join(cli.baseDir, 'avenx.config.json');
  let userConfig = {};

  if (fs.existsSync(configPath)) {
    try {
      userConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    } catch {
      userConfig = {};
    }
  }

  userConfig.$schema ??= CONFIG_SCHEMA_REF;
  userConfig.style = {
    ...userConfig.style,
    preprocessor: stylePreprocessor,
  };

  const configExisted = fs.existsSync(configPath);
  writeFile(configPath, JSON.stringify(userConfig, null, 2) + '\n');
  if (!configExisted) {
    report('  Created: avenx.config.json');
  } else {
    report('  Updated: avenx.config.json');
  }
  cli.config = { ...cli.config, ...userConfig };

  const dirs = [
    `${cli.config.srcDir}/components`,
    `${cli.config.srcDir}/pages`,
    `${cli.config.srcDir}/global`,
    `${cli.config.srcDir}/guards`,
    cli.config.distDir,
    '.vscode',
  ];

  dirs.forEach((dir) => {
    const fullPath = path.join(cli.baseDir, dir);
    const created = makeDirectory(fullPath);
    if (created) {
      report(`  Created: ${dir}`);
    }
  });

  // Create initial .vscode files
  const jsConfigPath = path.join(cli.baseDir, '.vscode/jsconfig.json');
  if (!fs.existsSync(jsConfigPath)) {
    const template = readScaffoldFile(cli, '.vscode/jsconfig.json');
    writeFile(jsConfigPath, template);
    report('  Created: .vscode/jsconfig.json');
  }

  // Teaches the editor's HTML mode about Avenx's own tags, which is what turns
  // component files from "markup the editor does not understand" into files
  // with completion and hover documentation. Referenced by settings.json.
  const htmlDataPath = path.join(cli.baseDir, '.vscode/avenx.html-data.json');
  if (!fs.existsSync(htmlDataPath)) {
    const template = readScaffoldFile(cli, '.vscode/avenx.html-data.json');
    writeFile(htmlDataPath, template);
    report('  Created: .vscode/avenx.html-data.json');
  }

  const settingsPath = path.join(cli.baseDir, '.vscode/settings.json');
  if (!fs.existsSync(settingsPath)) {
    const template = readScaffoldFile(cli, '.vscode/settings.json');
    writeFile(settingsPath, template);
    report('  Created: .vscode/settings.json');
  }

  // Create initial index.html
  const indexHtmlPath = path.join(cli.baseDir, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    writeFile(indexHtmlPath, readScaffoldFile(cli, 'index.html'));
    report('  Created: index.html');
  }

  // Create initial main.app.js
  const mainAppPath = path.join(cli.baseDir, cli.config.srcDir, 'main.app.js');
  if (!fs.existsSync(mainAppPath)) {
    if (layoutTemplate === 'routing') {
      writeFile(
        mainAppPath,
        "import { AvenxApp } from 'avenx-core/runtime';\n" +
        "import Navbar from './components/navbar/navbar.component.js';\n\n" +
        "const app = new AvenxApp({ target: '#app' });\n\n" +
        "app.register('Navbar', Navbar);\n\n" +
        'app.initRouter({\n' +
        "  '': 'Home',\n" +
        "  '#/about': 'About',\n" +
        '});\n',
      );
    } else {
      writeFile(
        mainAppPath,
        "import { AvenxApp } from 'avenx-core/runtime';\n\nconst app = new AvenxApp({ target: '#app' });\n",
      );
    }
    report(`  Created: ${cli.config.srcDir}/main.app.js`);
  }

  if (layoutTemplate === 'routing') {
    const homePageJsPath = path.join(cli.baseDir, cli.config.srcDir, 'pages', 'home.page.js');
    const homePageCssPath = path.join(cli.baseDir, cli.config.srcDir, 'pages', 'home.page.css');
    const aboutPageJsPath = path.join(cli.baseDir, cli.config.srcDir, 'pages', 'about.page.js');
    const aboutPageCssPath = path.join(cli.baseDir, cli.config.srcDir, 'pages', 'about.page.css');

    const navbarDir = path.join(cli.baseDir, cli.config.srcDir, 'components', 'navbar');
    if (!fs.existsSync(navbarDir)) {
      makeDirectory(navbarDir);
    }
    const navbarJsPath = path.join(navbarDir, 'navbar.component.js');
    const navbarCssPath = path.join(navbarDir, 'navbar.component.css');

    // Write Home page
    if (!fs.existsSync(homePageJsPath)) {
      writeFile(
        homePageJsPath,
        '<state title="Home" />\n\n' +
        '<Navbar />\n\n' +
        '<div @css pageContainer>\n' +
        '  <h1>{{ title }} Page</h1>\n' +
        '  <p>Welcome to the home page of your new Avenx application!</p>\n' +
        '  <p>This layout template demonstrates hash-based routing using AvenxRouter.</p>\n' +
        '</div>\n',
      );
      report(`  Created: ${cli.config.srcDir}/pages/home.page.js`);
    }
    if (!fs.existsSync(homePageCssPath)) {
      writeFile(
        homePageCssPath,
        '<@css>\n' +
        '  pageContainer {\n' +
        '    padding: 20px;\n' +
        '    font-family: sans-serif;\n' +
        '    max-width: 800px;\n' +
        '    margin: 0 auto;\n' +
        '  }\n' +
        '</@css>\n\n',
      );
      report(`  Created: ${cli.config.srcDir}/pages/home.page.css`);
    }

    // Write About page
    if (!fs.existsSync(aboutPageJsPath)) {
      writeFile(
        aboutPageJsPath,
        '<state title="About" />\n\n' +
        '<Navbar />\n\n' +
        '<div @css pageContainer>\n' +
        '  <h1>{{ title }} Page</h1>\n' +
        '  <p>Welcome to the about page.</p>\n' +
        '</div>\n',
      );
      report(`  Created: ${cli.config.srcDir}/pages/about.page.js`);
    }
    if (!fs.existsSync(aboutPageCssPath)) {
      writeFile(
        aboutPageCssPath,
        '<@css>\n' +
        '  pageContainer {\n' +
        '    padding: 20px;\n' +
        '    font-family: sans-serif;\n' +
        '    max-width: 800px;\n' +
        '    margin: 0 auto;\n' +
        '  }\n' +
        '</@css>\n\n',
      );
      report(`  Created: ${cli.config.srcDir}/pages/about.page.css`);
    }

    // Write Navbar component
    if (!fs.existsSync(navbarJsPath)) {
      writeFile(
        navbarJsPath,
        '<state activeRoute="" />\n\n' +
        '<action name="onMount">\n' +
        "    this.state.activeRoute = window.location.hash || '#/';\n" +
        '</action>\n\n' +
        '<nav>\n' +
        '  <@css container />\n' +
        "  <a @css link href=\"#/\" aria-current=\"{{ activeRoute === '#/' ? 'page' : '' }}\">Home</a>\n" +
        "  <a @css link href=\"#/about\" aria-current=\"{{ activeRoute === '#/about' ? 'page' : '' }}\">About</a>\n" +
        '</nav>\n',
      );
      report(`  Created: ${cli.config.srcDir}/components/navbar/navbar.component.js`);
    }
    if (!fs.existsSync(navbarCssPath)) {
      writeFile(
        navbarCssPath,
        '<@global>\n' +
        '  @def primary #6366f1;\n' +
        '  @def dark #1e1b4b;\n' +
        '  @def gray #e2e8f0;\n' +
        '</@global>\n\n' +
        '<@css>\n' +
        '  container {\n' +
        '    display: flex;\n' +
        '    gap: 1.5rem;\n' +
        '    padding: 1rem 2rem;\n' +
        '    background: @dark;\n' +
        '    border-bottom: 2px solid @primary;\n' +
        '  }\n\n' +
        '  link {\n' +
        '    color: white;\n' +
        '    text-decoration: none;\n' +
        '    font-weight: 500;\n' +
        '    font-family: sans-serif;\n' +
        '    &:hover {\n' +
        '      color: @primary;\n' +
        '    }\n' +
        '  }\n' +
        '</@css>\n\n',
      );
      report(`  Created: ${cli.config.srcDir}/components/navbar/navbar.component.css`);
    }
  }

  // Create or update package.json
  const packageJsonPath = path.join(cli.baseDir, 'package.json');
  if (!fs.existsSync(packageJsonPath)) {
    const projectName =
      path
        .basename(cli.baseDir)
        .toLowerCase()
        .replace(/[^a-z0-9-_]/g, '') || 'avenx-app';
    const packageContent = {
      name: projectName,
      version: '1.0.0',
      type: 'module',
      scripts: {
        dev: 'avenx serve',
        build: 'avenx build',
        serve: 'avenx serve',
      },
      dependencies: {
        'avenx-core': `^${packageJson.version}`,
      },
    };
    writeFile(packageJsonPath, JSON.stringify(packageContent, null, 2) + '\n');
    report('   Created: package.json');
  } else {
    try {
      const existingPkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
      if (existingPkg.type !== 'module') {
        existingPkg.type = 'module';
        writeFile(packageJsonPath, JSON.stringify(existingPkg, null, 2) + '\n');
        report('   Updated: package.json (set type: module)');
      }
    } catch {
      // If parsing fails, leave the file as is
    }
  }

  // Create initial .gitignore
  const gitignorePath = path.join(cli.baseDir, '.gitignore');

  if (!fs.existsSync(gitignorePath)) {
    writeFile(gitignorePath, readScaffoldFile(cli, '.gitignore'));
    report('  Created: .gitignore');
  }
  // Create initial .prettierrc
  const prettierPath = path.join(cli.baseDir, '.prettierrc');

  if (!fs.existsSync(prettierPath)) {
    const template = readScaffoldFile(cli, '.prettierrc');

    writeFile(prettierPath, template);

    report('  Created: .prettierrc');
  }

  // After every file is written, so a git failure cannot leave a
  // half-scaffolded project. The success line stays last.
  if (initGit) {
    initializeGitRepository(cli.baseDir, report, dryRun);
  }

  // Last, so the success line is the last thing printed. It used to be
  // followed by another "Created:" line, which reads as work continuing after
  // the command claimed to be finished.
  if (dryRun) {
    console.log('🧪 [Dry Run] No files were written.');
  } else {
    console.log(green('✅ Project initialized successfully!'));
  }
  if (projectName && !dryRun) {
    report(gray(`   Next: cd ${projectName}`));
  }
  if (isInteractive) {
    process.stdin.pause();
  }
}
