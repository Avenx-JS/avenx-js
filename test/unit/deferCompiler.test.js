import test from 'node:test';
import assert from 'node:assert';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import { validateTemplate } from '../../lib/compiler/parser/validate.js';

test('ComponentParser <@defer> tag compilation', async (t) => {
  const parser = new ComponentParser();

  await t.test('compiles default <@defer> (idle trigger) without sub-tags', () => {
    const template = '<@defer><div>Heavy Content</div></@defer>';
    const result = parser.processDefer(template);

    assert.strictEqual(result.includes('data-ax-defer="true"'), true);
    assert.strictEqual(result.includes('data-ax-defer-when="idle"'), true);
    assert.strictEqual(result.includes('<template data-ax-defer-content><div>Heavy Content</div></template>'), true);
  });

  await t.test('compiles <@defer when="visible"> with <@placeholder>', () => {
    const template = `
<@defer when="visible">
  <div class="heavy">Heavy Chart</div>
  <@placeholder>
    <div class="skeleton">Loading Chart...</div>
  </@placeholder>
</@defer>
`.trim();
    const result = parser.processDefer(template);

    assert.strictEqual(result.includes('data-ax-defer-when="visible"'), true);
    assert.strictEqual(result.includes('<template data-ax-defer-placeholder>'), true);
    assert.strictEqual(result.includes('Loading Chart...'), true);
    assert.strictEqual(result.includes('<template data-ax-defer-content>'), true);
    assert.strictEqual(result.includes('Heavy Chart'), true);
  });

  await t.test('compiles <@defer when="interaction"> with <@placeholder> and <@loading>', () => {
    const template = `
<@defer when="interaction">
  <div class="heavy">Interactive Widget</div>
  <@placeholder><span>Click to load</span></@placeholder>
  <@loading><span>Loading...</span></@loading>
</@defer>
`.trim();
    const result = parser.processDefer(template);

    assert.strictEqual(result.includes('data-ax-defer-when="interaction"'), true);
    assert.strictEqual(result.includes('<template data-ax-defer-placeholder><span>Click to load</span></template>'), true);
    assert.strictEqual(result.includes('<template data-ax-defer-loading><span>Loading...</span></template>'), true);
    assert.strictEqual(result.includes('<template data-ax-defer-content><div class="heavy">Interactive Widget</div></template>'), true);
  });

  await t.test('compiles <@defer when="timer(1000)">', () => {
    const template = '<@defer when="timer(1000)"><p>Delayed text</p></@defer>';
    const result = parser.processDefer(template);

    assert.strictEqual(result.includes('data-ax-defer-when="timer(1000)"'), true);
    assert.strictEqual(result.includes('<template data-ax-defer-content><p>Delayed text</p></template>'), true);
  });

  await t.test('compiles <@defer when="media(min-width: 1024px)">', () => {
    const template = '<@defer when="media(min-width: 1024px)"><p>Desktop panel</p></@defer>';
    const result = parser.processDefer(template);

    assert.strictEqual(result.includes('data-ax-defer-when="media(min-width: 1024px)"'), true);
    assert.strictEqual(result.includes('<template data-ax-defer-content><p>Desktop panel</p></template>'), true);
  });

  await t.test('compiles <@defer when="state.show"> with expressions', () => {
    const template = '<@defer when="state.show"><p>{{ message }}</p></@defer>';
    const result = parser.processDefer(template);

    assert.strictEqual(result.includes('data-ax-defer-when="state.show"'), true);
    assert.strictEqual(result.includes('{% message %}'), true); // Escaped template expression
  });

  await t.test('compiles <@defer> with name and @load attributes and leaves blocks without them unchanged', () => {
    const withLoad = parser.processDefer(
      '<@defer when="visible" name="chart" @load="onDeferLoaded(event.detail)"><p>Chart</p></@defer>',
    );
    assert.strictEqual(withLoad.includes('data-ax-defer-when="visible"'), true);
    assert.strictEqual(withLoad.includes('data-ax-defer-name="chart"'), true);
    assert.strictEqual(withLoad.includes('@load="onDeferLoaded(event.detail)"'), true);

    const withoutLoad = parser.processDefer('<@defer when="visible"><p>Plain</p></@defer>');
    assert.strictEqual(withoutLoad.includes('data-ax-defer-name'), false);
    assert.strictEqual(withoutLoad.includes('@load'), false);
  });

  await t.test('collects @load event and ignores data-ax-defer-name in validateTemplate', () => {
    const strictConfig = { warnings: { AVX_W03: 'error' } };
    const methods = { onDeferLoaded() {} };

    assert.doesNotThrow(() => {
      validateTemplate(
        '<@defer when="visible" name="chart" @load="onDeferLoaded(event.detail)"><p>Chart</p></@defer>',
        {},
        methods,
        {},
        null,
        'Demo.component.js',
        'Demo',
        [],
        { config: strictConfig },
      );
    });

    assert.doesNotThrow(() => {
      validateTemplate(
        '<div data-ax-defer="true" data-ax-defer-when="visible" data-ax-defer-name="chart" @load="onDeferLoaded(event.detail)"><template data-ax-defer-content><p>Chart</p></template></div>',
        {},
        methods,
        {},
        null,
        'Demo.component.js',
        'Demo',
        [],
        { config: strictConfig },
      );
    });

    assert.throws(() => {
      validateTemplate(
        '<@defer when="visible" name="chart" @load="missingHandler(event.detail)"><p>Chart</p></@defer>',
        {},
        methods,
        {},
        null,
        'Demo.component.js',
        'Demo',
        [],
        { config: strictConfig },
      );
    });
  });
});

test('validateTemplate <@defer> trigger diagnostics (AVX_W79)', async (t) => {
  const strictConfig = { warnings: { AVX_W79: 'error' } };
  const state = { isReady: false };

  await t.test('accepts documented keywords including hover, click, and <n>ms without warning', () => {
    for (const when of [
      'idle',
      'visible',
      'hover',
      'click',
      'interaction',
      'timer(1000)',
      '300ms',
      '1500 ms',
      'media(min-width: 1024px)',
      'media((min-width: 768px) and (max-width: 1200px))',
      'media(screen and (min-width: 1024px))',
      'media(print)',
    ]) {
      assert.doesNotThrow(() => {
        validateTemplate(
          `<@defer when="${when}"><p>Content</p></@defer>`,
          state,
          {},
          {},
          null,
          'Demo.component.js',
          'Demo',
          [],
          { config: strictConfig },
        );
      });
    }
  });

  await t.test('accepts valid expression triggers without warning', () => {
    for (const when of ['state.isReady', 'isReady']) {
      assert.doesNotThrow(() => {
        validateTemplate(
          `<@defer when="${when}"><p>Content</p></@defer>`,
          state,
          {},
          {},
          null,
          'Demo.component.js',
          'Demo',
          [],
          { config: strictConfig },
        );
      });
    }
  });

  await t.test('reports misspelled and unparseable triggers with accepted values', () => {
    for (const bad of ['visble', 'onclick', 'timer(2 s)', 'media()', 'media(   )', 'media(min-width:)', 'media((min-width: 1024px)']) {
      assert.throws(
        () => {
          validateTemplate(
            `<@defer when="${bad}"><p>Content</p></@defer>`,
            state,
            {},
            {},
            null,
            'Demo.component.js',
            'Demo',
            [],
            { config: strictConfig },
          );
        },
        (err) => {
          assert.match(err.message, /<@defer when=/);
          assert.match(err.message, /idle, visible, hover, click, interaction, timer\(ms\), <n>ms, media\(query\)/);
          return true;
        },
      );
    }
  });
});
