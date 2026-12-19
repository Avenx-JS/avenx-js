import test from 'node:test';
import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import AvenxCompiler from '../../lib/compiler.js';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import { processSuspense } from '../../lib/compiler/parser/directives/suspense.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { loadComponent } from '../../lib/core/tooling/loadComponent.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('<@suspense> delay and min-duration', async (t) => {
  const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-suspense-timing-')));
  let seq = 0;

  const mountFromSource = (name, source) => {
    const file = path.join(tmpDir, `${name}_${seq++}.component.js`);
    fs.writeFileSync(file, source);
    const Comp = loadComponent(file, { config: { logging: { silent: true } } });
    const container = document.createElement('div');
    const comp = new Comp();
    comp.mount(container);
    return { Comp, comp, container };
  };

  t.after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  await t.test('compiler emits timing attributes and reports invalid values (AVX_W86) with file and line', () => {
    const plain = processSuspense('<@suspense><@fallback>Wait</@fallback><p>Body</p></@suspense>');
    assert.strictEqual(
      plain,
      '<div data-ax-suspense="true"><template data-ax-fallback>Wait</template><p>Body</p></div>',
      'no extra attributes emitted when delay and min-duration are absent',
    );

    const timed = processSuspense('<@suspense delay="100" min-duration="400"><@fallback>Spin</@fallback><p>Body</p></@suspense>');
    assert.match(timed, /data-ax-suspense="true"/);
    assert.match(timed, /data-ax-suspense-id="s0"/);
    assert.match(timed, /data-ax-suspense-delay="100"/);
    assert.match(timed, /data-ax-suspense-min-duration="400"/);

    const parser = new ComponentParser();
    const warnings = [];
    const origWarn = logger.warn;
    logger.warn = (msg) => warnings.push(String(msg));
    try {
      const badTpl = '\n<div>\n  <@suspense delay="-10" min-duration="fast"><@fallback>Wait</@fallback><p>Ok</p></@suspense>\n</div>';
      const out = parser.processSuspense(badTpl, '/project/src/Demo.component.js', 'Demo');
      assert.ok(!out.includes('data-ax-suspense-delay'), 'invalid delay dropped');
      assert.ok(!out.includes('data-ax-suspense-min-duration'), 'invalid min-duration dropped');
      assert.equal(warnings.length, 2, 'two AVX_W86 warnings emitted');
      assert.ok(warnings[0].includes('AVX_W86') && warnings[0].includes('3 |'));
      assert.ok(warnings[1].includes('AVX_W86') && warnings[1].includes('3 |'));
    } finally {
      logger.warn = origWarn;
    }

    // Whole-compiler parse collects structured diagnostic record with exact file and line
    const badFile = path.join(tmpDir, 'BadSuspenseAttr.component.js');
    fs.writeFileSync(
      badFile,
      `<state ok="true" />\n<div>\n  <@suspense delay="-5"><@fallback>Wait</@fallback><p>{{ ok }}</p></@suspense>\n</div>\n`,
    );
    const diag = [];
    const compiler = new AvenxCompiler({ rootDir: tmpDir, diagnostics: diag });
    compiler.init();
    const prevWarn = logger.warn;
    logger.warn = () => {};
    try {
      compiler.compileComponent(badFile);
    } finally {
      logger.warn = prevWarn;
    }
    const w86 = diag.find((d) => d.code === 'AVX_W86');
    assert.ok(w86, 'compiler diagnostics record AVX_W86');
    assert.match(w86.file || '', /BadSuspenseAttr\.component\.js/);
    assert.equal(w86.line, 3, 'AVX_W86 points to exact source line');
  });

  await t.test('fast resource with delay="120" never shows the fallback', async () => {
    const { comp, container } = mountFromSource(
      'FastDelay',
      `
<resource name="data">
  return new Promise((resolve) => setTimeout(() => resolve('FastValue'), 20));
</resource>
<@suspense delay="120">
  <@fallback><div id="fb">Loading...</div></@fallback>
  <div id="ok">{{ data }}</div>
</@suspense>
`,
    );

    let sawFallback = false;
    const origRender = comp.render.bind(comp);
    comp.render = () => {
      const html = origRender();
      // Strip inert <template data-ax-fallback>...</template> before checking live output
      const liveHtml = html.replace(/<template data-ax-fallback[^>]*>[\s\S]*?<\/template>/gi, '');
      if (liveHtml.includes('Loading...')) sawFallback = true;
      return html;
    };

    assert.equal(container.querySelector('#fb'), null, 'fallback not shown immediately');
    assert.equal(container.querySelector('#ok'), null, 'resolved body not shown yet');

    await wait(50);
    await comp.nextTick();
    assert.equal(container.querySelector('#ok')?.textContent, 'FastValue', 'resolved content renders');
    assert.equal(container.querySelector('#fb'), null, 'fallback absent after resolve');

    await wait(110);
    assert.equal(sawFallback, false, 'fallback never flashed for fast resource');
    comp.unmount();
  });

  await t.test('slow resource with delay="40" waits then shows fallback before resolving', async () => {
    const { comp, container } = mountFromSource(
      'SlowDelay',
      `
<resource name="data">
  return new Promise((resolve) => setTimeout(() => resolve('SlowValue'), 130));
</resource>
<@suspense delay="40">
  <@fallback><div id="fb">Loading...</div></@fallback>
  <div id="ok">{{ data }}</div>
</@suspense>
`,
    );

    assert.equal(container.querySelector('#fb'), null, 'hidden at t=0 during delay');
    await wait(70);
    await comp.nextTick();
    assert.ok(container.querySelector('#fb'), 'fallback appears after delay expires');
    assert.equal(container.querySelector('#ok'), null);

    await wait(90);
    await comp.nextTick();
    assert.equal(container.querySelector('#ok')?.textContent, 'SlowValue');
    assert.equal(container.querySelector('#fb'), null, 'fallback removed on resolution');
    comp.unmount();
  });

  await t.test('fast resource with min-duration="160" keeps fallback visible before swapping', async () => {
    const { comp, container } = mountFromSource(
      'FastMinDuration',
      `
<resource name="data">
  return new Promise((resolve) => setTimeout(() => resolve('ReadyNow'), 20));
</resource>
<@suspense min-duration="160">
  <@fallback><div id="fb">Spinning...</div></@fallback>
  <div id="ok">{{ data }}</div>
</@suspense>
`,
    );

    assert.ok(container.querySelector('#fb'), 'fallback shows immediately when delay is 0');
    await wait(60);
    await comp.nextTick();
    assert.ok(container.querySelector('#fb'), 'fallback stays visible while min-duration holds after early settle');
    assert.equal(container.querySelector('#ok'), null, 'content waits for min-duration');

    await wait(140);
    await comp.nextTick();
    assert.equal(container.querySelector('#ok')?.textContent, 'ReadyNow', 'content swaps in after min-duration');
    assert.equal(container.querySelector('#fb'), null);
    comp.unmount();
  });

  await t.test('combined delay and min-duration enforces delay then holds minimum display', async () => {
    const { comp, container } = mountFromSource(
      'CombinedTiming',
      `
<resource name="data">
  return new Promise((resolve) => setTimeout(() => resolve('Done'), 75));
</resource>
<@suspense delay="35" min-duration="140">
  <@fallback><div id="fb">Spinner</div></@fallback>
  <div id="ok">{{ data }}</div>
</@suspense>
`,
    );

    assert.equal(container.querySelector('#fb'), null, 'hidden during delay');
    await wait(55);
    await comp.nextTick();
    assert.ok(container.querySelector('#fb'), 'fallback visible once delay elapsed before resource settled');

    await wait(45); // resource settled around 75ms, min-duration ends around 35+140=175ms
    await comp.nextTick();
    assert.ok(container.querySelector('#fb'), 'fallback held past settlement until min-duration elapses');
    assert.equal(container.querySelector('#ok'), null);

    await wait(115);
    await comp.nextTick();
    assert.equal(container.querySelector('#ok')?.textContent, 'Done');
    assert.equal(container.querySelector('#fb'), null);
    comp.unmount();
  });

  await t.test('rejecting resource bypasses min-duration and reaches errorBoundary immediately', async () => {
    const { comp, container } = mountFromSource(
      'RejectBypassesMinDuration',
      `
<resource name="failing">
  return new Promise((_, reject) => setTimeout(() => reject(new Error('Request failed')), 30));
</resource>
<@errorBoundary>
  <@fallback as="err"><div id="err-box">{{ err.message }}</div></@fallback>
  <@suspense min-duration="800">
    <@fallback><div id="fb">Loading...</div></@fallback>
    <div id="ok">{{ failing }}</div>
  </@suspense>
</@errorBoundary>
`,
    );

    const prevWarn = logger.warn;
    logger.warn = () => {};
    try {
      assert.ok(container.querySelector('#fb'), 'fallback shown initially');
      await wait(70);
      await comp.nextTick();
    } finally {
      logger.warn = prevWarn;
    }

    assert.equal(container.querySelector('#err-box')?.textContent, 'Request failed', 'error reaches errorBoundary immediately without waiting 800ms');
    assert.equal(container.querySelector('#fb'), null);
    comp.unmount();
  });

  await t.test('second resource going pending while showing fallback does not restart timers', async () => {
    const { comp, container } = mountFromSource(
      'SecondPending',
      `
<state step="1" />
<resource name="first">
  const s = state.step;
  return new Promise((resolve) => setTimeout(() => resolve('First-' + s), 25));
</resource>
<resource name="second">
  const s = state.step;
  if (s === 1) return Promise.resolve('Second-init');
  return new Promise((resolve) => setTimeout(() => resolve('Second-' + s), 40));
</resource>
<action name="triggerSecond"> state.step = 2; </action>
<@suspense min-duration="180">
  <@fallback><div id="fb">Loading...</div></@fallback>
  <div id="ok">{{ first }}|{{ second }}</div>
</@suspense>
`,
    );

    assert.ok(container.querySelector('#fb'), 'initially showing fallback');
    await wait(60); // first resolved, min-duration holding until ~180ms
    await comp.nextTick();
    assert.ok(container.querySelector('#fb'), 'holding min-duration');

    comp.triggerSecond(); // triggers second resource at ~60ms while already showing
    await comp.nextTick();
    assert.ok(container.querySelector('#fb'), 'continues showing fallback cleanly');

    await wait(160); // past both min-duration (180ms) and second resource (60+40=100ms)
    await comp.nextTick();
    assert.equal(container.querySelector('#ok')?.textContent, 'First-2|Second-2', 'settles without stranding fallback');
    assert.equal(container.querySelector('#fb'), null);
    comp.unmount();
  });

  await t.test('unmounting mid-delay or mid-min-duration clears timers and does not swap DOM afterwards', async () => {
    const midDelay = mountFromSource(
      'UnmountMidDelay',
      `
<resource name="data">
  return new Promise((resolve) => setTimeout(() => resolve('Late'), 200));
</resource>
<@suspense delay="60">
  <@fallback><div id="fb">Loading...</div></@fallback>
  <div id="ok">{{ data }}</div>
</@suspense>
`,
    );

    assert.equal(midDelay.container.querySelector('#fb'), null);
    midDelay.comp.unmount();
    const afterUnmount = midDelay.container.innerHTML;
    await wait(240);
    assert.strictEqual(midDelay.container.innerHTML, afterUnmount, 'no fallback or content swap after unmount mid-delay');

    const midMin = mountFromSource(
      'UnmountMidMin',
      `
<resource name="data">
  return new Promise((resolve) => setTimeout(() => resolve('Ready'), 15));
</resource>
<@suspense min-duration="120">
  <@fallback><div id="fb">Loading...</div></@fallback>
  <div id="ok">{{ data }}</div>
</@suspense>
`,
    );

    assert.ok(midMin.container.querySelector('#fb'));
    await wait(35);
    await midMin.comp.nextTick();
    assert.ok(midMin.container.querySelector('#fb'), 'still in min-duration hold before unmount');
    midMin.comp.unmount();
    const snap = midMin.container.innerHTML;
    await wait(140);
    assert.strictEqual(midMin.container.innerHTML, snap, 'no swap fires after unmount mid-min-duration');
  });

  await t.test('string-renderer fallback path honours delay, min-duration, rejection bypass, and unmount cleanup', async () => {
    const delayed = mountFromSource(
      'StringFallbackDelay',
      `
<resource name="data">
  return new Promise((resolve) => setTimeout(() => resolve('StrDelayed'), 120));
</resource>
<template></template>
<@suspense delay="35" min-duration="400">
  <@fallback><div id="fb">Spinning...</div></@fallback>
  <div id="ok">{{ data }}</div>
</@suspense>
`,
    );
    assert.equal(delayed.Comp.__axProgram, undefined, 'uses string-renderer fallback path');
    assert.equal(delayed.container.querySelector('#fb'), null, 'fallback hidden during delay');
    await wait(60);
    await delayed.comp.nextTick();
    assert.ok(delayed.container.querySelector('#fb'), 'fallback visible after delay');
    await wait(80); // resource settled around 120ms, min-duration ends around 35+400=435ms
    await delayed.comp.nextTick();
    assert.ok(delayed.container.querySelector('#fb'), 'fallback held through min-duration');
    await wait(400);
    await delayed.comp.nextTick();
    assert.equal(delayed.container.querySelector('#ok')?.textContent, 'StrDelayed');
    delayed.comp.unmount();

    const fast = mountFromSource(
      'StringFallbackFast',
      `
<resource name="data">
  return new Promise((resolve) => setTimeout(() => resolve('Quick'), 15));
</resource>
<template></template>
<@suspense delay="120">
  <@fallback><div id="fb">Spinning...</div></@fallback>
  <div id="ok">{{ data }}</div>
</@suspense>
`,
    );
    assert.equal(fast.container.querySelector('#fb'), null);
    await wait(45);
    await fast.comp.nextTick();
    assert.equal(fast.container.querySelector('#ok')?.textContent, 'Quick');
    fast.comp.unmount();

    const rejected = mountFromSource(
      'StringFallbackReject',
      `
<resource name="failing">
  return new Promise((_, reject) => setTimeout(() => reject(new Error('Boom')), 25));
</resource>
<template></template>
<@errorBoundary>
  <@fallback as="err"><div id="err">{{ err.message }}</div></@fallback>
  <@suspense min-duration="500">
    <@fallback><div id="fb">Loading</div></@fallback>
    <div id="ok">{{ failing }}</div>
  </@suspense>
</@errorBoundary>
`,
    );
    const prevWarn = logger.warn;
    logger.warn = () => {};
    try {
      assert.ok(rejected.container.querySelector('#fb'));
      await wait(60);
      await rejected.comp.nextTick();
    } finally {
      logger.warn = prevWarn;
    }
    assert.equal(rejected.container.querySelector('#err')?.textContent, 'Boom');
    rejected.comp.unmount();
  });
});
