import assert from 'node:assert';
import fs from 'node:fs';
import * as plugin from '../src/index.js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const docs = read('../README.md') + read('../../../docs/src/content/docs/guides/persistence.md');
const types = read('../src/index.d.ts');

const missing = Object.keys(plugin).filter((name) => {
  if (name === 'default') return false;
  const documented = new RegExp(`\\b${name}\\b`).test(docs);
  const internal = new RegExp(
    `/\\*\\*(?:(?!\\*/)[\\s\\S])*@internal(?:(?!\\*/)[\\s\\S])*\\*/\\s*export (?:function|const|class) ${name}\\b`
  ).test(types);
  return !documented && !internal;
});

assert.deepStrictEqual(missing, [], `Undocumented exports: ${missing.join(', ')}`);
console.log('All exports are documented or marked internal.');
