import { CONFIG_ENUMS, CONFIG_SCHEMA } from './config.js';
import { LogLevels } from './core/runtime/AvenxLogger.js';

// Anchored: an enum or port may be a whole $VAR / ${VAR} reference, not text around one.
const ENV_REFERENCE = { type: 'string', pattern: '^\\$\\{?[A-Za-z_][A-Za-z0-9_]*\\}?$' };
// The loader's parseSize accepts the same spellings.
const SIZE = { anyOf: [{ type: 'string', pattern: '^\\s*(?=[\\d.]*[1-9])\\d+(\\.\\d+)?\\s*([kK]|[mM])?[bB]\\s*$' }, ENV_REFERENCE] };
// The loader's parseGrowth accepts the same spellings.
const GROWTH = { anyOf: [{ type: 'string', pattern: '^\\s*\\d+(\\.\\d+)?\\s*(%|([kK]|[mM])?[bB])\\s*$' }, ENV_REFERENCE] };
const BUDGET = { anyOf: [...SIZE.anyOf, {
  type: 'object', additionalProperties: false, minProperties: 1,
  properties: {
    max: { ...SIZE, description: 'Largest size, the same as giving the size alone.' },
    growth: { ...GROWTH, description: 'Largest increase over the size baseline, as a percentage ("2%") or a size ("5kb").' },
  },
}] };
const STRING_LIST = { type: 'array', items: { type: 'string', minLength: 1 } };

/**
 * Describe a string enumeration, allowing the loader's environment interpolation.
 * @param {string[]} values - Canonical values offered by the editor.
 * @returns {object} A JSON Schema property.
 */
function enumeration(values) {
  return { anyOf: [{ enum: values }, ENV_REFERENCE] };
}

// Types and help belong here; the loader's CONFIG_SCHEMA owns every key. The
// generator refuses missing or obsolete metadata rather than silently drifting.
const FIELDS = {
  $schema: { type: 'string', description: 'Editor schema reference; ignored by the compiler.' },
  srcDir: { type: 'string', minLength: 1, default: 'src', description: 'Relative application source directory.' },
  distDir: { type: 'string', minLength: 1, default: 'dist', description: 'Relative build output directory.' },
  templatesDir: { type: 'string', minLength: 1, default: '.avenxtemplates', description: 'Relative directory for scaffold overrides.' },
  'scaffold.test': { type: 'boolean', default: false, description: 'Generate colocated component tests unless --no-test is supplied.' },
  'scaffold.style': { type: 'boolean', default: true, description: 'Generate component and page stylesheets unless --no-style is supplied.' },
  'scaffold.template': { type: ['string', 'null'], default: null, description: 'Default custom scaffold template; --template takes precedence.' },
  'scaffold.componentsDir': { type: ['string', 'null'], pattern: '\\S', description: 'Folder for generated components, relative to the project root and inside srcDir; --dir takes precedence.' },
  mode: { ...enumeration(['production', 'development']), default: 'production', description: 'Build mode; command-line mode flags take precedence.' },
  outputName: { type: 'string', minLength: 1, default: 'bundle', description: 'Base filename for generated assets, without an extension.' },
  voidTags: { ...STRING_LIST, default: [], description: 'Additional self-closing element names.' },
  'i18n.defaultLocale': { type: 'string', pattern: '\\S', description: 'Locale whose missing template translations fail the build.' },
  'i18n.locales': {
    type: 'object', minProperties: 1, propertyNames: { pattern: '\\S' },
    additionalProperties: { type: 'string', pattern: '\\S' },
    description: 'Local JSON file per locale, relative to the project root. Checked without bundling the files.',
  },
  templateGlobals: { ...STRING_LIST, default: [], description: 'Names supplied to templates by plugins.' },
  validationRules: { ...STRING_LIST, default: [], description: 'Validation rules registered outside the source directory.' },
  warnings: { type: 'object', additionalProperties: enumeration(CONFIG_ENUMS.severity), description: 'Warning severity overrides, keyed by canonical diagnostic code.' },
  treeShakeComponents: { type: 'boolean', default: true, description: 'Omit unused components from the bundle.' },
  codeSplitting: { type: 'boolean', default: false, description: 'Emit separate page chunks.' },
  preprocessors: { type: 'object', description: 'Template preprocessors; functions can only be configured through the JavaScript API.' },
  alias: { type: 'object', additionalProperties: { type: 'string' }, description: 'Import prefix to target path mappings.' },
  expressionCacheCapacity: { type: 'integer', minimum: 1, default: 1000, description: 'Maximum compiled-expression cache entries.' },
  sourceMap: { type: 'boolean', description: 'Generate source maps.' },
  sourcesContent: { type: 'boolean', default: true, description: 'Include original sources in source maps.' },
  incremental: { type: 'boolean', default: false, description: 'Reuse unchanged compilation units.' },
  bundleSizeWarningKb: { type: 'number', exclusiveMinimum: 0, default: 600, description: 'Size in kilobytes above which AVX_W01 reports a JavaScript or CSS asset.' },
  'budgets.total': { ...BUDGET, description: 'Largest raw size of all emitted JavaScript and CSS, such as "900kb", or an object with max and growth.' },
  'budgets.css': { ...BUDGET, description: 'Largest raw size of the emitted CSS, such as "40kb", or an object with max and growth.' },
  'budgets.pages': { type: 'object', additionalProperties: BUDGET, description: 'Largest raw size of everything a page loads, keyed by page name: the main bundle, the CSS and its own chunk.' },
  'budgets.warnAtPercent': { type: 'number', exclusiveMinimum: 0, maximum: 100, default: 90, description: 'Percentage of a budget above which AVX_W94 warns before it is exceeded; 100 turns the early warning off.' },
  'budgets.baseline': { type: 'string', pattern: '\\S', default: '.avenx/size-baseline.json', description: 'Size baseline that growth budgets compare with, relative to the project root or absolute. Written by avenx stats --save.' },
  'server.port': { anyOf: [{ type: 'integer', minimum: 0, maximum: 65535 }, ENV_REFERENCE], default: 3000, description: 'Development server port; 0 lets the operating system choose.' },
  'server.host': { type: 'string', minLength: 1, default: 'localhost', description: 'Development server bind address.' },
  'server.https': { type: 'boolean', default: false, description: 'Serve HTTPS using server.cert and server.key.' },
  'server.cert': { type: 'string', pattern: '\\S', description: 'Development TLS certificate path, relative to the project root or absolute.' },
  'server.key': { type: 'string', pattern: '\\S', description: 'Development TLS private-key path, relative to the project root or absolute.' },
  'server.liveReload': { type: 'boolean', default: true, description: 'Watch files and reload the browser.' },
  'server.open': { anyOf: [{ type: 'boolean' }, { type: 'string', minLength: 1 }], default: false, description: 'Open a browser on start; true opens the root, a string opens that URL fragment.' },
  'server.errorOverlay': { type: 'boolean', default: true, description: 'Display build diagnostics in the browser.' },
  'server.headers': { type: 'object', additionalProperties: { anyOf: [
    { type: 'string' }, { type: 'number' }, { type: 'array', items: { type: 'string' } },
  ] }, description: 'Custom development server response headers.' },
  'style.preprocessor': { ...enumeration(['none', 'sass', 'scss', 'less', 'postcss']), default: 'none', description: 'CSS preprocessor, installed separately when needed.' },
  'style.sourceMap': { type: 'boolean', description: 'Generate stylesheet source maps.' },
  'style.inlineSourceMap': { type: 'boolean', description: 'Embed stylesheet source maps.' },
  'style.dev': { type: 'boolean', description: 'Enable development stylesheet output.' },
  'debug.debugReactivity': { type: 'boolean', default: false, description: 'Log reactive dependency activity.' },
  'logging.level': { ...enumeration(Object.keys(LogLevels)), default: 'info', description: 'Minimum log severity.' },
  'logging.silent': { type: 'boolean', default: false, description: 'Suppress all logging.' },
  'hooks.prebuild': { type: 'string', description: 'Synchronous shell command run before a build.' },
  'hooks.postbuild': { type: 'string', description: 'Synchronous shell command run after a successful build.' },
  'trace.redact': { ...STRING_LIST, default: [], description: 'Property path patterns withheld from traces.' },
  'trace.maxNodes': { type: 'integer', minimum: 0, default: 0, description: 'Trace ring-buffer capacity; 0 uses the recorder default.' },
  'rewind.onConflict': { ...enumeration(CONFIG_ENUMS.onConflict), default: 'safe', description: 'Policy for conflicting state changes during rewind.' },
  'rewind.maxSnapshotItems': { type: 'integer', minimum: 1, default: 10000, description: 'Maximum snapshot collection items.' },
  'csp.strict': { type: 'boolean', default: false, description: 'Reject build output requiring unsafe-eval.' },
};

/**
 * Generate editor validation from the exact key set accepted by the loader.
 * @returns {object} A complete draft-07 JSON Schema.
 */
export function buildConfigSchema() {
  const used = new Set();
  const field = (name) => {
    if (!Object.hasOwn(FIELDS, name)) throw new Error(`Missing schema metadata for ${name}`);
    used.add(name);
    return FIELDS[name];
  };
  const properties = Object.fromEntries(CONFIG_SCHEMA.topLevel.map((name) => [name,
    CONFIG_SCHEMA[name] ? {
      type: 'object', additionalProperties: false,
      ...(name === 'i18n' ? { required: CONFIG_SCHEMA.i18n } : {}),
      properties: Object.fromEntries(CONFIG_SCHEMA[name].map((key) => [key, field(`${name}.${key}`)])),
    } : field(name),
  ]));
  for (const name of Object.keys(FIELDS)) {
    if (!used.has(name)) throw new Error(`Obsolete schema metadata for ${name}`);
  }
  return {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'Avenx project configuration',
    description: 'Generated by npm run generate:config-schema from CONFIG_SCHEMA. Do not edit by hand.',
    type: 'object', additionalProperties: false, properties,
  };
}
