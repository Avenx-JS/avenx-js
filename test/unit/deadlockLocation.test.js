import test from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import ComponentParser from '../../lib/compiler/ComponentParser.js';
import { processDeadlock } from '../../lib/compiler/parser/directives/deadlock.js';

// #2163: `data-ax-deadlock-loc` carried the absolute source path into every
// build. It is a development aid, so production emits none, and development
// names the file relative to the project.
const BOUNDARY = '<@deadlock name="loc" maxDepth="3" action="fallback" isolated="true"><p>x</p></@deadlock>';
const ROOT = path.resolve('/home/builder/projects/acme-app');
const FILE = path.join(ROOT, 'src', 'pages', 'home.page.js');

test('<@deadlock> source location (#2163)', async (t) => {
  await t.test('a production build emits no location', () => {
    const out = processDeadlock(BOUNDARY, FILE, 'Home', { production: true, rootDir: ROOT });
    assert.ok(!out.includes('data-ax-deadlock-loc'), out);
    assert.ok(!out.includes(ROOT), out);
    for (const attribute of [
      'data-ax-deadlock-name="loc"',
      'data-ax-deadlock-depth="3"',
      'data-ax-deadlock-action="fallback"',
      'data-ax-deadlock-isolated="true"',
    ]) {
      assert.ok(out.includes(attribute), `${attribute} missing: ${out}`);
    }
  });

  await t.test('a development build names the file relative to the project', () => {
    const out = processDeadlock(BOUNDARY, FILE, 'Home', { rootDir: ROOT });
    assert.ok(out.includes('data-ax-deadlock-loc="src/pages/home.page.js:1:1"'), out);
    assert.ok(!out.includes(ROOT), out);
  });

  await t.test('a file outside the project keeps only its name', () => {
    const outside = path.resolve('/opt/shared/widgets/panel.component.js');
    const out = processDeadlock(BOUNDARY, outside, 'Panel', { rootDir: ROOT });
    assert.ok(out.includes('data-ax-deadlock-loc="panel.component.js:1:1"'), out);
    assert.ok(!out.includes('/opt/shared'), out);
  });

  await t.test('the location is escaped as an attribute value', () => {
    const quoted = path.join(ROOT, 'src', 'a"b<c>&d.page.js');
    const out = processDeadlock(BOUNDARY, quoted, 'Odd', { rootDir: ROOT });
    assert.ok(out.includes('data-ax-deadlock-loc="src/a&quot;b&lt;c&gt;&amp;d.page.js:1:1"'), out);
  });

  await t.test('the parser passes its production flag and root through', () => {
    const parser = new ComponentParser();
    parser.setRootDir(ROOT);
    parser.production = true;
    assert.ok(!parser.processDeadlock(BOUNDARY, FILE, 'Home').includes('data-ax-deadlock-loc'));
    parser.production = false;
    assert.ok(
      parser.processDeadlock(BOUNDARY, FILE, 'Home').includes('data-ax-deadlock-loc="src/pages/home.page.js:1:1"'),
    );
  });
});
