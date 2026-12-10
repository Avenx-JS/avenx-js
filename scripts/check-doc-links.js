/**
 * @file check-doc-links.js
 * @description Resolves every root-relative Markdown link in the documentation
 * and fails when one points at a page that does not exist or, when it carries a
 * fragment, at a heading that page does not declare.
 *
 * Scope: only root-relative links — `](/…)` — are checked, because those are the
 * cross-page links the site renders and the ones that break when a page is moved
 * or a heading renamed. External (`http://`, `https://`, `mailto:`) and purely
 * local (`#fragment`) links are left alone on purpose: the former would need the
 * network and make CI flaky, the latter resolve within their own page and never
 * drift when another page changes.
 *
 * Anchors are slugged the way Starlight's slugger does it: lowercase, drop every
 * character that is not a word character, whitespace or hyphen, then turn each
 * remaining space into a single hyphen, with a `-1`, `-2`, … suffix on repeats.
 * So `### AVX_W28 — COMPILER_MULTIPLE_STATE_TAGS` becomes
 * `avx_w28--compiler_multiple_state_tags` — two hyphens, because the em-dash is
 * dropped and leaves its surrounding spaces behind. Collapsing whitespace runs
 * would produce one hyphen and report false positives.
 *
 * Usage: node scripts/check-doc-links.js
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docsDirectory = path.join(root, 'docs/src/content/docs');

const ATX_HEADING_PATTERN = /^#{1,6}\s+(.+?)\s*$/;
const FENCE_PATTERN = /^\s*(`{3,}|~{3,})(.*)$/;
// A Markdown inline link whose target is root-relative: [text](/path#fragment).
const LINK_PATTERN = /\]\((\/[^)\s]*)\)/g;

/**
 * Slug a heading's text the way Starlight (github-slugger) does.
 * @param {string} text
 * @returns {string}
 */
export function slugify(text) {
  return stripInlineMarkup(text)
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s/g, '-');
}

/**
 * Reduce a Markdown link to its visible text, so the slugger sees what the
 * heading renders rather than the link's URL. Backticks and `*` emphasis markers
 * are left for the main slug regex to drop; underscores are kept, because they
 * are word characters that survive into the rendered text (`AVX_C01` stays
 * `avx_c01`) and intraword underscores never open emphasis.
 * @param {string} text
 * @returns {string}
 */
function stripInlineMarkup(text) {
  return text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
}

/**
 * Collect the heading anchors a Markdown source declares, in document order,
 * skipping fenced code blocks. Repeated slugs get a numeric suffix, matching the
 * slugger's de-duplication.
 * @param {string} source
 * @returns {Set<string>}
 */
export function extractAnchors(source) {
  const anchors = new Set();
  const seen = new Map();
  const lines = source.split(/\r?\n/);
  // An open code fence, as { char, length }. A fence closes only on a line with
  // the same character, a run at least as long, and no info string after it, so
  // a shorter fence shown as example content inside a longer one is ignored.
  let fence = null;

  for (const line of lines) {
    const fenceMatch = line.match(FENCE_PATTERN);
    if (fenceMatch) {
      const char = fenceMatch[1][0];
      const length = fenceMatch[1].length;
      const info = fenceMatch[2].trim();
      if (!fence) {
        fence = { char, length };
      } else if (char === fence.char && length >= fence.length && info === '') {
        fence = null;
      }
      continue;
    }
    if (fence) continue;

    const heading = line.match(ATX_HEADING_PATTERN);
    if (!heading) continue;

    const base = slugify(heading[1]);
    if (!base) continue;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }

  return anchors;
}

/**
 * Strip the leading YAML frontmatter block from a Markdown source so its `---`
 * fences are never mistaken for a code fence.
 * @param {string} source
 * @returns {string}
 */
function stripFrontmatter(source) {
  if (!source.startsWith('---')) return source;
  const end = source.indexOf('\n---', 3);
  if (end === -1) return source;
  const after = source.indexOf('\n', end + 1);
  return after === -1 ? '' : source.slice(after + 1);
}

function markdownFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) return markdownFiles(file);
      return entry.isFile() && /\.mdx?$/.test(entry.name) ? [file] : [];
    });
}

/**
 * Map a documentation file to the route Starlight serves it at, relative to the
 * site root and without a trailing slash: `foo/bar.md` -> `foo/bar`,
 * `foo/index.md` -> `foo`, `index.md` -> ``.
 * @param {string} relativePath
 * @returns {string}
 */
function routeFor(relativePath) {
  const withoutExtension = relativePath.replace(/\.mdx?$/, '');
  const segments = withoutExtension.split(path.sep).join('/').split('/');
  if (segments[segments.length - 1] === 'index') segments.pop();
  return segments.join('/');
}

function normalizeRoute(route) {
  return route.replace(/^\/+/, '').replace(/\/+$/, '');
}

/**
 * Resolve every root-relative Markdown link in the documentation.
 * @param {object} [options]
 * @param {string} [options.docsDirectory]
 * @returns {{broken: {file: string, link: string, reason: string}[], checked: number}}
 */
export function checkDocLinks({ docsDirectory: docsRoot = docsDirectory } = {}) {
  const files = markdownFiles(docsRoot);
  const anchorsByRoute = new Map();
  const routes = new Set();

  for (const file of files) {
    const relative = path.relative(docsRoot, file);
    const route = normalizeRoute(routeFor(relative));
    routes.add(route);
    anchorsByRoute.set(route, extractAnchors(stripFrontmatter(fs.readFileSync(file, 'utf8'))));
  }

  const broken = [];
  let checked = 0;

  for (const file of files) {
    const relative = path.relative(docsRoot, file).split(path.sep).join('/');
    const source = stripFrontmatter(fs.readFileSync(file, 'utf8'));
    for (const match of source.matchAll(LINK_PATTERN)) {
      const target = match[1];
      checked += 1;
      const hashIndex = target.indexOf('#');
      const pathPart = hashIndex === -1 ? target : target.slice(0, hashIndex);
      const fragment = hashIndex === -1 ? '' : target.slice(hashIndex + 1);
      const route = normalizeRoute(pathPart);

      if (!routes.has(route)) {
        broken.push({ file: relative, link: target, reason: 'page' });
        continue;
      }
      if (fragment && !anchorsByRoute.get(route).has(fragment)) {
        broken.push({ file: relative, link: target, reason: 'anchor' });
      }
    }
  }

  return { broken, checked };
}

/**
 * Run the link check and report every broken link.
 * @param {object} [options]
 * @param {(message: string) => void} [options.report]
 * @returns {{broken: {file: string, link: string, reason: string}[], checked: number}}
 */
export function reportDocLinks({ report = console.log, ...options } = {}) {
  const result = checkDocLinks(options);

  if (result.broken.length) {
    report(`broken: ${result.broken.length}`);
    for (const item of result.broken) {
      report(`  ${item.reason}  ${item.file} -> ${item.link}`);
    }
    report('Fix the broken links above, then rerun npm run check:doc-links.');
  } else {
    report(`All ${result.checked} root-relative documentation links resolve.`);
  }

  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = reportDocLinks();
    process.exitCode = result.broken.length ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
