/**
 * What the CLI knows about an official plugin before it has read its manifest.
 * @typedef {object} OfficialPlugin
 * @property {string} id - The name typed after `avenx add`.
 * @property {string} packageName - The npm package.
 * @property {string} description - One line for `avenx add --list`.
 * @property {string} since - The first version published in step with `avenx-core`.
 * @property {string} guide - The plugin's guide, for when its manifest cannot be read.
 */

/**
 * The official plugins an application registers with `app.use()`.
 *
 * This is a list of short names, not of wiring: how a plugin is imported,
 * registered and configured is in the `avenx.plugin` manifest of its own
 * package.json, exactly as for anybody else's plugin (see manifest.js).
 * `@avenx/vite` is official too but does not belong here: it is a Vite build
 * plugin that goes in `vite.config.js`, and there is nothing to register on an
 * application.
 * @type {ReadonlyArray<Readonly<OfficialPlugin>>}
 */
export const OFFICIAL_PLUGINS = Object.freeze([
  {
    id: 'persistence',
    packageName: '@avenx/persistence',
    description: 'Bridge state that survives a page reload',
    since: '1.0.0-rc.1',
    guide: 'https://docs.avenx-js.com/guides/persistence/',
  },
  {
    id: 'charts',
    packageName: '@avenx/charts',
    description: 'Reactive SVG line, bar and area charts',
    since: '1.0.0-rc.1',
    guide: 'https://docs.avenx-js.com/guides/charts/',
  },
  {
    id: 'i18n',
    packageName: '@avenx/i18n',
    description: 'Translations and number, date and time formatting that follow the locale',
    since: '1.0.0-rc.1',
    guide: 'https://docs.avenx-js.com/guides/i18n/',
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
