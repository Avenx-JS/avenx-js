import assert from 'assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventBinder } from '../../lib/core/events/bindEvents.js';
import { linkPortalNodes, unlinkPortalNodes, withActiveEvent } from '../../lib/core/events/modifiers.js';
import { attachEvent } from '../../lib/core/renderer/program/bindings.js';
import { OpKind } from '../../lib/compiler/render/program.js';
import { TemplateInstance } from '../../lib/core/renderer/program/TemplateInstance.js';
import { AvenxErrorCodes } from '../../lib/core/runtime/AvenxError.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import ComponentParser from '../../lib/compiler/ComponentParser.js';

try {
  console.log('🧪 Testing Event Modifiers...');

  // Mock Node globally if not present
  if (!global.Node) {
    global.Node = { ELEMENT_NODE: 1 };
  }

  // Helper to create mock elements
  function createMockElement(tagName, attributes = {}, children = [], nodeType = 1) {
    const listeners = {};
    const element = {
      nodeType,
      tagName,
      attributes: Object.entries(attributes).map(([name, value]) => ({ name, value })),
      children,
      hasAttribute(name) {
        return Object.keys(attributes).includes(name);
      },
      getAttribute(name) {
        return attributes[name] !== undefined ? attributes[name] : null;
      },
      addEventListener(event, callback, options) {
        listeners[event] = { callback, options };
      },
      removeEventListener(event, callback, options) {
        const entry = listeners[event];
        if (entry && entry.callback === callback) {
          delete listeners[event];
        }
        if (!this._removes) this._removes = [];
        this._removes.push({ event, callback, options });
      },
      querySelectorAll(selector) {
        if (selector === '*') {
          const result = [];
          const traverse = (node) => {
            node.children.forEach((child) => {
              result.push(child);
              traverse(child);
            });
          };
          traverse(this);
          return result;
        }
        return [];
      },
      // Test helper to trigger events with bubbling support
      trigger(event, data = {}) {
        if (!Object.prototype.hasOwnProperty.call(data, 'target')) {
          Object.defineProperty(data, 'target', {
            value: this,
            enumerable: false,
            writable: true,
            configurable: true,
          });
        }
        let current = this;
        while (current) {
          if (current.listeners && current.listeners[event]) {
            const entry = current.listeners[event];
            const callback = typeof entry === 'function' ? entry : entry.callback;
            callback(data);
          }
          if (data.cancelBubble) {
            break;
          }
          current = current.parentNode;
        }
      },
      listeners,
    };
    children.forEach((child) => {
      child.parentNode = element;
    });
    return element;
  }

  // Mock dispatcher
  let executionCount = 0;
  let executedSource = null;
  const dispatcher = {
    execute(source) {
      executionCount++;
      executedSource = source;
    },
  };

  const resetDispatcher = () => {
    executionCount = 0;
    executedSource = null;
  };

  const binder = new EventBinder();

  // 1. Test .prevent modifier
  const preventEl = createMockElement('DIV', { '@click.prevent': 'handlePrevent' });
  binder.bind(preventEl, dispatcher);
  resetDispatcher();

  let preventCalled = false;
  const mockPreventEvent = {
    type: 'click',
    preventDefault() {
      preventCalled = true;
    },
  };
  preventEl.trigger('click', mockPreventEvent);
  assert.strictEqual(executedSource, 'handlePrevent');
  assert.strictEqual(preventCalled, true, '.prevent should call preventDefault()');

  // 2. Test .stop modifier
  const stopEl = createMockElement('DIV', { '@click.stop': 'handleStop' });
  binder.bind(stopEl, dispatcher);
  resetDispatcher();

  let stopCalled = false;
  const mockStopEvent = {
    type: 'click',
    stopPropagation() {
      stopCalled = true;
    },
  };
  stopEl.trigger('click', mockStopEvent);
  assert.strictEqual(executedSource, 'handleStop');
  assert.strictEqual(stopCalled, true, '.stop should call stopPropagation()');

  // 3. Test .once modifier
  const onceEl = createMockElement('DIV', { '@click.once': 'handleOnce' });
  binder.bind(onceEl, dispatcher);
  resetDispatcher();

  onceEl.trigger('click', { type: 'click' });
  assert.strictEqual(executionCount, 1, 'First trigger should run handler');
  assert.strictEqual(executedSource, 'handleOnce');

  onceEl.trigger('click', { type: 'click' });
  assert.strictEqual(executionCount, 1, 'Second trigger should NOT run handler');

  // 3b. Test .self modifier
  const childEl = createMockElement('BUTTON', {});
  const selfEl = createMockElement('DIV', { '@click.self': 'handleSelf' }, [childEl]);
  binder.bind(selfEl, dispatcher);
  resetDispatcher();

  // Triggering on child element should NOT invoke handleSelf
  childEl.trigger('click', { type: 'click' });
  assert.strictEqual(executedSource, null, 'Clicking child should not invoke handler with .self');

  // Triggering directly on selfEl SHOULD invoke handleSelf
  selfEl.trigger('click', { type: 'click' });
  assert.strictEqual(executedSource, 'handleSelf', 'Clicking target directly should invoke handler with .self');

  // 4. Test keyup/keydown modifiers (.enter)
  const enterEl = createMockElement('INPUT', { '@keyup.enter': 'handleEnter' });
  binder.bind(enterEl, dispatcher);
  resetDispatcher();

  // Triggering other key should not call handler
  enterEl.trigger('keyup', { type: 'keyup', key: 'a' });
  assert.strictEqual(executedSource, null, 'Pressing a should not run handler');

  // Triggering Enter key should call handler
  enterEl.trigger('keyup', { type: 'keyup', key: 'Enter' });
  assert.strictEqual(executedSource, 'handleEnter', 'Pressing Enter should run handler');

  // 5. Test keyup/keydown modifiers (.escape)
  const escapeEl = createMockElement('INPUT', { '@keydown.escape': 'handleEscape' });
  binder.bind(escapeEl, dispatcher);
  resetDispatcher();

  // Triggering Escape key should call handler
  escapeEl.trigger('keydown', { type: 'keydown', key: 'Escape' });
  assert.strictEqual(executedSource, 'handleEscape', 'Pressing Escape should run handler');

  // 6. Test multiple modifiers chained (e.g. @click.prevent.stop)
  const chainedEl = createMockElement('DIV', { '@click.prevent.stop': 'handleChained' });
  binder.bind(chainedEl, dispatcher);
  resetDispatcher();

  let chainPrevent = false;
  let chainStop = false;
  const mockChainEvent = {
    type: 'click',
    preventDefault() {
      chainPrevent = true;
    },
    stopPropagation() {
      chainStop = true;
    },
  };
  chainedEl.trigger('click', mockChainEvent);
  assert.strictEqual(executedSource, 'handleChained');
  assert.strictEqual(chainPrevent, true);
  assert.strictEqual(chainStop, true);

  // 8. Test keyup/keydown modifiers (.space)
  const spaceEl = createMockElement('INPUT', { '@keydown.space': 'handleSpace' });
  binder.bind(spaceEl, dispatcher);
  resetDispatcher();

  // Triggering other key should not call handler
  spaceEl.trigger('keydown', { type: 'keydown', key: 'a' });
  assert.strictEqual(executedSource, null, 'Pressing a should not run space handler');

  // Triggering Space key should call handler
  spaceEl.trigger('keydown', { type: 'keydown', key: ' ' });
  assert.strictEqual(executedSource, 'handleSpace', 'Pressing Space should run space handler');

  // 9. Test keyup/keydown modifiers (.tab)
  const tabEl = createMockElement('INPUT', { '@keydown.tab': 'handleTab' });
  binder.bind(tabEl, dispatcher);
  resetDispatcher();

  // Triggering other key should not call handler
  tabEl.trigger('keydown', { type: 'keydown', key: 'Enter' });
  assert.strictEqual(executedSource, null, 'Pressing Enter should not run tab handler');

  // Triggering Tab key should call handler
  tabEl.trigger('keydown', { type: 'keydown', key: 'Tab' });
  assert.strictEqual(executedSource, 'handleTab', 'Pressing Tab should run tab handler');

  // 10. Test keyup/keydown modifiers (.delete)
  const deleteEl = createMockElement('INPUT', { '@keydown.delete': 'handleDelete' });
  binder.bind(deleteEl, dispatcher);
  resetDispatcher();

  // Triggering other key should not call handler
  deleteEl.trigger('keydown', { type: 'keydown', key: 'Backspace' });
  assert.strictEqual(executedSource, null, 'Pressing Backspace should not run delete handler');

  // Triggering Delete key should call handler
  deleteEl.trigger('keydown', { type: 'keydown', key: 'Delete' });
  assert.strictEqual(executedSource, 'handleDelete', 'Pressing Delete should run delete handler');

  // 11. Test keyup/keydown modifiers (.esc)
  const escEl = createMockElement('INPUT', { '@keydown.esc': 'handleEsc' });
  binder.bind(escEl, dispatcher);
  resetDispatcher();

  // Triggering other key should not call handler
  escEl.trigger('keydown', { type: 'keydown', key: 'Enter' });
  assert.strictEqual(executedSource, null, 'Pressing Enter should not run esc handler');

  // Triggering Escape key should call handler (via esc mapping)
  escEl.trigger('keydown', { type: 'keydown', key: 'Escape' });
  assert.strictEqual(executedSource, 'handleEsc', 'Pressing Escape should run esc handler');

  // 12. Test keyboard system modifiers
  for (const [modifier, eventProperty] of [
    ['ctrl', 'ctrlKey'],
    ['alt', 'altKey'],
    ['shift', 'shiftKey'],
    ['meta', 'metaKey'],
    ['cmd', 'metaKey'],
  ]) {
    const systemEl = createMockElement('BUTTON', { [`@click.${modifier}`]: `handle${modifier}` });
    binder.bind(systemEl, dispatcher);
    resetDispatcher();

    systemEl.trigger('click', { type: 'click', [eventProperty]: false });
    assert.strictEqual(executedSource, null, `.${modifier} should reject events without the modifier`);

    systemEl.trigger('click', { type: 'click', [eventProperty]: true });
    assert.strictEqual(executedSource, `handle${modifier}`, `.${modifier} should accept matching events`);
  }

  // 13. Test a system modifier chained with a key modifier
  const shiftEnterEl = createMockElement('INPUT', { '@keydown.shift.enter': 'handleShiftEnter' });
  binder.bind(shiftEnterEl, dispatcher);
  resetDispatcher();

  shiftEnterEl.trigger('keydown', { type: 'keydown', key: 'Enter', shiftKey: false });
  assert.strictEqual(executedSource, null, 'Shift+Enter should require Shift');

  shiftEnterEl.trigger('keydown', { type: 'keydown', key: 'Escape', shiftKey: true });
  assert.strictEqual(executedSource, null, 'Shift+Enter should require Enter');

  shiftEnterEl.trigger('keydown', { type: 'keydown', key: 'Enter', shiftKey: true });
  assert.strictEqual(executedSource, 'handleShiftEnter', 'Shift+Enter should run the handler');

  // 7. Test compilation of modifier attributes in ComponentParser
  const sp = new StyleProcessor();
  const cp = new ComponentParser(sp);
  const content = `
    <div>
      <button @click.prevent.once="handleClick">Submit</button>
      <input @keyup.enter="handleEnter" />
    </div>
  `;
  const template = cp.extractTemplate(content, {}, 'TestComp');
  assert.ok(template.includes('data-ax-event="{&quot;click.prevent.once&quot;:&quot;handleClick&quot;}"'), 'Template should compile click.prevent.once to data-ax-event');
  assert.ok(template.includes('@keyup.enter="handleEnter"'), 'Template should compile keyup.enter');

  // 14. Test .passive modifier passes { passive: true } to addEventListener
  const passiveEl = createMockElement('DIV', { '@scroll.passive': 'handleScroll' });
  binder.bind(passiveEl, dispatcher);
  assert.ok(passiveEl.listeners.scroll, '.passive should register a scroll listener');
  assert.deepStrictEqual(
    passiveEl.listeners.scroll.options,
    { passive: true },
    '.passive should pass { passive: true } to addEventListener'
  );
  resetDispatcher();
  passiveEl.trigger('scroll', { type: 'scroll' });
  assert.strictEqual(executedSource, 'handleScroll', '.passive handler should still execute');

  // 15. Test .capture modifier passes { capture: true } to addEventListener
  const captureEl = createMockElement('DIV', { '@click.capture': 'handleCapture' });
  binder.bind(captureEl, dispatcher);
  assert.ok(captureEl.listeners.click, '.capture should register a click listener');
  assert.deepStrictEqual(
    captureEl.listeners.click.options,
    { capture: true },
    '.capture should pass { capture: true } to addEventListener'
  );
  resetDispatcher();
  captureEl.trigger('click', { type: 'click' });
  assert.strictEqual(executedSource, 'handleCapture', '.capture handler should still execute');

  // 16. Test chaining .passive.once
  const passiveOnceEl = createMockElement('DIV', { '@scroll.passive.once': 'handleScrollOnce' });
  binder.bind(passiveOnceEl, dispatcher);
  assert.deepStrictEqual(
    passiveOnceEl.listeners.scroll.options,
    { passive: true },
    '@scroll.passive.once should pass { passive: true }'
  );
  resetDispatcher();
  passiveOnceEl.trigger('scroll', { type: 'scroll' });
  assert.strictEqual(executionCount, 1, 'First passive.once trigger should run');
  passiveOnceEl.trigger('scroll', { type: 'scroll' });
  assert.strictEqual(executionCount, 1, 'Second passive.once trigger should NOT run');

  // 17. Test .passive + .capture together
  const bothEl = createMockElement('DIV', { '@touchstart.passive.capture': 'handleTouch' });
  binder.bind(bothEl, dispatcher);
  assert.deepStrictEqual(
    bothEl.listeners.touchstart.options,
    { passive: true, capture: true },
    '.passive.capture should OR both options'
  );

  // 18. Test .passive.prevent skips preventDefault
  const passivePreventEl = createMockElement('DIV', { '@wheel.passive.prevent': 'handleWheel' });
  binder.bind(passivePreventEl, dispatcher);
  resetDispatcher();
  let passivePreventCalled = false;
  passivePreventEl.trigger('wheel', {
    type: 'wheel',
    preventDefault() {
      passivePreventCalled = true;
    },
  });
  assert.strictEqual(executedSource, 'handleWheel');
  assert.strictEqual(passivePreventCalled, false, '.passive.prevent should skip preventDefault()');

  // 19. Test removeEventListener receives matching capture option
  const captureUnbindEl = createMockElement('DIV', { '@click.capture': 'handleCaptureUnbind' });
  binder.bind(captureUnbindEl, dispatcher);
  const captureCallback = captureUnbindEl.listeners.click.callback;
  binder.unbind(captureUnbindEl);
  assert.strictEqual(captureUnbindEl.listeners.click, undefined, 'unbind should remove capture listener');
  const clickRemove = (captureUnbindEl._removes || []).find((r) => r.event === 'click' && r.callback === captureCallback);
  assert.ok(clickRemove, 'unbind should call removeEventListener for click');
  assert.deepStrictEqual(
    clickRemove.options,
    { capture: true },
    'removeEventListener must receive matching { capture: true }'
  );

  // 20. Test data-ax-event JSON keys with .passive / .capture
  const dataAxEl = createMockElement('DIV', {
    'data-ax-event': JSON.stringify({
      'scroll.passive': 'onScroll',
      'click.capture': 'onClick',
    }),
  });
  binder.bind(dataAxEl, dispatcher);
  assert.deepStrictEqual(dataAxEl.listeners.scroll.options, { passive: true });
  assert.deepStrictEqual(dataAxEl.listeners.click.options, { capture: true });

  // 21. The compiled renderer's listener applies modifiers in the same order:
  // filters first, then .prevent / .stop, then the handler.
  const compiledListener = (modifiers) => {
    let listener = null;
    const calls = [];
    attachEvent(
      {
        addEventListener(name, callback) {
          listener = callback;
        },
      },
      { n: 'keydown', m: modifiers },
      (event) => calls.push(event.key),
    );
    return { listener, calls };
  };
  const keyEvent = (key, extra = {}) => {
    const event = { key, target: null, currentTarget: null, prevented: false, stopped: false, ...extra };
    event.preventDefault = () => (event.prevented = true);
    event.stopPropagation = () => (event.stopped = true);
    return event;
  };

  // A component host records what its parent listens for, so that a component
  // can ask. Other elements do not, nor do listeners that sit elsewhere.
  const hostOf = (attribute) => ({ addEventListener() {}, hasAttribute: (name) => name === attribute });
  const componentHost = hostOf('data-avenx-comp');
  attachEvent(componentHost, { n: 'point-click' }, () => {});
  attachEvent(componentHost, { n: 'hover', m: ['once'] }, () => {});
  attachEvent(componentHost, { n: 'click', m: ['window'] }, () => {})?.();
  assert.deepStrictEqual([...componentHost.__axEvents], ['point-click', 'hover']);
  const plainElement = hostOf('class');
  attachEvent(plainElement, { n: 'click' }, () => {});
  assert.strictEqual(plainElement.__axEvents, undefined);

  const enterPrevent = compiledListener(['enter', 'prevent', 'stop']);
  const typed = keyEvent('a');
  enterPrevent.listener(typed);
  assert.strictEqual(typed.prevented, false, 'compiled .enter.prevent must not prevent other keys');
  assert.strictEqual(typed.stopped, false, 'compiled .enter.stop must not stop other keys');
  const entered = keyEvent('Enter');
  enterPrevent.listener(entered);
  assert.strictEqual(entered.prevented, true, 'compiled .enter.prevent prevents Enter');
  assert.strictEqual(entered.stopped, true, 'compiled .enter.stop stops Enter');
  assert.deepStrictEqual(enterPrevent.calls, ['Enter'], 'compiled .enter runs only on Enter');

  const ctrlEnter = compiledListener(['ctrl', 'enter', 'prevent']);
  const plainEnter = keyEvent('Enter');
  ctrlEnter.listener(plainEnter);
  assert.deepStrictEqual(ctrlEnter.calls, [], 'compiled .ctrl.enter must not run without Ctrl');
  assert.strictEqual(plainEnter.prevented, false, 'compiled .ctrl.enter.prevent must not prevent a plain Enter');
  ctrlEnter.listener(keyEvent('Enter', { ctrlKey: true }));
  assert.deepStrictEqual(ctrlEnter.calls, ['Enter'], 'compiled .ctrl.enter runs with Ctrl held');

  const cmdEnter = compiledListener(['cmd', 'enter']);
  cmdEnter.listener(keyEvent('Enter', { ctrlKey: true }));
  cmdEnter.listener(keyEvent('Enter', { metaKey: true }));
  assert.deepStrictEqual(cmdEnter.calls, ['Enter'], 'compiled .cmd checks metaKey');


  // 22. Key modifier parity between compiled (attachEvent) and string (EventBinder) renderers
  const runBothRenderers = (modifiers, events) => {
    const attr = `@keydown.${modifiers.join('.')}`;
    const strEl = createMockElement('INPUT', { [attr]: 'handleKey' });
    const strCalls = [];
    binder.bind(strEl, {
      execute(_source, event) {
        strCalls.push(event.key);
      },
    });
    for (const ev of events) {
      strEl.trigger('keydown', keyEvent(ev.key, ev));
    }

    const comp = compiledListener(modifiers);
    for (const ev of events) {
      comp.listener(keyEvent(ev.key, ev));
    }
    return { strCalls, compCalls: comp.calls };
  };

  const arrowAndBackspaceCases = [
    [['up'], 'ArrowUp'],
    [['down'], 'ArrowDown'],
    [['left'], 'ArrowLeft'],
    [['right'], 'ArrowRight'],
    [['backspace'], 'Backspace'],
  ];
  for (const [mods, expectedKey] of arrowAndBackspaceCases) {
    const { strCalls, compCalls } = runBothRenderers(mods, [
      { key: 'a' },
      { key: 'Enter' },
      { key: expectedKey },
    ]);
    assert.deepStrictEqual(strCalls, [expectedKey], `string renderer .${mods[0]} filters to ${expectedKey}`);
    assert.deepStrictEqual(compCalls, [expectedKey], `compiled renderer .${mods[0]} filters to ${expectedKey}`);
  }

  const enterOrSpace = runBothRenderers(['enter', 'space'], [
    { key: 'Enter' },
    { key: ' ' },
    { key: 'x' },
  ]);
  assert.deepStrictEqual(enterOrSpace.strCalls, ['Enter', ' '], 'string .enter.space matches either Enter or Space');
  assert.deepStrictEqual(enterOrSpace.compCalls, ['Enter', ' '], 'compiled .enter.space matches either Enter or Space');

  const cmdEnterBoth = runBothRenderers(['cmd', 'enter'], [
    { key: 'Enter', metaKey: false },
    { key: 'a', metaKey: true },
    { key: 'Enter', metaKey: true },
  ]);
  assert.deepStrictEqual(cmdEnterBoth.strCalls, ['Enter'], 'string .cmd.enter requires both metaKey and Enter');
  assert.deepStrictEqual(cmdEnterBoth.compCalls, ['Enter'], 'compiled .cmd.enter requires both metaKey and Enter');
  // 22. .once with filter modifiers in the string renderer (EventBinder)
  const shortcuts = [
    { key: 'Enter' },
    { key: 'Enter', shiftKey: true },
    { key: 'Enter', ctrlKey: true },
    { key: 'Enter', ctrlKey: true, shiftKey: true },
    { key: 'Enter', metaKey: true },
    { key: 'Enter', altKey: true },
    { key: 'a' },
  ];
  for (const [mods, expected] of [
    [['exact'], ['Enter', 'a']],
    [['enter', 'exact'], ['Enter']],
    [['ctrl', 'exact'], ['Enter']],
    [['cmd', 'exact'], ['Enter']],
    [['meta', 'exact'], ['Enter']],
    [['ctrl', 'enter'], ['Enter', 'Enter']],
  ]) {
    const { strCalls, compCalls } = runBothRenderers(mods, shortcuts);
    assert.deepStrictEqual(strCalls, expected, 'string ' + mods.join('.'));
    assert.deepStrictEqual(compCalls, expected, 'compiled ' + mods.join('.'));
  }

  const strKeyOnceEl = createMockElement('INPUT', { '@keydown.enter.once.prevent': 'onEnterOnce' });
  binder.bind(strKeyOnceEl, dispatcher);
  resetDispatcher();
  const strWrongKey = keyEvent('a');
  strKeyOnceEl.trigger('keydown', strWrongKey);
  assert.strictEqual(executionCount, 0, 'string .enter.once must not run on non-Enter');
  assert.strictEqual(strWrongKey.prevented, false, 'string .enter.once.prevent must not prevent non-Enter');
  const strFirstEnter = keyEvent('Enter');
  strKeyOnceEl.trigger('keydown', strFirstEnter);
  assert.strictEqual(executionCount, 1, 'string .enter.once runs on first Enter after rejected key');
  assert.strictEqual(strFirstEnter.prevented, true, 'string .enter.once.prevent prevents matching Enter');
  const strSecondEnter = keyEvent('Enter');
  strKeyOnceEl.trigger('keydown', strSecondEnter);
  assert.strictEqual(executionCount, 1, 'string .enter.once does not run on second Enter');
  assert.strictEqual(strSecondEnter.prevented, false, 'string .enter.once.prevent does not prevent after .once is spent');

  const strCtrlOnceEl = createMockElement('BUTTON', { '@click.ctrl.once': 'onCtrlOnce' });
  binder.bind(strCtrlOnceEl, dispatcher);
  resetDispatcher();
  strCtrlOnceEl.trigger('click', { type: 'click', ctrlKey: false });
  assert.strictEqual(executionCount, 0, 'string .ctrl.once must not run without Ctrl');
  strCtrlOnceEl.trigger('click', { type: 'click', ctrlKey: true });
  assert.strictEqual(executionCount, 1, 'string .ctrl.once runs on first Ctrl+click after plain click');
  strCtrlOnceEl.trigger('click', { type: 'click', ctrlKey: true });
  assert.strictEqual(executionCount, 1, 'string .ctrl.once does not run twice');

  const strSelfInner = createMockElement('BUTTON');
  const strSelfOnceEl = createMockElement('DIV', { '@click.self.once': 'onSelfOnce' }, [strSelfInner]);
  binder.bind(strSelfOnceEl, dispatcher);
  resetDispatcher();
  strSelfInner.trigger('click', { type: 'click', target: strSelfInner });
  assert.strictEqual(executionCount, 0, 'string .self.once ignores child clicks');
  strSelfOnceEl.trigger('click', { type: 'click', target: strSelfOnceEl });
  assert.strictEqual(executionCount, 1, 'string .self.once runs on direct click after child click');
  strSelfOnceEl.trigger('click', { type: 'click', target: strSelfOnceEl });
  assert.strictEqual(executionCount, 1, 'string .self.once does not run twice');

  const strCaptureOnceEl = createMockElement('DIV', { '@click.capture.once': 'onCaptureOnce' });
  binder.bind(strCaptureOnceEl, dispatcher);
  assert.deepStrictEqual(strCaptureOnceEl.listeners.click.options, { capture: true });
  resetDispatcher();
  strCaptureOnceEl.trigger('click', { type: 'click' });
  strCaptureOnceEl.trigger('click', { type: 'click' });
  assert.strictEqual(executionCount, 1, 'string .capture.once runs exactly once');

  // Synchronous re-dispatch inside string renderer .once handler
  const strRedispatchEl = createMockElement('BUTTON', { '@click.once': 'onRedispatch' });
  let strRedispatchRuns = 0;
  const redispatchDispatcher = {
    execute() {
      strRedispatchRuns++;
      if (strRedispatchRuns === 1) {
        strRedispatchEl.trigger('click', { type: 'click' });
      }
    },
  };
  binder.bind(strRedispatchEl, redispatchDispatcher);
  strRedispatchEl.trigger('click', { type: 'click' });
  assert.strictEqual(strRedispatchRuns, 1, 'string .once handler re-dispatching synchronously runs only once');

  // 23. .once with filter modifiers in the compiled renderer (attachEvent)
  const createCompiledTarget = (eventName, modifiers, handler) => {
    let activeListener = null;
    let addOptions = null;
    let removeCount = 0;
    const calls = [];
    const target = {
      addEventListener(name, callback, options) {
        assert.strictEqual(name, eventName);
        activeListener = callback;
        addOptions = options;
      },
      removeEventListener(name, callback) {
        if (name === eventName && callback === activeListener) {
          activeListener = null;
          removeCount++;
        }
      },
      dispatch(event) {
        if (activeListener) {
          activeListener(event);
        }
      },
    };
    attachEvent(target, { n: eventName, m: modifiers }, (event) => {
      calls.push(event);
      if (handler) handler(event, target);
    });
    return {
      target,
      calls,
      get addOptions() {
        return addOptions;
      },
      get removeCount() {
        return removeCount;
      },
      get isAttached() {
        return activeListener !== null;
      },
    };
  };

  const compiledKeyOnce = createCompiledTarget('keydown', ['enter', 'once', 'prevent', 'stop']);
  assert.strictEqual(compiledKeyOnce.addOptions.once, undefined, 'compiled attachEvent must not pass browser once option');
  const compWrongKey = keyEvent('a');
  compiledKeyOnce.target.dispatch(compWrongKey);
  assert.strictEqual(compiledKeyOnce.calls.length, 0, 'compiled .enter.once ignores non-Enter');
  assert.strictEqual(compiledKeyOnce.isAttached, true, 'compiled .enter.once stays attached after rejected key');
  assert.strictEqual(compWrongKey.prevented, false, 'compiled .enter.once.prevent does not prevent non-Enter');
  assert.strictEqual(compWrongKey.stopped, false, 'compiled .enter.once.stop does not stop non-Enter');
  const compFirstEnter = keyEvent('Enter');
  compiledKeyOnce.target.dispatch(compFirstEnter);
  assert.strictEqual(compiledKeyOnce.calls.length, 1, 'compiled .enter.once runs on first Enter');
  assert.strictEqual(compiledKeyOnce.isAttached, false, 'compiled .enter.once removes listener after matching Enter');
  assert.strictEqual(compiledKeyOnce.removeCount, 1);
  assert.strictEqual(compFirstEnter.prevented, true);
  assert.strictEqual(compFirstEnter.stopped, true);
  const compSecondEnter = keyEvent('Enter');
  compiledKeyOnce.target.dispatch(compSecondEnter);
  assert.strictEqual(compiledKeyOnce.calls.length, 1, 'compiled .enter.once does not run on second Enter');
  assert.strictEqual(compSecondEnter.prevented, false);

  const compiledSelfOnce = createCompiledTarget('click', ['self', 'once']);
  const selfOuter = {};
  const selfChild = {};
  compiledSelfOnce.target.dispatch({ target: selfChild, currentTarget: selfOuter });
  assert.strictEqual(compiledSelfOnce.calls.length, 0, 'compiled .self.once ignores child target');
  assert.strictEqual(compiledSelfOnce.isAttached, true);
  compiledSelfOnce.target.dispatch({ target: selfOuter, currentTarget: selfOuter });
  assert.strictEqual(compiledSelfOnce.calls.length, 1, 'compiled .self.once runs on self target');
  assert.strictEqual(compiledSelfOnce.isAttached, false);
  compiledSelfOnce.target.dispatch({ target: selfOuter, currentTarget: selfOuter });
  assert.strictEqual(compiledSelfOnce.calls.length, 1, 'compiled .self.once does not run twice');

  const compiledCtrlOnce = createCompiledTarget('click', ['ctrl', 'once']);
  compiledCtrlOnce.target.dispatch({ ctrlKey: false, target: selfOuter, currentTarget: selfOuter });
  assert.strictEqual(compiledCtrlOnce.calls.length, 0, 'compiled .ctrl.once ignores plain click');
  compiledCtrlOnce.target.dispatch({ ctrlKey: true, target: selfOuter, currentTarget: selfOuter });
  assert.strictEqual(compiledCtrlOnce.calls.length, 1, 'compiled .ctrl.once runs on Ctrl+click');
  compiledCtrlOnce.target.dispatch({ ctrlKey: true, target: selfOuter, currentTarget: selfOuter });
  assert.strictEqual(compiledCtrlOnce.calls.length, 1, 'compiled .ctrl.once does not run twice');

  const compiledPlainOnce = createCompiledTarget('click', ['once', 'passive']);
  assert.deepStrictEqual(compiledPlainOnce.addOptions, { passive: true });
  compiledPlainOnce.target.dispatch({ type: 'click' });
  compiledPlainOnce.target.dispatch({ type: 'click' });
  assert.strictEqual(compiledPlainOnce.calls.length, 1, 'compiled .once.passive runs exactly once');

  // Synchronous re-dispatch inside compiled .once handler
  const compiledRedispatch = createCompiledTarget('click', ['once'], (_event, target) => {
    target.dispatch({ type: 'click' });
  });
  compiledRedispatch.target.dispatch({ type: 'click' });
  assert.strictEqual(compiledRedispatch.calls.length, 1, 'compiled .once handler re-dispatching synchronously runs only once');

  // 24. .outside modifier in compiled attachEvent and string EventBinder + AVX_C37 build error
  const createMockDoc = () => {
    const regs = [];
    return {
      regs,
      addEventListener(type, fn, options) {
        regs.push({ type, fn, options });
      },
      removeEventListener(type, fn, options) {
        const idx = regs.findIndex(
          (r) => r.type === type && r.fn === fn && Boolean(r.options?.capture) === Boolean(options?.capture),
        );
        if (idx >= 0) regs.splice(idx, 1);
      },
      dispatch(type, event) {
        for (const r of [...regs]) {
          if (r.type === type) r.fn(event);
        }
      },
    };
  };

  {
    const mockDoc = createMockDoc();
    const portalAnchor = { nodeType: 3 };
    const innerBtn = createMockElement('BUTTON', {});
    const panelEl = createMockElement('DIV', {}, [innerBtn, portalAnchor]);
    panelEl.ownerDocument = mockDoc;
    panelEl.isConnected = true;
    const portalChild = createMockElement('BUTTON', {});
    const portalWrap = createMockElement('DIV', {}, [portalChild]);
    const externalEl = createMockElement('BUTTON', {});
    linkPortalNodes([portalWrap], portalAnchor);

    const hits = [];
    const openingClick = { type: 'click', target: externalEl };
    let disposeOutside;
    const origSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = () => {
      throw new Error('withActiveEvent must not schedule timers per event dispatch');
    };
    try {
      withActiveEvent(openingClick, () => {
        disposeOutside = attachEvent(panelEl, { n: 'click', m: ['outside', 'capture'] }, (ev) => hits.push(ev));
      });
    } finally {
      globalThis.setTimeout = origSetTimeout;
    }
    assert.strictEqual(mockDoc.regs.length, 1, 'compiled .outside registers on ownerDocument');
    assert.deepStrictEqual(mockDoc.regs[0].options, { capture: true });

    mockDoc.dispatch('click', openingClick);
    assert.strictEqual(hits.length, 0, 'compiled .outside ignores the opening event');
    mockDoc.dispatch('click', { type: 'click', target: panelEl });
    mockDoc.dispatch('click', { type: 'click', target: innerBtn });
    mockDoc.dispatch('click', { type: 'click', target: portalChild });
    assert.strictEqual(hits.length, 0, 'compiled .outside ignores self, descendants, and portalled descendants');
    mockDoc.dispatch('click', { type: 'click', target: externalEl });
    assert.strictEqual(hits.length, 1, 'compiled .outside fires for external target');
    disposeOutside();
    assert.strictEqual(mockDoc.regs.length, 0, 'compiled .outside dispose removes document listener');
    mockDoc.dispatch('click', { type: 'click', target: externalEl });
    assert.strictEqual(hits.length, 1, 'compiled .outside does not fire after dispose');

    // Synchronous cleanup: active event does not leak after withActiveEvent returns or throws
    const staleEvent = { type: 'click', target: externalEl };
    assert.throws(() => {
      withActiveEvent(staleEvent, () => {
        throw new Error('handler boom');
      });
    }, /handler boom/);
    const postReturnHits = [];
    const disposePostReturn = attachEvent(panelEl, { n: 'click', m: ['outside'] }, (ev) => postReturnHits.push(ev));
    mockDoc.dispatch('click', staleEvent);
    assert.strictEqual(postReturnHits.length, 1, 'active event is cleared synchronously when withActiveEvent exits');
    disposePostReturn();

    // .outside.once and non-click events (mousedown, focusin)
    const onceHits = [];
    attachEvent(panelEl, { n: 'mousedown', m: ['outside', 'once'] }, (ev) => onceHits.push(ev));
    mockDoc.dispatch('mousedown', { type: 'mousedown', target: innerBtn });
    assert.strictEqual(onceHits.length, 0, '.outside.once does not consume on inside target');
    mockDoc.dispatch('mousedown', { type: 'mousedown', target: externalEl });
    mockDoc.dispatch('mousedown', { type: 'mousedown', target: externalEl });
    assert.strictEqual(onceHits.length, 1, 'compiled .mousedown.outside.once fires once then removes listener');
    assert.strictEqual(mockDoc.regs.length, 0);

    const focusHits = [];
    const disposeFocus = attachEvent(panelEl, { n: 'focusin', m: ['outside'] }, (ev) => focusHits.push(ev));
    mockDoc.dispatch('focusin', { type: 'focusin', target: externalEl });
    assert.strictEqual(focusHits.length, 1, 'compiled .focusin.outside fires for external focusin');
    disposeFocus();

    // Inert <template>.content ownerDocument (defaultView === null) must fall back to live document
    const liveDoc = createMockDoc();
    const inertDoc = {
      defaultView: null,
      addEventListener() {
        throw new Error('must not bind .outside listener onto an inert template document');
      },
    };
    const prevDocument = globalThis.document;
    globalThis.document = liveDoc;
    try {
      const clonedEl = createMockElement('DIV', {});
      clonedEl.ownerDocument = inertDoc;
      clonedEl.isConnected = true;
      const clonedHits = [];
      const disposeCloned = attachEvent(clonedEl, { n: 'click', m: ['outside'] }, (ev) => clonedHits.push(ev));
      liveDoc.dispatch('click', { type: 'click', target: externalEl });
      assert.strictEqual(clonedHits.length, 1, 'compiled .outside binds to live document when ownerDocument is inert');
      disposeCloned();
      assert.strictEqual(liveDoc.regs.length, 0);
    } finally {
      if (prevDocument === undefined) delete globalThis.document;
      else globalThis.document = prevDocument;
    }

    // String renderer EventBinder .outside + portal + .once + unbind
    const strDoc = createMockDoc();
    const strAnchor = { nodeType: 3 };
    const strInside = createMockElement('SPAN', {});
    const strPanel = createMockElement(
      'DIV',
      { '@click.outside': 'onOutside', '@focusin.outside.once': 'onFocusOutOnce' },
      [strInside, strAnchor],
    );
    strPanel.ownerDocument = strDoc;
    strPanel.isConnected = true;
    const strRoot = createMockElement('SECTION', {}, [strPanel]);
    const strPortalChild = createMockElement('BUTTON', {});
    const strPortalRoot = createMockElement('DIV', {}, [strPortalChild]);
    linkPortalNodes([strPortalRoot], strAnchor);

    const strCalls = [];
    const strDispatcher = {
      execute(source) {
        strCalls.push(source);
      },
    };
    binder.bind(strRoot, strDispatcher);
    assert.strictEqual(strDoc.regs.length, 2, 'string .outside registers document capture listeners');
    strDoc.dispatch('click', { type: 'click', target: strInside });
    strDoc.dispatch('click', { type: 'click', target: strPortalChild });
    assert.deepStrictEqual(strCalls, []);
    strDoc.dispatch('click', { type: 'click', target: externalEl });
    strDoc.dispatch('focusin', { type: 'focusin', target: externalEl });
    strDoc.dispatch('focusin', { type: 'focusin', target: externalEl });
    assert.deepStrictEqual(strCalls, ['onOutside', 'onFocusOutOnce']);
    binder.unbind(strRoot);
    assert.strictEqual(strDoc.regs.length, 0, 'string unbind removes all .outside listeners');
    unlinkPortalNodes([portalWrap, strPortalRoot]);

    // Compiler refuses .outside + .self with AVX_C37
    const tmpDir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-outside-mod-')));
    try {
      const parseSource = (name, source) => {
        const filePath = path.join(tmpDir, `${name}.component.js`);
        fs.writeFileSync(filePath, source);
        return new ComponentParser(new StyleProcessor()).parse(filePath);
      };
      assert.throws(
        () => parseSource('bad-outside-self', '<state open="true" /><div @click.outside.self="open = false">x</div>'),
        (err) => err && err.code === AvenxErrorCodes.COMPILER_CONFLICTING_EVENT_MODIFIERS,
        'combining .outside and .self must fail at build time with AVX_C37',
      );
      assert.throws(
        () => parseSource('bad-self-outside', '<state open="true" /><div @focusin.self.outside="open = false">x</div>'),
        (err) => err && err.code === AvenxErrorCodes.COMPILER_CONFLICTING_EVENT_MODIFIERS,
        'combining .self and .outside in any order must fail with AVX_C37',
      );
      const validParsed = parseSource(
        'good-outside',
        '<state open="true" /><div @click.outside.once.capture="open = false">x</div>',
      );
      assert.ok(validParsed, 'combining .outside with .once and .capture parses cleanly');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  // 25. .window, .document, and .middle modifiers across compiled attachEvent, string EventBinder, and compiler diagnostics
  {
    const makeTarget = () => {
      const regs = [];
      return {
        regs,
        addEventListener(type, fn, opts) {
          regs.push({ type, fn, opts });
        },
        removeEventListener(type, fn, opts) {
          const idx = regs.findIndex(
            (r) =>
              r.type === type &&
              r.fn === fn &&
              Boolean(r.opts?.capture) === Boolean(opts?.capture) &&
              Boolean(r.opts?.passive) === Boolean(opts?.passive),
          );
          if (idx >= 0) regs.splice(idx, 1);
        },
        dispatch(type, event) {
          for (const r of [...regs]) if (r.type === type) r.fn(event);
        },
      };
    };

    const win = makeTarget();
    const doc = makeTarget();
    doc.defaultView = win;

    const elA = createMockElement('DIV', {});
    elA.ownerDocument = doc;
    const elB = createMockElement('DIV', {});
    elB.ownerDocument = doc;

    const calls = [];
    const disposeResizeA = attachEvent(elA, { n: 'resize', m: ['window'] }, () => calls.push('winA'));
    const disposeResizeB = attachEvent(elB, { n: 'resize', m: ['window'] }, () => calls.push('winB'));
    const disposeScroll = attachEvent(elA, { n: 'scroll', m: ['window', 'passive', 'capture'] }, () => calls.push('scroll'));
    const disposeKey = attachEvent(elA, { n: 'keydown', m: ['document', 'escape', 'prevent', 'stop', 'once'] }, () =>
      calls.push('esc'),
    );

    assert.strictEqual(win.regs.length, 3, 'two @resize.window plus @scroll.window attach to window');
    assert.deepStrictEqual(win.regs[2].opts, { capture: true, passive: true });
    assert.strictEqual(doc.regs.length, 1, '@keydown.document attaches to document');

    win.dispatch('resize', { type: 'resize' });
    assert.deepStrictEqual(calls, ['winA', 'winB'], 'both .window declarations fire independently');

    let prevented = false;
    let stopped = false;
    doc.dispatch('keydown', {
      type: 'keydown',
      key: 'Enter',
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
    });
    assert.strictEqual(prevented, false, 'key filter rejects non-matching key before preventDefault');
    assert.strictEqual(stopped, false);

    doc.dispatch('keydown', {
      type: 'keydown',
      key: 'Escape',
      preventDefault() { prevented = true; },
      stopPropagation() { stopped = true; },
    });
    assert.strictEqual(prevented, true);
    assert.strictEqual(stopped, true);
    assert.strictEqual(doc.regs.length, 0, '.once removes .document listener after matching');
    doc.dispatch('keydown', { type: 'keydown', key: 'Escape' });
    assert.deepStrictEqual(calls, ['winA', 'winB', 'esc']);

    win.dispatch('scroll', { type: 'scroll' });
    assert.deepStrictEqual(calls, ['winA', 'winB', 'esc', 'scroll']);

    disposeResizeA();
    assert.strictEqual(win.regs.length, 2, 'disposing A removes only A');
    disposeResizeB();
    disposeScroll();
    disposeKey();
    assert.strictEqual(win.regs.length, 0, 'all compiled .window listeners removed');
    assert.strictEqual(doc.regs.length, 0, 'all compiled .document listeners removed');

    // Compiled .middle filter
    let middleHits = 0;
    const midEl = createMockElement('A', {});
    midEl.addEventListener = (type, fn) => { midEl.__mid = fn; };
    attachEvent(midEl, { n: 'mousedown', m: ['middle'] }, () => { middleHits++; });
    midEl.__mid({ type: 'mousedown', button: 0 });
    midEl.__mid({ type: 'mousedown', button: 2 });
    assert.strictEqual(middleHits, 0);
    midEl.__mid({ type: 'mousedown', button: 1 });
    assert.strictEqual(middleHits, 1, '.middle fires only for button === 1');

    // String EventBinder .window, .document, and .middle
    const sWin = makeTarget();
    const sDoc = makeTarget();
    sDoc.defaultView = sWin;
    const sEl1 = createMockElement('DIV', { '@resize.window': 'win1', '@keydown.document.escape.once': 'esc1', '@mousedown.middle': 'mid1' });
    sEl1.ownerDocument = sDoc;
    const sEl2 = createMockElement('DIV', { '@resize.window.passive': 'win2' });
    sEl2.ownerDocument = sDoc;
    const sRoot1 = createMockElement('SECTION', {}, [sEl1]);
    const sRoot2 = createMockElement('SECTION', {}, [sEl2]);
    const sCalls = [];
    const sDispatcher = { execute(src) { sCalls.push(src); } };
    binder.bind(sRoot1, sDispatcher);
    binder.bind(sRoot2, sDispatcher);
    assert.strictEqual(sWin.regs.length, 2);
    assert.strictEqual(sDoc.regs.length, 1);
    assert.deepStrictEqual(sWin.regs[1].opts, { passive: true });

    sWin.dispatch('resize', { type: 'resize' });
    assert.deepStrictEqual(sCalls, ['win1', 'win2']);
    sDoc.dispatch('keydown', { type: 'keydown', key: 'a' });
    sDoc.dispatch('keydown', { type: 'keydown', key: 'Escape' });
    sDoc.dispatch('keydown', { type: 'keydown', key: 'Escape' });
    assert.deepStrictEqual(sCalls, ['win1', 'win2', 'esc1']);
    assert.strictEqual(sDoc.regs.length, 0);

    sRoot1.__avenxDelegatedListeners.get('mousedown').handler({ type: 'mousedown', button: 0, target: sEl1 });
    sRoot1.__avenxDelegatedListeners.get('mousedown').handler({ type: 'mousedown', button: 1, target: sEl1 });
    assert.deepStrictEqual(sCalls, ['win1', 'win2', 'esc1', 'mid1']);

    binder.unbind(sRoot1);
    assert.strictEqual(sWin.regs.length, 1, 'unbinding root1 removes only root1 .window listener');
    binder.unbind(sRoot2);
    assert.strictEqual(sWin.regs.length, 0, 'unbinding root2 removes all .window listeners');

    // Compiled mount failure disposes already-attached .window/.document listeners
    const failWin = makeTarget();
    const failDoc = makeTarget();
    failDoc.defaultView = failWin;
    const failEl = createMockElement('DIV', {});
    failEl.ownerDocument = failDoc;
    const failProgram = {
      html: '<div></div>',
      ops: [
        { k: OpKind.EVENT, e: 0, n: 'resize', m: ['window'], x: 0 },
        { k: OpKind.EVENT, e: 0, n: 'keydown', m: ['document'], x: 1 },
        {
          get k() {
            throw new Error('boom during mount');
          },
        },
      ],
      slots: [],
    };
    const failInstance = new TemplateInstance(failProgram, {
      app: {
        directives: {
          get() {
            throw new Error('boom during mount');
          },
        },
      },
      runStatement() {},
      readExpression() {
        return null;
      },
      evaluate() {
        return null;
      },
    });
    failInstance.compiled = {
      failed: false,
      failureReason: null,
      instantiate() {
        return { fragment: {}, elements: [failEl], texts: [{}] };
      },
    };
    assert.throws(() => failInstance.create(), /boom during mount/);
    assert.strictEqual(failWin.regs.length, 0, 'mount failure removes already-attached .window listener');
    assert.strictEqual(failDoc.regs.length, 0, 'mount failure removes already-attached .document listener');

    // Compiler refuses .window + .document with AVX_C37, accepts valid combos, and reports AVX_W03 for undeclared methods
    const tmpDir2 = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-target-mod-')));
    try {
      const parseSource = (name, source) => {
        const filePath = path.join(tmpDir2, `${name}.component.js`);
        fs.writeFileSync(filePath, source);
        return new ComponentParser(new StyleProcessor()).parse(filePath);
      };
      assert.throws(
        () => parseSource('bad-win-doc', '<action name="x"></action><div @resize.window.document="x()">x</div>'),
        (err) => err && err.code === AvenxErrorCodes.COMPILER_CONFLICTING_EVENT_MODIFIERS,
        'combining .window and .document must fail with AVX_C37',
      );
      assert.throws(
        () => parseSource('bad-doc-win', '<action name="x"></action><div @keydown.document.window="x()">x</div>'),
        (err) => err && err.code === AvenxErrorCodes.COMPILER_CONFLICTING_EVENT_MODIFIERS,
        'combining .document and .window in any order must fail with AVX_C37',
      );
      const validTarget = parseSource(
        'good-target',
        '<state w="0" /><action name="measure">w = 1;</action><action name="close">w = 0;</action><action name="open">w = 2;</action><div @resize.window.passive="measure()" @keydown.document.escape="close()" @mousedown.middle="open()">x</div>',
      );
      assert.ok(validTarget, '.window.passive, .document.escape, and .mousedown.middle parse cleanly');

      const warnings = [];
      const origWarn = console.warn;
      console.warn = (...args) => warnings.push(args.join(' '));
      try {
        parseSource(
          'undeclared-target',
          '<div @keydown.document.escape="missingDoc()" @resize.window="missingWin()">x</div>',
        );
      } finally {
        console.warn = origWarn;
      }
      assert.ok(
        warnings.some((w) => w.includes('AVX_W03') && w.includes('missingDoc')),
        'undeclared .document handler must report AVX_W03',
      );
      assert.ok(
        warnings.some((w) => w.includes('AVX_W03') && w.includes('missingWin')),
        'undeclared .window handler must report AVX_W03',
      );
    } finally {
      fs.rmSync(tmpDir2, { recursive: true, force: true });
    }
  }

  console.log('  ✅ Event Modifiers tests passed!');
} catch (error) {
  console.error('❌ Event Modifiers tests failed!');
  console.error(error);
  process.exit(1);
}
