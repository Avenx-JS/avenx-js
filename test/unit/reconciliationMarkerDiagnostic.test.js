import assert from 'node:assert/strict';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';
import { getDiagnostic } from '../../lib/core/diagnostics/catalogue.js';

function compileWithCode(source, code, config = {}) {
  const warnings = [];
  const original = console.warn;
  console.warn = (message) => warnings.push(String(message));
  try {
    const parser = new ComponentParser(new StyleProcessor());
    parser.config = config;
    const output = parser.extractTemplate(source, {}, 'Example', 'example.component.js', {}, {}, {});
    return { output, warnings: warnings.filter((w) => w.includes(code)) };
  } finally {
    console.warn = original;
  }
}

// Misplaced data-ax-for on non-<template> elements (AVX_W81)
for (const tag of ['li', 'div']) {
  const { warnings } = compileWithCode(
    `<ul><${tag} data-ax-for="item in items">{{item}}</${tag}></ul>`,
    'AVX_W81',
  );
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes('data-ax-for'));
  assert.ok(warnings[0].includes(`<${tag}>`));
  assert.ok(warnings[0].includes('<@for'));
  assert.match(warnings[0], /1 \| <ul>/);
}
assert.equal(compileWithCode('<li DATA-AX-FOR="item in items">x</li>', 'AVX_W81').warnings.length, 1);
assert.deepEqual(
  compileWithCode('<li data-ax-for="item in items">x</li>', 'AVX_W81', { warnings: { AVX_W81: 'off' } }).warnings,
  [],
);
assert.throws(
  () => compileWithCode('<li data-ax-for="item in items">x</li>', 'AVX_W81', { warnings: { AVX_W81: 'error' } }),
  /AVX_W81/,
);
for (const validSource of [
  '<ul><@for item in items key="item.id"><li>{{item.id}}</li></@for></ul>',
  '<ul><template data-ax-for="items" data-ax-as="item"><li>{{item.name}}</li></template></ul>',
  '<!-- <li data-ax-for="item in items">comment</li> --><p>text</p>',
  '<p title="data-ax-for">text</p>',
]) {
  assert.deepEqual(compileWithCode(validSource, 'AVX_W81').warnings, []);
}
assert.equal(getDiagnostic('AVX_W81').name, 'CompilerMisplacedForAttribute');
