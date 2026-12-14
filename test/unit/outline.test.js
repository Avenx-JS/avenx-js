/**
 * outline(source, options): declarations, template structure and style blocks with ranges.
 *
 * The property test reads every component, page and stylesheet fixture in the
 * repository and checks that each reported range slices out exactly the text
 * it names. The truncation test cuts every fixture at many positions and
 * checks that outline still answers, with every range inside the text.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { outline, outlineDeclarations, lineIndex, positionAt } from '../../lib/core/tooling/index.js';
import { declarationLines } from '../../lib/compiler/atlas/source.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

// --- A component with every kind of declaration --------------------------------

const component = `import { x } from './x.bridge.js';
<state count="0" label='hi' items="[1, 2]" />
<computed name="doubled" value=" count * 2 " />
<action name="inc" atomic onConflict="safe">
  count++;
  this.$emit('changed', count);
</action>
<resource name="user" pollInterval="500">fetchUser()</resource>
<contract pure />
<provide count inc />
<inject theme currentUser="user" />
<!-- <computed name="ghost" value="1" /> -->
<div class="a" @click="inc()" data-ax-show="count > 1">
  {{ doubled }} {{{ rawHtml }}} <Card :title="label" title="Hi {{ props.who }}" />
  <@if (count > 3)>big<@elseif (count > 1)>mid<@else>small</@if>
  <@for item in items>{{ item }}<@empty>none</@empty></@for>
  <img src="x.png">
  <slot name="footer"></slot>
</div>`;

{
  const result = outline(component, { filePath: '/p/src/components/x.component.js' });
  const slice = (r) => component.slice(r.start, r.end);
  const { declarations: d, template: t } = result;
  assert.equal(result.kind, 'component');
  assert.deepEqual(result.problems, []);

  assert.deepEqual(d.state.map((s) => [s.name, s.value, s.valueText, slice(s)]), [
    ['count', 0, '0', 'count="0"'],
    ['label', 'hi', 'hi', "label='hi'"],
    ['items', [1, 2], '[1, 2]', 'items="[1, 2]"'],
  ]);
  assert.equal(d.computed.length, 1, 'a commented-out declaration is not one');
  assert.equal(d.computed[0].expression, 'count * 2');
  assert.equal(component.slice(d.computed[0].expressionStart, d.computed[0].expressionEnd), 'count * 2');
  assert.equal(component.slice(d.computed[0].nameStart, d.computed[0].nameEnd), 'doubled');

  const [action] = d.actions;
  assert.deepEqual(action.modifiers, { atomic: true, onConflict: 'safe' });
  assert.ok(slice(action).startsWith('<action') && slice(action).endsWith('</action>'));
  assert.equal(component.slice(action.bodyStart, action.bodyEnd).trim(), "count++;\n  this.$emit('changed', count);");

  const [resource] = d.resources;
  assert.equal(resource.name, 'user');
  assert.equal(component.slice(resource.bodyStart, resource.bodyEnd), 'fetchUser()');
  assert.deepEqual(resource.attributes.map((a) => [a.name, a.value]), [['name', 'user'], ['pollInterval', '500']]);

  assert.equal(slice(d.contract), '<contract pure />');
  assert.deepEqual(d.contract.contracts.map((c) => c.name), ['pure']);
  assert.deepEqual(d.contract.props.map((p) => [p.name, component.slice(p.start, p.end)]), [['who', 'who']]);
  assert.deepEqual(d.contract.events.map((e) => [e.name, component.slice(e.start, e.end)]), [['changed', 'changed']]);
  assert.deepEqual(d.contract.slots.map((s) => s.name), ['footer']);
  assert.deepEqual(d.provide.map((p) => p.name), ['count', 'inc']);
  assert.deepEqual(d.inject.map((p) => [p.name, p.from]), [['theme', undefined], ['currentUser', 'user']]);

  assert.ok(component.slice(t.start, t.end).startsWith('<div') && component.slice(t.start, t.end).endsWith('</div>'));
  const [div] = t.nodes;
  assert.equal(t.nodes.length, 1, 'declarations, imports and comments are not template nodes');
  assert.equal(div.kind, 'element');
  assert.deepEqual(div.children.map((n) => [n.kind, n.name]), [
    ['component', 'Card'], ['block', '@if'], ['block', '@for'], ['element', 'img'], ['element', 'slot'],
  ]);
  const ifBlock = div.children[1];
  assert.deepEqual(ifBlock.children.map((n) => n.name), ['@elseif', '@else'], 'arms belong to the <@if>');
  assert.equal(slice(ifBlock), '<@if (count > 3)>big<@elseif (count > 1)>mid<@else>small</@if>');
  assert.equal(slice(ifBlock.children[0]), '<@elseif (count > 1)>mid');
  assert.equal(ifBlock.header.text, '(count > 3)');
  assert.equal(div.children[3].children.length, 0, 'void elements have no children');

  assert.deepEqual(t.expressions.map((e) => [e.kind, e.text]), [
    ['event', 'inc()'],
    ['directive', 'count > 1'],
    ['interpolation', 'doubled'],
    ['rawInterpolation', 'rawHtml'],
    ['binding', 'label'],
    ['interpolation', 'props.who'],
    ['blockHeader', '(count > 3)'],
    ['blockHeader', '(count > 1)'],
    ['blockHeader', 'item in items'],
    ['interpolation', 'item'],
  ]);
}

// --- Directives whose value is not an expression ----------------------------

{
  const src =
    '<div><button data-ax-link="#/about">About</button><span data-ax-ref="label">x</span>' +
    '<input data-ax-validate="required|email" data-ax-show="count > 1" /></div>';
  const result = outline(src, { filePath: 'x.component.js' });
  assert.deepEqual(result.template.expressions.map((e) => [e.kind, e.text]), [['directive', 'count > 1']]);
}

// --- Stylesheets ------------------------------------------------------------

{
  const css = '<@css>\n  card { color: red; &:hover { color: blue; } }\n  /* not { */ title { margin: 0 }\n</@css>\n<@global>:root { --x: 1 }</@global>\n';
  const result = outline(css, { filePath: 'x.component.css' });
  assert.equal(result.kind, 'componentCss');
  assert.deepEqual(result.styles.map((s) => [s.kind, s.name]), [['css', null], ['block', 'card'], ['block', 'title'], ['global', null]]);
  for (const style of result.styles) {
    assert.ok(css.slice(style.bodyStart - 1, style.bodyStart).match(/[>{]/), `${style.kind} body starts after its opener`);
    if (style.name) assert.equal(css.slice(style.nameStart, style.nameEnd), style.name);
  }
  assert.deepEqual(result.problems, []);
}

// --- Incomplete source ------------------------------------------------------

{
  const partial = '<state a="1" />\n<computed name="b" value="a" />\n<action name="go">\n  a++;\n<div>{{ a }}';
  const result = outline(partial, {});
  assert.deepEqual(result.declarations.state.map((s) => s.name), ['a'], 'everything before a missing </action> is kept');
  assert.deepEqual(result.declarations.computed.map((s) => s.name), ['b']);
  assert.deepEqual(result.declarations.actions.map((s) => s.name), ['go']);
  assert.equal(result.declarations.actions[0].bodyEnd, partial.length);
  assert.ok(result.problems.some((p) => /never closed/.test(p.message)));

  const unclosed = outline('<div><span>{{ x }}</div><p', {});
  assert.deepEqual(unclosed.template.nodes.map((n) => n.name), ['div', 'p']);
  assert.ok(unclosed.problems.some((p) => p.message.includes('<span> is never closed')));
  assert.ok(unclosed.problems.some((p) => p.message.includes('<p> is never closed')));

  assert.doesNotThrow(() => outline(undefined));
  assert.deepEqual(outline(42).problems.map((p) => p.message), ['The source is not a string']);
}

// --- declarationLines is built on the same ranges --------------------------

{
  const lines = declarationLines(component);
  assert.equal(lines.state.get('count'), 2);
  assert.equal(lines.computed.get('doubled'), 3);
  assert.equal(lines.action.get('inc'), 4);
  assert.equal(lines.computed.has('ghost'), false, 'commented-out declarations have no line');
  const starts = lineIndex(component);
  assert.deepEqual(positionAt(starts, component.indexOf('<computed')), { line: 3, column: 1 });
  assert.deepEqual(outlineDeclarations(component).declarations.state.length, 3);
}

// --- Property test over every fixture ---------------------------------------

/**
 * Lists the fixture files outline reads.
 * @param {string} dir - Directory to search.
 * @param {string[]} [out] - Accumulator.
 * @returns {string[]} The files.
 */
function fixtures(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== 'dist') fixtures(full, out);
    } else if (/\.(component|page)\.(js|css)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Checks that every range in an outline slices out what it names, and lies in the text.
 * @param {string} source - The text.
 * @param {object} result - Its outline.
 * @param {boolean} exact - Whether to check the sliced text, not only the bounds.
 * @param {string} label - For messages.
 */
function checkRanges(source, result, exact, label) {
  const inBounds = (start, end, what) => {
    assert.ok(Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= end && end <= source.length,
      `${label}: ${what} [${start}, ${end}) lies inside the text`);
  };
  const named = (entry, what) => {
    inBounds(entry.start, entry.end, what);
    if (entry.nameStart !== undefined) {
      inBounds(entry.nameStart, entry.nameEnd, `${what} name`);
      if (exact) assert.equal(source.slice(entry.nameStart, entry.nameEnd), entry.name, `${label}: ${what} name`);
    }
  };
  const d = result.declarations;
  d.state.forEach((s) => named(s, `state ${s.name}`));
  d.state.filter((s) => s.valueStart !== undefined).forEach((s) => exact && assert.equal(source.slice(s.valueStart, s.valueEnd), s.valueText));
  d.computed.forEach((c) => {
    named(c, `computed ${c.name}`);
    if (exact && c.expression !== null) assert.equal(source.slice(c.expressionStart, c.expressionEnd), c.expression);
  });
  d.actions.forEach((a) => {
    named(a, `action ${a.name}`);
    inBounds(a.bodyStart, a.bodyEnd, `action ${a.name} body`);
  });
  d.resources.forEach((r) => named(r, `resource ${r.name}`));
  if (d.contract) {
    for (const list of [d.contract.contracts, d.contract.props, d.contract.events, d.contract.slots]) {
      list.forEach((entry) => {
        inBounds(entry.start, entry.end, `contract ${entry.name}`);
        if (exact && list !== d.contract.slots) assert.ok(source.slice(entry.start, entry.end).startsWith(entry.name));
      });
    }
  }
  [...d.provide, ...d.inject].forEach((entry) => {
    inBounds(entry.start, entry.end, `provide/inject ${entry.name}`);
    if (exact) assert.ok(source.slice(entry.start, entry.end).startsWith(entry.name));
  });

  inBounds(result.template.start, result.template.end, 'template');
  const walk = (nodes) => {
    for (const node of nodes) {
      named(node, `<${node.name}>`);
      if (exact) assert.ok(source.startsWith(`<${node.name}`, node.start), `${label}: <${node.name}> starts at its tag`);
      for (const attr of node.attributes) {
        named(attr, `${node.name} ${attr.name}`);
        if (attr.valueStart !== undefined) {
          inBounds(attr.valueStart, attr.valueEnd, `${attr.name} value`);
          if (exact) assert.equal(source.slice(attr.valueStart, attr.valueEnd), attr.value);
        }
      }
      walk(node.children);
    }
  };
  walk(result.template.nodes);
  for (const expression of result.template.expressions) {
    inBounds(expression.start, expression.end, `${expression.kind} expression`);
    if (exact) assert.equal(source.slice(expression.start, expression.end), expression.text, `${label}: ${expression.kind}`);
  }
  for (const style of result.styles) {
    named(style, `style ${style.name}`);
    inBounds(style.bodyStart, style.bodyEnd, `style ${style.name} body`);
  }
  for (const problem of result.problems) inBounds(problem.start, problem.end, `problem "${problem.message}"`);
}

const files = [...fixtures(path.join(root, 'test')), ...fixtures(path.join(root, 'templates'))];
assert.ok(files.length > 50, `fixtures found (${files.length})`);
let ranges = 0;
for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');
  const label = path.relative(root, file);
  const result = outline(source, { filePath: file });
  checkRanges(source, result, true, label);
  ranges += result.template.expressions.length + result.declarations.state.length + result.styles.length;

  // Cut off anywhere: still an answer, every range inside what is left.
  const step = Math.max(1, Math.floor(source.length / 40));
  for (let cut = 0; cut <= source.length; cut += step) {
    const truncated = source.slice(0, cut);
    let partial;
    assert.doesNotThrow(() => {
      partial = outline(truncated, { filePath: file });
    }, `${label} cut at ${cut}`);
    checkRanges(truncated, partial, false, `${label} cut at ${cut}`);
  }
}

console.log(`✅ outline: ${files.length} fixtures, ${ranges} ranges checked, truncated at ~40 points each`);
