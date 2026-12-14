import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import loadConfig from '../lib/config.js';
import { logger } from '../lib/core/runtime/AvenxLogger.js';
import { importDevDependency } from './import-dev-dependency.js';

const { default: Ajv } = await importDevDependency('ajv', 'check-doc-examples');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = path.join(root, 'test/fixtures/docs');
const defaultDocs = path.join(root, 'docs/src/content/docs');
const defaultThresholds = path.join(root, 'doc-examples-thresholds.json');

/**
 * What a marked block is, and therefore which file of the fixture it becomes.
 * entry: src/main.app.js. page: src/pages/<name>.page.js.
 * component: src/components/<name>/<name>.component.js. bridge: src/global/<name>.bridge.js.
 * config: avenx.config.json.
 * style: the stylesheet beside the page or component block of the same name
 * on the same documentation page, built together with it.
 */
export const BLOCK_KINDS = ['entry', 'page', 'component', 'bridge', 'style', 'config'];
const KIND_LANGUAGES = {
  entry: ['js', 'javascript'],
  page: ['html', 'js', 'javascript'],
  component: ['html', 'js', 'javascript'],
  bridge: ['js', 'javascript'],
  style: ['css'],
  config: ['json'],
};
const DEFAULT_KIND = { js: 'entry', javascript: 'entry', html: 'component', css: 'style', json: 'config' };
const OPTION_KEYS = ['kind', 'name', 'expect'];
const DIAGNOSTIC = /\[(AVX_[A-Z]\d+)\]/g;

/**
 * Reads the avenx-build marker and its options from a fence's info words.
 * Returns undefined for an unmarked block.
 * @param {string} language
 * @param {string[]} info
 * @param {string} where - file:line used in error messages.
 */
function parseMarker(language, info, where) {
  const markers = info.filter((part) => part === 'avenx-build' || part.startsWith('avenx-build='));
  if (markers.length > 1) throw new Error(`${where}: duplicate avenx-build marker`);
  const options = {};
  for (const part of info) {
    const match = part.match(/^([a-z]+)=(.*)$/);
    if (!match || !OPTION_KEYS.includes(match[1])) continue;
    if (!markers.length) throw new Error(`${where}: "${part}" is only meaningful after an avenx-build marker`);
    if (match[1] in options) throw new Error(`${where}: duplicate ${match[1]}= option`);
    options[match[1]] = match[2];
  }
  if (!markers.length) return undefined;

  const fixture = markers[0].includes('=') ? markers[0].slice('avenx-build='.length) : 'basic';
  const kind = options.kind ?? DEFAULT_KIND[language];
  if (!kind) throw new Error(`${where}: avenx-build cannot infer what a "${language}" block is; add kind=`);
  if (!BLOCK_KINDS.includes(kind)) throw new Error(`${where}: unknown kind "${kind}"; expected one of ${BLOCK_KINDS.join(', ')}`);
  if (!KIND_LANGUAGES[kind].includes(language)) {
    throw new Error(`${where}: kind=${kind} requires a ${KIND_LANGUAGES[kind].join(' or ')} block, not "${language}"`);
  }
  const name = options.name ?? 'example';
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error(`${where}: name "${name}" must be lower-case kebab-case`);
  if (options.name !== undefined && !['page', 'component', 'bridge', 'style'].includes(kind)) {
    throw new Error(`${where}: name= only applies to page, component, bridge and style blocks`);
  }
  if (kind === 'style' && options.name === undefined) {
    throw new Error(`${where}: a style block needs name= to say which page or component block it styles`);
  }
  const expect = options.expect === undefined ? [] : options.expect.split(',');
  if (expect.some((code) => !/^AVX_[A-Z]\d+$/.test(code))) {
    throw new Error(`${where}: expect= takes diagnostic codes such as AVX_W03, comma-separated`);
  }
  if (expect.length && kind === 'config') throw new Error(`${where}: expect= is not supported for config blocks`);
  if (kind === 'style' && (expect.length || markers[0] !== 'avenx-build')) {
    throw new Error(`${where}: a style block is built with its page or component block; put avenx-build=<fixture> and expect= there`);
  }
  return { fixture, kind, name, expect };
}

// Keep fence boundaries: a Markdown example can itself contain shorter fences.
export function codeBlocks(source, file) {
  const blocks = [];
  let open = null;
  let previousLine = '';
  for (const [index, line] of source.split(/\r?\n/).entries()) {
    const precedingLine = previousLine;
    if (line.trim()) previousLine = line.trim();
    if (open) {
      const close = line.match(/^ {0,3}(`+|~+)\s*$/);
      if (close && close[1][0] === open.fence[0] && close[1].length >= open.fence.length) {
        blocks.push({ ...open, code: open.lines.join('\n') + '\n' });
        open = null;
      } else {
        open.lines.push(line);
      }
    } else {
      const start = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (start) {
        const [language = '', ...info] = start[2].trim().split(/\s+/);
        const marker = parseMarker(language, info, `${file}:${index + 1}`);
        const skip = precedingLine.match(/^<!-- avenx-build-skip:\s*(.*?)\s*-->$/)?.[1];
        if (skip === '') throw new Error(`${file}:${index + 1}: avenx-build-skip requires a reason`);
        if (skip && marker) throw new Error(`${file}:${index + 1}: use either avenx-build or avenx-build-skip`);
        open = { file, line: index + 2, fence: start[1], language, marker, skip, lines: [] };
      }
    }
  }
  if (open?.marker) throw new Error(`${file}:${open.line}: unclosed marked code fence`);
  return blocks;
}

function checkJsConfig() {
  const templatePath = path.join(root, 'templates/vscode/jsconfig.json.template');
  const docsPath = path.join(root, 'docs/src/content/docs/getting-started/typescript.md');

  const template = fs.readFileSync(templatePath, 'utf8').trim();
  const markdown = fs.readFileSync(docsPath, 'utf8');

  const blocks = codeBlocks(markdown, docsPath);

  const jsConfigBlock = blocks.find(
    (block) =>
      block.language === 'json' &&
      block.code.includes('"checkJs"')
  );

  if (!jsConfigBlock) {
    throw new Error(`${docsPath}: jsconfig JSON code block not found`);
  }

  if (jsConfigBlock.code.trim() !== template) {
    throw new Error(
      `${docsPath}: jsconfig JSON example does not match templates/vscode/jsconfig.json.template`
    );
  }

  console.log('jsconfig documentation example matches the template.');
}

function markdownFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) return markdownFiles(file);
      return entry.isFile() && /\.mdx?$/.test(entry.name) ? [file] : [];
    });
}

let validateConfigSchema;

/**
 * A configuration block must satisfy the published JSON schema and load
 * through the real configuration loader without a warning.
 */
function checkConfig(block, scratch) {
  validateConfigSchema ??= new Ajv({ allErrors: true }).compile(
    JSON.parse(fs.readFileSync(path.join(root, 'schema/avenx.config.schema.json'), 'utf8')),
  );
  let parsed;
  try {
    parsed = JSON.parse(block.code);
  } catch (error) {
    throw new Error(`Configuration block is not valid JSON: ${error.message}`, { cause: error });
  }
  if (!validateConfigSchema(parsed)) {
    const errors = validateConfigSchema.errors.map((e) => {
      const extra = e.params?.additionalProperty ? ` "${e.params.additionalProperty}"` : '';
      return `  ${e.instancePath || '/'} ${e.message}${extra}`;
    });
    throw new Error(`Configuration does not match schema/avenx.config.schema.json:\n${errors.join('\n')}`);
  }
  fs.writeFileSync(path.join(scratch, 'avenx.config.json'), block.code);
  // The loader exits the process on an invalid file unless NODE_ENV is test,
  // where it throws instead; its warnings go through the shared logger.
  const messages = [];
  const { warn, error } = logger;
  const environment = process.env.NODE_ENV;
  logger.warn = (...args) => messages.push(args.join(' '));
  logger.error = (...args) => messages.push(args.join(' '));
  process.env.NODE_ENV = 'test';
  try {
    loadConfig(scratch);
  } catch (failure) {
    throw new Error(`Configuration loader rejected the block: ${failure.message}`, { cause: failure });
  } finally {
    logger.warn = warn;
    logger.error = error;
    if (environment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = environment;
  }
  if (messages.length) throw new Error(`Configuration loader reported:\n  ${messages.join('\n  ')}`);
}

function runBuild(cwd) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(root, 'bin/avenx.js'), 'build'], {
      cwd, env: { ...process.env, NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    const timer = setTimeout(() => child.kill(), 60000);
    child.on('error', (error) => { clearTimeout(timer); resolve({ error, output }); });
    child.on('close', (status, signal) => { clearTimeout(timer); resolve({ status, signal, output }); });
  });
}

const SOURCE_PATH = {
  entry: () => 'src/main.app.js',
  page: (name) => `src/pages/${name}.page.js`,
  component: (name) => `src/components/${name}/${name}.component.js`,
  bridge: (name) => `src/global/${name}.bridge.js`,
};

function linkFixturePlugins(scratch) {
  const manifest = path.join(scratch, 'plugins.json');
  if (!fs.existsSync(manifest)) return;

  const scope = path.join(scratch, 'node_modules', '@avenx');
  fs.mkdirSync(scope, { recursive: true });
  for (const name of JSON.parse(fs.readFileSync(manifest, 'utf8'))) {
    if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Invalid fixture plugin: ${name}`);
    const source = path.join(root, 'plugins', `avenx-${name}`);
    if (!fs.existsSync(path.join(source, 'package.json'))) throw new Error(`Unknown fixture plugin: ${name}`);
    fs.symlinkSync(source, path.join(scope, name), process.platform === 'win32' ? 'junction' : 'dir');
  }
}

/**
 * Builds one marked block inside a copy of its fixture. Without expect= the
 * build must succeed and print no diagnostic; with expect= it must print
 * exactly the listed codes (and may fail, for an expected error).
 * @returns {Promise<string>} The fixture name, for the PASS line.
 */
async function checkBlock(block) {
  const { fixture, kind, name, expect } = block.marker;
  if (!/^[a-z0-9-]+$/.test(fixture) || !fs.existsSync(path.join(fixtures, fixture))) {
    throw new Error(`Unknown documentation fixture: ${fixture}`);
  }
  const scratch = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-doc-example-'));
  try {
    fs.cpSync(path.join(fixtures, fixture), scratch, { recursive: true });
    if (kind === 'config') {
      checkConfig(block, scratch);
      return fixture;
    }
    linkFixturePlugins(scratch);
    // Compile the published example verbatim. Supporting pages live in the
    // named fixture; do not patch snippets or inject imports to make them pass.
    const target = path.join(scratch, SOURCE_PATH[kind](name));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, block.code);
    if (block.styles?.length) {
      fs.writeFileSync(target.replace(/\.js$/, '.css'), block.styles.map((style) => style.code).join('\n'));
    }
    const build = await runBuild(scratch);
    if (build.error || build.signal) throw new Error(`${build.error || `build killed by ${build.signal}`}\n${build.output}`);
    const emitted = [...new Set([...build.output.matchAll(DIAGNOSTIC)].map((m) => m[1]))].sort();
    if (expect.length) {
      const missing = expect.filter((code) => !emitted.includes(code));
      const unexpected = emitted.filter((code) => !expect.includes(code));
      if (missing.length || unexpected.length) {
        throw new Error(`Expected ${expect.join(', ')}; build reported ${emitted.join(', ') || 'no diagnostic'}\n${build.output}`);
      }
      return `${fixture}, ${expect.join(', ')}`;
    }
    if (build.status !== 0) throw new Error(`build exited ${build.status}\n${build.output}`);
    if (emitted.length) throw new Error(`Build reported ${emitted.join(', ')}; add expect= if that is the point\n${build.output}`);
    if (!fs.statSync(path.join(scratch, 'dist/bundle.js')).size) throw new Error('Build produced an empty bundle');
    return fixture;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function percent(covered, total) {
  return total ? Number(((covered / total) * 100).toFixed(2)) : 100;
}

/**
 * Builds every marked block under directory and reports coverage.
 * @param {string} directory
 * @param {{ report?: (line: string) => void, thresholds?: { covered?: number, percent?: number } | null, concurrency?: number }} [options]
 */
export async function checkExamples(directory, { report = console.log, thresholds = null, concurrency } = {}) {
  const files = markdownFiles(directory);
  const blocks = files.flatMap((file) => codeBlocks(fs.readFileSync(file, 'utf8'), file));
  const marked = blocks.filter((block) => block.marker);
  const result = {
    covered: marked.length, unmarked: blocks.length - marked.length, failed: 0,
    exempt: blocks.filter((block) => block.skip).length,
    percent: percent(marked.length, blocks.length), belowThreshold: [],
  };
  if (!marked.length) throw new Error('No marked documentation examples found');

  const where = (block) => `${path.relative(root, block.file)}:${block.line}`;
  // A style block is compiled as the stylesheet of the page or component block
  // of the same name on the same page: the nearest one before it, else after it.
  const partners = new Map();
  for (const [index, block] of marked.entries()) {
    if (block.marker.kind !== 'style') continue;
    const candidates = marked.filter((other) => other.file === block.file && other.marker.name === block.marker.name
      && ['page', 'component'].includes(other.marker.kind));
    const partner = candidates.filter((other) => other.line < block.line).at(-1) ?? candidates[0];
    if (!partner) continue;
    partners.set(index, partner);
    (partner.styles ??= []).push(block);
  }

  const outcomes = new Array(marked.length);
  const builds = [...marked.keys()].filter((index) => marked[index].marker.kind !== 'style');
  let next = 0;
  const workers = Math.max(1, Math.min(concurrency ?? (os.availableParallelism?.() ?? os.cpus().length), builds.length));
  await Promise.all(Array.from({ length: workers }, async () => {
    while (next < builds.length) {
      const index = builds[next++];
      try {
        outcomes[index] = { ok: true, detail: await checkBlock(marked[index]) };
      } catch (error) {
        outcomes[index] = { ok: false, detail: error.message };
      }
    }
  }));
  for (const [index, block] of marked.entries()) {
    if (block.marker.kind !== 'style') continue;
    const partner = partners.get(index);
    if (!partner) {
      outcomes[index] = { ok: false, detail: `No page or component block named "${block.marker.name}" on this page to style` };
    } else {
      const { ok } = outcomes[marked.indexOf(partner)];
      outcomes[index] = ok ? { ok, detail: `with ${where(partner)}` } : { ok, detail: `Failed with ${where(partner)}; see that block` };
    }
  }
  for (const [index, block] of marked.entries()) {
    const location = where(block);
    const { ok, detail } = outcomes[index];
    if (ok) {
      report(`PASS ${location} (${block.marker.kind}, ${detail})`);
    } else {
      result.failed += 1;
      report(`FAIL ${location}\n${detail}`);
    }
  }

  const sections = new Map();
  for (const block of blocks) {
    const section = path.relative(directory, block.file).split(path.sep)[0];
    const entry = sections.get(section) ?? { covered: 0, total: 0 };
    entry.total += 1;
    if (block.marker) entry.covered += 1;
    sections.set(section, entry);
  }
  report('Coverage by section:');
  for (const [section, { covered, total }] of sections) {
    report(`  ${section.padEnd(20)} ${String(covered).padStart(4)}/${String(total).padEnd(4)} ${percent(covered, total)}%`);
  }

  if (thresholds) {
    if (typeof thresholds.covered === 'number' && result.covered < thresholds.covered) {
      result.belowThreshold.push(`${result.covered} covered blocks, threshold ${thresholds.covered}`);
    }
    if (typeof thresholds.percent === 'number' && result.percent < thresholds.percent) {
      result.belowThreshold.push(`${result.percent}% coverage, threshold ${thresholds.percent}%`);
    }
    for (const line of result.belowThreshold) report(`BELOW THRESHOLD ${line}`);
  }
  report(`Documentation examples: ${result.covered} covered, ${result.unmarked} unmarked, ${result.failed} failed (${result.percent}% covered)`);
  if (result.exempt) report(`Explicitly exempt examples: ${result.exempt}`);
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    let thresholdsPath = null;
    const at = args.indexOf('--thresholds');
    if (at !== -1) {
      thresholdsPath = args[at + 1];
      if (!thresholdsPath) throw new Error('--thresholds needs a file');
      args.splice(at, 2);
    }
    if (args.length > 1) throw new Error('Usage: node scripts/check-doc-examples.js [--thresholds file] [docs-directory]');
    // The committed floor applies to the real documentation; a directory given
    // on the command line is checked without one unless --thresholds names it.
    if (!args.length && !thresholdsPath) thresholdsPath = defaultThresholds;
    const thresholds = thresholdsPath ? JSON.parse(fs.readFileSync(path.resolve(thresholdsPath), 'utf8')) : null;
    checkJsConfig();
    const result = await checkExamples(path.resolve(args[0] || defaultDocs), { thresholds });
    process.exitCode = result.failed || result.belowThreshold.length ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
