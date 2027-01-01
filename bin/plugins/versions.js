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

const PART = '(?:0|[1-9]\\d*|[xX*])';
const COMPARATOR = new RegExp(
  `^(\\^|~|>=|<=|>|<|=)?v?(${PART})(?:\\.(${PART})(?:\\.(${PART})(?:-([0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*))?(?:\\+[0-9A-Za-z.-]+)?)?)?$`,
);

/**
 * One bound of a range.
 * @typedef {object} Bound
 * @property {'>='|'>'|'<'|'<='} operator - How a version is compared.
 * @property {string} version - What it is compared with.
 */

/**
 * Turns one comparator, such as `^1.2.3`, `>=1` or `1.x`, into bounds.
 * @param {string} text - The comparator.
 * @returns {Bound[]|null} The bounds, or null when it is written another way.
 */
function parseComparator(text) {
  const match = COMPARATOR.exec(text);
  if (!match) return null;
  const operator = match[1] ?? '=';
  const parts = match.slice(2, 5);
  // How many numbers are given: everything after an `x` is open too.
  const open = parts.findIndex((part) => part === undefined || /^[xX*]$/.test(part));
  const given = open === -1 ? 3 : open;
  const numbers = parts.map((part, i) => (i < given ? Number(part) : 0));
  const pre = given === 3 && match[5] ? `-${match[5]}` : '';
  const low = numbers.join('.') + pre;
  // The first version behind a group of versions. `-0` is before every other
  // prerelease, so `^1.0.0` does not reach 2.0.0-rc.1.
  const behind = (index) => `${numbers.map((n, i) => (i < index ? n : i === index ? n + 1 : 0)).join('.')}-0`;

  if (given === 0) return operator === '<' || operator === '>' ? [{ operator: '<', version: '0.0.0-0' }] : [];
  if (operator === '^' || operator === '~') {
    const nonZero = numbers.slice(0, given).findIndex((n) => n !== 0);
    const fixed = operator === '~' ? Math.min(given - 1, 1) : nonZero === -1 ? given - 1 : nonZero;
    return [
      { operator: '>=', version: low },
      { operator: '<', version: behind(fixed) },
    ];
  }
  if (operator === '=') {
    return [
      { operator: '>=', version: low },
      given === 3 ? { operator: '<=', version: low } : { operator: '<', version: behind(given - 1) },
    ];
  }
  if (given === 3) return [{ operator, version: low }];
  if (operator === '>') return [{ operator: '>=', version: behind(given - 1).slice(0, -2) }];
  if (operator === '<=') return [{ operator: '<', version: behind(given - 1) }];
  return [{ operator, version: operator === '<' ? `${low}-0` : low }];
}

/**
 * Splits a range into its `||` alternatives.
 * @param {unknown} range - A range from a `package.json`.
 * @returns {Array<Bound[]|null>|null} The bounds of each alternative, null for one that is written
 *   in a way that is not understood, or null when the range is not a text of a sensible length.
 */
function parseRange(range) {
  if (typeof range !== 'string' || range.length > 256) return null;
  return range.split('||').map((alternative) => {
    const text = alternative
      .trim()
      .replace(/^(\S+)\s+-\s+(\S+)$/, '>=$1 <=$2')
      .replace(/([<>=^~])\s+/g, '$1');
    const bounds = (text || '*').split(/\s+/).map(parseComparator);
    return bounds.includes(null) ? null : bounds.flat();
  });
}

/**
 * Whether every part of a version range is understood.
 * @param {unknown} range - A range from a `package.json`.
 * @returns {boolean} False for `workspace:*`, a tag, or anything that is not a range.
 */
export function isRange(range) {
  return parseRange(range)?.every(Boolean) ?? false;
}

/**
 * Whether a version is inside a range, by the rules npm uses for peers.
 *
 * The CLI has no dependencies, so this reads the forms packages use: exact and
 * partial versions, `^`, `~`, comparisons, `a - b`, and `||` between them.
 *
 * A prerelease only matches when the range names a prerelease of the same
 * version: `^1.0.0-rc.1` accepts 1.0.0-rc.2 and 1.4.0, but not 1.4.0-rc.1.
 * @param {unknown} range - A range from a `package.json`.
 * @param {string} version - A valid version.
 * @returns {boolean|null} The answer, or null when the range is written another way.
 */
export function satisfies(range, version) {
  const alternatives = parseRange(range);
  if (!alternatives) return null;
  const { numbers, pre } = parseVersion(version);
  const matches = (bounds) => {
    const inside = bounds.every(({ operator, version: bound }) => {
      const order = compareVersions(version, bound);
      if (operator === '>=') return order >= 0;
      if (operator === '<=') return order <= 0;
      return operator === '>' ? order > 0 : order < 0;
    });
    if (!inside || pre.length === 0) return inside;
    return bounds.some(({ version: bound }) => {
      const other = parseVersion(bound);
      return other.pre.length > 0 && other.numbers.every((number, i) => number === numbers[i]);
    });
  };
  if (alternatives.some((bounds) => bounds && matches(bounds))) return true;
  return alternatives.includes(null) ? null : false;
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
