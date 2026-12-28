/**
 * What `avenx add` knows about one official plugin.
 * @typedef {object} OfficialPlugin
 * @property {string} id - The name typed after `avenx add`.
 * @property {string} packageName - The npm package.
 * @property {string} description - One line for `avenx add --list`.
 * @property {string} since - The first version published in step with `avenx-core`.
 * @property {string} plugin - The export passed to `app.use()`.
 * @property {string} factory - The export that returns a configured plugin.
 * @property {string} globalName - The global the plugin's script build defines.
 * @property {string[]} sideEffectImports - Modules `main.app.js` has to import besides the plugin.
 * @property {function(string): string[]} options - Lines of the starting options object, given the
 *   quote character. An empty list means the plugin needs none.
 * @property {object} config - What `avenx.config.json` needs: arrays are added to, objects are filled in.
 * @property {string} guide - The plugin's guide.
 * @property {string} next - The step only the author can do.
 */

/**
 * The official plugins an application registers with `app.use()`.
 *
 * This table is the only place the CLI keeps their wiring. `@avenx/vite` is
 * official too but does not belong here: it is a Vite build plugin that goes in
 * `vite.config.js`, and there is nothing to register on an application.
 * test/unit/addPluginRegistry.test.js compares every row with the plugin's own
 * package.json and exports.
 * @type {ReadonlyArray<Readonly<OfficialPlugin>>}
 */
export const OFFICIAL_PLUGINS = Object.freeze([
  {
    id: 'persistence',
    packageName: '@avenx/persistence',
    description: 'Bridge state that survives a page reload',
    since: '1.0.0-rc.1',
    plugin: 'avenxPersistence',
    factory: 'createAvenxPersistence',
    globalName: 'AvenxPersistence',
    sideEffectImports: [],
    options: () => [],
    config: {},
    guide: 'https://docs.avenx-js.com/guides/persistence/',
    next: "Choose what to keep: return persist(this, { key: '<name>' }) from the setup() of each bridge to persist.",
  },
  {
    id: 'charts',
    packageName: '@avenx/charts',
    description: 'Reactive SVG line, bar and area charts',
    since: '1.0.0-rc.1',
    plugin: 'avenxCharts',
    factory: 'createAvenxCharts',
    globalName: 'AvenxCharts',
    // The chart components are not compiled from the project's source, so they
    // need the string renderer a compiled application otherwise leaves out.
    sideEffectImports: ['avenx-core/runtime/string-renderer'],
    options: () => [],
    // Charts are registered at runtime, where the compiler cannot see them.
    config: { warnings: { AVX_W46: 'off' } },
    guide: 'https://docs.avenx-js.com/guides/charts/',
    next: 'Add a chart to a page: <ChartLine title="Sales" :data="sales" x="month" y="value" />.',
  },
  {
    id: 'i18n',
    packageName: '@avenx/i18n',
    description: 'Translations and number, date and time formatting that follow the locale',
    since: '1.0.0-rc.1',
    plugin: 'avenxI18n',
    factory: 'createAvenxI18n',
    globalName: 'AvenxI18n',
    sideEffectImports: [],
    options: (quote) => [`locale: ${quote}en${quote},`, `fallbackLocale: ${quote}en${quote},`, 'messages: { en: {} },'],
    config: { templateGlobals: ['t', 'tHtml', 'n', 'd', 'rel', 'locale', '$i18n'] },
    guide: 'https://docs.avenx-js.com/guides/i18n/',
    next: 'Set your locales and add your messages in the app.use(avenxI18n, …) options.',
  },
]);

/**
 * Finds an official plugin by its short name or its package name.
 * @param {string} name - The name as typed.
 * @returns {Readonly<OfficialPlugin>|undefined} The table row.
 */
export function findPlugin(name) {
  return OFFICIAL_PLUGINS.find((plugin) => plugin.id === name || plugin.packageName === name);
}
