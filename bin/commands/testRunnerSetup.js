import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { cyan, green, gray } from '../colors.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frameworkPackage = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8'));

const VITEST_CONFIG_NAMES = [
  'vitest.config.js',
  'vitest.config.mjs',
  'vitest.config.cjs',
  'vitest.config.ts',
  'vitest.config.mts',
  'vitest.config.cts',
];

export const VITEST_CONFIG_CONTENT =
  "import { defineConfig } from 'vitest/config';\n" +
  "import avenx from '@avenx/vite';\n\n" +
  'export default defineConfig({\n' +
  '  plugins: [avenx()],\n' +
  "  test: { environment: 'happy-dom' },\n" +
  '});\n';

const REQUIRED_DEV_DEPS = {
  '@avenx/vite': `^${frameworkPackage.version}`,
  'happy-dom': frameworkPackage.devDependencies['happy-dom'],
  vitest: frameworkPackage.devDependencies.vitest,
};

/**
 * Inspects the project and determines what test-runner setup is missing.
 * @param {string} baseDir - Project root directory.
 * @returns {{
 *   needsConfig: boolean,
 *   configPath: string,
 *   pkgPath: string,
 *   pkg: object|null,
 *   addedTestScript: boolean,
 *   addedDevDeps: string[],
 * }}
 */
function planTestRunnerSetup(baseDir) {
  const hasExistingConfig = VITEST_CONFIG_NAMES.some((name) => fs.existsSync(path.join(baseDir, name)));
  const configPath = path.join(baseDir, 'vitest.config.js');
  const pkgPath = path.join(baseDir, 'package.json');

  let pkg = null;
  let addedTestScript = false;
  const addedDevDeps = [];

  if (fs.existsSync(pkgPath)) {
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    } catch {
      pkg = null;
    }
  }

  if (pkg && typeof pkg === 'object') {
    if (!pkg.scripts || typeof pkg.scripts.test !== 'string' || pkg.scripts.test.trim() === '') {
      addedTestScript = true;
    }

    const existingDeps = {
      ...(pkg.dependencies || {}),
      ...(pkg.devDependencies || {}),
    };

    for (const dep of Object.keys(REQUIRED_DEV_DEPS)) {
      if (!Object.prototype.hasOwnProperty.call(existingDeps, dep)) {
        addedDevDeps.push(dep);
      }
    }
  }

  return {
    needsConfig: !hasExistingConfig,
    configPath,
    pkgPath,
    pkg,
    addedTestScript,
    addedDevDeps,
  };
}

/**
 * Configures Vitest (`vitest.config.js`, `"test"` script, and `devDependencies`)
 * the first time the CLI generates a test file. Never overwrites existing config
 * or scripts, and never runs `npm install`.
 * @param {object} cli - The CLI instance.
 * @param {{ dryRun?: boolean }} [options]
 * @returns {{ createdConfig: boolean, addedTestScript: boolean, addedDevDeps: string[] }}
 */
export function ensureTestRunnerSetup(cli, { dryRun = false } = {}) {
  const plan = planTestRunnerSetup(cli.baseDir);
  const pkgNeedsUpdate = plan.pkg !== null && (plan.addedTestScript || plan.addedDevDeps.length > 0);

  if (dryRun) {
    if (plan.needsConfig) {
      console.log(cyan('🧪 [Dry Run] Test runner config would be created at vitest.config.js'));
    }
    if (pkgNeedsUpdate) {
      const updates = [];
      if (plan.addedTestScript) updates.push('"test" script');
      if (plan.addedDevDeps.length > 0) updates.push(`devDependencies (${plan.addedDevDeps.join(', ')})`);
      console.log(cyan(`🧪 [Dry Run] package.json would be updated with: ${updates.join(' and ')}`));
    }
    return {
      createdConfig: plan.needsConfig,
      addedTestScript: plan.addedTestScript,
      addedDevDeps: plan.addedDevDeps,
    };
  }

  if (plan.needsConfig) {
    fs.writeFileSync(plan.configPath, VITEST_CONFIG_CONTENT, 'utf8');
    console.log(green('✅ Created vitest.config.js'));
  }

  if (pkgNeedsUpdate) {
    const updatedPkg = { ...plan.pkg };

    if (plan.addedTestScript) {
      updatedPkg.scripts = { ...(updatedPkg.scripts || {}), test: 'vitest run' };
    }

    if (plan.addedDevDeps.length > 0) {
      updatedPkg.devDependencies = { ...(updatedPkg.devDependencies || {}) };
      for (const dep of plan.addedDevDeps) {
        updatedPkg.devDependencies[dep] = REQUIRED_DEV_DEPS[dep];
      }
    }

    fs.writeFileSync(plan.pkgPath, JSON.stringify(updatedPkg, null, 2) + '\n', 'utf8');

    const updates = [];
    if (plan.addedTestScript) updates.push('"test": "vitest run"');
    if (plan.addedDevDeps.length > 0) updates.push(`devDependencies: ${plan.addedDevDeps.join(', ')}`);
    console.log(green(`✅ Updated package.json (${updates.join('; ')})`));
  }

  if (plan.addedDevDeps.length > 0) {
    console.log(gray('ℹ️ Dependencies were added to package.json without running npm install.'));
    if (plan.addedDevDeps.includes('@avenx/vite')) {
      console.log(
        gray(
          '   Note: @avenx/vite is not on npm yet — pack it and avenx-core from a checkout first ' +
            '(https://docs.avenx-js.com/cli-reference/vite-plugin/#package-installation), then run npm test.',
        ),
      );
    } else {
      console.log(gray('   Run npm install && npm test to execute your tests.'));
    }
  }

  return {
    createdConfig: plan.needsConfig,
    addedTestScript: plan.addedTestScript,
    addedDevDeps: plan.addedDevDeps,
  };
}
