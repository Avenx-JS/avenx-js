import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultDocsDirectory = path.join(root, 'docs/src/content/docs');
const fixtures = path.join(root, 'test/fixtures/docs');
const defaultDocs = path.join(root, 'docs/src/content/docs');
const defaultThresholds = path.join(root, 'doc-examples-thresholds.json');

/**
 * What a marked block is, and therefore which file of the fixture it becomes.
 * entry: src/main.app.js. page: src/pages/<name>.page.js.
 * component: src/components/<name>/<name>.component.js. config: avenx.config.json.
 * style: the stylesheet beside the page or component block of the same name
 * on the same documentation page, built together with it.
 */
export const BLOCK_KINDS = ['entry', 'page', 'component', 'style', 'config'];
const KIND_LANGUAGES = {
  entry: ['js', 'javascript'],
  page: ['html', 'js', 'javascript'],
  component: ['html', 'js', 'javascript'],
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
  if (options.name !== undefined && !['page', 'component', 'style'].includes(kind)) {
    throw new Error(`${where}: name= only applies to page, component and style blocks`);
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

const COMPILE_MARKERS = new Set(['avenx-build', 'avenx-component', 'avenx-page', 'avenx-bridge', 'avenx-module']);
const WORKSPACE_PLUGINS = [
  ['@avenx/charts', path.join(root, 'plugins/avenx-charts')],
  ['@avenx/i18n', path.join(root, 'plugins/avenx-i18n')],
  ['@avenx/persistence', path.join(root, 'plugins/avenx-persistence')],
  ['@avenx/vite', path.join(root, 'plugins/avenx-vite')],
];
const rootManifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// Minimum covered percentage per documentation section when checking the full docs tree.
export const SECTION_THRESHOLDS = Object.freeze({
  guides: 23.39,
});

function tokenizeInfoString(infoString) {
  return infoString.match(/\S+="[^"]*"|\S+='[^']*'|\S+/g) || [];
}

function stripQuotes(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  return value;
}

// Keep fence boundaries: a Markdown example can itself contain shorter fences.
export function codeBlocks(source, file) {
  const blocks = [];
  let open = null;
  for (const [index, line] of source.split(/\r?\n/).entries()) {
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
      if (start && (start[1][0] === '~' || !start[2].includes('`'))) {
        const [language = '', ...info] = tokenizeInfoString(start[2].trim());
        const markers = info.filter((part) => {
          const name = part.split('=')[0];
          return COMPILE_MARKERS.has(name) || name === 'avenx-exempt';
        });
        if (markers.length > 1) throw new Error(`${file}:${index + 1}: duplicate avenx-build marker`);
        const rawMarker = markers[0];
        let marker = rawMarker;
        let exemptReason;
        if (rawMarker && rawMarker.split('=')[0] === 'avenx-exempt') {
          const eq = rawMarker.indexOf('=');
          exemptReason = eq === -1 ? '' : stripQuotes(rawMarker.slice(eq + 1)).trim();
          if (!exemptReason) {
            throw new Error(
              `${file}:${index + 1}: avenx-exempt requires a non-empty reason (e.g. avenx-exempt=fragment)`,
            );
          }
          marker = undefined;
        }
        open = {
          file,
          line: index + 2,
          fence: start[1],
          language,
          marker,
          exemptReason,
          lines: [],
        };
      }
    }
  }
  if (open && (open.marker || open.exemptReason !== undefined)) {
    throw new Error(`${file}:${open.line}: unclosed marked code fence`);
  }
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
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) return markdownFiles(file);
      return entry.isFile() && /\.mdx?$/.test(entry.name) ? [file] : [];
    });
}

function copyWorkspacePlugins(scratchDir) {
  const nodeModulesDir = path.join(scratchDir, 'node_modules');
  for (const [pkgName, targetDir] of WORKSPACE_PLUGINS) {
    const srcDir = path.join(targetDir, 'src');
    const manifest = path.join(targetDir, 'package.json');
    if (!fs.existsSync(manifest) || !fs.existsSync(srcDir)) continue;
    const destDir = path.join(nodeModulesDir, ...pkgName.split('/'));
    fs.mkdirSync(destDir, { recursive: true });
    fs.copyFileSync(manifest, path.join(destDir, 'package.json'));
    fs.cpSync(srcDir, path.join(destDir, 'src'), { recursive: true });
  }
}

function resolvePackageExport(pkgDir, manifest, subpath) {
  const key = subpath ? `./${subpath}` : '.';
  const exportsMap = manifest.exports || {};
  let entry = exportsMap[key];
  if (!entry) {
    for (const [pattern, target] of Object.entries(exportsMap)) {
      if (!pattern.includes('*')) continue;
      const [prefix, suffix] = pattern.split('*');
      if (key.startsWith(prefix) && key.endsWith(suffix)) {
        const star = key.slice(prefix.length, key.length - suffix.length);
        const raw = typeof target === 'string' ? target : target?.default;
        if (raw) entry = raw.replaceAll('*', star);
        break;
      }
    }
  }
  const targetPath = typeof entry === 'string' ? entry : entry?.default;
  return targetPath ? path.resolve(pkgDir, targetPath) : null;
}

function workspaceResolvePlugin() {
  const pluginMap = new Map(
    WORKSPACE_PLUGINS.map(([name, dir]) => [
      name,
      { dir, manifest: JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) },
    ]),
  );
  return {
    name: 'avenx-workspace-resolve',
    setup(build) {
      build.onResolve({ filter: /^(avenx-core|@avenx\/[^/]+)(\/.*)?$/ }, (args) => {
        if (args.path === 'avenx-core' || args.path.startsWith('avenx-core/')) {
          const sub = args.path === 'avenx-core' ? '' : args.path.slice('avenx-core/'.length);
          const resolved = resolvePackageExport(root, rootManifest, sub);
          return resolved ? { path: resolved } : undefined;
        }
        const parts = args.path.split('/');
        const pkgName = `${parts[0]}/${parts[1]}`;
        const pkg = pluginMap.get(pkgName);
        if (!pkg) return undefined;
        const sub = parts.slice(2).join('/');
        const resolved = resolvePackageExport(pkg.dir, pkg.manifest, sub);
        return resolved ? { path: resolved } : undefined;
      });
      build.onLoad({ filter: /\.(component|page)\.js$/ }, (args) => {
        if (!fs.existsSync(args.path)) return undefined;
        return { contents: 'export default class CompiledComponentStub {}\n', loader: 'js' };
      });
    },
  };
}

function targetRelativePath(kind) {
  switch (kind) {
    case 'avenx-build':
      return 'src/main.app.js';
    case 'avenx-component':
      return 'src/components/example.component.js';
    case 'avenx-page':
      return 'src/pages/example.page.js';
    case 'avenx-bridge':
      return 'src/global/example.bridge.js';
    case 'avenx-module':
      return 'src/example.module.js';
    default:
      throw new Error(`Unknown documentation marker: ${kind}`);
  }
}

function allowedLanguagesForKind(kind) {
  if (kind === 'avenx-component' || kind === 'avenx-page') {
    return ['javascript', 'js', 'html'];
  }
  return ['javascript', 'js'];
}

function computeSectionStats(directory, blocks) {
  const sections = new Map();
  for (const block of blocks) {
    const rel = path.relative(directory, block.file).split(path.sep).join('/');
    const section = rel.includes('/') ? rel.split('/')[0] : '(root)';
    if (!sections.has(section)) {
      sections.set(section, { covered: 0, exempt: 0, unmarked: 0, total: 0 });
    }
    const stats = sections.get(section);
    stats.total += 1;
    if (block.marker) stats.covered += 1;
    else if (block.exemptReason) stats.exempt += 1;
    else stats.unmarked += 1;
  }
  return sections;
}

/**
 * Compiles all marked documentation code blocks under `directory` and checks section thresholds.
 * @param {string} directory
 * @param {(message: string) => void} [report]
 * @param {object} [options]
 * @param {Record<string, number>} [options.thresholds]
 * @returns {Promise<{ covered: number, exempt: number, unmarked: number, failed: number, sections: Record<string, object>, thresholdFailures: string[] }>}
 */
export async function checkExamples(directory, report = console.log, options = {}) {
  const resolvedDirectory = path.resolve(directory);
  const thresholds = options.thresholds ?? (resolvedDirectory === defaultDocsDirectory ? SECTION_THRESHOLDS : {});

  const blocks = markdownFiles(resolvedDirectory).flatMap((file) => codeBlocks(fs.readFileSync(file, 'utf8'), file));
  const marked = blocks.filter((block) => block.marker);
  const exempt = blocks.filter((block) => block.exemptReason);
  const unmarked = blocks.length - marked.length - exempt.length;
  const sectionsMap = computeSectionStats(resolvedDirectory, blocks);

  const result = {
    covered: marked.length,
    exempt: exempt.length,
    unmarked,
    failed: 0,
    sections: Object.fromEntries(
      [...sectionsMap.entries()].map(([name, s]) => [
        name,
        { ...s, pct: s.total ? Number(((s.covered / s.total) * 100).toFixed(2)) : 0 },
      ]),
    ),
    thresholdFailures: [],
  };

  if (!marked.length) throw new Error('No marked documentation examples found');

  for (const block of marked) {
    const location = `${path.relative(root, block.file)}:${block.line}`;
    const eqIndex = block.marker.indexOf('=');
    const kind = eqIndex === -1 ? block.marker : block.marker.slice(0, eqIndex);
    const fixture = eqIndex === -1 ? 'basic' : block.marker.slice(eqIndex + 1);
    let scratch;
    try {
      const allowedLangs = allowedLanguagesForKind(kind);
      if (!allowedLangs.includes(block.language)) {
        throw new Error(`${kind} requires a ${allowedLangs.join(' or ')} block`);
      }
      if (!/^[a-z0-9-]+$/.test(fixture) || !fs.existsSync(path.join(fixtures, fixture))) {
        throw new Error(`Unknown documentation fixture: ${fixture}`);
      }
      scratch = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'avenx-doc-example-'));
      fs.cpSync(path.join(fixtures, fixture), scratch, { recursive: true });
      if (kind !== 'avenx-module' && block.code.includes('@avenx/')) {
        copyWorkspacePlugins(scratch);
      }

      const relTarget = targetRelativePath(kind);
      const absTarget = path.join(scratch, relTarget);
      fs.mkdirSync(path.dirname(absTarget), { recursive: true });
      // Compile the published example verbatim. Supporting pages live in the
      // named fixture; do not patch snippets or inject imports to make them pass.
      fs.writeFileSync(absTarget, block.code);

      if (kind === 'avenx-module') {
        await esbuild.build({
          entryPoints: [absTarget],
          bundle: true,
          format: 'esm',
          platform: 'node',
          write: false,
          nodePaths: [path.join(root, 'node_modules')],
          plugins: [workspaceResolvePlugin()],
          external: ['node:*'],
          logLevel: 'silent',
        });
      } else {
        const build = spawnSync(process.execPath, [path.join(root, 'bin/avenx.js'), 'build'], {
          cwd: scratch,
          encoding: 'utf8',
          timeout: 60000,
          env: { ...process.env, NO_COLOR: '1' },
          maxBuffer: 4 * 1024 * 1024,
        });
        if (build.error || build.status !== 0) {
          throw new Error(
            `${build.error || `build exited ${build.status}`}\n${build.stdout || ''}${build.stderr || ''}`,
          );
        }
        if (!fs.statSync(path.join(scratch, 'dist/bundle.js')).size) {
          throw new Error('Build produced an empty bundle');
        }
      }
      report(`PASS ${location} (${kind}:${fixture})`);
    } catch (error) {
      result.failed += 1;
      report(`FAIL ${location}\n${detail}`);
    }
  }

  for (const [section, floor] of Object.entries(thresholds)) {
    const stats = result.sections[section];
    if (!stats) {
      result.thresholdFailures.push(`Section "${section}" not found`);
    } else {
      if (stats.pct < floor) {
        result.thresholdFailures.push(
          `Section "${section}" coverage ${stats.pct}% is below threshold ${floor}% (${stats.covered}/${stats.total})`,
        );
      }
      if (floor > 0 && stats.unmarked > 0) {
        result.thresholdFailures.push(
          `Section "${section}" has ${stats.unmarked} unmarked block(s); mark each block compilable or avenx-exempt=<reason>`,
        );
      }
    }
  }

  if (sectionsMap.size > 1 || resolvedDirectory === defaultDocsDirectory) {
    for (const [name, s] of Object.entries(result.sections)) {
      report(
        `  ${name.padEnd(20)} ${String(s.covered).padStart(3)}/${String(s.total).padEnd(4)} ${String(s.pct).padStart(6)}% (${s.exempt} exempt, ${s.unmarked} unmarked)`,
      );
    }
  }

  const totalPct = blocks.length ? ((result.covered / blocks.length) * 100).toFixed(2) : '0.00';
  const suffix =
    result.exempt > 0 || resolvedDirectory === defaultDocsDirectory
      ? ` (${result.exempt} exempt, ${totalPct}% covered)`
      : '';
  report(
    `Documentation examples: ${result.covered} covered, ${result.unmarked} unmarked, ${result.failed} failed${suffix}`,
  );

  for (const failure of result.thresholdFailures) {
    report(`THRESHOLD FAIL: ${failure}`);
  }

  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length > 3) throw new Error('Usage: node scripts/check-doc-examples.js [docs-directory]');
    const result = await checkExamples(path.resolve(process.argv[2] || defaultDocsDirectory));
    process.exitCode = result.failed || result.thresholdFailures.length ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
