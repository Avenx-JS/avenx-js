import fs from 'node:fs';
import path from 'node:path';

const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Splits a version into its parts.
 * @param {unknown} version - A version such as `1.0.0-rc.1`.
 * @returns {{numbers: number[], pre: string[], text: string}|null} The parts and the version
 *   without build metadata, or null when it is not a version.
 */
export function parseVersion(version) {
  const match = typeof version === 'string' ? VERSION.exec(version) : null;
  if (!match) return null;
  return {
    numbers: match.slice(1, 4).map(Number),
    pre: match[4] ? match[4].split('.') : [],
    text: version.split('+')[0],
  };
}

/**
 * Orders two versions as SemVer does.
 * @param {string} a - A valid version.
 * @param {string} b - A valid version.
 * @returns {number} Negative, zero or positive.
 */
export function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    if (left.numbers[i] !== right.numbers[i]) return left.numbers[i] - right.numbers[i];
  }
  // A prerelease comes before the release it leads to.
  if (left.pre.length === 0 || right.pre.length === 0) return right.pre.length - left.pre.length;
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i++) {
    const [x, y] = [left.pre[i], right.pre[i]];
    if (x === y) continue;
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const [xNumber, yNumber] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (xNumber && yNumber) return Number(x) - Number(y);
    if (xNumber !== yNumber) return xNumber ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/**
 * Whether a version is inside a peer range.
 *
 * Reads what the official plugins declare, `^1.2.3` and exact versions, joined
 * with `||`. The CLI has no dependencies, and this is all it needs of SemVer.
 * @param {unknown} range - A range from a `package.json`.
 * @param {string} version - A valid version.
 * @returns {boolean|null} The answer, or null when the range is written another way.
 */
export function satisfies(range, version) {
  if (typeof range !== 'string') return null;
  const { numbers, pre } = parseVersion(version);
  let known = true;
  for (const part of range.split('||').map((item) => item.trim())) {
    const base = parseVersion(part.replace(/^\^/, ''));
    if (!base) {
      known = false;
      continue;
    }
    if (compareVersions(version, base.text) === 0) return true;
    if (!part.startsWith('^') || compareVersions(version, base.text) < 0) continue;
    // `^` fixes everything up to the first number that is not zero.
    const fixed = base.numbers.findIndex((number) => number !== 0);
    const upTo = fixed === -1 ? 3 : fixed + 1;
    if (!base.numbers.slice(0, upTo).every((number, i) => number === numbers[i])) continue;
    // A prerelease only matches a range that names a prerelease of the same version.
    if (pre.length > 0 && !(base.pre.length > 0 && base.numbers.every((number, i) => number === numbers[i]))) continue;
    return true;
  }
  return known ? false : null;
}

/**
 * Reads the manifest of a package as the project would resolve it.
 * @param {string} root - The project root.
 * @param {string} name - The package name.
 * @returns {object|null} Its `package.json`, or null when it is not installed.
 */
export function installedManifest(root, name) {
  for (let dir = path.resolve(root); ; dir = path.dirname(dir)) {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', name, 'package.json'), 'utf8'));
    } catch {
      if (path.dirname(dir) === dir) return null;
    }
  }
}
