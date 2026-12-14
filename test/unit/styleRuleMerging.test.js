/**
 * @file styleRuleMerging.test.js
 * @description Acceptance criteria coverage for Issue #2161:
 *   merging adjacent same-selector, same-at-rule CSS declarations into a single
 *   rule while preserving cascade order, special constructs, column-granular
 *   source maps (`bundle.css.map` & `style.inlineSourceMap`), and computed-style
 *   rendering parity.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import { createCompiler as createViteCompiler } from '../../plugins/avenx-vite/src/compiler.js';
import { loadStyle } from '../../plugins/avenx-vite/src/css.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const BIN_PATH = path.join(REPO_ROOT, 'bin/avenx.js');

const VLQ_BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Decodes a Base64 VLQ segment string into an array of signed integers.
 * @param {string} segment - Encoded VLQ segment.
 * @returns {number[]} Decoded integer fields.
 */
function decodeVLQSegment(segment) {
  const values = [];
  let i = 0;
  while (i < segment.length) {
    let result = 0;
    let shift = 0;
    let continuation = true;
    while (continuation) {
      const digit = VLQ_BASE64.indexOf(segment[i++]);
      if (digit === -1) throw new Error(`Invalid Base64 VLQ digit in "${segment}"`);
      continuation = (digit & 32) !== 0;
      result += (digit & 31) << shift;
      shift += 5;
    }
    const negative = (result & 1) === 1;
    const magnitude = result >> 1;
    values.push(negative ? -magnitude : magnitude);
  }
  return values;
}

/**
 * Decodes Source Map v3 `mappings` into per-line segment records (1-based lines, 0-based cols).
 * @param {string} mappings - Source Map v3 `mappings` string.
 * @returns {Array<Array<{genLine: number, genCol: number, sourceIdx: number, sourceLine: number, sourceCol: number}>>}
 *   Decoded segments grouped by 0-based generated line index.
 */
function decodeMappings(mappings) {
  let prevSourceIdx = 0;
  let prevSourceLine = 0;
  let prevSourceCol = 0;

  return mappings.split(';').map((lineStr, genLineIdx) => {
    let prevGenCol = 0;
    if (!lineStr) return [];
    return lineStr.split(',').map((segStr) => {
      const [dGenCol, dSourceIdx, dSourceLine, dSourceCol] = decodeVLQSegment(segStr);
      prevGenCol += dGenCol;
      prevSourceIdx += dSourceIdx;
      prevSourceLine += dSourceLine;
      prevSourceCol += dSourceCol;
      return {
        genLine: genLineIdx + 1,
        genCol: prevGenCol,
        sourceIdx: prevSourceIdx,
        sourceLine: prevSourceLine + 1,
        sourceCol: prevSourceCol,
      };
    });
  });
}

/**
 * Looks up the decoded segment covering `(genLine, genCol)` (exact column or nearest preceding).
 * @param {ReturnType<typeof decodeMappings>} decoded - Decoded mappings table.
 * @param {number} genLine - One-based generated line number.
 * @param {number} genCol - Zero-based generated column index.
 * @returns {object|null} Matching segment, or null.
 */
function findMappingAt(decoded, genLine, genCol) {
  const lineSegments = decoded[genLine - 1] || [];
  let match = null;
  for (const seg of lineSegments) {
    if (seg.genCol <= genCol) match = seg;
    else break;
  }
  return match;
}

/**
 * Compiles one component source + CSS pair in a fresh temporary directory.
 * @param {string} workDir - Temporary root directory.
 * @param {string} name - Component file stem.
 * @param {string} template - Component template source.
 * @param {string} css - Component stylesheet source.
 * @returns {{css: string, html: string, processor: StyleProcessor, cssPath: string}} Compile outputs.
 */
function compileComponent(workDir, name, template, css) {
  const dir = path.join(workDir, name);
  fs.mkdirSync(dir, { recursive: true });
  const jsPath = path.join(dir, `${name}.component.js`);
  const cssPath = path.join(dir, `${name}.component.css`);
  fs.writeFileSync(jsPath, template);
  fs.writeFileSync(cssPath, css);

  const processor = new StyleProcessor();
  const parser = new ComponentParser(processor);
  const generated = parser.parse(jsPath, 'component');
  return {
    css: processor.getGlobalStyles(),
    html: generated,
    processor,
    cssPath,
  };
}

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-style-merge-'));

try {
  console.log('🧪 Running Issue #2161 style rule merging acceptance tests...');

  // --- AC #1: Single rule per N declarations ----------------------------------
  {
    const { css, processor } = compileComponent(
      workDir,
      'quickstart',
      '<div @css card>Card</div>',
      `<@css>
  card {
    padding: 2rem;
    border: 2px solid #1e1b4b;
    border-radius: 1rem;
    background: #ffffff;
    color: #0f172a;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1);
    margin: 1rem;
  }
</@css>
`,
    );

    const ruleLines = css.split('\n').filter((line) => line.trim().startsWith('.avenx-'));
    assert.strictEqual(ruleLines.length, 1, `7-declaration card block must emit 1 rule, got:\n${css}`);
    assert.strictEqual(processor.scopedRules.length, 1);

    const expectedDecls = [
      'padding: 2rem',
      'border: 2px solid #1e1b4b',
      'border-radius: 1rem',
      'background: #ffffff',
      'color: #0f172a',
      'box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1)',
      'margin: 1rem',
    ];
    let lastPos = -1;
    for (const decl of expectedDecls) {
      const pos = ruleLines[0].indexOf(decl);
      assert.ok(pos > lastPos, `Declaration "${decl}" missing or out of order in: ${ruleLines[0]}`);
      lastPos = pos;
    }
    console.log('  ✅ AC #1: 7-declaration block emits 1 rule in exact declaration order');
  }

  // --- AC #2: Declaration order, duplicates, shorthand+longhand, cascade -----
  {
    const sp = new StyleProcessor();
    const fallbackBlock = `
      display: block;
      display: flex;
      background: #ffffff;
      background: oklch(0.98 0 0);
      padding: 1rem;
      padding-top: 2rem;
      content: "a; b";
      background-image: url("data:image/svg+xml;utf8,<svg></svg>");
    `;
    const hash = sp.getHash(fallbackBlock, 'CascadeComp');
    sp.extractRules(fallbackBlock, hash);

    const lines = sp.scopedStyles.trim().split('\n');
    assert.strictEqual(lines.length, 1, `Should emit 1 merged rule, got:\n${sp.scopedStyles}`);
    assert.strictEqual(
      lines[0],
      `.${hash} { display: block; display: flex; background: #ffffff; background: oklch(0.98 0 0); padding: 1rem; padding-top: 2rem; content: "a; b"; background-image: url("data:image/svg+xml;utf8,<svg></svg>"); }`,
    );

    // Non-adjacent same-selector rules separated by an intervening selector MUST NOT merge
    const nonAdjacent = `
      .a { color: red; }
      .b { color: blue; }
      .a { color: green; }
    `;
    const spNonAdj = new StyleProcessor();
    const hashNonAdj = spNonAdj.getHash(nonAdjacent, 'NonAdjComp');
    spNonAdj.extractRules(nonAdjacent, hashNonAdj);
    assert.strictEqual(
      spNonAdj.scopedStyles,
      `.${hashNonAdj}.a { color: red; }\n.${hashNonAdj}.b { color: blue; }\n.${hashNonAdj}.a { color: green; }\n`,
      'Non-adjacent .a rules separated by .b must remain separate in exact cascade order',
    );

    // Unquoted url(data:...;...) must not split on semicolon inside parens
    const unquotedUrl = `
      background-image: url(data:image/svg+xml;utf8,<svg></svg>);
      color: black;
    `;
    const spUrl = new StyleProcessor();
    const hashUrl = spUrl.getHash(unquotedUrl, 'UrlComp');
    spUrl.extractRules(unquotedUrl, hashUrl);
    assert.strictEqual(
      spUrl.scopedStyles,
      `.${hashUrl} { background-image: url(data:image/svg+xml;utf8,<svg></svg>); color: black; }\n`,
    );
    console.log('  ✅ AC #2: duplicate fallbacks, shorthand+longhand, cascade order, and ; inside strings/urls');
  }

  // --- AC #3: Contexts, @media/@supports/@container/@keyframes, @def, <@global>, data-ax-style
  {
    const { css, html } = compileComponent(
      workDir,
      'contexts',
      '<div @css box data-ax-style="{{ { opacity: 1 } }}"><span>hi</span></div>',
      `<@global>
  @def accent #2563eb;
  body { margin: 0; }
</@global>

<@css>
  box {
    --local-gap: 8px;
    padding: 10px;
    color: @accent;

    &:hover {
      color: white;
      background: @accent;
    }

    & :deep(.child) {
      gap: var(--local-gap);
      display: grid;
    }

    @media (max-width: 600px) {
      padding: 4px;
      color: black;
    }

    @supports (display: grid) {
      display: grid;
      grid-template-columns: 1fr 1fr;
    }

    @container (min-width: 300px) {
      font-size: 1.1rem;
      line-height: 1.4;
    }
  }

  @media (max-width: 600px) {
    box { width: 100%; }
    box { height: auto; }
  }

  @keyframes fadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
  }
</@css>
`,
    );

    const hashMatch = css.match(/\.(avenx-[0-9a-f]+)/);
    assert.ok(hashMatch, `Expected scoped hash in CSS:\n${css}`);
    const hash = hashMatch[1];

    assert.ok(html.includes('data-ax-style'), 'data-ax-style binding must remain intact');
    assert.ok(css.includes('body { margin: 0; }'), '<@global> output must pass through');
    assert.ok(
      css.includes(`.${hash} { --ax-${hash.replace('avenx-', '')}-local-gap: 8px; padding: 10px; color: #2563eb; }`),
      `Base rule should merge with @def and scoped custom property:\n${css}`,
    );
    assert.ok(
      css.includes(`.${hash}:hover { color: white; background: #2563eb; }`),
      `Multi-line &:hover rule must normalize to one line:\n${css}`,
    );
    assert.ok(
      css.includes(`.${hash} .child { gap: var(--ax-${hash.replace('avenx-', '')}-local-gap); display: grid; }`),
      `:deep() nested rule must merge declarations:\n${css}`,
    );
    assert.ok(
      css.includes(`@media (max-width: 600px) {\n.${hash} { padding: 4px; color: black; }\n}`),
      `Declarations inside @media must merge without merging with top-level:\n${css}`,
    );
    assert.ok(
      css.includes(`@supports (display: grid) {\n.${hash} { display: grid; grid-template-columns: 1fr 1fr; }\n}`),
      `Declarations inside @supports must merge without merging with top-level:\n${css}`,
    );
    assert.ok(
      css.includes(`@container (min-width: 300px) {\n.${hash} { font-size: 1.1rem; line-height: 1.4; }\n}`),
      `Declarations inside @container must merge:\n${css}`,
    );
    assert.ok(
      css.includes(`@media (max-width: 600px) {\n.${hash} { width: 100%; height: auto; }\n}`),
      `Adjacent identical @media wrappers from top-level rules should coalesce:\n${css}`,
    );
    assert.ok(
      /@keyframes fadeIn-[0-9a-f]+ \{\s*from \{ opacity: 0; \}\s*to \{ opacity: 1; \}\s*\}/.test(css),
      `@keyframes frames must remain intact:\n${css}`,
    );
    console.log('  ✅ AC #3: @media, @supports, @container, @keyframes, :hover, :deep(), @def, --var, <@global>');
  }

  // --- AC #5: Column-granular bundle.css.map AND style.inlineSourceMap -------
  {
    const cssSource = `<@css>
  panel {
    padding: 2rem;
    border-radius: 12px;
    color: #0f172a;
    background: #ffffff;

    &:hover {
      color: #2563eb;
      background: #f8fafc;
    }

    @media (max-width: 600px) {
      padding: 1rem;
      margin: 0;
    }
  }
</@css>
`;
    const dir = path.join(workDir, 'sourcemap-check');
    fs.mkdirSync(dir, { recursive: true });
    const jsPath = path.join(dir, 'Panel.component.js');
    const cssPath = path.join(dir, 'Panel.component.css');
    const distDir = path.join(dir, 'dist');
    fs.writeFileSync(jsPath, '<div @css panel>Panel</div>\n');
    fs.writeFileSync(cssPath, cssSource);

    const sp = new StyleProcessor();
    new ComponentParser(sp).parse(jsPath, 'component');

    const prodCss = sp.getGlobalStyles({ dev: false, distDir, cssFileName: 'bundle.css' });
    const extMap = sp.getSourceMap(distDir, 'bundle.css');

    const devCss = sp.getGlobalStyles({
      dev: true,
      sourceMap: 'inline',
      distDir,
      cssFileName: 'bundle.css',
    });
    const inlineMatch = devCss.match(
      /\/\*# sourceMappingURL=data:application\/json;charset=utf-8;base64,([A-Za-z0-9+/=]+) \*\//,
    );
    assert.ok(inlineMatch, 'Dev CSS must include inline base64 source map');
    const inlineMap = JSON.parse(Buffer.from(inlineMatch[1], 'base64').toString('utf8'));

    for (const [label, map, cssText] of [
      ['external bundle.css.map', extMap, prodCss],
      [
        'inline style.inlineSourceMap',
        inlineMap,
        devCss.replace(
          /\n\/\*# sourceMappingURL=data:application\/json;charset=utf-8;base64,[A-Za-z0-9+/=]+ \*\/\n$/,
          '',
        ),
      ],
    ]) {
      const lines = cssText.split('\n');
      const decoded = decodeMappings(map.mappings);
      assert.strictEqual(decoded.length, lines.length, `${label}: mappings line count must match CSS line count`);

      // Base merged line: padding (line 2), border-radius (line 4), ..., background (line 6)
      // Note: ComponentParser trims leading newline inside block, so line 2 is `panel {`,
      // first decl starts at block startLine (2), subsequent decls follow by relative offset (+1, +2, +3).
      const baseLineIdx = lines.findIndex((l) => l.includes('padding: 2rem; border-radius: 12px;'));
      assert.ok(baseLineIdx !== -1, `${label}: merged base rule line missing`);
      const baseLineNum = baseLineIdx + 1;
      const baseLine = lines[baseLineIdx];

      const colFirst = baseLine.indexOf('padding: 2rem');
      const colMid = baseLine.indexOf('border-radius: 12px');
      const colLast = baseLine.indexOf('background: #ffffff');

      const mapFirst = findMappingAt(decoded, baseLineNum, colFirst);
      const mapMid = findMappingAt(decoded, baseLineNum, colMid);
      const mapLast = findMappingAt(decoded, baseLineNum, colLast);

      assert.ok(mapFirst && mapMid && mapLast, `${label}: expected column mappings for 1st, mid, last decls`);
      assert.strictEqual(mapMid.sourceLine - mapFirst.sourceLine, 1, `${label}: 2nd decl is +1 line after 1st`);
      assert.strictEqual(mapLast.sourceLine - mapFirst.sourceLine, 3, `${label}: 4th decl is +3 lines after 1st`);

      // Nested &:hover merged line
      const hoverLineIdx = lines.findIndex((l) => l.includes(':hover { color: #2563eb; background: #f8fafc; }'));
      assert.ok(hoverLineIdx !== -1, `${label}: merged :hover line missing`);
      const hoverLine = lines[hoverLineIdx];
      const hoverFirst = findMappingAt(decoded, hoverLineIdx + 1, hoverLine.indexOf('color: #2563eb'));
      const hoverLast = findMappingAt(decoded, hoverLineIdx + 1, hoverLine.indexOf('background: #f8fafc'));
      assert.strictEqual(hoverLast.sourceLine - hoverFirst.sourceLine, 1, `${label}: :hover 2nd decl is +1 line`);

      // @media merged line
      const mediaLineIdx = lines.findIndex((l) => l.includes('padding: 1rem; margin: 0;'));
      assert.ok(mediaLineIdx !== -1, `${label}: merged @media rule line missing`);
      const mediaLine = lines[mediaLineIdx];
      const mediaFirst = findMappingAt(decoded, mediaLineIdx + 1, mediaLine.indexOf('padding: 1rem'));
      const mediaLast = findMappingAt(decoded, mediaLineIdx + 1, mediaLine.indexOf('margin: 0'));
      assert.strictEqual(mediaLast.sourceLine - mediaFirst.sourceLine, 1, `${label}: @media 2nd decl is +1 line`);
    }
    console.log('  ✅ AC #5: column-granular VLQ mappings verified for bundle.css.map & style.inlineSourceMap');
  }

  // --- AC #6: Computed-style rendering parity (happy-dom) --------------------
  {
    const cssSource = `<@css>
  card {
    display: block;
    display: flex;
    padding: 1rem;
    padding-top: 2rem;
    border-radius: 12px;
    background-color: rgb(255, 255, 255);
    text-align: center;
    max-width: 800px;
    margin-left: 16px;
    color: rgb(15, 23, 42);

    & .inner {
      font-weight: 700;
      letter-spacing: 2px;
    }

    @media all {
      border-top-width: 3px;
      border-top-style: solid;
    }
  }
</@css>
`;
    const { css: mergedCss } = compileComponent(
      workDir,
      'parity',
      '<div @css card><span class="inner">Parity</span></div>',
      cssSource,
    );
    const hash = mergedCss.match(/\.(avenx-[0-9a-f]+)/)[1];

    // Equivalent unmerged per-declaration stylesheet
    const unmergedCss = [
      `.${hash} { display: block; }`,
      `.${hash} { display: flex; }`,
      `.${hash} { padding: 1rem; }`,
      `.${hash} { padding-top: 2rem; }`,
      `.${hash} { border-radius: 12px; }`,
      `.${hash} { background-color: rgb(255, 255, 255); }`,
      `.${hash} { text-align: center; }`,
      `.${hash} { max-width: 800px; }`,
      `.${hash} { margin-left: 16px; }`,
      `.${hash} { color: rgb(15, 23, 42); }`,
      `.${hash} .inner { font-weight: 700; }`,
      `.${hash} .inner { letter-spacing: 2px; }`,
      `@media all {`,
      `.${hash} { border-top-width: 3px; }`,
      `.${hash} { border-top-style: solid; }`,
      `}`,
    ].join('\n');

    const measureDom = (stylesheetText) => {
      const win = new Window({ url: 'http://localhost' });
      try {
        win.document.head.innerHTML = `<style>${stylesheetText}</style>`;
        win.document.body.innerHTML = `<div id="card" class="${hash}"><span id="inner" class="inner">Parity</span></div>`;
        const cardStyle = win.getComputedStyle(win.document.getElementById('card'));
        const innerStyle = win.getComputedStyle(win.document.getElementById('inner'));
        return {
          display: cardStyle.display,
          paddingTop: cardStyle.paddingTop,
          paddingRight: cardStyle.paddingRight,
          paddingBottom: cardStyle.paddingBottom,
          paddingLeft: cardStyle.paddingLeft,
          borderRadius: cardStyle.borderRadius,
          backgroundColor: cardStyle.backgroundColor,
          textAlign: cardStyle.textAlign,
          maxWidth: cardStyle.maxWidth,
          marginLeft: cardStyle.marginLeft,
          color: cardStyle.color,
          borderTopWidth: cardStyle.borderTopWidth,
          borderTopStyle: cardStyle.borderTopStyle,
          innerFontWeight: innerStyle.fontWeight,
          innerLetterSpacing: innerStyle.letterSpacing,
        };
      } finally {
        win.close();
      }
    };

    const computedMerged = measureDom(mergedCss);
    const computedUnmerged = measureDom(unmergedCss);
    assert.deepStrictEqual(
      computedMerged,
      computedUnmerged,
      'Computed styles must be 100% identical between merged and unmerged stylesheets',
    );
    assert.strictEqual(computedMerged.paddingTop, '32px');
    assert.strictEqual(computedMerged.paddingLeft, '16px');
    assert.strictEqual(computedMerged.display, 'flex');
    console.log('  ✅ AC #6: happy-dom computed-style parity verified across all properties');
  }

  // --- AC #4: Build verification (routing scaffold, charts example, Vite parity)
  {
    const routingDir = path.join(workDir, 'routing-app');
    fs.mkdirSync(routingDir, { recursive: true });
    let res = spawnSync(process.execPath, [BIN_PATH, 'init', '-y', '--layout', 'routing'], {
      cwd: routingDir,
      encoding: 'utf8',
    });
    assert.strictEqual(res.status, 0, `routing init failed:\n${res.stdout}${res.stderr}`);
    res = spawnSync(process.execPath, [BIN_PATH, 'build'], { cwd: routingDir, encoding: 'utf8' });
    assert.strictEqual(res.status, 0, `routing build failed:\n${res.stdout}${res.stderr}`);

    const routingCss = fs.readFileSync(path.join(routingDir, 'dist/bundle.css'), 'utf8');
    const routingMap = JSON.parse(fs.readFileSync(path.join(routingDir, 'dist/bundle.css.map'), 'utf8'));
    const routingSelectors = routingCss
      .split('\n')
      .map((l) => l.match(/^(\.avenx-[^\s{]+)\s*\{/)?.[1])
      .filter(Boolean);
    assert.strictEqual(routingSelectors.length, 5, `routing should emit 5 grouped rules, got:\n${routingCss}`);
    for (let i = 1; i < routingSelectors.length; i++) {
      assert.notStrictEqual(
        routingSelectors[i],
        routingSelectors[i - 1],
        `Adjacent duplicate selector ${routingSelectors[i]} found in routing bundle.css`,
      );
    }
    const decodedRouting = decodeMappings(routingMap.mappings);
    const routingBaseCss = routingCss.replace(/\n\/\*# sourceMappingURL=bundle\.css\.map \*\/\n$/, '');
    assert.strictEqual(decodedRouting.length, routingBaseCss.split('\n').length);

    // avenx-charts/example build check
    const chartsDir = path.join(workDir, 'charts-example');
    fs.cpSync(path.join(REPO_ROOT, 'plugins/avenx-charts/example'), chartsDir, { recursive: true });
    res = spawnSync(process.execPath, [BIN_PATH, 'build'], { cwd: chartsDir, encoding: 'utf8' });
    assert.strictEqual(res.status, 0, `charts example build failed:\n${res.stdout}${res.stderr}`);
    const chartsCss = fs.readFileSync(path.join(chartsDir, 'dist/bundle.css'), 'utf8');
    const chartsSelectors = chartsCss
      .split('\n')
      .map((l) => l.match(/^(\.avenx-[^\s{]+)\s*\{/)?.[1])
      .filter(Boolean);
    for (let i = 1; i < chartsSelectors.length; i++) {
      assert.notStrictEqual(
        chartsSelectors[i],
        chartsSelectors[i - 1],
        `Adjacent duplicate selector ${chartsSelectors[i]} found in charts bundle.css`,
      );
    }

    // Vite plugin parity on a multi-declaration component
    const viteDir = path.join(workDir, 'vite-parity');
    fs.mkdirSync(viteDir, { recursive: true });
    const viteJs = path.join(viteDir, 'Box.component.js');
    const viteCss = path.join(viteDir, 'Box.component.css');
    fs.writeFileSync(viteJs, '<div @css box>Box</div>\n');
    fs.writeFileSync(viteCss, '<@css>\nbox {\n  padding: 12px;\n  color: navy;\n  border-radius: 6px;\n}\n</@css>\n');

    const viteOut = loadStyle(viteCss, createViteCompiler({}));
    const spCli = new StyleProcessor({}, {});
    new ComponentParser(spCli, [], {}).parse(viteJs, 'component');
    assert.strictEqual(viteOut, spCli.getGlobalStyles(), 'Vite loadStyle must match CLI getGlobalStyles byte-for-byte');

    console.log('  ✅ AC #4: routing & charts builds emit merged rules + valid maps, Vite matches CLI');
  }

  console.log('🎉 All Issue #2161 style rule merging acceptance tests passed!');
} finally {
  fs.rmSync(workDir, { recursive: true, force: true });
}
