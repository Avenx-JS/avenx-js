/**
 * @file manifest.js
 * @description Reads the `avenx.plugin` manifest a package publishes in its package.json.
 *
 * The manifest is untrusted: anybody can publish one, and `avenx add` edits the
 * user's source from it. So it is only ever data. Nothing here or in the
 * callers imports, requires or evaluates anything from the package, and no
 * string of the manifest is copied into a source file. Names and specifiers have
 * to match a narrow grammar, and the arguments of a registration are parsed as
 * JSON and written again from the parsed value.
 */
import { parse } from '../../lib/compiler/parser/js/parser.js';
import { CONFIG_ENUMS } from '../../lib/config.js';
import { isRange, parseVersion, satisfies } from './versions.js';

/**
 * A manifest that passed every check, in the form the rest of `avenx add` uses.
 * @typedef {object} PluginWiring
 * @property {string} packageName - The npm package.
 * @property {string} version - The package's version.
 * @property {string} name - The plugin's short name.
 * @property {string} from - The module the plugin is imported from.
 * @property {string} exported - The export, `default` for a default import.
 * @property {string} local - The name it is imported as.
 * @property {Array<unknown>|null} args - Arguments of the factory call, or null to pass the export itself.
 * @property {object|null} options - The second argument of `app.use()`, or null for none.
 * @property {string|null} factory - Another export whose result counts as the plugin.
 * @property {string|null} globalName - The global a script build of the plugin defines.
 * @property {string[]} sideEffectImports - Modules to import besides the plugin.
 * @property {object} config - What `avenx.config.json` needs: arrays are added to, objects are filled in.
 * @property {string[]} coreRanges - The `avenx-core` ranges, all of which have to match.
 * @property {string|null} postInstall - The step only the author of the application can do.
 * @property {string|null} guide - The plugin's documentation.
 */

/** npm's rules for a new package name. A leading `-` or `.` is never one. */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

/** One part of a subpath: no `..`, no quotes, no escapes. */
const SUBPATH = /^(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$/;

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** Names that reach the prototype of whatever object they are looked up on. */
const PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Characters that act on a terminal or an editor instead of being shown: control
 * characters, line separators, lone surrogates, and invisible formatting such as
 * bidirectional overrides. The two joiners stay, because some scripts and emoji
 * need them.
 */
const UNSAFE = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]|(?![\u200C\u200D])\p{Cf}/gu;

const MAX_DEPTH = 8;
const MAX_LITERAL = 4000;

/**
 * Makes text from outside safe to print or to put in a string literal.
 * @param {unknown} text - The text.
 * @returns {string} The text with every {@link UNSAFE} character written as an escape.
 */
export function printable(text) {
  return String(text).replace(UNSAFE, (char) =>
    Array.from({ length: char.length }, (_, i) => `\\u${char.charCodeAt(i).toString(16).padStart(4, '0')}`).join(''),
  );
}

/**
 * Quotes a value from a manifest for a message.
 * @param {unknown} value - The value.
 * @returns {string} At most 80 printable characters.
 */
function show(value) {
  let text;
  if (value !== null && typeof value === 'object') text = Array.isArray(value) ? 'an array' : 'an object';
  else text = printable(JSON.stringify(value) ?? 'nothing');
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

/**
 * Whether a value is a JSON object.
 * @param {unknown} value - A parsed JSON value.
 * @returns {boolean} True for an object that is not an array.
 */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Whether a text is a name npm accepts. Such a name cannot be read as an option
 * by a package manager and holds nothing a shell interprets.
 * @param {string} name - The text.
 * @returns {boolean} True for a package name.
 */
export function isPackageName(name) {
  return name.length <= 214 && PACKAGE_NAME.test(name);
}

/**
 * Whether a specifier is a package, or a module inside it.
 * @param {string} specifier - The specifier.
 * @param {string} base - The package or module it has to be in.
 * @returns {boolean} True for `base` and `base/some/path`.
 */
function isInside(specifier, base) {
  return specifier === base || (specifier.startsWith(`${base}/`) && SUBPATH.test(specifier.slice(base.length)));
}

/**
 * Whether a text can be a variable: an ASCII identifier that is not reserved.
 * ASCII only, so that two names that look the same are the same.
 * @param {unknown} name - The text.
 * @returns {boolean} True for a usable name.
 */
function isBindingName(name) {
  if (typeof name !== 'string' || name.length > 100 || !IDENTIFIER.test(name) || PROTOTYPE_KEYS.has(name)) return false;
  try {
    parse(`const ${name} = 0;`, { sourceType: 'module' });
    return !['let', 'eval', 'arguments', 'undefined'].includes(name);
  } catch {
    return false;
  }
}

/**
 * Finds what stops a JSON value from being written as a literal.
 * @param {unknown} value - A parsed JSON value.
 * @param {string} at - The value's path, for the message.
 * @param {number} [depth] - How deep it is nested.
 * @returns {string|null} The problem, or null.
 */
function literalProblem(value, at, depth = 0) {
  if (depth > MAX_DEPTH) return `${at} is nested more than ${MAX_DEPTH} levels deep`;
  // JSON.parse turns 1e999 into Infinity, which has no JSON form.
  if (typeof value === 'number' && !Number.isFinite(value)) return `${at} holds a number that is too large`;
  if (value === null || typeof value !== 'object') return null;
  for (const [key, item] of Object.entries(value)) {
    if (!Array.isArray(value) && PROTOTYPE_KEYS.has(key)) return `${at} must not have the key "${key}"`;
    const problem = literalProblem(item, at, depth + 1);
    if (problem) return problem;
  }
  if (depth === 0 && JSON.stringify(value).length > MAX_LITERAL)
    return `${at} is longer than ${MAX_LITERAL} characters`;
  return null;
}

/**
 * The configuration a manifest may add to, with a check for each entry.
 *
 * Only options that tell the compiler what a plugin brings are here. The others
 * are the application's own decisions, and several would turn data into code or
 * into access to other files: `hooks` runs shell commands, `validationRules` and
 * `alias` choose modules, `srcDir`, `distDir` and `templatesDir` are paths, `csp`
 * and `server` are about security.
 */
const CONFIG_SECTIONS = {
  templateGlobals: { list: true, expects: 'names a template can use', accepts: isBindingName },
  voidTags: {
    list: true,
    expects: 'lower-case tag names with a hyphen, such as "toast-icon"',
    accepts: (tag) => typeof tag === 'string' && tag.length <= 100 && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(tag),
  },
  warnings: {
    list: false,
    expects: `an AVX_W code set to one of ${CONFIG_ENUMS.severity.join(', ')}`,
    accepts: (severity, code) => /^AVX_W\d{2,4}$/.test(code) && CONFIG_ENUMS.severity.includes(severity),
  },
};

/**
 * Checks `config`.
 * @param {unknown} config - The field, or undefined.
 * @param {string[]} problems - Collects what is wrong.
 * @returns {object} The configuration to add.
 */
function readConfig(config, problems) {
  if (config === undefined) return {};
  if (!isObject(config)) {
    problems.push(`config must be an object, not ${show(config)}`);
    return {};
  }
  const result = {};
  for (const [key, value] of Object.entries(config)) {
    // Not ignored like an unknown field: the plugin would be installed and then
    // not work, which is what the manifest is there to prevent.
    if (!Object.hasOwn(CONFIG_SECTIONS, key)) {
      const allowed = Object.keys(CONFIG_SECTIONS).join(', ');
      problems.push(`config has ${show(key)}, which a plugin cannot set. It can set: ${allowed}`);
      continue;
    }
    const { list, expects, accepts } = CONFIG_SECTIONS[key];
    if (list ? !Array.isArray(value) : !isObject(value)) {
      problems.push(`config.${key} must be ${list ? 'an array' : 'an object'}, not ${show(value)}`);
      continue;
    }
    const wrong = Object.entries(value).find(([name, item]) => !accepts(item, name));
    if (wrong) {
      const entry = list ? show(wrong[1]) : `${show(wrong[0])}: ${show(wrong[1])}`;
      problems.push(`config.${key} must hold ${expects}, not ${entry}`);
    } else if (Object.keys(value).length > 0) {
      result[key] = list ? [...new Set(value)] : { ...value };
    }
  }
  return result;
}

/**
 * Checks `import`.
 * @param {unknown} value - The field.
 * @param {string} packageName - The package the manifest is in.
 * @param {string[]} problems - Collects what is wrong.
 * @returns {{from: string, exported: string, local: string}} The import; meaningless after a problem.
 */
function readImport(value, packageName, problems) {
  if (!isObject(value)) {
    problems.push(`import must be an object, not ${show(value)}`);
    return { from: '', exported: '', local: '' };
  }
  const { from, named, default: defaultName } = value;
  // Another package would be imported without having been named by the user.
  if (typeof from !== 'string' || !isInside(from, packageName)) {
    problems.push(`import.from must be "${packageName}" or a path inside it, not ${show(from)}`);
  }
  if ((named === undefined) === (defaultName === undefined)) {
    problems.push('import must have either "named" or "default"');
  } else if (!isBindingName(named ?? defaultName)) {
    problems.push(
      `import.${named === undefined ? 'default' : 'named'} must be an identifier, not ${show(named ?? defaultName)}`,
    );
  }
  return { from, exported: named ?? 'default', local: named ?? defaultName };
}

/**
 * Checks `register`: the imported name, or a call of it with JSON arguments.
 *
 * JSON.parse is the whole grammar of the arguments. Text such as `1); evil(2`
 * closes the brackets it is wrapped in and is not JSON, and neither are template
 * literals, comments, identifiers and calls.
 * @param {unknown} value - The field.
 * @param {string} local - The imported name.
 * @param {string[]} problems - Collects what is wrong.
 * @returns {Array<unknown>|null} The arguments of the call, or null when there is no call.
 */
function readRegister(value, local, problems) {
  const expected = `register must be "${printable(local)}", or a call of it with JSON arguments`;
  const text = typeof value === 'string' && value.length <= MAX_LITERAL ? value.trim() : '';
  if (text === local) return null;
  if (!text.startsWith(`${local}(`) || !text.endsWith(')')) {
    problems.push(`${expected}, not ${show(value)}`);
    return null;
  }
  let args;
  try {
    args = JSON.parse(`[${text.slice(local.length + 1, -1)}]`);
  } catch {
    problems.push(`${expected}, not ${show(value)}`);
    return null;
  }
  const problem = literalProblem(args, 'register');
  if (problem) problems.push(problem);
  return args;
}

/**
 * Reads the `avenx-core` ranges: `peerRange` in the manifest and the package's
 * own `peerDependencies`. One of them is needed, and both count when both are there.
 * @param {unknown} peerRange - The field, or undefined.
 * @param {unknown} peerDependencies - The package's `peerDependencies`.
 * @param {string[]} problems - Collects what is wrong.
 * @returns {string[]} The ranges.
 */
function readRanges(peerRange, peerDependencies, problems) {
  if (peerRange !== undefined && !isObject(peerRange)) {
    problems.push(`peerRange must be an object such as { "avenx-core": "^1.0.0" }, not ${show(peerRange)}`);
    return [];
  }
  const own = peerRange?.['avenx-core'];
  const peer = isObject(peerDependencies) ? peerDependencies['avenx-core'] : undefined;
  if (own !== undefined && !isRange(own)) {
    problems.push(`peerRange["avenx-core"] must be a version range, not ${show(own)}`);
    return [];
  }
  if (own === undefined && !isRange(peer)) {
    problems.push(
      peer === undefined
        ? 'peerRange["avenx-core"] is missing, and the package has no peerDependencies["avenx-core"] either'
        : `peerDependencies["avenx-core"] is ${show(peer)}, which is not a version range. Set peerRange["avenx-core"]`,
    );
    return [];
  }
  return [...new Set([own, peer].filter(isRange))].map((range) => range.trim().replace(/\s+/g, ' '));
}

/**
 * Checks an optional field.
 * @param {object} fields - The object that may have it.
 * @param {string} at - Its path, for the message.
 * @param {string} expects - What it should be.
 * @param {function(unknown): boolean} accepts - Whether a value is right.
 * @param {string[]} problems - Collects what is wrong.
 * @returns {any} The value, or null when it is absent or wrong.
 */
function readOptional(fields, at, expects, accepts, problems) {
  const value = fields[at.split('.').pop()];
  if (value === undefined) return null;
  if (accepts(value)) return value;
  problems.push(`${at} must be ${expects}, not ${show(value)}`);
  return null;
}

/**
 * Whether a value is a web address that can be printed as it is.
 * @param {unknown} value - The value.
 * @returns {boolean} True for an `https:` address without credentials.
 */
function isWebAddress(value) {
  if (typeof value !== 'string' || !/^https:\/\/[\x21-\x7e]{1,300}$/.test(value)) return false;
  try {
    const { username, password } = new URL(value);
    return username === '' && password === '';
  } catch {
    return false;
  }
}

/**
 * Reads and checks the plugin manifest in a package.json.
 *
 * Fields it does not know are ignored, so that a manifest can use a field a
 * later version adds. A field it knows has to be right.
 * @param {object} manifest - The parsed package.json.
 * @returns {{wiring: PluginWiring}|{problems: string[]}|{missing: true}} The wiring, every
 *   problem starting with the field's name, or `missing` when the package has no manifest.
 */
export function readPluginManifest(manifest) {
  const avenx = manifest.avenx;
  if (avenx === undefined || (isObject(avenx) && avenx.plugin === undefined)) return { missing: true };
  const fields = isObject(avenx) ? avenx.plugin : avenx;
  if (!isObject(fields)) return { problems: [`avenx.plugin must be an object, not ${show(fields)}`] };

  const problems = [];
  const version = parseVersion(manifest.version)?.text;
  if (!version) problems.push(`the package's version is ${show(manifest.version)}, which is not a version`);
  if (typeof fields.name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,49}$/.test(fields.name)) {
    problems.push(`name must be lower-case letters, digits and hyphens, not ${show(fields.name)}`);
  }

  const { from, exported, local } = readImport(fields.import, manifest.name, problems);
  // Without a name there is nothing to compare the call with.
  const args = isBindingName(local) ? readRegister(fields.register, local, problems) : null;
  const options = readOptional(fields, 'options', 'an object', isObject, problems);
  const optionsProblem = literalProblem(options, 'options');
  if (optionsProblem) problems.push(optionsProblem);

  const isModule = (specifier) =>
    typeof specifier === 'string' && (isInside(specifier, manifest.name) || isInside(specifier, 'avenx-core/runtime'));
  const sideEffectImports = readOptional(
    fields,
    'sideEffectImports',
    `an array of modules inside "${manifest.name}" or "avenx-core/runtime"`,
    (value) => Array.isArray(value) && value.length <= 20 && value.every(isModule),
    problems,
  );
  const detect = readOptional(fields, 'detect', 'an object', isObject, problems) ?? {};
  const wiring = {
    packageName: manifest.name,
    version,
    name: fields.name,
    from,
    exported,
    local,
    args,
    options: options && Object.keys(options).length > 0 ? options : null,
    factory: readOptional(detect, 'detect.factory', 'an identifier', isBindingName, problems),
    globalName: readOptional(detect, 'detect.global', 'an identifier', isBindingName, problems),
    sideEffectImports: [...new Set(sideEffectImports ?? [])],
    config: readConfig(fields.config, problems),
    coreRanges: readRanges(fields.peerRange, manifest.peerDependencies, problems),
    postInstall: readOptional(
      fields,
      'postInstall',
      'one line of at most 500 printable characters',
      (value) => typeof value === 'string' && value.length <= 500 && printable(value) === value,
      problems,
    ),
    guide: readOptional(fields, 'guide', 'an https:// address', isWebAddress, problems),
  };
  return problems.length > 0 ? { problems } : { wiring };
}

/**
 * Compares a plugin with the core a project has.
 * @param {PluginWiring} wiring - The plugin.
 * @param {string} coreVersion - The installed `avenx-core` version.
 * @returns {string|null} The mismatch, or null when they fit.
 */
export function versionMismatch(wiring, coreVersion) {
  const range = wiring.coreRanges.find((item) => satisfies(item, coreVersion) !== true);
  if (range === undefined) return null;
  const message = `${wiring.packageName} ${wiring.version} needs avenx-core ${range}, and this project has ${coreVersion}.`;
  if (!coreVersion.includes('-')) return message;
  return `${message} ${coreVersion} is a prerelease, which a range only accepts when it names one of the same version.`;
}
