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
    // `data-ax-validate` forces the string renderer fallback path
    fs.writeFileSync(
      file,
      `
      <state visible="false" email="" />
      <div>
        <input aria-label="Email" data-ax-validate="required" value="{{ email }}" />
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
