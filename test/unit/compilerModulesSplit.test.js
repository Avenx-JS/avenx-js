/**
 * Direct unit tests for the split compiler module emitters (`lib/compiler/modules/`).
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import * as modulesFacade from '../../lib/compiler/modules.js';
import {
  pathSpecifier,
  collectImportStatements,
  findClosingParen,
  findClosingBrace,
  splitTopLevelEntries,
} from '../../lib/compiler/modules/scan.js';
import {
  PAGE_CHUNK_RUNTIME_NAMES,
  componentModule,
  pageChunkModule,
  bridgeModule,
  builtinComponentModule,
  stringGuardOwners,
} from '../../lib/compiler/modules/units.js';
import {
  globalsModule,
  rewindConfigModule,
  devtoolsModule,
  interpreterModule,
  stringRendererModule,
} from '../../lib/compiler/modules/runtime.js';

// 1. Export identity pin (14 exact exports on lib/compiler/modules.js)
{
  const expectedNames = [
    'PAGE_CHUNK_RUNTIME_NAMES',
    'bridgeModule',
    'builtinComponentModule',
    'collectImportStatements',
    'componentModule',
    'devtoolsModule',
    'entryModule',
    'globalsModule',
    'interpreterModule',
    'pageChunkModule',
    'pathSpecifier',
    'rewindConfigModule',
    'stringGuardOwners',
    'stringRendererModule',
  ];
  assert.deepEqual(Object.keys(modulesFacade).sort(), expectedNames);

  assert.equal(modulesFacade.pathSpecifier, pathSpecifier);
  assert.equal(modulesFacade.collectImportStatements, collectImportStatements);
  assert.equal(modulesFacade.PAGE_CHUNK_RUNTIME_NAMES, PAGE_CHUNK_RUNTIME_NAMES);
  assert.equal(modulesFacade.componentModule, componentModule);
  assert.equal(modulesFacade.pageChunkModule, pageChunkModule);
  assert.equal(modulesFacade.bridgeModule, bridgeModule);
  assert.equal(modulesFacade.builtinComponentModule, builtinComponentModule);
  assert.equal(modulesFacade.stringGuardOwners, stringGuardOwners);
  assert.equal(modulesFacade.globalsModule, globalsModule);
  assert.equal(modulesFacade.rewindConfigModule, rewindConfigModule);
  assert.equal(modulesFacade.devtoolsModule, devtoolsModule);
  assert.equal(modulesFacade.interpreterModule, interpreterModule);
  assert.equal(modulesFacade.stringRendererModule, stringRendererModule);
  assert.equal(typeof modulesFacade.entryModule, 'function');
  console.log('  ✅ Export identity pin passed for all 14 exports.');
}

// 2. Direct findClosingParen tests
{
  const nested = 'foo(a, bar(b, c)) + 1';
  assert.equal(findClosingParen(nested, nested.indexOf('(')), nested.lastIndexOf(')'));

  const singleQuoted = "foo('a)b', 'x\\')y')";
  assert.equal(findClosingParen(singleQuoted, singleQuoted.indexOf('(')), singleQuoted.length - 1);

  const doubleQuoted = 'foo("a)b", "x\\")y")';
  assert.equal(findClosingParen(doubleQuoted, doubleQuoted.indexOf('(')), doubleQuoted.length - 1);

  const tplSimple = 'foo(`a)b`)';
  assert.equal(findClosingParen(tplSimple, tplSimple.indexOf('(')), tplSimple.length - 1);

  const tplExpr = "foo(`a ${fn(')')} b`)";
  assert.equal(findClosingParen(tplExpr, tplExpr.indexOf('(')), tplExpr.length - 1);

  const tplNested = 'foo(`${`inner)`}`)';
  assert.equal(findClosingParen(tplNested, tplNested.indexOf('(')), tplNested.length - 1);

  const lineComment = 'foo(a // )\n, b)';
  assert.equal(findClosingParen(lineComment, lineComment.indexOf('(')), lineComment.length - 1);

  const blockComment = 'foo(a /* ) */ , b)';
  assert.equal(findClosingParen(blockComment, blockComment.indexOf('(')), blockComment.length - 1);

  const regexSimple = 'foo(/)/, 1)';
  assert.equal(findClosingParen(regexSimple, regexSimple.indexOf('(')), regexSimple.length - 1);

  const regexClass = 'foo(/[)]/, /a\\/)b/g)';
  assert.equal(findClosingParen(regexClass, regexClass.indexOf('(')), regexClass.length - 1);

  const division = '((a / b) / c)';
  assert.equal(findClosingParen(division, 0), division.length - 1);
  assert.equal(findClosingParen(division, 1), division.indexOf(')'));

  // Unbalanced or unterminated inputs return -1
  assert.equal(findClosingParen('foo(a, b', 3), -1);
  assert.equal(findClosingParen('foo(a]', 3), -1);
  assert.equal(findClosingParen("foo('unterminated)", 3), -1);
  assert.equal(findClosingParen('foo(`unterminated)', 3), -1);
  assert.equal(findClosingParen('foo(/* unterminated)', 3), -1);
  assert.equal(findClosingParen('foo(// unterminated)', 3), -1);
  assert.equal(findClosingParen('foo(/unterminated', 3), -1);
  console.log('  ✅ findClosingParen passed (strings, templates, comments, regexes, division, unbalanced).');
}

// 3. Direct findClosingBrace tests
{
  const nested = '{ a: { b: 1 } } + 2';
  assert.equal(findClosingBrace(nested, 0), nested.indexOf('} +'));

  const quoted = "{ a: 'x}y', b: \"p\\'}q\" }";
  assert.equal(findClosingBrace(quoted, 0), quoted.length - 1);

  const tplSimple = '{ a: `}` }';
  assert.equal(findClosingBrace(tplSimple, 0), tplSimple.length - 1);

  const tplExpr = "{ a: `${{ x: '}' }}` }";
  assert.equal(findClosingBrace(tplExpr, 0), tplExpr.length - 1);

  const tplNested = '{ a: `${`}`}` }';
  assert.equal(findClosingBrace(tplNested, 0), tplNested.length - 1);

  const lineComment = '{ a: 1 // }\n}';
  assert.equal(findClosingBrace(lineComment, 0), lineComment.length - 1);

  const blockComment = '{ a: 1 /* } */ }';
  assert.equal(findClosingBrace(blockComment, 0), blockComment.length - 1);

  const regexes = '{ r1: /}/, r2: /[}]/, r3: /a\\/}b/i }';
  assert.equal(findClosingBrace(regexes, 0), regexes.length - 1);

  const division = '{ v: a / b }';
  assert.equal(findClosingBrace(division, 0), division.length - 1);

  // Unbalanced or unterminated inputs return -1
  assert.equal(findClosingBrace('{ a: { b: 1 }', 0), -1);
  assert.equal(findClosingBrace('{ a: 1 )', 0), -1);
  assert.equal(findClosingBrace("{ a: 'unterminated }", 0), -1);
  assert.equal(findClosingBrace('{ a: `unterminated }', 0), -1);
  assert.equal(findClosingBrace('{ a: /* unterminated }', 0), -1);
  assert.equal(findClosingBrace('{ a: // unterminated }', 0), -1);
  console.log('  ✅ findClosingBrace passed (strings, templates, comments, regexes, division, unbalanced).');
}

// 4. Direct splitTopLevelEntries tests
{
  const nested = "a: { x: 1, y: [2, 3] }, b: fn(4, 5), c: 'ok'";
  assert.deepEqual(splitTopLevelEntries(nested), ['a: { x: 1, y: [2, 3] }', ' b: fn(4, 5)', " c: 'ok'"]);

  const stringsAndTemplates = 'a: "x,y", b: \'p,q\', c: `m,n`, d: `${a, b}`, e: `${`i,j`}`';
  assert.deepEqual(splitTopLevelEntries(stringsAndTemplates), [
    'a: "x,y"',
    " b: 'p,q'",
    ' c: `m,n`',
    ' d: `${a, b}`',
    ' e: `${`i,j`}`',
  ]);

  const commentsAndRegex = 'a: 1 // , ignored\n, b: /* , ignored */ 2, c: /a,b/, d: /[,)]/';
  assert.deepEqual(splitTopLevelEntries(commentsAndRegex), [
    'a: 1 // , ignored\n',
    ' b: /* , ignored */ 2',
    ' c: /a,b/',
    ' d: /[,)]/',
  ]);

  assert.deepEqual(splitTopLevelEntries('a: 1, b: 2, '), ['a: 1', ' b: 2', ' ']);
  assert.deepEqual(splitTopLevelEntries('   '), ['   ']);
  assert.deepEqual(splitTopLevelEntries(''), ['']);
  console.log('  ✅ splitTopLevelEntries passed (nested brackets, strings, templates, comments, regexes, edge cases).');
}

// 5. Direct scan.js, units.js, and runtime.js contract tests
{
  const targetPath = path.join('project', 'src', 'pages', 'home.page.js');
  assert.equal(pathSpecifier(targetPath), '"project/src/pages/home.page.js"');

  const componentSource = [
    "import Counter from './counter.component.js';",
    'const msg = "import Fake from \'./fake.js\';";',
    "import './side-effect.js';",
    'void msg;',
  ].join('\n');
  assert.deepEqual(collectImportStatements(componentSource), [
    "import Counter from './counter.component.js';",
    "import './side-effect.js';",
  ]);

  const routerSource = `
    hostApp.initRouter({
      '/a': { page: 'A', label: '},', regex: /[,}]/, guards: ['AuthGuard'] /* } */ },
      '/b': { page: 'B', /* , } */ guards: ['RoleGuard', AuthClass] },
    });
    widgetApp.initRouter({
      '/c': { page: 'C', guards: ['AuthGuard'] },
    });
  `;
  const owners = stringGuardOwners(routerSource);
  assert.deepEqual(owners.get('AuthGuard'), ['hostApp', 'widgetApp']);
  assert.deepEqual(owners.get('RoleGuard'), ['hostApp']);
  assert.equal(owners.has('AuthClass'), false);

  const builtin = builtinComponentModule('avenx-core/runtime/virtual-list', 'VirtualList');
  assert.ok(builtin.includes('// Registers <VirtualList>'));
  assert.ok(builtin.includes("import 'avenx-core/runtime/virtual-list';"));

  const globals = globalsModule(['AvenxApp'], 'Avenx', ['axGet']);
  assert.ok(globals.includes("import { AvenxApp, axGet } from 'avenx-core/runtime';"));
  assert.ok(globals.includes('__avx_root["Avenx"] = __avx_public;'));
  assert.ok(globals.includes('for (const __avx_name of ["AvenxApp"])'));

  const rewind = rewindConfigModule({ maxSnapshotItems: 42 });
  assert.equal(
    rewind,
    'import { journal } from \'avenx-core/runtime\';\n\njournal.configure({"maxSnapshotItems":42});\n',
  );

  const devtools = devtoolsModule('Avenx');
  assert.ok(devtools.includes('installTraceRecorder'));
  assert.ok(devtools.includes('Object.assign(__avx_root["Avenx"], __avx_devtools);'));

  const interp = interpreterModule('Avenx');
  assert.ok(interp.includes("import { interpretedSources } from 'avenx-core/runtime/interpreter';"));
  assert.ok(interp.includes('__avx_root["Avenx"].interpretedSources = interpretedSources;'));

  const strRenderer = stringRendererModule();
  assert.ok(strRenderer.includes("import 'avenx-core/runtime/string-renderer';"));
  console.log('  ✅ scan.js, units.js, and runtime.js contracts passed.');
}
