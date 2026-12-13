/**
 * @file generateDir.test.js
 * @description `avenx generate --dir` writes a scaffold into a folder the
 * project chooses, imports a component from there, and `avenx destroy` and
 * `avenx generate test` find it again (issue #2313).
 *
 * Before the flag, the generator could only write `src/components/<name>/`, so a
 * project organised by feature moved every component by hand and then fixed the
 * import the generator had written into `src/main.app.js`. The compiler builds a
 * component anywhere under `srcDir`, but it finds pages in `src/pages/` only and
 * bridges in `src/global/` and `src/bridges/` only, so those two kinds are held
 * to the folders that build. Every refusal below exits 1 and writes nothing.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { buildConfigSchema } from '../../lib/configSchema.js';

const bin = fileURLToPath(new URL('../../bin/avenx.js', import.meta.url));
const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-generate-dir-'));
const outside = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-generate-dir-outside-'));

/**
 * Runs the CLI in the test project.
 * @param {...string} args - CLI arguments.
 * @returns {{status: number, output: string}} Exit status and combined output.
 */
function invoke(...args) {
  return invokeIn(root, ...args);
}

/**
 * Runs the CLI in a given project.
 * @param {string} cwd - Project directory.
 * @param {...string} args - CLI arguments.
 * @returns {{status: number, output: string}} Exit status and combined output.
 */
function invokeIn(cwd, ...args) {
  const result = spawnSync(process.execPath, [bin, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

/**
 * Runs the CLI and requires exit 0.
 * @param {...string} args - CLI arguments.
 * @returns {string} Combined output.
 */
function run(...args) {
  const result = invoke(...args);
  assert.equal(result.status, 0, `avenx ${args.join(' ')} should exit 0:\n${result.output}`);
  return result.output;
}

/**
 * Runs the CLI, requires exit 1 with a matching message, and requires that
 * no file in the project was created, changed or removed.
 * @param {RegExp} message - Expected error text.
 * @param {...string} args - CLI arguments.
 * @returns {string} Combined output.
 */
function refuse(message, ...args) {
  const before = snapshot();
  const result = invoke(...args);
  assert.equal(result.status, 1, `avenx ${args.join(' ')} should exit 1:\n${result.output}`);
  assert.match(result.output, message);
  assert.doesNotMatch(result.output, /^\s+at .+:\d+:\d+\)?$/m, 'a refusal is a message, not a stack trace');
  assert.deepEqual(snapshot(), before, `avenx ${args.join(' ')} should write nothing`);
  return result.output;
}

/**
 * Every file in the project except build output, with its content.
 * @param {string} [dir] - Directory to list.
 * @returns {Record<string, string>} Project-relative path to content.
 */
function snapshot(dir = root) {
  const files = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      files[path.relative(root, full).replace(/\\/g, '/')] = `-> ${fs.readlinkSync(full)}`;
    } else if (entry.isDirectory()) {
      if (entry.name !== 'dist') Object.assign(files, snapshot(full));
    } else {
      files[path.relative(root, full).replace(/\\/g, '/')] = fs.readFileSync(full, 'utf8');
    }
  }
  return files;
}

const exists = (relative) => fs.existsSync(path.join(root, relative));
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
const mainApp = () => read('src/main.app.js');
const writeScaffoldConfig = (scaffold) => {
  const config = JSON.parse(read('avenx.config.json'));
  fs.writeFileSync(path.join(root, 'avenx.config.json'), JSON.stringify({ ...config, scaffold }, null, 2));
};

/**
 * Builds the project and requires exit 0.
 * @returns {{output: string, codes: string[]}} Build output and the diagnostic codes in it.
 */
function build() {
  const output = run('build');
  return { output, codes: [...new Set(output.match(/AVX_[A-Z]\d+/g) || [])] };
}

try {
  console.log('🧪 Testing avenx generate --dir...');
  run('init', '--yes');

  // --- a component goes into the feature folder and is imported from there --
  {
    const output = run('generate', 'component', 'Card', '--dir', 'src/features/checkout');
    assert.ok(exists('src/features/checkout/card/card.component.js'));
    assert.ok(exists('src/features/checkout/card/card.component.css'));
    assert.equal(exists('src/components/card'), false, 'nothing is written to src/components/');
    assert.match(output, /Component 'card' generated at src\/features\/checkout\/card\//);
    const main = mainApp();
    assert.ok(main.includes("import Card from './features/checkout/card/card.component.js';"), main);
    assert.ok(main.includes("app.register('Card', Card);"), main);
    assert.equal(main.includes('./components/card/'), false, main);

    const { codes } = build();
    assert.deepEqual(codes, [], 'a component generated with --dir builds without diagnostics');
    console.log('  ✅ component written to src/features/checkout/card/, imported from there, builds clean');
  }

  // --- inline form, an absolute path inside srcDir, and srcDir itself -------
  {
    run('g', 'Results', '--dir=src/features/search', '--with-test');
    assert.ok(exists('src/features/search/results/results.component.js'));
    assert.ok(exists('src/features/search/results/results.component.test.js'));
    assert.ok(mainApp().includes("import Results from './features/search/results/results.component.js';"));

    run('g', 'c', 'Inline', '--dir', path.join(root, 'src', 'features', 'abs'));
    assert.ok(exists('src/features/abs/inline/inline.component.js'));
    assert.ok(mainApp().includes("import Inline from './features/abs/inline/inline.component.js';"));

    run('g', 'Banner', '--dir', 'src', '--no-style');
    assert.ok(exists('src/banner/banner.component.js'));
    assert.equal(exists('src/banner/banner.component.css'), false);
    assert.ok(mainApp().includes("import Banner from './banner/banner.component.js';"));
    console.log('  ✅ --dir=<path>, an absolute path inside srcDir, and srcDir itself');
  }

  // --- dry run names the folder and the import, and writes nothing ---------
  {
    const before = snapshot();
    const output = run('g', 'component', 'Summary', '--dir', 'src/features/checkout', '--dry-run');
    assert.match(output, /src\/features\/checkout\/summary\/summary\.component\.js/);
    assert.match(output, /import Summary from '\.\/features\/checkout\/summary\/summary\.component\.js';/);
    assert.deepEqual(snapshot(), before);
    console.log('  ✅ --dry-run previews the folder and the import without writing');
  }

  // --- without --dir every kind writes where it always has -----------------
  {
    const component = run('g', 'Badge');
    assert.match(component, /generated at src\/components\/badge\//);
    assert.ok(exists('src/components/badge/badge.component.js'));
    assert.ok(mainApp().includes("import Badge from './components/badge/badge.component.js';"));
    assert.match(run('g', 'bridge', 'cart'), /Bridge 'cart' generated at src\/global\/cart\.bridge\.js/);
    assert.match(run('g', 'guard', 'admin'), /import AdminGuard from '\.\/guards\/admin\.guard\.js';/);
    assert.ok(exists('src/guards/admin.guard.js'));
    run('g', 'page', 'Home');
    assert.ok(exists('src/pages/home.page.js'));
    const miss = invoke('generate', 'test', 'Nothing');
    assert.equal(miss.status, 1);
    assert.match(
      miss.output,
      /No component, page, bridge, or guard named 'Nothing' was found\. Checked: src\/components\/nothing\/nothing\.component\.js, src\/pages\/nothing\.page\.js, src\/global\/nothing\.bridge\.js, src\/guards\/nothing\.guard\.js\./,
    );
    console.log('  ✅ without --dir: src/components, src/global, src/guards, src/pages');
  }

  // --- bridges: inside src/global/ or src/bridges/ only --------------------
  {
    const output = run('g', 'bridge', 'session', '--dir', 'src/global/auth');
    assert.ok(exists('src/global/auth/session.bridge.js'));
    assert.match(output, /Bridge 'session' generated at src\/global\/auth\/session\.bridge\.js/);
    assert.match(output, /from '<path>\/global\/auth\/session\.bridge\.js';/);
    run('g', 'bridge', 'theme', '--dir', 'src/bridges/ui');
    assert.ok(exists('src/bridges/ui/theme.bridge.js'));

    refuse(
      /Bridges are only found in src\/global\/ and src\/bridges\/, so a bridge in src\/features\/auth\/ would not build \(AVX_C07\)/,
      'g',
      'bridge',
      'profile',
      '--dir',
      'src/features/auth',
    );
    refuse(/Bridges are only found in/, 'g', 'bridge', 'profile', '--dir', 'src');
    console.log('  ✅ bridges go under src/global/ or src/bridges/; a feature folder is refused (AVX_C07)');
  }

  // --- guards: anywhere in srcDir, with the import hint pointing there -----
  {
    const output = run('g', 'guard', 'auth', '--dir', 'src/features/auth');
    assert.ok(exists('src/features/auth/auth.guard.js'));
    assert.match(output, /Guard 'AuthGuard' generated at src\/features\/auth\/auth\.guard\.js/);
    assert.match(output, /import AuthGuard from '\.\/features\/auth\/auth\.guard\.js';/);
    console.log('  ✅ guard written to src/features/auth/ with a matching import hint');
  }

  // --- what was generated with --dir builds together -----------------------
  {
    const card = 'src/features/checkout/card/card.component.js';
    fs.writeFileSync(
      path.join(root, card),
      `import session from '../../../global/auth/session.bridge.js';\n${read(card)}`,
    );
    fs.appendFileSync(
      path.join(root, 'src/main.app.js'),
      "\nimport AuthGuard from './features/auth/auth.guard.js';\napp.initRouter({ '/': { page: 'Home', guards: [AuthGuard] } });\n",
    );
    const { output } = build();
    assert.doesNotMatch(output, /AVX_C07/);
    assert.match(output, /\[Bridge\] session\b/, 'the bridge in src/global/auth/ is found and bundled');
    console.log('  ✅ the component, the bridge in src/global/auth/ and the guard build together');
  }

  // --- pages refuse --dir, for generate and destroy ------------------------
  {
    refuse(
      /Pages cannot take --dir: the compiler finds pages in src\/pages\/ only/,
      'g',
      'page',
      'Checkout',
      '--dir',
      'src/features/checkout',
    );
    refuse(/Pages cannot take --dir/, 'g', 'p', 'Checkout', '--dir', 'src/pages');
    refuse(/Pages cannot take --dir/, 'destroy', 'page', 'Home', '--dir', 'src/features');
    refuse(/Pages cannot take --dir/, 'generate', 'test', 'page', 'Home', '--dir', 'src/features');
    console.log('  ✅ pages refuse --dir with the reason');
  }

  // --- a path outside srcDir is refused, whatever the kind or command ------
  {
    for (const dir of ['lib/widgets', '..', 'src/../lib', path.join(outside, 'widgets'), '.']) {
      refuse(/is outside the source directory\. Use a folder inside src\//, 'g', 'component', 'Stray', '--dir', dir);
    }
    refuse(/is outside the source directory/, 'g', 'guard', 'stray', '--dir', 'lib');
    refuse(/is outside the source directory/, 'g', 'bridge', 'stray', '--dir', '../global');
    refuse(/is outside the source directory/, 'd', 'component', 'Card', '--dir', 'lib');
    refuse(/is outside the source directory/, 'generate', 'test', 'Card', '--dir', 'lib');
    assert.deepEqual(fs.readdirSync(outside), [], 'nothing is created outside the project');
    assert.equal(exists('src/escape'), false);
    console.log('  ✅ paths outside srcDir are refused for every kind and command');
  }

  // --- a missing, empty, repeated or file --dir is refused -----------------
  {
    refuse(/--dir needs a folder/, 'g', 'Lonely', '--dir');
    refuse(/--dir needs a folder/, 'g', 'Lonely', '--dir=');
    refuse(/--dir needs a folder/, 'g', 'Lonely', '--dir', '--dry-run');
    refuse(/--dir needs a folder/, 'd', 'Card', '--dir');
    refuse(/--dir can only be given once/, 'g', 'Twice', '--dir', 'src/a', '--dir=src/b');
    refuse(/--dir "src\/main\.app\.js" is a file, not a folder/, 'g', 'Filed', '--dir', 'src/main.app.js');
    refuse(
      /--dir "src\/main\.app\.js\/sub" goes through src\/main\.app\.js, which is a file, not a folder/,
      'g',
      'Deep',
      '--dir',
      'src/main.app.js/sub',
    );

    // The check follows symbolic links: a link inside src/ that points out of it is refused.
    const link = path.join(root, 'src', 'escape');
    fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
    try {
      refuse(/leads outside the source directory through a symbolic link/, 'g', 'Leak', '--dir', 'src/escape');
      refuse(
        /leads outside the source directory through a symbolic link/,
        'g',
        'guard',
        'leak',
        '--dir',
        'src/escape/x',
      );
    } finally {
      fs.unlinkSync(link);
    }
    console.log('  ✅ missing, empty, repeated and file values are refused');
  }

  // --- one class name, one import ------------------------------------------
  {
    refuse(
      /src\/main\.app\.js already imports Card from '\.\/features\/checkout\/card\/card\.component\.js'/,
      'g',
      'component',
      'Card',
      '--dir',
      'src/features/search',
    );
    refuse(/already imports Card from/, 'g', 'Card');
    // The same folder again is the existing --force path, and is not refused.
    assert.match(
      run('g', 'Card', '--dir', 'src/features/checkout', '--force', '--dry-run'),
      /\[Dry Run\] No files were written/,
    );
    console.log('  ✅ a second Card in another folder is refused instead of imported twice');
  }

  // --- generate test finds what --dir wrote ---------------------------------
  {
    run('generate', 'test', 'Card', '--dir', 'src/features/checkout');
    assert.ok(exists('src/features/checkout/card/card.component.test.js'));
    run('generate', 'test', 'auth', '--dir', 'src/features/auth');
    assert.ok(exists('src/features/auth/auth.guard.test.js'), 'the guard is found without naming its kind');
    run('generate', 'test', 'bridge', 'session', '--dir', 'src/global/auth');
    assert.ok(exists('src/global/auth/session.bridge.test.js'));
    const missing = invoke('generate', 'test', 'Summary', '--dir', 'src/features/checkout');
    assert.equal(missing.status, 1);
    assert.match(missing.output, /No component or guard named 'Summary' was found\./);
    assert.match(
      missing.output,
      /Checked: src\/features\/checkout\/summary\/summary\.component\.js, src\/features\/checkout\/summary\.guard\.js\./,
    );
    console.log('  ✅ generate test looks in the --dir folder');
  }

  // --- scaffold.componentsDir sets the default for components --------------
  {
    writeScaffoldConfig({ componentsDir: 'src/ui' });
    run('g', 'Chip');
    assert.ok(exists('src/ui/chip/chip.component.js'));
    assert.ok(mainApp().includes("import Chip from './ui/chip/chip.component.js';"));
    run('g', 'Tag', '--dir', 'src/features/search');
    assert.ok(exists('src/features/search/tag/tag.component.js'), '--dir takes precedence over the configuration');
    run('g', 'guard', 'staff');
    assert.ok(exists('src/guards/staff.guard.js'), 'guards keep their folder');
    run('g', 'bridge', 'prefs');
    assert.ok(exists('src/global/prefs.bridge.js'), 'bridges keep their folder');
    run('g', 'page', 'About');
    assert.ok(exists('src/pages/about.page.js'), 'pages keep their folder');
    run('generate', 'test', 'Chip');
    assert.ok(exists('src/ui/chip/chip.component.test.js'), 'generate test follows the configured folder');
    run('destroy', 'component', 'Chip');
    assert.equal(exists('src/ui/chip'), false, 'destroy follows the configured folder');
    assert.equal(mainApp().includes('Chip'), false);
    assert.doesNotMatch(invoke('doctor').output, /Unknown configuration option "scaffold\.componentsDir"/);

    writeScaffoldConfig({ componentsDir: 'lib/ui' });
    refuse(/scaffold\.componentsDir "lib\/ui" is outside the source directory/, 'g', 'Nope');
    for (const [componentsDir, message] of [
      [5, /scaffold\.componentsDir must be a non-empty string or null/],
      ['  ', /scaffold\.componentsDir must be a non-empty string or null/],
      [path.join(root, 'src', 'ui'), /scaffold\.componentsDir must be a relative path/],
    ]) {
      writeScaffoldConfig({ componentsDir });
      refuse(message, 'g', 'Nope');
    }
    writeScaffoldConfig({ componentsDir: null });
    run('g', 'Pill', '--dry-run');

    const validate = new Ajv().compile(buildConfigSchema());
    assert.equal(validate({ scaffold: { componentsDir: 'src/ui' } }), true);
    assert.equal(validate({ scaffold: { componentsDir: null } }), true);
    assert.equal(validate({ scaffold: { componentsDir: 5 } }), false);
    assert.equal(validate({ scaffold: { componentsDir: '  ' } }), false);
    writeScaffoldConfig({});
    console.log('  ✅ scaffold.componentsDir: default for components only, overridden by --dir, validated');
  }

  // --- destroy leaves main.app.js alone when the folder is wrong -----------
  {
    run('g', 'Keeper');
    refuse(
      /Component 'keeper' is not in src\/features\/whatever\/keeper\/, but src\/main\.app\.js imports Keeper from '\.\/components\/keeper\/keeper\.component\.js'\. Nothing was changed\. Run it without --dir\./,
      'd',
      'component',
      'Keeper',
      '--dir',
      'src/features/whatever',
    );
    refuse(
      /imports Results from '\.\/features\/search\/results\/results\.component\.js'\. Nothing was changed\. Pass the folder it was generated in: --dir src\/features\/search\./,
      'd',
      'Results',
    );
    refuse(
      /Guard 'AuthGuard' is not in src\/guards\/, but src\/main\.app\.js imports AuthGuard from '\.\/features\/auth\/auth\.guard\.js'\. Nothing was changed\. Pass the folder it was generated in: --dir src\/features\/auth\./,
      'd',
      'guard',
      'auth',
    );

    // Files deleted by hand while main.app.js still imports them from that folder: cleaned up as before.
    run('g', 'Stale', '--dir', 'src/features/old');
    fs.rmSync(path.join(root, 'src/features/old'), { recursive: true, force: true });
    assert.match(run('d', 'Stale', '--dir', 'src/features/old'), /Cleaned up imports and registrations for 'Stale'/);
    assert.doesNotMatch(mainApp(), /Stale/);
    console.log('  ✅ destroy with the wrong folder changes nothing and names the --dir to use');
  }

  // --- destroy removes what --dir generated ---------------------------------
  {
    const before = snapshot();
    const preview = run('d', 'component', 'Results', '--dir', 'src/features/search', '--dry-run');
    assert.match(preview, /Would delete: src\/features\/search\/results\/results\.component\.js/);
    assert.match(preview, /Would delete: src\/features\/search\/results\/results\.component\.test\.js/);
    assert.deepEqual(snapshot(), before);

    const output = run('destroy', 'component', 'Card', '--dir', 'src/features/checkout');
    assert.match(output, /Component 'card' directory deleted at src\/features\/checkout\/card\//);
    assert.equal(exists('src/features/checkout/card'), false);
    assert.doesNotMatch(mainApp(), /\bCard\b/);

    run('d', 'bridge', 'session', '--dir', 'src/global/auth');
    assert.equal(exists('src/global/auth/session.bridge.js'), false);
    run('d', 'guard', 'auth', '--dir', 'src/features/auth');
    assert.equal(exists('src/features/auth/auth.guard.js'), false);
    refuse(/Bridges are only found in/, 'd', 'bridge', 'theme', '--dir', 'src/features');

    // Destroy finds the component by its folder, so a bridge with the same name
    // and its importer are not taken for references to the component.
    run('g', 'Tree', '--dir', 'src/features/files');
    run('g', 'bridge', 'tree');
    const badge = 'src/components/badge/badge.component.js';
    fs.writeFileSync(path.join(root, badge), `import tree from '../../global/tree.bridge.js';\n${read(badge)}`);
    run('d', 'component', 'Tree', '--dir', 'src/features/files');
    assert.equal(exists('src/features/files/tree'), false);
    assert.ok(exists('src/global/tree.bridge.js'), 'the bridge named tree is left alone');
    console.log('  ✅ destroy finds and removes components, bridges and guards generated with --dir');
  }

  // --- the folder is resolved against the project's srcDir ------------------
  {
    const appRoot = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-generate-dir-app-'));
    try {
      assert.equal(invokeIn(appRoot, 'init', '--yes').status, 0);
      fs.renameSync(path.join(appRoot, 'src'), path.join(appRoot, 'app'));
      const configPath = path.join(appRoot, 'avenx.config.json');
      fs.writeFileSync(
        configPath,
        JSON.stringify({ ...JSON.parse(fs.readFileSync(configPath, 'utf8')), srcDir: 'app' }),
      );

      const generated = invokeIn(appRoot, 'g', 'Widget', '--dir', 'app/features/y');
      assert.equal(generated.status, 0, generated.output);
      assert.ok(fs.existsSync(path.join(appRoot, 'app/features/y/widget/widget.component.js')));
      const main = () => fs.readFileSync(path.join(appRoot, 'app/main.app.js'), 'utf8');
      assert.ok(main().includes("import Widget from './features/y/widget/widget.component.js';"), main());

      const outsideApp = invokeIn(appRoot, 'g', 'Other', '--dir', 'src/features/y');
      assert.equal(outsideApp.status, 1);
      assert.match(outsideApp.output, /is outside the source directory\. Use a folder inside app\//);

      const built = invokeIn(appRoot, 'build');
      assert.equal(built.status, 0, built.output);

      const destroyed = invokeIn(appRoot, 'd', 'component', 'Widget', '--dir', 'app/features/y');
      assert.equal(destroyed.status, 0, destroyed.output);
      assert.equal(fs.existsSync(path.join(appRoot, 'app/features/y/widget')), false);
      assert.doesNotMatch(main(), /Widget/);
      console.log('  ✅ with srcDir "app": --dir app/features/y generates, builds and destroys');
    } finally {
      fs.rmSync(appRoot, { recursive: true, force: true });
    }
  }

  console.log('✅ avenx generate --dir passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
}
