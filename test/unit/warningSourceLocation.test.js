import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { checkSource } from 'avenx-core/tooling';
import loadConfig from '../../lib/config.js';

// #2160: template warnings reported lines counted in the template left after
// the declarations are removed, and quoted that rewritten template. Every
// position is in the file as written.
const FILE = path.join(os.tmpdir(), 'avenx-warning-loc', 'src', 'pages', 'home.page.js');
const SOURCE = [
  '<state n="0" />',
  '<computed name="dbl" value="n * 2" />',
  '<action name="noop">',
  '  n = n;',
  '</action>',
  '',
  '',
  '<div @css box>',
  '  <span @click="go()">L9</span>',
  '  <Missing />',
  '  <p>{{ ghost }}</p>',
  '  <p onclick="x()">L12 inline</p>',
  '  <p @css nosuch>L13</p>',
  '  <@defer when="visble">L14</@defer>',
  '</div>',
].join('\n');

const options = {
  filePath: FILE,
  rootDir: path.dirname(path.dirname(path.dirname(FILE))),
  config: { ...loadConfig(path.dirname(FILE)), warnings: {} },
  componentNames: ['Home'],
};

test('template warnings are located and framed in the source file (#2160)', () => {
  const found = checkSource(SOURCE, options);
  const at = (code, text) =>
    found.filter((r) => r.code === code && (!text || r.message.includes(text)) && r.line !== undefined);
  const lineOf = (r) => r.line;

  assert.deepEqual(at('AVX_W03', '"go"').map(lineOf), [9]);
  assert.deepEqual(at('AVX_W03', '"ghost"').map(lineOf), [11]);
  assert.deepEqual(at('AVX_W46').map(lineOf), [10]);
  assert.deepEqual(at('AVX_W66').map(lineOf).sort((a, b) => a - b), [9, 12]);
  // These were already correct and must stay so.
  assert.deepEqual(at('AVX_W79').map(lineOf), [14]);
  assert.deepEqual(at('AVX_W52').map(lineOf), [12]);

  for (const record of found.filter((r) => ['AVX_W03', 'AVX_W46', 'AVX_W66'].includes(r.code))) {
    assert.ok(!/avenx-[0-9a-f]{8}/.test(record.frame || ''), `generated class in frame:\n${record.frame}`);
    const framed = /^\s*\d+ \| .*$/m.exec(record.frame || '');
    assert.ok(framed !== undefined, `no frame for ${record.code}`);
  }
});

test('data-ax-deadlock-loc names the <@deadlock> tag in the file (#2160)', async () => {
  const { default: ComponentParser } = await import('../../lib/compiler/ComponentParser.js');
  const { default: StyleProcessor } = await import('../../lib/compiler/StyleProcessor.js');
  const source = [
    '<state n="0" />',
    '',
    '',
    '<div>',
    '  <@deadlock name="outer"><@deadlock name="inner"><p>x</p></@deadlock></@deadlock>',
    '</div>',
  ].join('\n');
  const parser = new ComponentParser(new StyleProcessor({}, options.config), [], options.config);
  parser.setRootDir(options.rootDir);
  const out = parser.compileSource(source, { filePath: FILE, type: 'page', rootDir: options.rootDir, config: options.config });
  const loc = (name) => new RegExp(`data-ax-deadlock-name=\\\\?"${name}\\\\?"[^>]*data-ax-deadlock-loc=\\\\?"([^"\\\\]*)`).exec(out)?.[1];
  assert.equal(loc('outer'), 'src/pages/home.page.js:5:3', out);
  assert.equal(loc('inner'), 'src/pages/home.page.js:5:27', out);
});

test('a rewritten tag keeps its own line when an identical tag follows (#2160)', () => {
  const source = ['<div>', '  <img @css missing src="one.png">', '  <img src="one.png">', '</div>'].join('\n');
  const found = checkSource(source, options).filter((r) => r.code === 'AVX_W65');
  assert.deepEqual(found.map((r) => r.line), [2, 3]);
});

test('a <@deadlock> moved by <@suspense> keeps its own line (#2160)', async () => {
  const { default: ComponentParser } = await import('../../lib/compiler/ComponentParser.js');
  const { default: StyleProcessor } = await import('../../lib/compiler/StyleProcessor.js');
  const source = [
    '<state n="0" />',
    '<div>',
    '  <@suspense>',
    '    <@fallback><@deadlock name="fb"><i>f</i></@deadlock></@fallback>',
    '    <@deadlock name="main"><p>m</p></@deadlock>',
    '  </@suspense>',
    '</div>',
  ].join('\n');
  const parser = new ComponentParser(new StyleProcessor({}, options.config), [], options.config);
  parser.setRootDir(options.rootDir);
  const out = parser.compileSource(source, { filePath: FILE, type: 'page', rootDir: options.rootDir, config: options.config });
  const loc = (name) => new RegExp(`data-ax-deadlock-name=\\\\?"${name}\\\\?"[^>]*data-ax-deadlock-loc=\\\\?"([^"\\\\]*)`).exec(out)?.[1];
  assert.equal(loc('main'), 'src/pages/home.page.js:5:5', out);
  assert.equal(loc('fb'), 'src/pages/home.page.js:4:16', out);
});
