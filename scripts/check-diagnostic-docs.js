import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIAGNOSTIC_CATALOGUE } from '../lib/core/diagnostics/catalogue.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docsDirectory = path.join(root, 'docs/src/content/docs');
const referenceFile = path.join(docsDirectory, 'troubleshooting/errors.md');

// Add an entry only when a catalogue code is intentionally omitted from the
// troubleshooting reference. Keep the reason beside the code for review.
const DOCUMENTATION_EXCEPTIONS = Object.freeze({});

const CODE_PATTERN = /AVX_[A-Z]+[0-9]{2,3}/g;

const HEADING_PATTERN = /^###\s+(AVX_[A-Z]+[0-9]{2,3})\s*(?:[—–-]|[:])\s*(.+?)\s*$/;

function normalizeDiagnosticName(name) {
  const trimmed = String(name).trim();
  if (/^[A-Z0-9_]+$/.test(trimmed)) return trimmed;
  return trimmed
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase();
}

function extractHeadings(source) {
  const headings = [];
  const lines = source.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(HEADING_PATTERN);
    if (match) {
      headings.push({
        code: match[1],
        rawName: match[2],
        normalizedName: normalizeDiagnosticName(match[2]),
        line: i + 1,
      });
    }
  }

  return headings;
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

function extractCodes(source) {
  return [...new Set(source.match(CODE_PATTERN) || [])].sort();
}

/**
 * Compare the troubleshooting reference with the catalogue, and all docs
 * with the catalogue for stale diagnostic identifiers.
 * @param {object} options
 * @param {string[]} [options.catalogueCodes]
 * @param {string} [options.referenceFile]
 * @param {string} [options.docsDirectory]
 * @param {Record<string, string>} [options.exceptions]
 * @returns {{undocumented: string[], stale: {code: string, files: string[]}[]}}
 */
export function compareDiagnosticDocs({
  catalogue = DIAGNOSTIC_CATALOGUE,
  catalogueCodes = Object.keys(catalogue),
  referenceFile = path.join(docsDirectory, 'troubleshooting/errors.md'),
  docsDirectory: docsRoot = docsDirectory,
  exceptions = DOCUMENTATION_EXCEPTIONS,
} = {}) {
  const known = new Set(catalogueCodes);
  const referenceSource = fs.readFileSync(referenceFile, 'utf8');
  const referenceCodes = new Set(extractCodes(referenceSource));
  const files = markdownFiles(docsRoot);
  const mentions = new Map();

  for (const file of files) {
    for (const code of extractCodes(fs.readFileSync(file, 'utf8'))) {
      if (!mentions.has(code)) mentions.set(code, []);
      mentions.get(code).push(path.relative(docsRoot, file).split(path.sep).join('/'));
    }
  }

  const undocumented = [...known]
    .filter((code) => !referenceCodes.has(code) && !exceptions[code])
    .sort();
  const stale = [...mentions]
    .filter(([code]) => !known.has(code))
    .map(([code, locations]) => ({ code, files: locations.sort() }))
    .sort((a, b) => a.code.localeCompare(b.code));

  const headings = extractHeadings(referenceSource);
  const linesByCode = new Map();
  const codesByName = new Map();
  const nameMismatches = [];

  for (const heading of headings) {
    if (!linesByCode.has(heading.code)) linesByCode.set(heading.code, []);
    linesByCode.get(heading.code).push(heading.line);

    if (!codesByName.has(heading.normalizedName)) codesByName.set(heading.normalizedName, new Set());
    codesByName.get(heading.normalizedName).add(heading.code);

    const entry = catalogue[heading.code];
    if (entry && entry.name) {
      const expected = normalizeDiagnosticName(entry.name);
      if (heading.normalizedName !== expected) {
        nameMismatches.push({
          code: heading.code,
          line: heading.line,
          actual: heading.rawName,
          expected,
        });
      }
    }
  }

  const duplicates = [...linesByCode]
    .filter(([, lines]) => lines.length > 1)
    .map(([code, lines]) => ({ code, lines }))
    .sort((a, b) => a.code.localeCompare(b.code));

  const duplicateNames = [...codesByName]
    .filter(([, codes]) => codes.size > 1)
    .map(([name, codes]) => ({ name, codes: [...codes].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // Editors, the CLI and the language server link to #avx_w41: one anchor per
  // catalogue code (docsUrl in lib/core/diagnostics/catalogue/).
  const anchorCounts = new Map();
  for (const match of referenceSource.matchAll(/\bid="(avx_[a-z]\d+)"/g)) {
    anchorCounts.set(match[1], (anchorCounts.get(match[1]) ?? 0) + 1);
  }
  const unanchored = [...known]
    .filter((code) => anchorCounts.get(code.toLowerCase()) !== 1)
    .sort();

  return { undocumented, stale, duplicates, nameMismatches, duplicateNames, unanchored };
}

/**
 * Run the documentation consistency check and report both directions of drift.
 * @param {object} [options]
 * @param {(message: string) => void} [options.report]
 * @returns {{undocumented: string[], stale: {code: string, files: string[]}[]}}
 */
export function checkDiagnosticDocs({ report = console.log, ...options } = {}) {
  const result = compareDiagnosticDocs(options);
  const reference = path.relative(root, options.referenceFile || referenceFile);

  if (result.undocumented.length) {
    report(`Catalogue codes missing from ${reference}:`);
    for (const code of result.undocumented) report(`  ${code}`);
  }

  if (result.stale.length) {
    report('Documentation mentions codes absent from the diagnostic catalogue:');
    for (const item of result.stale) report(`  ${item.code}: ${item.files.join(', ')}`);
  }

  if (result.duplicates.length) {
    report(`Duplicate diagnostic headings in ${reference}:`);
    for (const item of result.duplicates) {
      report(`  ${item.code}: lines ${item.lines.join(', ')}`);
    }
  }

  if (result.nameMismatches.length) {
    report(`Heading names disagreeing with the diagnostic catalogue in ${reference}:`);
    for (const item of result.nameMismatches) {
      report(`  ${item.code} (line ${item.line}): found "${item.actual}", expected "${item.expected}"`);
    }
  }

  if (result.duplicateNames.length) {
    report(`Diagnostic names used under multiple codes in ${reference}:`);
    for (const item of result.duplicateNames) {
      report(`  ${item.name}: ${item.codes.join(', ')}`);
    }
  }

  if (result.unanchored.length) {
    report(`Catalogue codes without exactly one <span id="avx_…" class="avx-code-anchor"> in ${reference}:`);
    for (const code of result.unanchored) report(`  ${code}`);
  }

  const hasErrors =
    result.unanchored.length ||
    result.undocumented.length ||
    result.stale.length ||
    result.duplicates.length ||
    result.nameMismatches.length ||
    result.duplicateNames.length;

  if (!hasErrors) {
    report('Diagnostic documentation matches the catalogue.');
  } else {
    report('Fix the diagnostic documentation issues above, then rerun npm run test:diagnostic-docs.');
  }

  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = checkDiagnosticDocs();
    const hasErrors =
      result.undocumented.length ||
      result.stale.length ||
      result.duplicates.length ||
      result.nameMismatches.length ||
      result.duplicateNames.length;
    process.exitCode = hasErrors ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}