import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('typescript.md jsconfig.json snippet matches templates/vscode/jsconfig.json.template', () => {
  const template = JSON.parse(fs.readFileSync(path.join(root, 'templates/vscode/jsconfig.json.template'), 'utf8'));
  const doc = fs.readFileSync(path.join(root, 'docs/src/content/docs/getting-started/typescript.md'), 'utf8');
  const section = doc.split('## Configuring `.vscode/jsconfig.json`')[1];
  assert.ok(section, 'Expected Configuring `.vscode/jsconfig.json` heading');
  const match = section.match(/```json\s*\n([\s\S]*?)\n```/);
  assert.ok(match, 'Expected a ```json code block under Configuring `.vscode/jsconfig.json`');
  assert.deepEqual(JSON.parse(match[1]), template);
});
