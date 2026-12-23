import assert from 'node:assert/strict';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import StyleProcessor from '../../lib/compiler/StyleProcessor.js';

function warningsFor(template, config = {}) {
  const warnings = [];
  const warn = console.warn;
  console.warn = (message) => warnings.push(String(message));
  try {
    const parser = new ComponentParser(new StyleProcessor());
    parser.config = config;
    parser.extractTemplate(template, {}, 'Example', 'example.component.js', {}, {}, {});
  } finally {
    console.warn = warn;
  }
  return warnings;
}

const valid = warningsFor('<input aria-label="Email" data-ax-validate="required|email" />');
assert.deepStrictEqual(valid, []);

const typo = warningsFor('<input aria-label="Email" data-ax-validate="requird|email" />');
assert.equal(typo.length, 1, 'only the misspelled rule should warn');
assert.match(typo[0], /Unknown validation rule "requird"/);
assert.match(typo[0], /Did you mean "required"/);

assert.match(typo[0], /AVX_W90/);
assert.match(typo[0], /\^{7}/);

const allowed = [
  'required', 'email', 'min:2', 'max:8', 'pattern:^(cat|dog)$',
  'regex:^a\\|b$', 'numeric', 'number', 'alpha', 'alphanumeric', 'url', 'same:other',
  'minLength:2', 'maxLength:8', 'integer', 'between:1,2', 'in:full time,part time',
  'different:other', 'accepted',
];
for (const rule of allowed) {
  assert.deepStrictEqual(warningsFor(`<input aria-label="Example" data-ax-validate="${rule}" />`), []);
}
assert.deepStrictEqual(
  warningsFor('<input aria-label="Example" data-ax-validate="required:Pick A\\|B|email" />'),
  [],
);
const afterRegex = warningsFor('<input aria-label="Example" data-ax-validate="pattern:^(cat|requird)$| requird " />');
assert.equal(afterRegex.length, 1);
assert.match(afterRegex[0], /Unknown validation rule "requird"/);
assert.deepStrictEqual(
  warningsFor('<input aria-label="Example" data-ax-validate="requird|email" />', { warnings: { AVX_W90: 'off' } }),
  [],
);
assert.throws(
  () => warningsFor('<input aria-label="Example" data-ax-validate="requird" />', { warnings: { AVX_W90: 'error' } }),
  /AVX_W90/,
);
assert.ok(
  warningsFor('<input aria-label="Example" data-ax-validate="{{ rules }}|requird" />')
    .every(warning => !warning.includes('AVX_W90')),
);
assert.deepStrictEqual(warningsFor('<p>Hello</p><!-- <input data-ax-validate="requird" /> -->'), []);
