/**
 * @file styles.js
 * @description Extracts global CSS variables, global CSS, and scoped blocks from stylesheets.
 * @module lib/compiler/parser/extract/styles
 */

import { scanCssBlocks, absorbCssBlocks } from './cssBlocks.js';

/**
 * Extracts `@def` variable definitions from a stylesheet's `<@global>` block.
 * @param {string} cssContent - Raw stylesheet text.
 * @returns {Object<string, string>} Variable values keyed by name.
 */
export function extractGlobalStyleDefs(cssContent) {
  const defs = {};
  const globalMatch = cssContent.match(/<@global>([\s\S]*?)<\/ ?@global>/i);
  if (globalMatch) {
    const defRegex = /@def\s+([\w-]+)\s+([^;]+);/g;
    let defMatch;
    while ((defMatch = defRegex.exec(globalMatch[1])) !== null) {
      defs[defMatch[1]] = defMatch[2].trim();
    }
  }
  return defs;
}

/**
 * Extracts global CSS variables and component-specific style blocks from CSS content.
 * @param {string} desContent - The content of the .component.css or .page.css file.
 * @param {object} desBlocks - An object to store the extracted style blocks.
 * @param {string} [desPath] - The original CSS file path.
 * @param {string} [componentName] - The component name.
 * @param {object} [options] - Extraction collaborators.
 * @param {object} [options.styleProcessor] - The stylesheet builder.
 * @returns {void}
 */
export function extractStylesAndVars(desContent, desBlocks, desPath = '', componentName = '', { styleProcessor } = {}) {
  const globalMatch = desContent.match(/<@global>([\s\S]*?)<\/ ?@global>/i);
  let rawGlobalCss = '';
  if (globalMatch) {
    const idx = desContent.indexOf(globalMatch[0]);
    const globalStartLine = desContent.substring(0, idx).split('\n').length;

    const inner = globalMatch[1];
    const defRegex = /@def\s+([\w-]+)\s+([^;]+);/g;
    let defMatch;
    while ((defMatch = defRegex.exec(inner)) !== null) {
      styleProcessor.addVariable(defMatch[1], defMatch[2].trim());
    }

    // Remove @def lines and add the rest as global CSS
    rawGlobalCss = inner.replace(/@def\s+[\w-]+\s+[^;]+;/g, '').trim();
    let compiledGlobalCss = rawGlobalCss;
    if (styleProcessor.options && styleProcessor.options.preprocessor) {
      compiledGlobalCss = styleProcessor.preprocessCss(rawGlobalCss, styleProcessor.options.preprocessor);
    }
    if (compiledGlobalCss) {
      styleProcessor.addGlobalCSS(compiledGlobalCss, desPath, globalStartLine);
    }
  }

  const cssBlockMatch = desContent.match(/<@css>([\s\S]*?)<\/ ?@css>/i);
  if (cssBlockMatch) {
    const cssContentOffset = desContent.indexOf(cssBlockMatch[0]);
    const cssStartLine = desContent.substring(0, cssContentOffset).split('\n').length;

    const inner = cssBlockMatch[1];
    absorbCssBlocks(
      styleProcessor,
      scanCssBlocks(inner),
      desBlocks,
      desPath,
      cssStartLine,
      rawGlobalCss,
      [],
      componentName,
    );
  }
}
