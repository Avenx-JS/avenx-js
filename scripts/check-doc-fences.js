/**
 * @file check-doc-fences.js
 * @description Verifies that every tagged fenced code block in `docs/src/content/docs`
 * uses a recognized lowercase language identifier supported by Expressive Code / Shiki.
 *
 * Untagged fences (e.g. ASCII diagrams or directory trees) are allowed. Both
 * `javascript` and `js` are accepted because Expressive Code highlights both equally
 * and the repository does not require normalizing one to the other.
 *
 * Usage: node scripts/check-doc-fences.js [docs-directory]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultDocsDirectory = path.join(root, 'docs/src/content/docs');

export const ALLOWED_FENCE_LANGUAGES = new Set([
  'bash',
  'css',
  'diff',
  'dockerfile',
  'html',
  'javascript',
  'js',
  'json',
  'jsonc',
  'jsx',
  'markdown',
  'md',
  'mdx',
  'mermaid',
  'plaintext',
  'scss',
  'sh',
  'shell',
  'text',
  'toml',
  'ts',
  'tsx',
  'txt',
  'typescript',
  'xml',
  'yaml',
  'yml',
]);

/**
 * Recursively collects all Markdown and MDX files under a directory, sorted deterministically.
 * @param {string} directory
 * @returns {string[]}
 */
function markdownFiles(directory) {
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) return markdownFiles(file);
      return entry.isFile() && /\.mdx?$/.test(entry.name) ? [file] : [];
    });
}

/**
 * Extracts opening fenced code blocks (outside YAML frontmatter and nested fences)
 * along with their 1-based line number and first info-string language token.
 * @param {string} source
 * @returns {Array<{ line: number, language: string }>}
 */
export function extractFenceLanguages(source) {
  const lines = source.split(/\r?\n/);
  const fences = [];
  let index = 0;

  if (lines[0]?.trim() === '---') {
    index = 1;
    while (index < lines.length && !/^(?:---|\.\.\.)\s*$/.test(lines[index])) {
      index += 1;
    }
    index += 1;
  }

  let openFence = null;
  for (; index < lines.length; index += 1) {
    const line = lines[index];
    if (openFence) {
      const close = line.match(/^ {0,3}(`+|~+)\s*$/);
      if (close && close[1][0] === openFence.char && close[1].length >= openFence.length) {
        openFence = null;
      }
      continue;
    }

    const start = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (start && (start[1][0] === '~' || !start[2].includes('`'))) {
      openFence = { char: start[1][0], length: start[1].length };
      const language = start[2].trim().split(/\s+/)[0] || '';
      fences.push({ line: index + 1, language });
    }
  }

  return fences;
}

/**
 * Checks all tagged fenced code blocks in `docsDirectory` against `allowedLanguages`.
 * @param {object} [options]
 * @param {string} [options.docsDirectory]
 * @param {Set<string>} [options.allowedLanguages]
 * @param {(message: string) => void} [options.report]
 * @returns {{ files: number, checked: number, unknown: Array<{ file: string, line: number, language: string }> }}
 */
export function checkDocFences({
  docsDirectory = defaultDocsDirectory,
  allowedLanguages = ALLOWED_FENCE_LANGUAGES,
  report = console.log,
} = {}) {
  const files = markdownFiles(docsDirectory);
  const unknown = [];
  let checked = 0;

  for (const filePath of files) {
    const rel = path.relative(docsDirectory, filePath).split(path.sep).join('/');
    const source = fs.readFileSync(filePath, 'utf8');
    for (const fence of extractFenceLanguages(source)) {
      if (!fence.language) continue;
      checked += 1;
      if (!allowedLanguages.has(fence.language)) {
        unknown.push({ file: rel, line: fence.line, language: fence.language });
      }
    }
  }

  if (unknown.length > 0) {
    report(
      `Unrecognized documentation fence languages (${unknown.length} of ${checked} tagged blocks across ${files.length} files):`,
    );
    for (const item of unknown) {
      report(`  ${item.file}:${item.line} -> "${item.language}"`);
    }
  } else {
    report(`Documentation fences: ${files.length} files, ${checked} tagged blocks checked, 0 unrecognized.`);
  }

  return { files: files.length, checked, unknown };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length > 3) {
      throw new Error('Usage: node scripts/check-doc-fences.js [docs-directory]');
    }
    const targetDir = path.resolve(process.argv[2] || defaultDocsDirectory);
    const result = checkDocFences({ docsDirectory: targetDir });
    process.exitCode = result.unknown.length > 0 ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
