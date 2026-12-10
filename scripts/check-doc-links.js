/**
 * @file check-doc-links.js
 * @description Verifies that every internal Markdown link in `docs/src/content/docs`
 * resolves to an existing documentation page and, when a `#fragment` is present,
 * to an existing heading anchor on that page.
 *
 * External links (`https://`, `http://`, `mailto:`, etc.) are intentionally excluded:
 * checking them requires network access and introduces CI flakiness, whereas internal
 * link verification is fast and deterministic.
 *
 * Usage: node scripts/check-doc-links.js [docs-directory]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultDocsDirectory = path.join(root, 'docs/src/content/docs');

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
 * Converts a Markdown heading into Starlight's `github-slugger` anchor format:
 * lowercases, drops characters outside `[\w\s-]`, and turns each whitespace character
 * into a single hyphen (so `A — B` becomes `a--b`, matching Starlight).
 * @param {string} headingText
 * @returns {string}
 */
export function slugHeading(headingText) {
  const plain = headingText.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();
  return plain
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s/g, '-');
}

/**
 * Normalizes a documentation file path (relative to `docsRoot`) into a route key
 * without leading or trailing slashes (e.g. `core-concepts/deadlock.md` -> `core-concepts/deadlock`).
 * @param {string} relPath
 * @returns {string}
 */
function routeKeyFromFile(relPath) {
  const stem = relPath.replace(/\.mdx?$/, '');
  if (stem === 'index') return '';
  if (stem.endsWith('/index')) return stem.slice(0, -'/index'.length);
  return stem;
}

/**
 * Yields non-frontmatter, non-fenced-code lines with their 1-based line numbers.
 * @param {string} source
 * @returns {Array<{ lineNumber: number, text: string }>}
 */
function proseLines(source) {
  const lines = source.split(/\r?\n/);
  const result = [];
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
      continue;
    }

    result.push({ lineNumber: index + 1, text: line });
  }

  return result;
}

/**
 * Extracts all heading anchor slugs declared on a Markdown page, applying
 * `-1`, `-2`, ... suffixes for duplicate headings the way Starlight does.
 * @param {string} source
 * @returns {Set<string>}
 */
export function extractHeadingAnchors(source) {
  const anchors = new Set();
  for (const { text } of proseLines(source)) {
    const match = text.match(/^ {0,3}#{1,6}\s+(.+?)(?:\s+#+\s*)?$/);
    if (!match) continue;
    const base = slugHeading(match[1]);
    if (!base) continue;

    let candidate = base;
    let suffix = 1;
    while (anchors.has(candidate)) {
      candidate = `${base}-${suffix}`;
      suffix += 1;
    }
    anchors.add(candidate);
  }
  return anchors;
}

/**
 * Collects all documentation pages and their heading anchors under `docsDirectory`.
 * @param {string} [docsDirectory]
 * @returns {Map<string, { file: string, anchors: Set<string>, source: string }>}
 */
export function collectDocPages(docsDirectory = defaultDocsDirectory) {
  const pages = new Map();
  for (const filePath of markdownFiles(docsDirectory)) {
    const rel = path.relative(docsDirectory, filePath).split(path.sep).join('/');
    const route = routeKeyFromFile(rel);
    const source = fs.readFileSync(filePath, 'utf8');
    pages.set(route, { file: rel, anchors: extractHeadingAnchors(source), source });
  }
  return pages;
}

/**
 * Validates every root-relative (`/page`, `/page/#anchor`) and same-page (`#anchor`)
 * Markdown link in `docsDirectory`.
 * @param {object} [options]
 * @param {string} [options.docsDirectory]
 * @param {(message: string) => void} [options.report]
 * @returns {{ files: number, checked: number, broken: Array<{ file: string, line: number, link: string, reason: 'missing-page' | 'missing-anchor', fragment?: string }> }}
 */
export function checkDocLinks({ docsDirectory = defaultDocsDirectory, report = console.log } = {}) {
  const pages = collectDocPages(docsDirectory);
  const broken = [];
  let checked = 0;

  const linkPattern = /(?<!!)\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

  for (const page of pages.values()) {
    for (const { lineNumber, text } of proseLines(page.source)) {
      linkPattern.lastIndex = 0;
      let match;
      while ((match = linkPattern.exec(text)) !== null) {
        const rawTarget = match[1];
        if (rawTarget.startsWith('//')) continue;

        if (rawTarget.startsWith('#')) {
          checked += 1;
          const fragment = rawTarget.slice(1);
          if (fragment && !page.anchors.has(fragment)) {
            broken.push({
              file: page.file,
              line: lineNumber,
              link: rawTarget,
              reason: 'missing-anchor',
              fragment,
            });
          }
          continue;
        }

        if (!rawTarget.startsWith('/')) continue;

        checked += 1;
        const hashIndex = rawTarget.indexOf('#');
        const pathPart = hashIndex === -1 ? rawTarget : rawTarget.slice(0, hashIndex);
        const fragment = hashIndex === -1 ? '' : rawTarget.slice(hashIndex + 1);
        const pathWithoutQuery = pathPart.split('?')[0];
        const normalizedRoute = pathWithoutQuery.replace(/^\/+|\/+$/g, '');

        const targetPage = pages.get(normalizedRoute);
        if (!targetPage) {
          broken.push({
            file: page.file,
            line: lineNumber,
            link: rawTarget,
            reason: 'missing-page',
          });
        } else if (fragment && !targetPage.anchors.has(fragment)) {
          broken.push({
            file: page.file,
            line: lineNumber,
            link: rawTarget,
            reason: 'missing-anchor',
            fragment,
          });
        }
      }
    }
  }

  if (broken.length > 0) {
    report(`Broken internal documentation links (${broken.length} of ${checked} checked across ${pages.size} files):`);
    for (const item of broken) {
      if (item.reason === 'missing-page') {
        report(`  missing page:   ${item.file}:${item.line} -> ${item.link}`);
      } else {
        report(`  missing anchor: ${item.file}:${item.line} -> ${item.link} (heading #${item.fragment} not found)`);
      }
    }
  } else {
    report(`Documentation links: ${pages.size} files, ${checked} internal links checked, 0 broken.`);
  }

  return { files: pages.size, checked, broken };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length > 3) {
      throw new Error('Usage: node scripts/check-doc-links.js [docs-directory]');
    }
    const targetDir = path.resolve(process.argv[2] || defaultDocsDirectory);
    const result = checkDocLinks({ docsDirectory: targetDir });
    process.exitCode = result.broken.length > 0 ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
