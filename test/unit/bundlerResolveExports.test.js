/**
 * Package `exports` resolution has to agree with Node. When it does not, the
 * bundle can contain a file the package deliberately kept private, or a
 * different build of a module than the one the package points at, and both
 * only surface at run time.
 *
 * These tests pin the rules from Node's PACKAGE_EXPORTS_RESOLVE and
 * PATTERN_KEY_COMPARE that the bundler follows, and the diagnostics for a
 * package that was found but does not provide the subpath that was asked for.
 */
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Resolver, ResolveError } from '../../lib/bundler/resolve.js';

console.log('🧪 Testing bundler package exports resolution...');

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-resolve-exports-')));

/**
 * Writes a file, creating parent directories.
 * @param {string} relative - Path relative to the fixture root.
 * @param {string} contents - File contents.
 * @returns {string} The absolute path written.
 */
function write(relative, contents) {
  const full = path.join(root, relative);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, contents);
  return full;
}

/**
 * Resolves a specifier and returns the ResolveError it throws.
 * @param {Resolver} resolver - The resolver under test.
 * @param {string} specifier - The specifier.
 * @param {string} importer - The importing module.
 * @returns {ResolveError} The error.
 */
function failure(resolver, specifier, importer) {
  let resolved = null;
  let thrown = null;
  try {
    resolved = resolver.resolve(specifier, importer);
  } catch (error) {
    thrown = error;
  }
  assert.ok(thrown, `expected "${specifier}" to fail, but it resolved to ${resolved}`);
  if (!(thrown instanceof ResolveError)) throw thrown;
  return thrown;
}

try {
  write('src/main.js', '');

  // The package from the issue: a root entry, a catch-all pattern, a private
  // directory, and a more specific pattern pointing at a different build.
  write(
    'node_modules/pkg/package.json',
    JSON.stringify({
      name: 'pkg',
      type: 'module',
      exports: {
        '.': './dist/index.js',
        './*': './dist/*.js',
        './internal/*': null,
        './features/*.js': './esm/features/*.js',
      },
    }),
  );
  write('node_modules/pkg/dist/index.js', 'export default 0;');
  write('node_modules/pkg/dist/a.js', 'export default 1;');
  write('node_modules/pkg/dist/internal/secret.js', 'export default "secret";');
  write('node_modules/pkg/dist/features/x.js.js', 'export default "cjs";');
  write('node_modules/pkg/esm/features/x.js', 'export default "esm";');

  // Specificity must not depend on the order keys are written in.
  write(
    'node_modules/reordered/package.json',
    JSON.stringify({
      name: 'reordered',
      exports: {
        './features/*.js': './esm/features/*.js',
        './internal/*': null,
        './*': './dist/*.js',
      },
    }),
  );
  write('node_modules/reordered/dist/internal/secret.js', '');
  write('node_modules/reordered/dist/features/x.js.js', '');
  write('node_modules/reordered/esm/features/x.js', '');

  // Equal prefixes: the longer key is the more specific one.
  write(
    'node_modules/trailer/package.json',
    JSON.stringify({ name: 'trailer', exports: { './lib/*': './any/*', './lib/*.css.js': './styles/*.js' } }),
  );
  write('node_modules/trailer/any/a.css.js', '');
  write('node_modules/trailer/styles/a.js', '');

  // Every `*` in the target is replaced, not just the first.
  write(
    'node_modules/locales/package.json',
    JSON.stringify({ name: 'locales', exports: { './locale/*': './locale/*/*.js' } }),
  );
  write('node_modules/locales/locale/fr/fr.js', 'export default "fr";');

  // A `null` reached through a condition also means "not exported".
  write(
    'node_modules/conditional/package.json',
    JSON.stringify({
      name: 'conditional',
      exports: { '.': './index.js', './server': { browser: null, default: './server.js' } },
    }),
  );
  write('node_modules/conditional/index.js', '');
  write('node_modules/conditional/server.js', '');

  // A package without `exports` keeps resolving exactly as before.
  write('node_modules/legacy/package.json', JSON.stringify({ name: 'legacy', main: 'lib/main.js' }));
  write('node_modules/legacy/lib/main.js', '');
  write('node_modules/legacy/lib/deep.js', '');

  const importer = path.join(root, 'src/main.js');
  const pkgDir = path.join(root, 'node_modules/pkg');

  // ------------------------------------------------------ the issue's table ---
  {
    const resolver = new Resolver();
    assert.equal(resolver.resolve('pkg', importer), path.join(pkgDir, 'dist/index.js'), 'pkg');
    assert.equal(resolver.resolve('pkg/a', importer), path.join(pkgDir, 'dist/a.js'), 'pkg/a');
    assert.equal(
      resolver.resolve('pkg/features/x.js', importer),
      path.join(pkgDir, 'esm/features/x.js'),
      'the longest pattern prefix wins over the catch-all',
    );
    console.log('  ✅ Pattern keys are chosen by specificity, as Node does');
  }

  {
    const resolver = new Resolver();
    const dir = path.join(root, 'node_modules/reordered');
    assert.equal(
      resolver.resolve('reordered/features/x.js', importer),
      path.join(dir, 'esm/features/x.js'),
      'specificity, not key order, decides',
    );
    assert.equal(
      resolver.resolve('trailer/lib/a.css.js', importer),
      path.join(root, 'node_modules/trailer/styles/a.js'),
      'with equal prefixes, the longer key wins',
    );
    console.log('  ✅ Specificity is independent of key order and breaks ties by key length');
  }

  // ------------------------------------------------------------------ null ---
  {
    const resolver = new Resolver();
    for (const name of ['pkg', 'reordered']) {
      const error = failure(resolver, `${name}/internal/secret`, importer);
      assert.match(error.reason, new RegExp(`"${name}" was found at `), 'the package is reported as found');
      assert.match(error.reason, /does not export "\.\/internal\/secret"/, 'the subpath is named');
      assert.match(error.reason, /"\.\/internal\/\*"/, 'the null entry responsible is named');
      assert.doesNotMatch(error.reason, /no package named/, 'it is not reported as a missing package');
      assert.equal(error.specifier, `${name}/internal/secret`);
      assert.equal(error.importer, importer);
    }
    console.log('  ✅ A null export stops resolution and names the subpath');
  }

  {
    const resolver = new Resolver();
    assert.equal(resolver.resolve('conditional', importer), path.join(root, 'node_modules/conditional/index.js'));
    const error = failure(resolver, 'conditional/server', importer);
    assert.match(error.reason, /does not export "\.\/server"/, 'a null browser condition is not exported');

    const unlisted = failure(resolver, 'conditional/index.js', importer);
    assert.match(unlisted.reason, /does not export "\.\/index\.js"/, 'an unlisted subpath does not fall back to disk');
    assert.doesNotMatch(unlisted.reason, /no package named/);

    const literalStar = failure(resolver, 'pkg/*', importer);
    assert.match(literalStar.reason, /exports "\.\/\*" as \.\/dist\/\*\.js/, 'literal * is substituted, not exact-matched');
    console.log('  ✅ A null condition target or unlisted subpath is "not exported", not a fall-through');
  }

  // ------------------------------------------------------------- several * ---
  {
    const resolver = new Resolver();
    assert.equal(
      resolver.resolve('locales/locale/fr', importer),
      path.join(root, 'node_modules/locales/locale/fr/fr.js'),
      'every * in the target is replaced',
    );
    console.log('  ✅ Every * in a pattern target is substituted');
  }

  // ---------------------------------------------------- missing subpath error ---
  {
    const resolver = new Resolver();
    const error = failure(resolver, 'pkg/nope', importer);
    assert.doesNotMatch(error.reason, /no package named/, 'a missing subpath is not a missing package');
    assert.match(error.reason, /"pkg" was found at /);
    assert.ok(error.reason.includes(pkgDir), 'the package directory is named');
    assert.match(error.reason, /exports "\.\/nope" as \.\/dist\/nope\.js/, 'the export target is named');
    assert.match(error.reason, /does not exist/);

    const legacyError = failure(resolver, 'legacy/nope', importer);
    assert.doesNotMatch(legacyError.reason, /no package named/, 'also without exports');
    assert.match(legacyError.reason, /"legacy" was found at /);
    assert.match(legacyError.reason, /"\.\/nope"/);

    const stillMissing = failure(resolver, 'not-installed', importer);
    assert.match(stillMissing.reason, /no package named "not-installed"/, 'a missing package keeps its own message');
    console.log('  ✅ A missing subpath is reported as a missing subpath, not a missing package');
  }

  // ------------------------------------------------------------ no exports ---
  {
    const resolver = new Resolver();
    const dir = path.join(root, 'node_modules/legacy');
    assert.equal(resolver.resolve('legacy', importer), path.join(dir, 'lib/main.js'), 'main');
    assert.equal(resolver.resolve('legacy/lib/deep', importer), path.join(dir, 'lib/deep.js'), 'deep paths');
    assert.equal(resolver.resolve('legacy/lib/deep.js', importer), path.join(dir, 'lib/deep.js'), 'with extension');
    console.log('  ✅ Packages without exports resolve as before');
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log('✅ All bundler package exports resolution tests passed!');
