import zlib from 'node:zlib';
import { minify } from '../bundler/minify.js';

/**
 * Measure an emitted asset the same way in CI and the installed CLI. `raw` and
 * `gzipped` describe the emitted bytes, as `avenx build` reports them. `minified`
 * is what the asset shrinks to under Avenx's dependency-free minifier.
 * @param {string} content - The emitted asset contents.
 * @param {'js'|'css'} kind - The asset type.
 * @returns {Promise<{raw: number, minified: number, gzipped: number}>} Byte counts.
 */
export async function measureAsset(content, kind) {
  let minified;
  if (kind === 'css') {
    minified = content.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ')
      .replace(/\s*([{}:;])\s*/g, '$1').trim();
  } else if (kind === 'js') {
    minified = minify(content);
  } else {
    throw new Error(`Unsupported size measurement type: ${kind}`);
  }
  return {
    raw: Buffer.byteLength(content, 'utf8'),
    minified: Buffer.byteLength(minified, 'utf8'),
    gzipped: zlib.gzipSync(Buffer.from(content, 'utf8')).length,
  };
}
