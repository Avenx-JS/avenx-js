import assert from 'assert';
import '../helpers/register-happy-dom.js';

import { AvenxComponent } from '../../lib/core/runtime/AvenxComponent.js';
import { AvenxPage } from '../../lib/core/runtime/AvenxPage.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import { groupSlotChildren } from '../../lib/core/runtime/component/slots.js';

/**
 * A `<template slot="name">` without `data-slot-props` fills the named slot on the runtime
 * path (#2237). It used to be projected as an inert `<template>`, so the outlet showed neither
 * the content nor its fallback.
 */
console.log('Testing <template slot="name"> on the runtime path...');

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

class Card extends AvenxComponent {
  constructor(bridges, props) {
    super(
      {},
      {},
      bridges,
      '<div class="card">' +
        '<header><slot name="header"><h2>Untitled</h2></slot></header>' +
        '<main><slot><p>No content available.</p></slot></main>' +
        '<footer><slot name="footer"><small>No footer</small></slot></footer>' +
        '</div>',
      {},
      props,
    );
  }
}

function mountPage(markup, state = {}) {
  const cp = new ComponentParser(new StyleProcessor());
  class Page extends AvenxPage {
    constructor(bridges, registry) {
      super(state, {}, bridges, cp.processComponentTags(`<div>${markup}</div>`), {}, registry);
    }
  }
  const page = new Page({}, new Map([['Card', Card]]));
  const target = document.createElement('div');
  document.body.appendChild(target);
  page.mount(target);
  return { page, target };
}

const text = (target, selector) => target.querySelector(selector).textContent.replace(/\s+/g, ' ').trim();

try {
  // The issue's five ways of filling the header, rendered side by side.
  {
    const { target } = mountPage(
      '<div id="a"><Card><template slot="header"><h2>A template</h2></template><p>body A</p></Card></div>' +
        '<div id="b"><Card><div slot="header"><h2>B div</h2></div><p>body B</p></Card></div>' +
        '<div id="c"><Card><template slot="header" data-slot-props="sp"><h2>C template with props</h2></template><p>body C</p></Card></div>' +
        '<div id="d"><Card><template data-slot-name="header"><h2>D</h2></template><p>body D</p></Card></div>' +
        '<div id="e"><Card><h2 slot="header">E bare element</h2><p>body E</p></Card></div>',
    );
    await tick();
    assert.strictEqual(text(target, '#a header'), 'A template', '<template slot> fills the header');
    assert.strictEqual(target.querySelectorAll('#a header template').length, 0, 'the wrapper is not projected');
    assert.strictEqual(text(target, '#a main'), 'body A');
    assert.strictEqual(text(target, '#b header'), 'B div');
    assert.strictEqual(text(target, '#c header'), 'C template with props', 'the scoped form is unchanged');
    assert.strictEqual(text(target, '#d header'), 'Untitled', 'data-slot-name is not a slot, so the fallback shows');
    assert.strictEqual(text(target, '#e header'), 'E bare element');
    for (const id of ['a', 'b', 'c', 'd', 'e']) {
      assert.strictEqual(text(target, `#${id} footer`), 'No footer', `${id}: an omitted slot keeps its fallback`);
    }
  }

  // Several nodes in one wrapper, a child that names another slot, and an empty wrapper.
  {
    const { target } = mountPage(
      '<div id="many"><Card><template slot="header"><h2>Title</h2> and <small>Draft</small></template></Card></div>' +
        '<div id="own"><Card><template slot="header"><h2>Head</h2><p slot="footer">Foot</p></template></Card></div>' +
        '<div id="empty"><Card><template slot="header"></template><p>body</p></Card></div>',
    );
    await tick();
    assert.strictEqual(text(target, '#many header'), 'Title and Draft', 'every child of the wrapper fills the slot');
    assert.strictEqual(text(target, '#many main'), 'No content available.', 'nothing leaks into the default slot');
    assert.strictEqual(text(target, '#own header'), 'Head');
    assert.strictEqual(text(target, '#own footer'), 'Foot', 'a child with its own slot goes to that slot');
    assert.strictEqual(text(target, '#empty header'), 'Untitled', 'an empty wrapper leaves the fallback');
    assert.strictEqual(text(target, '#empty main'), 'body');
  }

  // The unwrapped content follows the parent's state when it changes.
  {
    const { page, target } = mountPage(
      '<Card><template slot="header"><h2 class="title">{{ state.title }}</h2></template></Card>',
      { title: 'First' },
    );
    await tick();
    assert.strictEqual(text(target, '.title'), 'First');
    page.state.title = 'Second';
    await tick();
    assert.strictEqual(text(target, '.title'), 'Second', 'the slot updates with the parent');
    assert.strictEqual(target.querySelectorAll('header template').length, 0);
  }

  // groupSlotChildren directly: the wrapper's children are grouped, the scoped form is kept whole.
  {
    const host = document.createElement('div');
    host.innerHTML =
      '<template slot="header"><h2>H</h2><p slot="footer">F</p></template>' +
      '<template slot="row" data-slot-props="p"><i>{{ p.x }}</i></template>' +
      '<b>default</b>';
    const groups = groupSlotChildren(host.childNodes);
    assert.deepStrictEqual(
      groups.named.header.map((node) => node.outerHTML),
      ['<h2>H</h2>'],
    );
    assert.deepStrictEqual(
      groups.named.footer.map((node) => node.outerHTML),
      ['<p slot="footer">F</p>'],
    );
    assert.strictEqual(groups.named.row.length, 1);
    assert.strictEqual(groups.named.row[0].tagName.toLowerCase(), 'template', 'a scoped template stays whole');
    assert.deepStrictEqual(
      groups.default.map((node) => node.outerHTML),
      ['<b>default</b>'],
    );
  }

  console.log('✅ <template slot="name"> fills its slot on the runtime path.');
} finally {
  document.body.innerHTML = '';
}
