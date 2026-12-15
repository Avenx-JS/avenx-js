/**
 * @file check-dts-exports.js
 * @description Cross-checks every JavaScript package export in `package.json`
 * (and workspace plugins) against its `.d.ts` declaration file.
 *
 * Fails when:
 * - A JS export entry in `package.json` is missing a `types` field.
 * - A runtime module exports a symbol not declared in its `.d.ts`.
 * - A `.d.ts` declares a value export that the runtime module does not export.
 *
 * Usage: node scripts/check-dts-exports.js
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { importDevDependency } from './import-dev-dependency.js';

const { default: ts } = await importDevDependency('typescript', 'check-dts-exports');

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Collects all value-level export names declared in a `.d.ts` file.
 * Type-only declarations (`interface`, `type`, `export type { ... }`) are excluded.
 * @param {string} dtsPath - Path to the `.d.ts` file.
 * @param {Set<string>} [visited] - Cycle guard for re-exports.
 * @returns {Set<string>} Set of exported value names.
 */
export function collectDtsValueExports(dtsPath, visited = new Set()) {
  const absPath = path.resolve(dtsPath);
  if (visited.has(absPath)) return new Set();
  visited.add(absPath);

  const source = fs.readFileSync(absPath, 'utf8');
  const sf = ts.createSourceFile(absPath, source, ts.ScriptTarget.ESNext, true);
  const exports = new Set();

  for (const stmt of sf.statements) {
    if (ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt)) {
      continue;
    }

    const mods = ts.canHaveModifiers(stmt) ? ts.getModifiers(stmt) : undefined;
    const isExport = mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const isDefault = mods?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);

    if (isDefault) {
      exports.add('default');
      continue;
    }

    if (isExport) {
      if (stmt.name) {
        exports.add(stmt.name.text);
      } else if (stmt.declarationList) {
        for (const decl of stmt.declarationList.declarations) {
          if (decl.name && ts.isIdentifier(decl.name)) {
            exports.add(decl.name.text);
          }
        }
      }
      continue;
    }

    if (ts.isExportAssignment(stmt)) {
      exports.add('default');
      continue;
    }

    if (ts.isExportDeclaration(stmt)) {
      if (stmt.isTypeOnly) continue;

      if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) {
          if (!el.isTypeOnly) {
            exports.add(el.name.text);
          }
        }
      } else if (!stmt.exportClause && stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
        const spec = stmt.moduleSpecifier.text;
        const target = resolveRelativeDts(path.dirname(absPath), spec);
        if (target) {
          for (const name of collectDtsValueExports(target, visited)) {
            exports.add(name);
          }
        }
      }
    }
  }

  return exports;
}

/**
 * Resolves a relative `.d.ts` import specifier (e.g. `./index.js` -> `./index.d.ts`).
 * @param {string} baseDir - Directory of the importing `.d.ts`.
 * @param {string} specifier - Relative module specifier.
 * @returns {string | null} Resolved `.d.ts` file path if it exists.
 */
function resolveRelativeDts(baseDir, specifier) {
  if (!specifier.startsWith('.')) return null;
  const stem = specifier.replace(/\.(js|mjs|cjs|d\.ts)$/, '');
  for (const candidate of [`${stem}.d.ts`, path.join(stem, 'index.d.ts')]) {
    const abs = path.resolve(baseDir, candidate);
    if (fs.existsSync(abs)) return abs;
  }
  return null;
}

/**
 * Compares runtime export names against `.d.ts` value export names.
 * @param {string[]} runtimeExports - Exported names from the JS module.
 * @param {Iterable<string>} dtsExports - Declared value export names from the `.d.ts`.
 * @returns {{ missingInDts: string[], extraInDts: string[] }} Drift report.
 */
export function compareModuleAndDts(runtimeExports, dtsExports) {
  const rtSet = new Set(runtimeExports);
  const dtsSet = new Set(dtsExports);
  const missingInDts = [...rtSet].filter((name) => !dtsSet.has(name)).sort();
  const extraInDts = [...dtsSet].filter((name) => !rtSet.has(name)).sort();
  return { missingInDts, extraInDts };
}

/**
 * Expands `package.json` `exports` into concrete `{ exportKey, jsPath, dtsPath }` pairs.
 * @param {string} pkgDir - Package directory containing `package.json`.
 * @returns {{ pairs: Array<{ exportKey: string, jsPath: string, dtsPath: string }>, untyped: string[] }}
 */
export function collectPackageExportPairs(pkgDir) {
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  const pairs = [];
  const untyped = [];

  for (const [key, val] of Object.entries(pkg.exports || {})) {
    if (typeof val === 'string') {
      if (val.endsWith('.js')) untyped.push(key);
      continue;
    }
    if (!val || typeof val !== 'object' || !val.default) continue;
    if (!val.default.endsWith('.js')) continue;

    if (!val.types) {
      untyped.push(key);
      continue;
    }

    if (key.includes('*')) {
      const jsDir = path.resolve(pkgDir, path.dirname(val.default));
      const dtsDir = path.resolve(pkgDir, path.dirname(val.types));
      for (const file of fs.readdirSync(jsDir).sort()) {
        if (!file.endsWith('.js')) continue;
        const base = file.slice(0, -3);
        pairs.push({
          exportKey: key.replace('*', base),
          jsPath: path.join(jsDir, file),
          dtsPath: path.join(dtsDir, `${base}.d.ts`),
        });
      }
    } else {
      pairs.push({
        exportKey: key,
        jsPath: path.resolve(pkgDir, val.default),
        dtsPath: path.resolve(pkgDir, val.types),
      });
    }
  }

  return { pairs, untyped };
}

/**
 * Checks all `package.json` JS exports (and optionally plugin packages) against their `.d.ts` files.
 * @param {string} [pkgDir] - Package root directory.
 * @returns {Promise<{ ok: boolean, checked: number, errors: string[] }>}
 */
export async function checkDtsExports(pkgDir = rootDir) {
  const { pairs, untyped } = collectPackageExportPairs(pkgDir);
  const errors = [];

  for (const key of untyped) {
    errors.push(`Export "${key}" has no "types" entry in package.json.`);
  }

  for (const { exportKey, jsPath, dtsPath } of pairs) {
    if (!fs.existsSync(dtsPath)) {
      errors.push(`Export "${exportKey}": missing declaration file ${path.relative(pkgDir, dtsPath)}`);
      continue;
    }
    const mod = await import(pathToFileURL(jsPath).href);
    const dtsExports = collectDtsValueExports(dtsPath);
    const { missingInDts, extraInDts } = compareModuleAndDts(Object.keys(mod), dtsExports);
    if (missingInDts.length > 0) {
      errors.push(
        `Export "${exportKey}" (${path.relative(pkgDir, dtsPath)}): missing declarations for runtime export(s): ${missingInDts.join(', ')}`,
      );
    }
    if (extraInDts.length > 0) {
      errors.push(
        `Export "${exportKey}" (${path.relative(pkgDir, dtsPath)}): declares export(s) not present at runtime: ${extraInDts.join(', ')}`,
      );
    }
  }

  return { ok: errors.length === 0, checked: pairs.length, errors };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await checkDtsExports(rootDir);
  if (!result.ok) {
    console.error('❌ Declaration export check failed:\n' + result.errors.map((e) => `  - ${e}`).join('\n'));
    process.exit(1);
  }
  console.log(`✅ All ${result.checked} package export declaration(s) match runtime exports.`);
}
