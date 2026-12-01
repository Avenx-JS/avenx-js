/**
 * @file generateLanguageMetadata.js
 * @description Writes lib/core/language/language-metadata.json (published as
 * `avenx-core/language-metadata.json`) and the VS Code html-data template
 * generated from it.
 *
 * `--check` compares both committed files with generator output instead of
 * writing them: exit 0 when they match, exit 1 naming each stale file. It never
 * writes, so CI can run it on a clean checkout.
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildHtmlData, buildLanguageMetadata, serializeGenerated } from '../lib/core/language/metadata.js';

const REGENERATE_COMMAND = 'npm run generate:language-metadata';
const root = fileURLToPath(new URL('../', import.meta.url));
const metadata = buildLanguageMetadata();

/** @type {Array<{relative: string, contents: string}>} */
const outputs = [
  { relative: 'lib/core/language/language-metadata.json', contents: serializeGenerated(metadata) },
  { relative: 'templates/vscode/avenx.html-data.json.template', contents: serializeGenerated(buildHtmlData(metadata)) },
];

/**
 * Compares the committed files with generator output.
 * @returns {number} Process exit code.
 */
function check() {
  const stale = outputs.filter(({ relative, contents }) => {
    const file = `${root}${relative}`;
    return !fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== contents;
  });
  if (stale.length === 0) {
    console.log('Language metadata and html-data are up to date.');
    return 0;
  }
  console.error(
    `Out of date with lib/core/language/vocabulary.js and the diagnostic catalogue:\n` +
      `${stale.map(({ relative }) => `  ${relative}`).join('\n')}\nRun ${REGENERATE_COMMAND}`,
  );
  return 1;
}

if (process.argv.includes('--check')) {
  process.exitCode = check();
} else {
  for (const { relative, contents } of outputs) {
    fs.writeFileSync(`${root}${relative}`, contents);
  }
}
