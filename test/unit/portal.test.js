import assert from 'node:assert/strict';
import '../helpers/register-happy-dom.js';
import '../../lib/core/renderer/installStringRenderer.js';
import '../../lib/core/runtime/installRouter.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { compileComponent, cleanup } from '../../benches/support/compileFixture.js';
import { buildTemplateIR } from '../../lib/compiler/ir/build.js';
import { lowerToProgram } from '../../lib/compiler/ir/lower.js';
import { IRKind } from '../../lib/compiler/ir/nodes.js';
import { OpKind, RANGE_OPS } from '../../lib/compiler/render/program.js';
import { processPortal } from '../../lib/compiler/parser/directives/portal.js';
import {
  hasPortalComponentHost,
  reportMissingPortalTarget,
  resolvePortalTarget,
  unmountPortalDescendants,
} from '../../lib/core/renderer/portalTarget.js';
import { collectStaticPortalTargets, hasStaticPortalTargetInTrees } from '../../lib/compiler/parser/validate/structure.js';
import { parseHTML } from '../../lib/compiler/parser/htmlTree.js';
import { findAccessibilityIssues } from '../../lib/compiler/rules/accessibility.js';
import { getFocusableElements } from '../../lib/core/renderer/focusTrap.js';
import { AvenxApp } from '../../lib/core/runtime/AvenxApp.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';
import { nextTick } from '../../lib/core/reactive/scheduler.js';
import { logger } from '../../lib/core/runtime/AvenxLogger.js';
import { loadComponent } from '../../lib/core/tooling/loadComponent.js';

function setupDom(extraHtml = '') {
  document.body.innerHTML = `<div id="app"></div>${extraHtml}`;
}

function compileWithCss(name, source, cssSource) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-portal-css-')));
  const jsFile = path.join(dir, `${name}.component.js`);
  const cssFile = path.join(dir, `${name}.component.css`);
  fs.writeFileSync(jsFile, source);
  fs.writeFileSync(cssFile, cssSource);
  return {
    Comp: loadComponent(jsFile, { config: { logging: { silent: true } } }),
    dispose: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function captureLogs(fn) {
  const captured = { errors: [], warns: [] };
  const origError = logger.error;
  const origWarn = logger.warn;
  logger.error = (...args) => captured.errors.push(args.map(String).join(' '));
  logger.warn = (...args) => captured.warns.push(args.map(String).join(' '));
  return Promise.resolve()
    .then(fn)
    .then(
      (res) => {
        logger.error = origError;
        logger.warn = origWarn;
        return { res, ...captured };
      },
      (err) => {
        logger.error = origError;
        logger.warn = origWarn;
        throw err;
      },
    );
}

try {
  // 1. IR & lowering tests
  {
    assert.ok(RANGE_OPS.has(OpKind.PORTAL), 'OpKind.PORTAL is a range op');

    const staticIr = buildTemplateIR('<div><@portal to="#overlays"><p>{{ msg }}</p></@portal></div>');
    assert.equal(staticIr.refusal, null);
    const portalNode = staticIr.ir.children[0].children[0];
    assert.equal(portalNode.kind, IRKind.PORTAL);
    assert.equal(portalNode.to, '#overlays');

    const lowered = lowerToProgram(staticIr.ir);
    assert.equal(lowered.refusal, null);
    const portalOp = lowered.program.ops.find((op) => op.k === OpKind.PORTAL);
    assert.ok(portalOp, 'lowers <@portal> to OpKind.PORTAL');
    assert.equal(portalOp.to, '#overlays');

    const dynIr = buildTemplateIR('<@portal :to="targetSel"><span>hi</span></@portal>');
    assert.equal(dynIr.refusal, null);
    assert.equal(dynIr.ir.children[0].toExpr, 'targetSel');
    const dynLowered = lowerToProgram(dynIr.ir);
    assert.equal(dynLowered.refusal, null);
    assert.equal(dynLowered.expressions[dynLowered.program.ops[0].x], 'targetSel');

    const interpIr = buildTemplateIR('<@portal to="#slot-{{ id }}"><span>hi</span></@portal>');
    assert.equal(interpIr.refusal, null);
    const interpLowered = lowerToProgram(interpIr.ir);
    assert.equal(interpLowered.refusal, null);
    assert.match(interpLowered.expressions[interpLowered.program.ops[0].x], /"#slot-"/);

    const defaultIr = buildTemplateIR('<@portal><span>default body</span></@portal>');
    assert.equal(defaultIr.refusal, null);
    assert.equal(defaultIr.ir.children[0].to, 'body');
    console.log('  ✅ IR build and lowering for <@portal>');
  }

  // 2. Structural directive desugaring & static target checks
  {
    const desugared = processPortal('<div class="box"><@portal to="#overlays"><p>{{ text }}</p></@portal></div>');
    assert.match(desugared, /<template data-ax-portal="true" data-ax-portal-to="#overlays"><p>\{% text %\}<\/p><\/template>/);

    const dynamicDesugared = processPortal('<@portal :to="target"><b>x</b></@portal>');
    assert.match(dynamicDesugared, /data-ax-portal-to-expr="target"/);

    const nestedDesugared = processPortal('<@portal to="#a"><div><@portal to="#b"><span>{{ x }}</span></@portal></div></@portal>');
    assert.ok(!nestedDesugared.includes('<@portal'), 'nested portals desugar cleanly');

    const checks = collectStaticPortalTargets('<@portal to="body"></@portal><@portal to="#overlays"></@portal><@portal :to="dyn"></@portal>');
    assert.equal(checks.length, 2);

    const docTree = parseHTML('<html><body><div id="app"></div><div id="overlays"></div></body></html>');
    assert.equal(hasStaticPortalTargetInTrees('body', [docTree]), true);
    assert.equal(hasStaticPortalTargetInTrees('#overlays', [docTree]), true);
    assert.equal(hasStaticPortalTargetInTrees('#missing-target', [docTree]), false);
    console.log('  ✅ directive desugaring and static target tree checks');
  }

  // 3. Compiled path: body + selector, reactivity, actions, scoped CSS, <@if> & unmount teardown
  {
    setupDom('<div id="overlays"></div>');
    const modalFixture = compileWithCss(
      'CompiledPortalModal',
      `
<state showDialog="false" title="Edit Profile" clicks="0" />
<action name="open"> showDialog = true; </action>
<action name="save"> clicks += 1; title = 'Saved ' + clicks; </action>
<action name="close"> showDialog = false; </action>

<div class="card">
  <button class="open-btn" @click="open()">Edit</button>
  <@portal to="body">
    <@if showDialog>
      <div class="dialog" @css dialog role="dialog" aria-modal="true">
        <h2 class="dialog-title">{{ title }}</h2>
        <button class="save-btn" @click="save()">Save</button>
        <button class="close-btn" @click="close()">Close</button>
      </div>
    </@if>
  </@portal>
</div>
`,
      '<@css>\n  dialog { position: fixed; z-index: 9999; }\n</@css>\n',
    );
    const ModalComp = modalFixture.Comp;
    assert.ok(ModalComp.__axProgram, 'compiled path produces a render program for <@portal>');

    const app = new AvenxApp({ target: '#app', logging: { silent: true } });
    app.register('CompiledPortalModal', ModalComp);
    app.mount('CompiledPortalModal', '#app');
    const inst = app.activePage;

    assert.equal(document.querySelector('#app .dialog'), null, 'dialog is not rendered inside #app');
    assert.equal(document.body.querySelector('.dialog'), null, 'hidden when showDialog is false');

    document.querySelector('#app .open-btn').click();
    await nextTick();

    const dialog = document.body.querySelector('.dialog');
    assert.ok(dialog, 'dialog renders into document.body');
    assert.equal(dialog.parentElement, document.body, 'dialog is a direct child of document.body');
    assert.equal(document.querySelector('#app .dialog'), null, 'dialog remains outside #app');
    assert.ok(
      Array.from(dialog.classList).some((c) => /^avenx-/.test(c)),
      'portalled element carries scoped CSS class',
    );
    assert.equal(dialog.querySelector('.dialog-title').textContent, 'Edit Profile');

    dialog.querySelector('.save-btn').click();
    await nextTick();
    assert.equal(dialog.querySelector('.dialog-title').textContent, 'Saved 1', 'reactivity + actions work in portal');

    dialog.querySelector('.close-btn').click();
    await nextTick();
    assert.equal(document.body.querySelector('.dialog'), null, 'enclosing <@if> false removes portal content');

    document.querySelector('#app .open-btn').click();
    await nextTick();
    assert.ok(document.body.querySelector('.dialog'), 'remounts when <@if> becomes true again');

    inst.unmount();
    modalFixture.dispose();
    assert.equal(document.body.querySelector('.dialog'), null, 'unmounting owner removes portalled content');
    console.log('  ✅ compiled path: body target, reactivity, actions, scoped CSS, <@if> & unmount teardown');
  }

  // 4. Dynamic :to target switching & selector target (#overlays)
  {
    setupDom('<div id="slot-a"></div><div id="slot-b"></div>');
    const SwitchPortal = compileComponent(
      `
<state dest="#slot-a" label="Moveable" />
<action name="move"> dest = '#slot-b'; </action>

<div>
  <button class="move-btn" @click="move()">Move</button>
  <@portal :to="dest">
    <div class="moved-node">{{ label }}</div>
  </@portal>
</div>
`,
      'SwitchPortal',
    );
    const app = new AvenxApp({ target: '#app', logging: { silent: true } });
    app.register('SwitchPortal', SwitchPortal);
    app.mount('SwitchPortal', '#app');
    const inst = app.activePage;

    assert.ok(document.querySelector('#slot-a .moved-node'), 'renders initially in #slot-a');
    assert.equal(document.querySelector('#slot-b .moved-node'), null);

    document.querySelector('#app .move-btn').click();
    await nextTick();
    assert.equal(document.querySelector('#slot-a .moved-node'), null, 'removed from #slot-a');
    assert.ok(document.querySelector('#slot-b .moved-node'), 'moved to #slot-b');

    inst.unmount();
    assert.equal(document.querySelector('#slot-b .moved-node'), null);
    console.log('  ✅ dynamic :to target switching');
  }

  // 5. Multiple portals sharing one target preserve FIFO order
  {
    setupDom('<div id="overlays"></div>');
    const MultiPortal = compileComponent(
      `
<state first="First-1" second="Second-1" />
<action name="bumpFirst"> first = 'First-2'; </action>
<div>
  <button class="bump-btn" @click="bumpFirst()">Bump</button>
  <@portal to="#overlays">
    <span class="p-item" data-id="1">{{ first }}</span>
  </@portal>
  <@portal to="#overlays">
    <span class="p-item" data-id="2">{{ second }}</span>
  </@portal>
</div>
`,
      'MultiPortal',
    );
    const app = new AvenxApp({ target: '#app', logging: { silent: true } });
    app.register('MultiPortal', MultiPortal);
    app.mount('MultiPortal', '#app');
    const inst = app.activePage;

    const getOrder = () => Array.from(document.querySelectorAll('#overlays .p-item')).map((el) => el.textContent);
    assert.deepEqual(getOrder(), ['First-1', 'Second-1'], 'portals mount in FIFO order');

    document.querySelector('#app .bump-btn').click();
    await nextTick();
    assert.deepEqual(getOrder(), ['First-2', 'Second-1'], 'updating earlier portal preserves FIFO order');

    inst.unmount();
    assert.equal(document.querySelectorAll('#overlays .p-item').length, 0);
    console.log('  ✅ multiple portals preserve FIFO mount order');
  }

  // 6. String-renderer fallback path (inert <template> forces fallback -> PortalManager)
  {
    setupDom('<div id="overlays"></div>');
    const fallbackFixture = compileWithCss(
      'FallbackPortal',
      `
<state open="true" heading="Fallback Dialog" />
<action name="toggle"> open = !open; </action>
<action name="rename"> heading = 'Renamed Dialog'; </action>
<div>
  <template></template>
  <button class="toggle-btn" @click="toggle()">Toggle</button>
  <@portal to="#overlays">
    <div class="fb-dialog" @css fbDialog data-ax-show="open">
      <span>{{ heading }}</span>
      <button class="rename-btn" @click="rename()">Rename</button>
    </div>
  </@portal>
</div>
`,
      '<@css>\n  fbDialog { padding: 8px; }\n</@css>\n',
    );
    const FallbackPortal = fallbackFixture.Comp;
    assert.equal(FallbackPortal.__axProgram, undefined, 'fixture uses string-renderer fallback path');

    const app = new AvenxApp({ target: '#app', logging: { silent: true } });
    app.register('FallbackPortal', FallbackPortal);
    app.mount('FallbackPortal', '#app');
    const inst = app.activePage;

    const fbDialog = document.querySelector('#overlays .fb-dialog');
    assert.ok(fbDialog, 'string renderer mounts portal content into #overlays');
    assert.ok(
      Array.from(fbDialog.classList).some((c) => /^avenx-/.test(c)),
      'string renderer preserves scoped CSS class in portal',
    );
    assert.equal(fbDialog.querySelector('span').textContent, 'Fallback Dialog');

    fbDialog.querySelector('.rename-btn').click();
    await nextTick();
    assert.equal(document.querySelector('#overlays .fb-dialog span').textContent, 'Renamed Dialog');

    document.querySelector('#app .toggle-btn').click();
    await nextTick();
    assert.equal(document.querySelector('#overlays .fb-dialog').style.display, 'none', 'fallback updates data-ax-show to none');

    document.querySelector('#app .toggle-btn').click();
    await nextTick();
    assert.notEqual(document.querySelector('#overlays .fb-dialog').style.display, 'none', 'fallback shows portal again');

    inst.unmount();
    fallbackFixture.dispose();
    assert.equal(document.querySelector('#overlays .fb-dialog'), null, 'fallback unmounts portal on owner teardown');
    console.log('  ✅ string-renderer fallback path works end-to-end');
  }

  // 7. Missing runtime target emits AVX_R40 diagnostic (compiled + string paths)
  {
    setupDom('');
    const MissingCompiled = compileComponent(
      `
<div>
  <@portal to="#nonexistent-target"><p>hi</p></@portal>
</div>
`,
      'MissingCompiledPortal',
    );
    const { errors } = await captureLogs(() => {
      const app = new AvenxApp({ target: '#app' });
      app.register('MissingCompiledPortal', MissingCompiled);
      app.mount('MissingCompiledPortal', '#app');
    });
    assert.ok(
      errors.some((msg) => msg.includes('AVX_R40') && msg.includes('#nonexistent-target')),
      `expected AVX_R40 for missing compiled target, got: ${errors.join(' | ')}`,
    );

    setupDom('');
    const MissingFallback = compileComponent(
      `
<div>
  <template></template>
  <@portal to="#missing-fallback"><p>hi</p></@portal>
</div>
`,
      'MissingFallbackPortal',
    );
    assert.equal(MissingFallback.__axProgram, undefined, 'missing fallback fixture uses string renderer');
    const fbLogs = await captureLogs(() => {
      const app = new AvenxApp({ target: '#app' });
      app.register('MissingFallbackPortal', MissingFallback);
      app.mount('MissingFallbackPortal', '#app');
    });
    assert.ok(
      fbLogs.errors.some((msg) => msg.includes('AVX_R40') && msg.includes('#missing-fallback')),
      `expected AVX_R40 for missing fallback target, got: ${fbLogs.errors.join(' | ')}`,
    );
    console.log('  ✅ missing runtime target reports AVX_R40 on both paths');
  }

  // 8. Child components inside portals + Page route navigation teardown
  {
    setupDom('<div id="overlays"></div>');
    const ChildBadge = compileComponent(
      `
<state count="0" />
<action name="inc"> count += 1; </action>
<div class="badge-inner"><span>{{ props.title }}</span>:<b>{{ count }}</b><button class="badge-inc" @click="inc()">+</button></div>
`,
      'ChildBadge',
    );

    const pageDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-portal-page-')));
    try {
      const pageAFile = path.join(pageDir, 'Home.page.js');
      const pageBFile = path.join(pageDir, 'Other.page.js');
      fs.writeFileSync(
        pageAFile,
        `
<state label="RouteOverlay" />
<action name="updateLabel"> label = 'UpdatedOverlay'; </action>
<div class="home-page">
  <button class="upd" @click="updateLabel()">Upd</button>
  <@portal to="#overlays">
    <div class="route-modal">
      <ChildBadge :title="label" />
    </div>
  </@portal>
</div>
`,
      );
      fs.writeFileSync(pageBFile, '<div class="other-page">Other</div>');

      const HomePage = loadComponent(pageAFile, { kind: 'page', config: { logging: { silent: true } } });
      const OtherPage = loadComponent(pageBFile, { kind: 'page', config: { logging: { silent: true } } });
      assert.ok(new HomePage() instanceof AvenxPage, 'HomePage is an AvenxPage');

      window.location.hash = '';
      const app = new AvenxApp({ target: '#app', logging: { silent: true } });
      app.register('ChildBadge', ChildBadge);
      app.registerPage('HomePage', HomePage);
      app.registerPage('OtherPage', OtherPage);
      app.initRouter({
        '/': 'HomePage',
        '/other': 'OtherPage',
      });
      await new Promise((r) => setTimeout(r, 20));
      await nextTick();

      const badge = document.querySelector('#overlays .route-modal .badge-inner');
      assert.ok(badge, 'child component inside portal mounted during page render');
      assert.equal(badge.querySelector('span').textContent, 'RouteOverlay');

      badge.querySelector('.badge-inc').click();
      await nextTick();
      assert.equal(badge.querySelector('b').textContent, '1', 'child component inside portal handles its own state');

      document.querySelector('#app .upd').click();
      await nextTick();
      await nextTick();
      assert.equal(badge.querySelector('span').textContent, 'UpdatedOverlay', 'child component inside portal receives updated props');

      app.router.navigate('/other');
      await new Promise((r) => setTimeout(r, 25));
      await nextTick();
      assert.ok(document.querySelector('#app .other-page'), 'navigated to OtherPage');
      assert.equal(document.querySelector('#overlays .route-modal'), null, 'navigation removes previous page portal content');
      app.router.destroy();
    } finally {
      fs.rmSync(pageDir, { recursive: true, force: true });
    }
    console.log('  ✅ child component inside portal + route navigation teardown');
  }

  // 9. Portal target helpers and string-renderer dynamic/interpolated selector switching
  {
    setupDom('<div id="slot-a"></div><div id="slot-b"></div>');

    assert.equal(resolvePortalTarget('').target, null);
    assert.equal(resolvePortalTarget('body').target, document.body);
    assert.equal(resolvePortalTarget('head').target, document.head);
    assert.equal(resolvePortalTarget('[[[invalid').target, null);
    assert.equal(hasPortalComponentHost(null), false);
    assert.equal(hasPortalComponentHost(document.createTextNode('x')), false);
    const directHost = document.createElement('div');
    directHost.setAttribute('data-avenx-comp', 'Child');
    assert.equal(hasPortalComponentHost(directHost), true);
    let directUnmounted = 0;
    directHost.__avenx_comp_instance = { unmount: () => { directUnmounted++; } };
    unmountPortalDescendants([]);
    unmountPortalDescendants([document.createTextNode('x'), directHost]);
    assert.equal(directUnmounted, 1);

    const { errors: helperErrors } = await captureLogs(() => {
      reportMissingPortalTarget('', '', null);
    });
    assert.ok(helperErrors.some((msg) => msg.includes('AVX_R40') && msg.includes('(empty)')));

    const DynFallback = compileComponent(
      `
<state slotId="'a'" exprTarget="'#slot-a'" />
<action name="toB"> slotId = 'b'; exprTarget = '#slot-b'; </action>
<action name="toMissing"> exprTarget = '#does-not-exist'; </action>
<div>
  <template></template>
  <button class="to-b" @click="toB()">B</button>
  <button class="to-miss" @click="toMissing()">Miss</button>
  <@portal :to="exprTarget"><span class="expr-p">E</span></@portal>
  <@portal to="#slot-{{ slotId }}"><span class="interp-p">I</span></@portal>
</div>
`,
      'DynFallbackPortal',
    );
    assert.equal(DynFallback.__axProgram, undefined);

    const app = new AvenxApp({ target: '#app', logging: { silent: true } });
    app.register('DynFallbackPortal', DynFallback);
    app.mount('DynFallbackPortal', '#app');
    const inst = app.activePage;

    assert.ok(document.querySelector('#slot-a .expr-p'));
    assert.ok(document.querySelector('#slot-a .interp-p'));

    document.querySelector('#app .to-b').click();
    await nextTick();
    assert.equal(document.querySelector('#slot-a .expr-p'), null);
    assert.ok(document.querySelector('#slot-b .expr-p'));
    assert.ok(document.querySelector('#slot-b .interp-p'));

    document.querySelector('#app .to-miss').click();
    await nextTick();
    assert.equal(document.querySelector('#slot-b .expr-p'), null);

    inst.unmount();
    assert.equal(document.querySelector('#slot-b .interp-p'), null);
    console.log('  ✅ portalTarget helpers and string-renderer dynamic target switching');
  }

  // 10. .outside event modifier with <@portal>, opening-click suppression, and unmount teardown
  {
    setupDom('<div id="overlays"></div><button id="outside-target">Outside</button>');
    const CompiledOutside = compileComponent(
      `
<state open="false" clicks="0" downs="0" focuses="0" />
<div class="host">
  <button class="opener" @click="open = true">Open</button>
  <@if open>
    <div class="panel" @click.outside="clicks = clicks + 1; open = false" @mousedown.outside="downs = downs + 1" @focusin.outside="focuses = focuses + 1">
      <button class="inside">Inside</button>
      <@portal to="#overlays">
        <div class="portalled"><button class="portal-btn">In Portal</button></div>
      </@portal>
    </div>
  </@if>
</div>
`,
      'CompiledOutsidePortal',
    );
    assert.ok(CompiledOutside.__axProgram, 'CompiledOutsidePortal compiles to a render program');

    const app = new AvenxApp({ target: '#app', logging: { silent: true } });
    app.register('CompiledOutsidePortal', CompiledOutside);
    app.mount('CompiledOutsidePortal', '#app');
    const inst = app.activePage;

    // Opening click mounts the panel and must not immediately trigger @click.outside.
    document.querySelector('#app .opener').click();
    await nextTick();
    assert.equal(inst.state.open, true);
    assert.equal(inst.state.clicks, 0);
    assert.ok(document.querySelector('#overlays .portal-btn'));

    // Clicking inside the panel or inside its <@portal> subtree counts as inside.
    document.querySelector('#app .inside').click();
    document.querySelector('#overlays .portal-btn').click();
    await nextTick();
    assert.equal(inst.state.open, true);
    assert.equal(inst.state.clicks, 0);

    // mousedown and focusin outside fire while mounted.
    const outsideBtn = document.querySelector('#outside-target');
    outsideBtn.dispatchEvent(new Event('mousedown', { bubbles: true }));
    outsideBtn.dispatchEvent(new Event('focusin', { bubbles: true }));
    await nextTick();
    assert.equal(inst.state.downs, 1);
    assert.equal(inst.state.focuses, 1);

    // Outside click dismisses the panel and removes its listener.
    outsideBtn.click();
    await nextTick();
    assert.equal(inst.state.open, false);
    assert.equal(inst.state.clicks, 1);

    // Re-open, then unmount component: document listener must be torn down.
    document.querySelector('#app .opener').click();
    await nextTick();
    assert.equal(inst.state.open, true);
    inst.unmount();
    outsideBtn.click();
    outsideBtn.dispatchEvent(new Event('mousedown', { bubbles: true }));
    await nextTick();
    assert.equal(inst.state.clicks, 1);
    assert.equal(inst.state.downs, 1);

    // String-renderer fallback path with <@portal> and unmount teardown.
    setupDom('<div id="overlays"></div><button id="outside-target">Outside</button>');
    const StringOutside = compileComponent(
      `
<state clicks="0" />
<div>
  <template></template>
  <div class="panel" @click.outside="clicks = clicks + 1">
    <button class="inside">Inside</button>
    <@portal to="#overlays">
      <div class="portalled"><button class="portal-btn">In Portal</button></div>
    </@portal>
  </div>
</div>
`,
      'StringOutsidePortal',
    );
    assert.equal(StringOutside.__axProgram, undefined, 'StringOutsidePortal uses string-renderer fallback');

    const strApp = new AvenxApp({ target: '#app', logging: { silent: true } });
    strApp.register('StringOutsidePortal', StringOutside);
    strApp.mount('StringOutsidePortal', '#app');
    const strInst = strApp.activePage;

    document.querySelector('#app .inside').click();
    document.querySelector('#overlays .portal-btn').click();
    await nextTick();
    assert.equal(strInst.state.clicks, 0);

    const strOutsideBtn = document.querySelector('#outside-target');
    strOutsideBtn.click();
    await nextTick();
    assert.equal(strInst.state.clicks, 1);

    strInst.unmount();
    strOutsideBtn.click();
    await nextTick();
    assert.equal(strInst.state.clicks, 1);
    console.log('  ✅ .outside event modifier with <@portal> on compiled and string paths');
  }

  // 10. <@portal trap-focus> focus trapping, restoration, nesting, autofocus/AVX_W84, and string parity (#2584)
  {
    const trapIr = buildTemplateIR('<@portal to="body" trap-focus><div><button>Ok</button></div></@portal>');
    assert.equal(trapIr.refusal, null);
    assert.equal(trapIr.ir.children[0].trapFocus, true);
    const trapLowered = lowerToProgram(trapIr.ir);
    assert.equal(trapLowered.refusal, null);
    assert.equal(trapLowered.program.ops[0].tf, 1);

    const trapFalseIr = buildTemplateIR('<@portal to="body" trap-focus="false"><div><button>Ok</button></div></@portal>');
    assert.equal(trapFalseIr.ir.children[0].trapFocus, undefined);
    const trapFalseLowered = lowerToProgram(trapFalseIr.ir);
    assert.equal(trapFalseLowered.program.ops[0].tf, undefined);

    const trapDesugared = processPortal('<@portal to="body" trap-focus><div><button>Ok</button></div></@portal>');
    assert.match(trapDesugared, /data-ax-portal-trap-focus="true"/);
    const trapFalseDesugared = processPortal('<@portal to="body" trap-focus="false"><div><button>Ok</button></div></@portal>');
    assert.ok(!trapFalseDesugared.includes('data-ax-portal-trap-focus'));

    // AVX_W84 exemption inside <@portal trap-focus> only
    const trapW84 = findAccessibilityIssues(
      '<@portal to="body" trap-focus><div role="dialog"><input autofocus aria-label="Name" /></div></@portal>',
      { componentName: 'TrapDialog' },
    );
    assert.equal(trapW84.filter((i) => i.code === 'AVX_W84').length, 0, 'autofocus inside <@portal trap-focus> is exempt from AVX_W84');
    const desugaredTrapW84 = findAccessibilityIssues(
      '<template data-ax-portal="true" data-ax-portal-trap-focus="true"><div role="dialog"><input autofocus aria-label="Name" /></div></template>',
      { componentName: 'TrapDialog' },
    );
    assert.equal(desugaredTrapW84.filter((i) => i.code === 'AVX_W84').length, 0, 'desugared trap-focus portal is exempt from AVX_W84');
    const plainPortalW84 = findAccessibilityIssues(
      '<@portal to="body"><div role="dialog"><input autofocus aria-label="Name" /></div></@portal>',
      { componentName: 'PlainPortal' },
    );
    assert.equal(plainPortalW84.filter((i) => i.code === 'AVX_W84').length, 1, 'plain <@portal> still emits AVX_W84');
    const falsePortalW84 = findAccessibilityIssues(
      '<@portal to="body" trap-focus="false"><div role="dialog"><input autofocus aria-label="Name" /></div></@portal>',
      { componentName: 'FalsePortal' },
    );
    assert.equal(falsePortalW84.filter((i) => i.code === 'AVX_W84').length, 1, 'trap-focus="false" still emits AVX_W84');

    const dispatchKey = (key, shiftKey = false) => {
      const ev = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
      document.dispatchEvent(ev);
      return ev;
    };

    // Compiled path: <@if showDialog> inside <@portal trap-focus>, dynamic controls, Escape ignored, restoration + fallback
    setupDom('<main><button id="main-btn">Main</button></main>');
    const CompiledTrap = compileComponent(
      `
<state open="false" extra="false" showConfirm="false" />
<section id="host">
  <button id="open-btn" @click="open = true">Open</button>
  <button id="fallback-btn">Fallback</button>
  <@portal to="body" trap-focus>
    <@if open>
      <div id="dlg" role="dialog" aria-modal="true">
        <button id="first-btn" @click="showConfirm = true">Delete</button>
        <input id="auto-input" autofocus aria-label="Name" />
        <@if extra>
          <div id="ce-box" contenteditable="true">edit</div>
        </@if>
        <button id="last-btn" @click="open = false">Close</button>
        <@portal to="body" trap-focus>
          <@if showConfirm>
            <div id="confirm-dlg" role="alertdialog" aria-modal="true">
              <button id="confirm-yes">Yes</button>
              <button id="confirm-no" @click="showConfirm = false">Cancel</button>
            </div>
          </@if>
        </@portal>
      </div>
    </@if>
  </@portal>
</section>
`,
      'CompiledTrapPortal',
    );
    assert.ok(CompiledTrap.__axProgram, 'CompiledTrapPortal uses compiled render program');

    const trapApp = new AvenxApp({ target: '#app', logging: { silent: true } });
    trapApp.register('CompiledTrapPortal', CompiledTrap);
    trapApp.mount('CompiledTrapPortal', '#app');
    const trapInst = trapApp.activePage;

    const openBtn = document.querySelector('#open-btn');
    openBtn.focus();
    assert.equal(document.activeElement, openBtn, 'closed trap portal does not move focus');

    trapInst.state.open = true;
    await nextTick();
    assert.equal(document.activeElement.id, 'auto-input', 'autofocus wins initial focus inside trap-focus portal');

    // Escape is deliberately NOT handled by trap-focus
    const escEv = dispatchKey('Escape');
    assert.equal(escEv.defaultPrevented, false, 'trap-focus does not intercept Escape');
    assert.equal(trapInst.state.open, true, 'Escape does not close dialog');

    // Tab wraps from last -> first; Shift+Tab wraps from first -> last
    const firstBtn = document.querySelector('#first-btn');
    const lastBtn = document.querySelector('#last-btn');
    lastBtn.focus();
    const tabWrap = dispatchKey('Tab');
    assert.equal(tabWrap.defaultPrevented, true);
    assert.equal(document.activeElement, firstBtn);
    const shiftWrap = dispatchKey('Tab', true);
    assert.equal(shiftWrap.defaultPrevented, true);
    assert.equal(document.activeElement, lastBtn);

    // Dynamic control changes are read at keydown time (disable last, add contenteditable, hide input)
    lastBtn.setAttribute('disabled', '');
    trapInst.state.extra = true;
    await nextTick();
    const ceBox = document.querySelector('#ce-box');
    const autoInput = document.querySelector('#auto-input');
    autoInput.style.display = 'none';
    const iframe = document.createElement('iframe');
    document.querySelector('#dlg').appendChild(iframe);
    assert.deepEqual(
      getFocusableElements([document.querySelector('#dlg')]),
      [firstBtn, ceBox, iframe],
      'live focusable set includes added contenteditable and iframe, excludes disabled lastBtn and hidden autoInput',
    );
    ceBox.focus();
    assert.equal(dispatchKey('Tab').defaultPrevented, false, 'middle control allows natural Tab navigation');
    iframe.focus();
    const iframeWrap = dispatchKey('Tab');
    assert.equal(iframeWrap.defaultPrevented, true);
    assert.equal(document.activeElement, firstBtn, 'disabled lastBtn and hidden autoInput are skipped');
    const backToIframe = dispatchKey('Tab', true);
    assert.equal(backToIframe.defaultPrevented, true);
    assert.equal(document.activeElement, iframe);

    // Nested trap-focus portal takes over and hands trap back on close
    firstBtn.focus();
    trapInst.state.showConfirm = true;
    await nextTick();
    const confirmYes = document.querySelector('#confirm-yes');
    const confirmNo = document.querySelector('#confirm-no');
    assert.equal(document.activeElement, confirmYes, 'nested portal moves focus to its first focusable control');
    confirmNo.focus();
    assert.equal(dispatchKey('Tab').defaultPrevented, true);
    assert.equal(document.activeElement, confirmYes, 'nested trap keeps Tab inside confirm dialog');
    trapInst.state.showConfirm = false;
    await nextTick();
    assert.equal(document.activeElement, firstBtn, 'closing nested portal restores focus to outer dialog trigger');
    assert.equal(dispatchKey('Tab', true).defaultPrevented, true);
    assert.equal(document.activeElement, iframe, 'outer trap resumes handling Shift+Tab');

    // Closing outer dialog restores focus to original trigger button
    trapInst.state.open = false;
    await nextTick();
    assert.equal(document.activeElement, openBtn, 'closing outer portal restores focus to previous trigger');

    // Fallback when trigger is removed while open: focuses sensible non-body fallback
    openBtn.focus();
    trapInst.state.open = true;
    await nextTick();
    openBtn.remove();
    trapInst.state.open = false;
    await nextTick();
    assert.notEqual(document.activeElement, document.body, 'removed trigger does not fall back to body');
    assert.equal(document.activeElement.id, 'fallback-btn', 'removed trigger falls back to sibling focusable in anchor ancestor');

    // Fallback to <main> when owning container has no focusable elements left
    const fallbackBtn = document.querySelector('#fallback-btn');
    fallbackBtn.focus();
    trapInst.state.open = true;
    await nextTick();
    fallbackBtn.remove();
    trapInst.state.open = false;
    await nextTick();
    assert.equal(document.activeElement.id, 'main-btn', 'falls back to <main> focusable when anchor ancestor has none');

    trapInst.unmount();

    // Container fallback when dialog has zero focusable children + removes temporary tabindex on close
    setupDom('<button id="plain-trigger">Trigger</button>');
    const EmptyTrap = compileComponent(
      `
<state open="false" />
<div>
  <button id="t" @click="open = true">T</button>
  <@portal to="body" trap-focus>
    <@if open>
      <div id="empty-dlg" role="dialog" aria-modal="true"><p>Notice</p></div>
    </@if>
  </@portal>
</div>
`,
      'EmptyTrapPortal',
    );
    const emptyApp = new AvenxApp({ target: '#app', logging: { silent: true } });
    emptyApp.register('EmptyTrapPortal', EmptyTrap);
    emptyApp.mount('EmptyTrapPortal', '#app');
    const emptyInst = emptyApp.activePage;
    document.querySelector('#t').focus();
    emptyInst.state.open = true;
    await nextTick();
    const emptyDlg = document.querySelector('#empty-dlg');
    assert.equal(document.activeElement, emptyDlg, 'focuses container when no focusable children exist');
    assert.equal(emptyDlg.getAttribute('tabindex'), '-1');
    assert.equal(dispatchKey('Tab').defaultPrevented, true);
    assert.equal(document.activeElement, emptyDlg);
    emptyInst.state.open = false;
    await nextTick();
    assert.equal(emptyDlg.hasAttribute('tabindex'), false, 'removes temporary tabindex on close');
    assert.equal(document.activeElement.id, 't');
    emptyInst.unmount();

    // Portal without trap-focus leaves focus alone and does not intercept Tab
    setupDom('<button id="outside-b">Outside</button>');
    const NoTrap = compileComponent(
      `
<state open="false" />
<div>
  <button id="nt-trigger" @click="open = true">Open</button>
  <@portal to="body">
    <@if open>
      <div id="nt-dlg"><button id="nt-btn">Inside</button></div>
    </@if>
  </@portal>
</div>
`,
      'NoTrapPortal',
    );
    const ntApp = new AvenxApp({ target: '#app', logging: { silent: true } });
    ntApp.register('NoTrapPortal', NoTrap);
    ntApp.mount('NoTrapPortal', '#app');
    const ntInst = ntApp.activePage;
    const ntTrigger = document.querySelector('#nt-trigger');
    ntTrigger.focus();
    ntInst.state.open = true;
    await nextTick();
    assert.equal(document.activeElement, ntTrigger, 'portal without trap-focus does not steal focus');
    assert.equal(dispatchKey('Tab').defaultPrevented, false, 'portal without trap-focus does not intercept Tab');
    ntInst.unmount();

    // String-renderer fallback path <@portal to="body" trap-focus>
    setupDom('<main><button id="sm-main">Main</button></main>');
    const StringTrap = compileComponent(
      `
<state open="true" />
<div>
  <template></template>
  <@portal to="body" trap-focus>
    <div id="s-dlg" role="dialog" aria-modal="true">
      <button id="s-first">First</button>
      <button id="s-last" @click="open = false">Last</button>
    </div>
  </@portal>
</div>
`,
      'StringTrapPortal',
    );
    assert.equal(StringTrap.__axProgram, undefined, 'StringTrapPortal uses string-renderer fallback');
    const smMain = document.querySelector('#sm-main');
    smMain.focus();
    const sTrapApp = new AvenxApp({ target: '#app', logging: { silent: true } });
    sTrapApp.register('StringTrapPortal', StringTrap);
    sTrapApp.mount('StringTrapPortal', '#app');
    const sTrapInst = sTrapApp.activePage;
    await nextTick();
    const sFirst = document.querySelector('#s-first');
    const sLast = document.querySelector('#s-last');
    assert.equal(document.activeElement, sFirst, 'string path trap-focus moves focus on mount');
    assert.equal(dispatchKey('Escape').defaultPrevented, false, 'string path ignores Escape');
    sLast.focus();
    assert.equal(dispatchKey('Tab').defaultPrevented, true);
    assert.equal(document.activeElement, sFirst);
    assert.equal(dispatchKey('Tab', true).defaultPrevented, true);
    assert.equal(document.activeElement, sLast);
    sTrapInst.unmount();
    assert.equal(document.activeElement, smMain, 'unmounting string trap restores previous focus');

    // Focusability rules: disabled <fieldset> (with first <legend> exception), hidden, inert, negative/positive tabindex
    setupDom(`
      <div id="focus-root">
        <fieldset id="fs-enabled">
          <button id="fs-enabled-btn">Enabled Fieldset</button>
        </fieldset>
        <fieldset id="fs-no-legend" disabled>
          <button id="fs-no-legend-btn">Disabled No Legend</button>
        </fieldset>
        <fieldset id="fs-with-legend" disabled>
          <legend id="fs-first-legend" tabindex="0">
            <button id="fs-first-legend-btn">First Legend Button</button>
          </legend>
          <legend id="fs-second-legend" tabindex="0">
            <button id="fs-second-legend-btn">Second Legend Button</button>
          </legend>
          <button id="fs-disabled-btn">Disabled Fieldset Button</button>
        </fieldset>
        <button id="hidden-btn" hidden>Hidden</button>
        <div hidden><button id="hidden-child">Hidden Child</button></div>
        <button id="inert-btn" inert>Inert</button>
        <div inert><button id="inert-child">Inert Child</button></div>
        <button id="neg-tab" tabindex="-1">Negative</button>
        <button id="pos-2a" tabindex="2">Pos 2A</button>
        <button id="zero-tab" tabindex="0">Zero</button>
        <button id="pos-1" tabindex="1">Pos 1</button>
        <button id="pos-2b" tabindex="2">Pos 2B</button>
      </div>
    `);
    const focusRoot = document.querySelector('#focus-root');
    assert.deepEqual(
      getFocusableElements([focusRoot]).map((el) => el.id),
      [
        'pos-1',
        'pos-2a',
        'pos-2b',
        'fs-enabled-btn',
        'fs-first-legend',
        'fs-first-legend-btn',
        'zero-tab',
      ],
      'filters disabled fieldset (except first legend), hidden, inert, and negative tabindex; sorts positive tabindex ahead in order',
    );

    // Nested sibling traps: closing outer while inner is open, and closing inner after its trigger is removed
    setupDom('<main><button id="nest-main">Main</button></main>');
    const SiblingTraps = compileComponent(
      `
<state outerOpen="false" innerOpen="false" />
<div>
  <button id="outer-trigger" @click="outerOpen = true">Open Outer</button>
  <button id="inner-trigger" @click="innerOpen = true">Open Inner</button>
  <@portal to="body" trap-focus>
    <@if outerOpen>
      <div id="outer-dlg" role="dialog" aria-modal="true">
        <button id="outer-first">Outer First</button>
        <button id="nested-trigger" @click="innerOpen = true">Open Confirm</button>
        <button id="outer-last">Outer Last</button>
      </div>
    </@if>
  </@portal>
  <@portal to="body" trap-focus>
    <@if innerOpen>
      <div id="inner-dlg" role="alertdialog" aria-modal="true">
        <button id="inner-first">Inner First</button>
        <button id="inner-last">Inner Last</button>
      </div>
    </@if>
  </@portal>
</div>
`,
      'SiblingTrapPortals',
    );
    assert.ok(SiblingTraps.__axProgram, 'SiblingTrapPortals uses compiled render program');

    const sibApp = new AvenxApp({ target: '#app', logging: { silent: true } });
    sibApp.register('SiblingTrapPortals', SiblingTraps);
    sibApp.mount('SiblingTrapPortals', '#app');
    const sibInst = sibApp.activePage;

    const outerTrigger = document.querySelector('#outer-trigger');
    const innerTrigger = document.querySelector('#inner-trigger');

    // Closing outer trap while inner trap is still open leaves inner active and keeps its focus
    outerTrigger.focus();
    sibInst.state.outerOpen = true;
    await nextTick();
    assert.equal(document.activeElement.id, 'outer-first');

    innerTrigger.focus();
    sibInst.state.innerOpen = true;
    await nextTick();
    assert.equal(document.activeElement.id, 'inner-first');

    sibInst.state.outerOpen = false;
    await nextTick();
    assert.equal(document.querySelector('#outer-dlg'), null, 'outer dialog closed');
    assert.ok(document.querySelector('#inner-dlg'), 'inner dialog remains open');
    assert.equal(document.activeElement.id, 'inner-first', 'closing non-top outer trap does not steal focus from inner trap');
    document.querySelector('#inner-last').focus();
    assert.equal(dispatchKey('Tab').defaultPrevented, true);
    assert.equal(document.activeElement.id, 'inner-first', 'inner trap continues wrapping Tab after outer closes');

    sibInst.state.innerOpen = false;
    await nextTick();
    assert.equal(document.activeElement, innerTrigger, 'closing inner trap restores its own trigger focus');

    // Closing nested trap after its trigger was removed restores focus to the outer dialog
    outerTrigger.focus();
    sibInst.state.outerOpen = true;
    await nextTick();
    const nestedTrigger = document.querySelector('#nested-trigger');
    nestedTrigger.focus();
    sibInst.state.innerOpen = true;
    await nextTick();
    assert.equal(document.activeElement.id, 'inner-first');

    nestedTrigger.remove();
    sibInst.state.innerOpen = false;
    await nextTick();
    assert.equal(document.activeElement.id, 'outer-first', 'closing nested trap with removed trigger returns focus to outer dialog');
    assert.equal(dispatchKey('Tab', true).defaultPrevented, true);
    assert.equal(document.activeElement.id, 'outer-last', 'outer trap resumes handling Shift+Tab');

    sibInst.state.outerOpen = false;
    await nextTick();
    assert.equal(document.activeElement, outerTrigger);
    sibInst.unmount();

    // A radio group is one tab stop, and a closed <details> hides everything but its summary
    const edgeHost = document.createElement('div');
    edgeHost.innerHTML = `
      <button id="edge-btn">A</button>
      <input type="radio" name="edge" id="edge-r1" />
      <input type="radio" name="edge" id="edge-r2" checked />
      <details><summary id="edge-summary">More</summary><button id="edge-hidden">B</button></details>`;
    document.body.appendChild(edgeHost);
    const edgeIds = () => getFocusableElements([edgeHost]).map((el) => el.id);
    assert.deepEqual(edgeIds(), ['edge-btn', 'edge-r2', 'edge-summary'], 'only the checked radio and the summary are tab stops');
    edgeHost.querySelector('#edge-r2').checked = false;
    assert.deepEqual(edgeIds(), ['edge-btn', 'edge-r1', 'edge-summary'], 'an unchecked group is still one tab stop');
    edgeHost.querySelector('#edge-r2').focus();
    assert.deepEqual(edgeIds(), ['edge-btn', 'edge-r2', 'edge-summary'], 'the focused radio stands for its group');
    edgeHost.querySelector('details').setAttribute('open', '');
    assert.ok(edgeIds().includes('edge-hidden'), 'an open <details> exposes its controls');
    edgeHost.remove();
    
    console.log('  ✅ <@portal trap-focus> on compiled and string paths (#2584)');
  }

  console.log('✅ All portal tests passed!');
} finally {
  cleanup();
}
