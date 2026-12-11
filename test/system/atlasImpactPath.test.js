/**
 * Exercises `avenx impact <path>` and `avenx why <path>`: a file or directory
 * in place of a symbol, answered once per symbol Atlas records there.
 *
 * Runs the CLI as a subprocess against `test/fixtures/atlas-app`, and against a
 * copy of it for the cases that need a file the fixture does not have.
 */
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawnSync } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '../..');
const cliPath = path.join(repoRoot, 'bin/avenx.js');
const fixture = path.join(repoRoot, 'test/fixtures/atlas-app');

const ITEM = 'src/components/cart-item/cart-item.component.js';
const ITEM_SYMBOLS = [
  'component:CartItem',
  'state:component:CartItem.draft',
  'state:component:CartItem.id',
  'state:component:CartItem.label',
  'state:component:CartItem.price',
  'state:component:CartItem.qty',
  'computed:component:CartItem.lineTotal',
  'action:component:CartItem.incQty',
  'action:component:CartItem.reset',
];

console.log('🧪 Testing avenx impact and why with a file or directory...');

/**
 * Runs the CLI in a project directory.
 * @param {string[]} args - CLI arguments.
 * @param {string} [cwd] - Where to run it.
 * @returns {{status: number, stdout: string, stderr: string}} The result.
 */
function avenx(args, cwd = fixture) {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  assert.ifError(result.error);
  return result;
}

/**
 * Runs the CLI and parses its JSON output.
 * @param {string[]} args - CLI arguments.
 * @param {string} [cwd] - Where to run it.
 * @returns {object} The parsed document.
 */
function avenxJson(args, cwd = fixture) {
  const result = avenx([...args, '--json'], cwd);
  const start = result.stdout.indexOf('{');
  assert.ok(
    start !== -1,
    `expected JSON from "avenx ${args.join(' ')} --json", got:\n${result.stdout}\n${result.stderr}`,
  );
  return { status: result.status, payload: JSON.parse(result.stdout.slice(start)) };
}

/**
 * Drops the echoed argument so two spellings of one path compare equal.
 * @param {object} payload - A query answer.
 * @returns {object} The answer without `query`.
 */
function withoutQuery(payload) {
  const rest = { ...payload };
  delete rest.query;
  return rest;
}

const created = [];

try {
  // ── A file: one answer per symbol, attributed ─────────────────────────────
  {
    const result = avenx(['impact', ITEM]);
    assert.strictEqual(result.status, 0, `impact <file> failed:\n${result.stderr}`);
    const out = result.stdout;
    assert.ok(out.startsWith(`What depends on: ${ITEM}\n`), 'the answer is headed with the normalised path');
    assert.ok(out.includes('9 symbols in 1 file'), 'and says how many symbols it covers');
    for (const header of [
      `CartItem  component  ${ITEM}`,
      `CartItem.qty  state  ${ITEM}:3`,
      `CartItem.lineTotal  computed  ${ITEM}:5`,
      `CartItem.incQty  action  ${ITEM}:7`,
    ]) {
      assert.ok(out.includes(`${header}\n`), `each symbol gets its own heading: ${header}`);
    }
    assert.ok(out.includes('renders CartList'), 'the component reaches the component that renders it');
    assert.ok(out.includes('Nothing in the application depends on this.'), 'a symbol nothing reads says so');
    assert.ok(out.includes('across 9 symbols'), 'the summary counts the symbols');
    assert.ok(out.includes('0 unresolved relationships in this answer.'), 'and states how complete it is');
    assert.ok(!result.stderr.includes('No symbol named'), 'a path is no longer refused as an unknown symbol');

    // Absolute, relative and ./-prefixed spellings are one path.
    assert.strictEqual(avenx(['impact', `./${ITEM}`]).stdout, out, './ resolves to the same file');
    assert.strictEqual(
      avenx(['impact', path.join(fs.realpathSync.native(fixture), ITEM)]).stdout,
      out,
      'so does an absolute path',
    );
    // A path is read from the project root, wherever the command runs.
    assert.strictEqual(avenx(['impact', ITEM], path.join(fixture, 'src')).stdout, out, 'and from a subdirectory');
  }

  // ── A file as JSON: grouped by file, each entry a full symbol answer ──────
  {
    const { status, payload } = avenxJson(['impact', `./${ITEM}`]);
    assert.strictEqual(status, 0);
    assert.strictEqual(payload.query, `./${ITEM}`, 'the argument is echoed as typed');
    assert.strictEqual(payload.direction, 'impact');
    assert.strictEqual(payload.path, ITEM, 'the path is reported in the form Atlas records');
    assert.strictEqual(payload.pathKind, 'file');
    assert.strictEqual(payload.files.length, 1);
    assert.strictEqual(payload.files[0].file, ITEM);
    const entries = payload.files[0].symbols;
    assert.deepStrictEqual(
      entries.map((entry) => entry.target.id),
      ITEM_SYMBOLS,
      'every symbol in the file, owner first, then by line; no bindings or handlers',
    );
    assert.deepStrictEqual(payload.unresolved, []);
    assert.strictEqual(payload.truncated, false);

    // Each entry is exactly the answer the symbol form gives.
    for (const entry of entries) {
      const single = avenxJson(['impact', entry.target.id]).payload;
      assert.deepStrictEqual(entry.target, single.target, `${entry.target.id}: same target`);
      assert.deepStrictEqual(entry.reached, single.reached, `${entry.target.id}: same reached set`);
      assert.deepStrictEqual(entry.unresolved, single.unresolved, `${entry.target.id}: same unresolved`);
      assert.strictEqual(entry.truncated, single.truncated, `${entry.target.id}: same truncation`);
    }
  }

  // ── A directory: every file beneath it ────────────────────────────────────
  {
    const { status, payload } = avenxJson(['impact', 'src/components']);
    assert.strictEqual(status, 0);
    assert.strictEqual(payload.path, 'src/components');
    assert.strictEqual(payload.pathKind, 'directory');
    assert.deepStrictEqual(
      payload.files.map((group) => group.file),
      [
        ITEM,
        'src/components/cart-list/cart-list.component.js',
        'src/components/cart-summary/cart-summary.component.js',
      ],
      'one group per file, in path order',
    );
    assert.deepStrictEqual(
      payload.files[0].symbols.map((entry) => entry.target.id),
      ITEM_SYMBOLS,
      'a file inside the directory answers exactly as it does alone',
    );
    const count = payload.files.reduce((sum, group) => sum + group.symbols.length, 0);
    assert.deepStrictEqual(
      withoutQuery(avenxJson(['impact', 'src/components/']).payload),
      withoutQuery(payload),
      'a trailing slash names the same directory',
    );

    const text = avenx(['impact', 'src/components/']).stdout;
    assert.ok(text.startsWith('What depends on: src/components/\n'), 'a directory is shown with its slash');
    assert.ok(text.includes(`${count} symbols in 3 files`), 'and the answer counts files and symbols');

    // Two runs give identical bytes.
    assert.strictEqual(
      avenx(['impact', 'src/components', '--json']).stdout,
      avenx(['impact', 'src/components', '--json']).stdout,
    );
  }

  // ── --depth applies to each symbol ────────────────────────────────────────
  {
    const { payload } = avenxJson(['impact', ITEM, '--depth=1']);
    const entries = payload.files[0].symbols;
    for (const entry of entries) {
      assert.ok(
        entry.reached.every((record) => record.depth <= 1),
        `${entry.target.id} stops after one hop`,
      );
    }
    assert.ok(
      entries.some((entry) => entry.truncated),
      'a symbol with more beyond the limit says so',
    );
    assert.strictEqual(payload.truncated, true, 'and so does the whole answer');
    assert.ok(avenx(['impact', ITEM, '--depth=1']).stdout.includes('depth limit reached'));
  }

  // ── why takes a path the same way ─────────────────────────────────────────
  {
    const { status, payload } = avenxJson(['why', 'src/pages/checkout.page.js']);
    assert.strictEqual(status, 0);
    assert.strictEqual(payload.direction, 'why');
    const entries = payload.files[0].symbols;
    assert.deepStrictEqual(
      entries.map((entry) => entry.target.id),
      ['page:Checkout', 'state:page:Checkout.note'],
    );
    for (const entry of entries) {
      const single = avenxJson(['why', entry.target.id]).payload;
      assert.deepStrictEqual(entry.reached, single.reached, `why ${entry.target.id}: same reached set`);
    }
    const text = avenx(['why', 'src/pages/checkout.page.js']).stdout;
    assert.ok(text.startsWith('What this depends on: src/pages/checkout.page.js\n'));
  }

  // ── A path with no symbols is not an unknown symbol ───────────────────────
  {
    const css = 'src/components/cart-item/cart-item.component.css';
    const result = avenx(['impact', css]);
    assert.strictEqual(result.status, 1, 'a path with nothing to answer for exits 1');
    assert.ok(result.stderr.includes(`No symbols recorded in "${css}"`), 'and says what it found');
    assert.ok(!result.stderr.includes('No symbol named'), 'which is a different answer from an unknown symbol');

    const { status, payload } = avenxJson(['impact', css]);
    assert.strictEqual(status, 1);
    assert.deepStrictEqual(payload, { query: css, error: 'no-symbols', path: css, pathKind: 'file' });
  }

  // ── Symbols resolve first, exactly as before ──────────────────────────────
  {
    // `/` exists on disk, outside the project; the route of that name wins.
    assert.strictEqual(avenxJson(['impact', '/']).payload.target.id, 'route:/');
    assert.strictEqual(avenxJson(['impact', '/checkout']).payload.target.id, 'route:/checkout');
    assert.strictEqual(avenxJson(['impact', 'cart.items']).payload.target.id, 'state:bridge:cart.items');

    const unknown = avenx(['impact', 'no.such.thing']);
    assert.strictEqual(unknown.status, 1);
    assert.ok(unknown.stderr.includes('No symbol named "no.such.thing"'));
    assert.ok(!unknown.stderr.includes('No file or directory'), 'a bare name is not described as a path');

    // A full node id has a slash in it, and is still plainly a symbol.
    const unknownId = avenx(['impact', 'route:/nope']);
    assert.strictEqual(unknownId.status, 1);
    assert.ok(unknownId.stderr.includes('No symbol named "route:/nope"'));
    assert.ok(!unknownId.stderr.includes('No file or directory'), 'a node id is not described as a path');
  }

  // ── A path that is not in the project ─────────────────────────────────────
  {
    for (const missing of ['src/components/gone/gone.component.js', '../atlas-app.golden.json']) {
      const result = avenx(['impact', missing]);
      assert.strictEqual(result.status, 1, `${missing} is not answered`);
      assert.ok(result.stderr.includes(`No symbol named "${missing}"`));
      assert.ok(result.stderr.includes('No file or directory at that path in this project either.'));
      assert.deepStrictEqual(avenxJson(['impact', missing]).payload, {
        query: missing,
        error: 'not-found',
        candidates: [],
      });
    }
  }

  // ── --graph draws one symbol ──────────────────────────────────────────────
  {
    const result = avenx(['impact', ITEM, '--graph']);
    assert.strictEqual(result.status, 1);
    assert.ok(result.stderr.includes('--graph draws one symbol'), result.stderr);

    const both = avenx(['impact', ITEM, '--graph', '--json']);
    assert.strictEqual(both.status, 1);
    assert.ok(both.stderr.includes('Choose --graph or --json, not both.'), 'the same refusal as the symbol form');
  }

  // ── An unresolved entry bearing on several symbols is listed once ─────────
  {
    const odd = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-impact-path-odd-')));
    created.push(odd);
    const file = 'src/components/odd/odd.component.js';
    fs.mkdirSync(path.join(odd, 'src', 'components', 'odd'), { recursive: true });
    fs.writeFileSync(path.join(odd, 'avenx.config.json'), JSON.stringify({ srcDir: 'src', distDir: 'dist' }));
    fs.writeFileSync(
      path.join(odd, file),
      ['<state rows="[]" key="a" />', '', '<p>{{ rows[key].label }}</p>', ''].join('\n'),
    );

    const { status, payload } = avenxJson(['impact', file], odd);
    assert.strictEqual(status, 0);
    const bySymbol = Object.fromEntries(payload.files[0].symbols.map((entry) => [entry.target.id, entry.unresolved]));
    const dynamic = (entries) => entries.filter((entry) => entry.reason === 'dynamic-member');
    assert.strictEqual(dynamic(bySymbol['state:component:Odd.rows']).length, 1, 'rows[key] bears on rows');
    assert.strictEqual(dynamic(bySymbol['state:component:Odd.key']).length, 1, 'and on key');
    assert.deepStrictEqual(
      dynamic(payload.unresolved),
      dynamic(bySymbol['state:component:Odd.rows']),
      'the whole answer lists it once',
    );

    const text = avenx(['impact', file], odd).stdout;
    assert.ok(text.includes('1 unresolved relationship — this answer may be incomplete'), text);
    assert.strictEqual(text.split('? dynamic-member').length - 1, 1, 'and prints it once');
  }

  // ── A folder that shares its name with a symbol, and the whole project ────
  {
    const copy = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'avenx-impact-path-')));
    created.push(copy);
    fs.cpSync(fixture, copy, { recursive: true, filter: (source) => path.basename(source) !== 'dist' });
    for (const folder of ['cart', 'CartSummary']) {
      fs.mkdirSync(path.join(copy, folder));
      fs.writeFileSync(path.join(copy, folder, 'notes.txt'), 'not a symbol\n');
    }

    // A name that is a symbol stays the symbol, even with a folder of that name
    // in the project root, and an ambiguous one still lists its candidates.
    assert.strictEqual(avenxJson(['impact', 'CartSummary'], copy).payload.target.id, 'component:CartSummary');
    assert.deepStrictEqual(avenxJson(['impact', 'cart'], copy).payload, {
      query: 'cart',
      error: 'ambiguous',
      candidates: ['bridge:cart', 'page:Cart'],
    });
    // Written as a path, the folder is what is asked about.
    for (const spelling of ['CartSummary/', './CartSummary', 'cart/']) {
      const result = avenx(['impact', spelling], copy);
      assert.strictEqual(result.status, 1, `${spelling} names the folder`);
      const folder = spelling.replace('./', '').replace(/\/$/, '');
      assert.ok(result.stderr.includes(`No symbols recorded under "${folder}/"`), result.stderr);
    }

    // A path through a symlink (a junction on Windows) answers for where it leads.
    fs.symlinkSync(path.join(copy, 'src', 'components', 'cart-item'), path.join(copy, 'linked-item'), 'junction');
    const linked = avenxJson(['impact', 'linked-item'], copy);
    assert.strictEqual(linked.status, 0, 'a symlinked folder is answered');
    assert.strictEqual(linked.payload.path, 'src/components/cart-item', 'under the path Atlas records');
    assert.deepStrictEqual(
      linked.payload.files.flatMap((group) => group.symbols.map((entry) => entry.target.id)),
      ITEM_SYMBOLS,
    );

    const atlas = avenxJson(['atlas'], copy).payload;
    const located = atlas.nodes.filter(
      (node) => node.kind !== 'binding' && node.kind !== 'handler' && ((node.loc && node.loc.file) || node.file),
    );
    const whole = avenxJson(['impact', '.'], copy).payload;
    assert.strictEqual(whole.path, '.');
    assert.strictEqual(whole.pathKind, 'directory');
    assert.deepStrictEqual(
      whole.files.flatMap((group) => group.symbols.map((entry) => entry.target.id)).sort(),
      located.map((node) => node.id).sort(),
      'the project root covers every symbol Atlas records',
    );
  }

  console.log('✅ avenx impact and why path tests passed.');
} catch (err) {
  console.error('❌ avenx impact and why path test failed:', err);
  process.exit(1);
} finally {
  for (const dir of created) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
