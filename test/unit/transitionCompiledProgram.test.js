import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../helpers/register-happy-dom.js';

import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { loadComponent } from '../../lib/core/tooling/loadComponent.js';
import { nextTick } from '../../lib/core/reactive/scheduler.js';
import {
  hasStringRenderer,
  installStringRenderer,
  requireStringRenderer,
} from '../../lib/core/renderer/stringRenderer.js';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import { buildTemplateIR, parseForHeader } from '../../lib/compiler/ir/build.js';
import { lowerToProgram } from '../../lib/compiler/ir/lower.js';
import { processForLoops } from '../../lib/compiler/parser/directives/forLoops.js';
import { validateTemplate } from '../../lib/compiler/parser/validate.js';
import { move } from '../../lib/core/renderer/transitions.js';

const waitForRaf = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

test('component with <transition> compiles without AVX_W47 and renders without string renderer', async () => {
  const parser = new ComponentParser(new StyleProcessor());
  const saved = hasStringRenderer() ? requireStringRenderer() : null;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-compiled-transition-'));
  let app;

  try {
    installStringRenderer(null);
    document.body.innerHTML = '<div id="app"></div>';
    const file = path.join(root, 'fade.page.js');
    fs.writeFileSync(
      file,
      `
      <state open="false" tx="fade" />
      <transition name="fade">
        <div id="box" data-ax-show="open">Hello</div>
      </transition>
      `,
    );

    const parsed = parser.parse(file);
    assert.strictEqual(parser.renderFallbacks.length, 0, 'expected no AVX_W47 fallback');
    assert.ok(
      typeof parsed === 'string' && parsed.includes('"k":"transition"'),
      'expected a compiled render program with a transition op',
    );

    app = new AvenxApp({ target: '#app' });
    app.registerPage('fade', loadComponent(file));
    app.mountPage('fade');
    await nextTick();

    assert.strictEqual(hasStringRenderer(), false, 'compiled transition must not require string renderer');
    const box = document.querySelector('#box');
    assert.ok(box, 'box should be mounted');
    assert.strictEqual(box.style.display, 'none', 'initial data-ax-show="false" hides without transition');
    assert.strictEqual(box.classList.length, 0, 'no transition classes on initial mount');
  } finally {
    for (const component of app?.activeComponents || []) component.unmount();
    installStringRenderer(saved);
    document.body.innerHTML = '';
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('data-ax-show inside compiled <transition> runs all 6 classes in order for static and dynamic names', async () => {
  const saved = hasStringRenderer() ? requireStringRenderer() : null;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-show-transition-'));
  let app;

  try {
    installStringRenderer(null);
    document.body.innerHTML = '<div id="app"></div>';
    const file = path.join(root, 'show.page.js');
    fs.writeFileSync(
      file,
      `
      <state open="false" tx="fade" />
      <transition :name="tx">
        <div id="box" data-ax-show="open">Hello</div>
      </transition>
      `,
    );

    app = new AvenxApp({ target: '#app' });
    app.registerPage('show', loadComponent(file));
    app.mountPage('show');
    await nextTick();

    const box = document.querySelector('#box');
    box.style.transitionDuration = '20ms';
    const page = app.activePage;

    // 1. Enter with initial dynamic name ('fade')
    page.state.open = true;
    await nextTick();

    assert.strictEqual(box.style.display, '', 'element becomes visible before enter transition');
    assert.ok(box.classList.contains('fade-enter'), 'fade-enter added synchronously');
    assert.ok(box.classList.contains('fade-enter-active'), 'fade-enter-active added synchronously');

    await waitForRaf();
    assert.ok(!box.classList.contains('fade-enter'), 'fade-enter removed after rAF');
    assert.ok(box.classList.contains('fade-enter-to'), 'fade-enter-to added after rAF');

    await new Promise((r) => setTimeout(r, 90));
    assert.ok(!box.classList.contains('fade-enter-active'), 'fade-enter-active removed after transition');
    assert.ok(!box.classList.contains('fade-enter-to'), 'fade-enter-to removed after transition');

    // 2. Switch dynamic transition name to 'slide' and leave
    page.state.tx = 'slide';
    await nextTick();
    page.state.open = false;
    await nextTick();

    assert.ok(box.classList.contains('slide-leave'), 'slide-leave added synchronously');
    assert.ok(box.classList.contains('slide-leave-active'), 'slide-leave-active added synchronously');
    assert.strictEqual(box.style.display, '', 'element remains visible while leaving');

    await waitForRaf();
    assert.ok(!box.classList.contains('slide-leave'), 'slide-leave removed after rAF');
    assert.ok(box.classList.contains('slide-leave-to'), 'slide-leave-to added after rAF');

    await new Promise((r) => setTimeout(r, 90));
    assert.ok(!box.classList.contains('slide-leave-active'), 'slide-leave-active removed after transition');
    assert.ok(!box.classList.contains('slide-leave-to'), 'slide-leave-to removed after transition');
    assert.strictEqual(box.style.display, 'none', 'element hidden after leave completes');
  } finally {
    for (const component of app?.activeComponents || []) component.unmount();
    installStringRenderer(saved);
    document.body.innerHTML = '';
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('compiled <@if> and <@for> blocks run enter and leave transitions', async () => {
  const saved = hasStringRenderer() ? requireStringRenderer() : null;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-block-transition-'));
  let app;

  try {
    installStringRenderer(null);
    document.body.innerHTML = '<div id="app"></div>';
    const file = path.join(root, 'blocks.page.js');
    fs.writeFileSync(
      file,
      `
      <state visible="false" items="['a']" />
      <@if visible>
        <transition name="fade"><p id="cond">Shown</p></transition>
      </@if>
      <ul>
        <@for item in items key="item">
          <transition name="fade"><li>{{ item }}</li></transition>
        </@for>
      </ul>
      `,
    );

    app = new AvenxApp({ target: '#app' });
    app.registerPage('blocks', loadComponent(file));
    app.mountPage('blocks');
    await nextTick();

    const page = app.activePage;
    assert.strictEqual(document.querySelector('#cond'), null);

    // Mount <@if> block
    page.state.visible = true;
    await nextTick();
    const cond = document.querySelector('#cond');
    assert.ok(cond, 'conditional element mounted');
    assert.ok(cond.classList.contains('fade-enter'), 'enter class applied on block mount');
    assert.ok(cond.classList.contains('fade-enter-active'), 'enter-active class applied on block mount');

    await waitForRaf();
    assert.ok(!cond.classList.contains('fade-enter-active'), 'enter classes cleaned up for 0ms duration');

    // Dispose <@if> block with transition duration
    cond.style.transitionDuration = '20ms';
    page.state.visible = false;
    await nextTick();
    assert.ok(cond.isConnected, 'leaving element stays connected until transition ends');
    assert.ok(cond.classList.contains('fade-leave'), 'leave class applied on block dispose');
    assert.ok(cond.classList.contains('fade-leave-active'), 'leave-active class applied on block dispose');

    await waitForRaf();
    assert.ok(cond.classList.contains('fade-leave-to'), 'leave-to class applied after rAF');

    await new Promise((r) => setTimeout(r, 90));
    assert.strictEqual(document.querySelector('#cond'), null, 'leaving element removed after transition');
  } finally {
    for (const component of app?.activeComponents || []) component.unmount();
    installStringRenderer(saved);
    document.body.innerHTML = '';
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('<transition appear> runs enter sequence on first render while plain <transition> does not', async () => {
  const saved = hasStringRenderer() ? requireStringRenderer() : null;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-appear-transition-'));
  let app;

  try {
    installStringRenderer(null);
    document.body.innerHTML = '<div id="app"></div>';
    const file = path.join(root, 'appear.page.js');
    fs.writeFileSync(
      file,
      `
      <state visible="false" shown="true" />
      <div>
        <transition name="fade" appear><p id="with-appear" style="transition-duration: 20ms">Appear</p></transition>
        <transition name="fade"><p id="without-appear" style="transition-duration: 20ms">Plain</p></transition>
        <transition name="fade" appear><p id="hidden-show" data-ax-show="visible" style="transition-duration: 20ms">Hidden</p></transition>
        <transition name="fade" appear><p id="visible-show" data-ax-show="shown" style="transition-duration: 20ms">Shown</p></transition>
      </div>
      `,
    );

    app = new AvenxApp({ target: '#app' });
    app.registerPage('appear', loadComponent(file));
    app.mountPage('appear');

    const withAppear = document.querySelector('#with-appear');
    const withoutAppear = document.querySelector('#without-appear');
    const hiddenShow = document.querySelector('#hidden-show');
    const visibleShow = document.querySelector('#visible-show');

    // Synchronous mount classes
    assert.ok(withAppear.classList.contains('fade-enter'), 'appear adds -enter synchronously');
    assert.ok(withAppear.classList.contains('fade-enter-active'), 'appear adds -enter-active synchronously');
    assert.strictEqual(withoutAppear.classList.length, 0, 'without appear renders with no classes');
    assert.strictEqual(hiddenShow.style.display, 'none', 'data-ax-show="false" starts hidden');
    assert.strictEqual(hiddenShow.classList.length, 0, 'appear does not animate hidden data-ax-show element');
    assert.ok(visibleShow.classList.contains('fade-enter'), 'visible data-ax-show with appear enters on mount');

    await waitForRaf();
    assert.ok(!withAppear.classList.contains('fade-enter'), 'fade-enter removed after double rAF');
    assert.ok(withAppear.classList.contains('fade-enter-to'), 'fade-enter-to added after double rAF');

    await new Promise((r) => setTimeout(r, 90));
    assert.strictEqual(withAppear.classList.length, 0, 'appear classes cleaned up after transition ends');
    assert.strictEqual(visibleShow.classList.length, 0, 'visible-show classes cleaned up after transition ends');

    // Later toggle on initially hidden element still runs enter then leave
    app.activePage.state.visible = true;
    await nextTick();
    assert.strictEqual(hiddenShow.style.display, '', 'toggled element becomes visible');
    assert.ok(hiddenShow.classList.contains('fade-enter'), 'later toggle runs enter sequence');
    assert.ok(hiddenShow.classList.contains('fade-enter-active'), 'later toggle runs enter-active');

    await waitForRaf();
    await new Promise((r) => setTimeout(r, 90));
    app.activePage.state.visible = false;
    await nextTick();
    assert.ok(hiddenShow.classList.contains('fade-leave'), 'later hide runs leave sequence');
    assert.ok(hiddenShow.classList.contains('fade-leave-active'), 'later hide runs leave-active');

    await waitForRaf();
    await new Promise((r) => setTimeout(r, 90));
    assert.strictEqual(hiddenShow.style.display, 'none', 'element hidden after leave completes');
  } finally {
    for (const component of app?.activeComponents || []) component.unmount();
    installStringRenderer(saved);
    document.body.innerHTML = '';
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('<transition appear> works on the string renderer fallback path', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-appear-string-'));
  let app;

  try {
    document.body.innerHTML = '<div id="app"></div>';
    const file = path.join(root, 'string-appear.page.js');
    // A dynamic attribute name forces the string renderer fallback path
    fs.writeFileSync(
      file,
      `
      <state visible="false" attr="'data-probe'" email="" />
      <div>
        <span :[attr]="email"></span>
        <transition name="fade" appear><p id="str-appear" style="transition-duration: 20ms">Appear</p></transition>
        <transition name="fade"><p id="str-plain" style="transition-duration: 20ms">Plain</p></transition>
        <transition name="fade" appear><p id="str-hidden" data-ax-show="visible" style="transition-duration: 20ms">Hidden</p></transition>
      </div>
      `,
    );

    app = new AvenxApp({ target: '#app' });
    app.registerPage('strAppear', loadComponent(file));
    app.mountPage('strAppear');

    assert.strictEqual(app.activePage.$compiled, false, 'page should exercise the string renderer fallback');
    const withAppear = document.querySelector('#str-appear');
    const withoutAppear = document.querySelector('#str-plain');
    const hiddenShow = document.querySelector('#str-hidden');

    assert.ok(withAppear.classList.contains('fade-enter'), 'string renderer appear adds -enter synchronously');
    assert.ok(withAppear.classList.contains('fade-enter-active'), 'string renderer appear adds -enter-active');
    assert.strictEqual(withoutAppear.classList.length, 0, 'string renderer without appear adds no classes');
    assert.strictEqual(hiddenShow.style.display, 'none', 'string renderer hidden element stays hidden');
    assert.strictEqual(hiddenShow.classList.length, 0, 'string renderer appear skips hidden data-ax-show');

    await waitForRaf();
    assert.ok(!withAppear.classList.contains('fade-enter'), 'fade-enter removed after double rAF');
    assert.ok(withAppear.classList.contains('fade-enter-to'), 'fade-enter-to added after double rAF');

    await new Promise((r) => setTimeout(r, 90));
    assert.strictEqual(withAppear.classList.length, 0, 'string renderer appear classes cleaned up');
  } finally {
    for (const component of app?.activeComponents || []) component.unmount();
    document.body.innerHTML = '';
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parseForHeader, IR, lowering, and AVX_W91 handle <@for transition="...">', () => {
  assert.deepStrictEqual(parseForHeader('item in items key="item.id" transition="slide"'), {
    item: 'item',
    destructure: null,
    list: 'items',
    key: 'item.id',
    transition: 'slide',
  });
  assert.deepStrictEqual(parseForHeader('item in items transition="slide" key="item.id"'), {
    item: 'item',
    destructure: null,
    list: 'items',
    key: 'item.id',
    transition: 'slide',
  });
  assert.deepStrictEqual(parseForHeader('item="row" in="rows" key="row.id" transition="fade"'), {
    item: 'row',
    destructure: null,
    list: 'rows',
    key: 'row.id',
    transition: 'fade',
  });

  // Keyed loop preserves transition on IR and lowered op
  const keyed = buildTemplateIR('<ul><@for item in items key="item.id" transition="slide"><li>{{ item.t }}</li></@for></ul>');
  assert.strictEqual(keyed.refusal, null);
  assert.strictEqual(keyed.ir.children[0].children[0].transition, 'slide');
  const loweredKeyed = lowerToProgram(keyed.ir);
  assert.strictEqual(loweredKeyed.program.ops[0].tr, 'slide');

  // Unkeyed and index-keyed loops drop transition
  for (const header of ['item in items transition="slide"', 'item in items key="index" transition="slide"']) {
    const built = buildTemplateIR(`<ul><@for ${header}><li>{{ item }}</li></@for></ul>`);
    assert.strictEqual(built.ir.children[0].children[0].transition, undefined);
    const fallbackHtml = processForLoops(`<ul><@for ${header}><li>{{ item }}</li></@for></ul>`);
    assert.ok(!fallbackHtml.includes('data-ax-for-transition'), `${header} must not emit data-ax-for-transition`);
    assert.throws(
      () =>
        validateTemplate(
          `<ul><@for ${header}><li>{{ item }}</li></@for></ul>`,
          { items: [] },
          {},
          {},
          null,
          'List.component.js',
          'List',
          [],
          { config: { warnings: { AVX_W91: 'error' } } },
        ),
      (err) => err.code === 'AVX_W91' && err.message.includes('slide'),
    );
  }

  // Keyed loop emits data-ax-for-transition on fallback path and does not warn
  const keyedFallback = processForLoops(
    '<ul><@for item in items key="item.id" transition="slide"><li>{{ item.t }}</li></@for></ul>',
  );
  assert.ok(keyedFallback.includes('data-ax-for-transition="slide"'));
  assert.doesNotThrow(() =>
    validateTemplate(
      '<ul><@for item in items key="item.id" transition="slide"><li>{{ item.t }}</li></@for></ul>',
      { items: [] },
      {},
      {},
      null,
      'List.component.js',
      'List',
      [],
      { config: { warnings: { AVX_W91: 'error' } } },
    ),
  );
});

test('compiled keyed <@for transition="slide"> animates insert, leave (kept in place), reorder, and rapid updates', async () => {
  const saved = hasStringRenderer() ? requireStringRenderer() : null;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-for-transition-'));
  let app;

  try {
    installStringRenderer(null);
    document.body.innerHTML = '<div id="app"></div>';
    const file = path.join(root, 'list.page.js');
    fs.writeFileSync(
      file,
      `
      <state items="[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }]" />
      <ul id="list">
        <@for item in items key="item.id" transition="slide">
          <li data-id="{{ item.id }}" style="transition-duration: 20ms">{{ item.label }}</li>
        </@for>
      </ul>
      `,
    );

    app = new AvenxApp({ target: '#app' });
    app.registerPage('list', loadComponent(file));
    app.mountPage('list');
    await nextTick();
    assert.strictEqual(hasStringRenderer(), false, 'compiled list transition must not require string renderer');

    const page = app.activePage;
    const ul = document.querySelector('#list');
    const rowIds = () => Array.from(ul.querySelectorAll('li')).map((li) => li.getAttribute('data-id'));

    // 1. Insert runs enter sequence on the new row only
    const existingA = ul.querySelector('[data-id="a"]');
    page.state.items = [
      ...page.state.items,
      { id: 'd', label: 'D' },
    ];
    await nextTick();

    const rowD = ul.querySelector('[data-id="d"]');
    assert.ok(rowD, 'inserted row exists');
    assert.ok(rowD.classList.contains('slide-enter'), 'slide-enter added on insert');
    assert.ok(rowD.classList.contains('slide-enter-active'), 'slide-enter-active added on insert');
    assert.strictEqual(existingA.classList.length, 0, 'existing row does not animate on append');

    await waitForRaf();
    assert.ok(!rowD.classList.contains('slide-enter'));
    assert.ok(rowD.classList.contains('slide-enter-to'));
    await new Promise((r) => setTimeout(r, 90));
    assert.strictEqual(rowD.classList.length, 0, 'enter classes removed after transition');

    // 2. Remove runs leave sequence and keeps row in its layout slot until finished
    const rowB = ul.querySelector('[data-id="b"]');
    page.state.items = [
      { id: 'a', label: 'A' },
      { id: 'c', label: 'C' },
      { id: 'd', label: 'D' },
    ];
    await nextTick();

    assert.deepStrictEqual(rowIds(), ['a', 'b', 'c', 'd'], 'leaving row stays in its position during animation');
    assert.ok(rowB.classList.contains('slide-leave'));
    assert.ok(rowB.classList.contains('slide-leave-active'));

    await waitForRaf();
    assert.ok(rowB.classList.contains('slide-leave-to'));
    await new Promise((r) => setTimeout(r, 90));
    assert.deepStrictEqual(rowIds(), ['a', 'c', 'd'], 'leaving row removed after transition ends');

    // 3. Reorder applies slide-move to moved rows and cleans up after transition
    const rowC = ul.querySelector('[data-id="c"]');
    page.state.items = [
      { id: 'd', label: 'D' },
      { id: 'c', label: 'C' },
      { id: 'a', label: 'A' },
    ];
    await nextTick();

    assert.deepStrictEqual(rowIds(), ['d', 'c', 'a']);
    assert.ok(rowD.classList.contains('slide-move'), 'moved row receives slide-move');
    assert.ok(rowC.classList.contains('slide-move'), 'moved row receives slide-move');
    await new Promise((r) => setTimeout(r, 90));
    assert.ok(!rowD.classList.contains('slide-move'), 'slide-move removed after transition');
    assert.ok(!rowC.classList.contains('slide-move'), 'slide-move removed after transition');

    // 4. Rapid removal + re-insertion cancels in-progress leave so only one row exists
    page.state.items = [
      { id: 'd', label: 'D' },
      { id: 'a', label: 'A' },
    ];
    await nextTick();
    assert.ok(rowC.classList.contains('slide-leave'));

    page.state.items = [
      { id: 'd', label: 'D' },
      { id: 'c', label: 'C' },
      { id: 'a', label: 'A' },
    ];
    await nextTick();
    assert.strictEqual(ul.querySelectorAll('[data-id="c"]').length, 1, 're-inserting leaving key produces one row');
    const newRowC = ul.querySelector('[data-id="c"]');
    assert.ok(newRowC.classList.contains('slide-enter'), 're-inserted row starts fresh enter transition');
    assert.ok(!rowC.parentNode, 'previous leaving node removed immediately');
    await waitForRaf();
    await new Promise((r) => setTimeout(r, 90));
  } finally {
    for (const component of app?.activeComponents || []) component.unmount();
    installStringRenderer(saved);
    document.body.innerHTML = '';
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('move() applies FLIP transform for non-zero deltas and cleans up when interrupted', async () => {
  const el = document.createElement('div');
  el.style.transitionDuration = '20ms';
  document.body.appendChild(el);
  try {
    move(el, 'slide', { dx: 0, dy: 40 });
    assert.ok(el.classList.contains('slide-move'));
    assert.strictEqual(el.style.transform, 'translate(0px, 40px)');

    // Interrupt mid-animation
    move(el, 'slide', { dx: 0, dy: 10 });
    assert.ok(el.classList.contains('slide-move'));
    assert.strictEqual(el.style.transform, 'translate(0px, 10px)');

    await waitForRaf();
    await new Promise((r) => setTimeout(r, 90));
    assert.ok(!el.classList.contains('slide-move'));
    assert.strictEqual(el.style.transform, '');
  } finally {
    el.remove();
  }
});

test('fallback string renderer animates keyed <@for transition="slide">', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-for-transition-str-'));
  let app;

  try {
    document.body.innerHTML = '<div id="app"></div>';
    const file = path.join(root, 'str-list.page.js');
    // A dynamic attribute name forces the string renderer fallback path
    fs.writeFileSync(
      file,
      `
      <state attr="'data-probe'" val="" items="[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }]" />
      <div>
        <span :[attr]="val"></span>
        <ul id="slist">
          <@for item in items key="item.id" transition="slide">
            <li data-id="{{ item.id }}" style="transition-duration: 20ms">{{ item.label }}</li>
          </@for>
        </ul>
      </div>
      `,
    );

    app = new AvenxApp({ target: '#app' });
    app.registerPage('strList', loadComponent(file));
    app.mountPage('strList');
    await nextTick();
    assert.strictEqual(app.activePage.$compiled, false, 'should use string renderer fallback');

    const page = app.activePage;
    const ul = document.querySelector('#slist');

    // Insert
    page.state.items = [...page.state.items, { id: 'd', label: 'D' }];
    await nextTick();
    const rowD = ul.querySelector('[data-id="d"]');
    assert.ok(rowD.classList.contains('slide-enter'));
    await waitForRaf();
    await new Promise((r) => setTimeout(r, 90));

    // Remove (kept in DOM during leave)
    const rowB = ul.querySelector('[data-id="b"]');
    page.state.items = [
      { id: 'a', label: 'A' },
      { id: 'c', label: 'C' },
      { id: 'd', label: 'D' },
    ];
    await nextTick();
    assert.ok(rowB.parentNode, 'leaving row remains in DOM');
    assert.ok(rowB.classList.contains('slide-leave'));
    await waitForRaf();
    await new Promise((r) => setTimeout(r, 90));
    assert.strictEqual(ul.querySelector('[data-id="b"]'), null, 'leaving row removed after transition');

    // Reorder
    page.state.items = [
      { id: 'd', label: 'D' },
      { id: 'c', label: 'C' },
      { id: 'a', label: 'A' },
    ];
    await nextTick();
    assert.ok(
      Array.from(ul.querySelectorAll('li')).some((li) => li.classList.contains('slide-move')),
      'at least one moved row receives slide-move',
    );
    await new Promise((r) => setTimeout(r, 90));
  } finally {
    for (const component of app?.activeComponents || []) component.unmount();
    document.body.innerHTML = '';
    fs.rmSync(root, { recursive: true, force: true });
  }
});
