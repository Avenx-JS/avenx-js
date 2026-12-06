/**
 * @file check-export-docs.js
 * @description Cross-checks every runtime export of `avenx-core/runtime`
 * against the documentation and the declaration file.
 *
 * Every export must be either:
 * - documented: the name appears in `docs/src/content/docs`, or
 * - marked internal: its declaration in `lib/core/index.d.ts` carries an
 *   `@internal` JSDoc tag.
 *
 * An export that is neither is offered by editors on the public entry point
 * with no word either way about whether it is public API, which is how the
 * URL helpers `isSafeUrl` and `isUrlAttribute` stayed invisible while the
 * best-practices guide told readers to write that check themselves.
 *
 * Usage: node scripts/check-export-docs.js
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docsDir = path.join(rootDir, 'docs', 'src', 'content', 'docs');
const dtsPath = path.join(rootDir, 'lib', 'core', 'index.d.ts');
const runtimePath = path.join(rootDir, 'lib', 'core', 'index.js');

/**
 * Reads every documentation page under the docs content directory.
 * @param {string} dir - Directory to walk.
 * @returns {string} The concatenated page text.
 */
function readDocs(dir) {
  let text = '';
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      text += readDocs(full);
    } else if (entry.name.endsWith('.md') || entry.name.endsWith('.mdx')) {
      text += fs.readFileSync(full, 'utf8') + '\n';
    }
  }
  return text;
}

/**
 * Collects the names whose declarations in a `.d.ts` file carry `@internal`.
 * @param {string} file - Path to the declaration file.
 * @returns {Set<string>} Set of export names marked internal.
 */
function collectInternalExports(file) {
  const source = fs.readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.ESNext, true);
  const internal = new Set();

  for (const stmt of sf.statements) {
    const commentsAndTags = ts.getJSDocCommentsAndTags(stmt) ?? [];
    const tags = commentsAndTags.flatMap((item) =>
      ts.isJSDoc(item) ? (item.tags ?? []) : [item],
    );
    const isInternal = tags.some(
      (tag) => ts.isJSDocTag(tag) && tag.tagName.text === 'internal',
    );
    if (!isInternal) continue;

    if (stmt.name) {
      internal.add(stmt.name.text);
    } else if (stmt.declarationList) {
      for (const decl of stmt.declarationList.declarations) {
        if (decl.name && ts.isIdentifier(decl.name)) {
          internal.add(decl.name.text);
        }
      }
    }
  }
  return internal;
}

const runtime = await import(pathToFileURL(runtimePath).href);
const exportNames = Object.keys(runtime).filter((name) => name !== 'default');
const docsText = readDocs(docsDir);
const internal = collectInternalExports(dtsPath);

const undocumented = exportNames.filter((name) => {
  if (internal.has(name)) return false;
  return !new RegExp(`\\b${name}\\b`).test(docsText);
});

if (undocumented.length > 0) {
  console.error(
    `check-export-docs: ${undocumented.length} runtime export(s) are neither documented nor marked @internal:`,
  );
  for (const name of undocumented.sort()) {
    console.error(`  - ${name}`);
  }
  console.error(
    'Document each export in docs/src/content/docs, or mark it @internal in lib/core/index.d.ts.',
  );
  process.exit(1);
}

console.log(
  `check-export-docs: all ${exportNames.length} runtime exports are documented or marked @internal.`,
);
