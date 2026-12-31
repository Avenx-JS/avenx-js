---
title: 'Configuration'
description: 'Configure Avenx-JS project paths, template overrides, and the local development server.'
---

Avenx-JS reads optional project settings from `avenx.config.json` in the project root. When the file is missing, the CLI uses the default values below.

```json avenx-build
{
  "srcDir": "src",
  "distDir": "dist",
  "templatesDir": ".avenxtemplates",
  "server": {
    "port": 3000,
    "host": "localhost",
    "liveReload": true,
    "errorOverlay": true
  },
  "treeShakeComponents": true,
  "voidTags": []
}
```

## Editor validation

`avenx init` adds a local JSON Schema reference. For an existing project with
`avenx-core` installed, add this property to `avenx.config.json`:

```json avenx-build
{
  "$schema": "./node_modules/avenx-core/schema/avenx.config.schema.json"
}
```

Editors that support JSON Schema can complete keys, explain options and flag
unknown keys, wrong types and invalid enum values. The compiler ignores the
reference. The schema is bundled with the installed version, so it works offline
and stays aligned with that project's loader. Environment references such as
`"${PORT}"` are supported where the loader converts them.

Contributors regenerate it with `npm run generate:config-schema`; packaging does
this automatically. The test suite checks its key set against `CONFIG_SCHEMA`
and validates a real `avenx init` scaffold. SchemaStore registration is a separate
publication step; this local reference works without it.

## Options

| Option                    | Type                   | Default             | Rules                                                                                                                                                                                                                                                                                                          |
| ------------------------- | ---------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$schema`                 | `string`               | unset               | Local path or URI to the JSON Schema definition for editor validation and autocomplete. Deliberately inert: ignored by compiler and runtime.                                                                                                                                                                   |
| `mode`                    | `string`               | `"production"`      | Build mode: `"production"` or `"development"`. Overridden by `--dev` / `--prod`; `avenx serve` and `avenx watch` default to development. See [Build modes](#build-mode-mode).                                                                                                                                  |
| `srcDir`                  | `string`               | `"src"`             | Non-empty relative path to application source files.                                                                                                                                                                                                                                                           |
| `distDir`                 | `string`               | `"dist"`            | Non-empty relative path where compiled output is written.                                                                                                                                                                                                                                                      |
| `outputName`              | `string`               | `"bundle"`          | Base name used for generated JavaScript and CSS bundles. The compiler generates <outputName>.js and <outputName>.css. Must be a non-empty filename without an extension.                                                                                                                                       |
| `templatesDir`            | `string`               | `".avenxtemplates"` | Non-empty relative path for local generator template overrides.                                                                                                                                                                                                                                                |
| `scaffold.test`           | `boolean`              | `false`             | Generate a colocated component test by default; `--no-test` skips it.                                                                                                                                                                                                                                          |
| `scaffold.style`          | `boolean`              | `true`              | Generate component and page stylesheets by default; `--no-style` skips them.                                                                                                                                                                                                                                  |
| `scaffold.template`       | `string` or `null`     | `null`              | Default custom template name; an explicit `--template` takes precedence.                                                                                                                                                                                                                                     |
| `scaffold.componentsDir`  | `string` or `null`     | unset               | Folder components are generated in, relative to the project root and inside `srcDir`; an explicit `--dir` takes precedence.                                                                                                                                                                                  |
| `alias`                   | `object`               | `{}`                | Maps import path prefixes to target paths. See [Path aliases](#path-aliases-alias).                                                                                                                                                                                                                            |
| `server.port`             | `number`               | `3000`              | Valid TCP port from `0` to `65535`. Applies to `avenx serve` only; deliberately inert during `avenx build`.                                                                                                                                                                                                    |
| `server.host`             | `string`               | `"localhost"`       | Non-empty host name or address for the local dev server. Applies to `avenx serve` only; deliberately inert during `avenx build`.                                                                                                                                                                               |
| `server.https`            | `boolean`              | `false`             | Serve HTTPS using the supplied development certificate and key. Applies to `avenx serve` only; deliberately inert during `avenx build`. See [HTTPS for device testing](/cli-reference/commands/#https-for-device-testing).                                                                                     |
| `server.cert`             | `string`               | unset               | Non-empty certificate file path, relative to the project root or absolute. Required when serving HTTPS. Applies to `avenx serve` only; deliberately inert during `avenx build`.                                                                                                                                |
| `server.key`              | `string`               | unset               | Non-empty private-key file path, relative to the project root or absolute. Required when serving HTTPS. Applies to `avenx serve` only; deliberately inert during `avenx build`.                                                                                                                                |
| `server.liveReload`       | `boolean`              | `true`              | Enables file watching, automatic browser reloads, and inspection script injection. Applies to `avenx serve` only; deliberately inert during `avenx build`.                                                                                                                                                     |
| `server.open`             | `boolean` or `string`  | `false`             | Opens a browser when `avenx serve` starts. `true` opens the root; a string opens that URL fragment, for example `"/orders/4312"` or `"#/orders/4312"`. The value is a URL, so a router `prefix` is not added. Applies to `avenx serve` only.                                                                                                                                    |
| `server.errorOverlay`     | `boolean`              | `true`              | Shows build diagnostics as an overlay in the browser while `avenx serve` runs. Requires `server.liveReload`. Applies to `avenx serve` only; deliberately inert during `avenx build` (no overlay code is emitted into build output). See [Build error overlay](#build-error-overlay-servererroroverlay).        |
| `server.headers`          | `object`               | `{}`                | Custom HTTP response headers added to every dev-server response. Applies to `avenx serve` only; deliberately inert during `avenx build`. See [Dev-server response headers](#dev-server-response-headers-serverheaders).                                                                                        |
| `hooks.prebuild`          | `string`               | `undefined`         | Synchronous shell command executed before the compiler builds. See [Build lifecycle hooks](#build-lifecycle-hooks-hooks).                                                                                                                                                                                      |
| `hooks.postbuild`         | `string`               | `undefined`         | Synchronous shell command executed after a successful compiler build. See [Build lifecycle hooks](#build-lifecycle-hooks-hooks).                                                                                                                                                                               |
| `trace.redact`            | `string[]`             | `[]`                | Property-path patterns redacted from causal trace recordings. See [Causality trace settings](#causality-trace-settings-trace).                                                                                                                                                                                 |
| `trace.maxNodes`          | `number`               | `0`                 | Maximum number of nodes retained in the trace ring buffer (defaults to 5000 in recorder). See [Causality trace settings](#causality-trace-settings-trace).                                                                                                                                                     |
| `debug.debugReactivity`   | `boolean`              | `false`             | Enables verbose reactivity dependency tracking and watcher execution logging to the browser console during development.                                                                                                                                                                                        |
| `treeShakeComponents`     | `boolean`              | `true`              | Removes unused components from the compiled bundle during compilation. Set to `false` to compile all discovered components.                                                                                                                                                                                    |
| `codeSplitting`           | `boolean`              | `false`             | Emits every page under `src/pages/` as its own chunk in `<distDir>/pages/`, fetched on first navigation, instead of bundling it into `<outputName>.js`. `avenx build --code-splitting` sets it for one build. See [Code splitting](#code-splitting-codesplitting).                                             |
| `voidTags`                | `string[]`             | `[]`                | Extra tag names the compiler treats as void (self-closing), in addition to the built-in HTML void tags (`img`, `br`, `input`, etc.). Each entry must be a non-empty string.                                                                                                                                    |
| `preprocessors`           | `function` or `object` | `{}`                | Synchronous template transform, or a map of transforms keyed by template language. Functions must be supplied from JavaScript, not JSON. See [Template preprocessors](#template-preprocessors-preprocessors).                                                                                                  |
| `templateGlobals`         | `string[]`             | `[]`                | Identifiers a plugin publishes into every component's template scope through `app.mixin()`. Declaring them lets template validation accept `{{ t('home.title') }}` without weakening the check for anything else. See [Plugin-provided template globals](#plugin-provided-template-globals).                   |
| `validationRules`         | `string[]`             | `[]`                | Names of [validation rules](/core-concepts/form-validation/#where-the-compiler-looks-for-rules) registered where the compiler does not look, such as in an installed plugin, so that `AVX_W90` does not report them. |
| `warnings`                | `object`               | `{}`                | Map of warning codes, categories, or named accessibility rules to severity overrides (`"off"`, `"ignore"`, `"warn"`, or `"error"`).                                                                                                                                                                            |
| `expressionCacheCapacity` | `number`               | `1000`              | Sets the maximum capacity of the compiled-expression cache, the cache of parsed expressions a build holds. Must be a positive integer. A larger capacity keeps more parsed expressions between builds, which can reduce recompilation at the cost of memory.                                                   |
| `sourcesContent`          | `boolean`              | `true`              | Includes original source code in generated source maps. Set to `false` to omit the original source content.                                                                                                                                                                                                    |
| `bundleSizeWarningKb`     | `number`               | `600`               | Size in kilobytes above which `AVX_W01` reports a JavaScript or CSS asset. Must be greater than zero. |
| `budgets`                 | `object`               | —                   | Size and growth limits a production build must stay within: `total`, `css`, and one per page. See [Size budgets](#size-budgets-budgets). |
| `incremental`             | `boolean`              | `false`             | Lets `avenx serve`, `avenx watch` and `avenx check --watch` reuse the compilation of a file that has not changed, so a rebuild after one edit does not recompile the project. Deliberately inert during `avenx build` (which always runs cold). See [Incremental rebuilds](#incremental-rebuilds-incremental). |
| `csp.strict`              | `boolean`              | `false`             | Refuses to emit anything that would need `script-src 'unsafe-eval'`, in a development build as well as a production one. See [CSP-strict builds](#csp-strict-builds-cspstrict).                                                                                                                                |

Source, output and template directory options must be relative paths. The TLS certificate and key also accept absolute paths.

### Changing the expression cache capacity at runtime

`expressionCacheCapacity` is read from the configuration when a build starts. A program that drives the compiler itself can set the same capacity at runtime with `setExpressionCacheCapacity(capacity)` from `avenx-core/runtime`. It resizes the compiled-expression cache, the cache of parsed expressions the runtime keeps, for programs that want a different capacity than the configured build value.

## Scaffold defaults (`scaffold`)

Set the team's generator defaults in `avenx.config.json`:

```json avenx-build
{
  "scaffold": {
    "test": true,
    "style": false,
    "template": "house"
  }
}
```

`avenx generate component Card` now uses the `house` template, writes a colocated test, and omits the stylesheet and its `@css` references. Pages also respect `style`; components, pages, bridges and guards respect `template`. Template lookup still uses `templatesDir`.

Flags override these defaults: `--no-test` skips a configured test, `--with-test` enables it, `--no-style` skips a configured stylesheet, and `--template other` selects another template. If both test flags are supplied, `--no-test` wins. Omitting the group keeps the existing defaults.

`componentsDir` names the folder components are generated in when `--dir` is not given. It is read from the project root and has to be inside `srcDir`: with `"componentsDir": "src/ui"`, `avenx generate component Card` writes `src/ui/card/` and imports it from there in `main.app.js`, and `avenx destroy` and `avenx generate test` look for components there. Bridges, guards, and pages keep their own folders.

## Mode-specific and inert options

Several configuration options are intentionally scoped to specific commands or tooling workflows, and are deliberately inert in other modes:

- **`$schema`**: Editor-only JSON Schema metadata. Ignored by both the build compiler and the runtime.
- **`server.*` (`port`, `host`, `https`, `cert`, `key`, `liveReload`, `errorOverlay`, `headers`)**: Local development server configuration. These options take effect exclusively when running `avenx serve`; they are completely inert during `avenx build`, and no dev-server scripts or overlay artifacts are emitted into production bundles.
- **`incremental`**: Compilation cache optimization for long-lived processes (`avenx serve`, `avenx watch`, and `avenx check --watch`). Deliberately inert during `avenx build`, which always executes a fresh cold build to ensure clean, deterministic artifacts.

## Template preprocessors (`preprocessors`)

`preprocessors` transforms template source before parsing. Supply a synchronous function `(source, { filePath, lang }) => html`, or an object containing such functions. A function must return a string; a Promise or another return type leaves the template content unchanged. A thrown error produces a compiler warning.

Functions cannot be written in `avenx.config.json`, and strings naming modules are not imported automatically. Import the transform in a JavaScript build script and pass it to the compiler:

```javascript
// build.mjs, run from the project root with node build.mjs
import AvenxCompiler from 'avenx-core';

const compiler = new AvenxCompiler({
  preprocessors: {
    template(source, { filePath, lang }) {
      return source.replaceAll('<app-banner />', '<header>Welcome</header>');
    },
  },
});
compiler.build();
```

For `<template lang="pug">...</template>`, the compiler passes the inner content and `lang: 'pug'`, selecting `preprocessors.pug` or `preprocessors['.pug']` first. Otherwise it tries `template`, `html`, then `default`. If no entry matches and the map has exactly one entry, that entry is used. A single function applies to every template. Without a language wrapper, `lang` is `null`.

This is separate from `style.preprocessor`, which selects a CSS processor such as Sass or Less. See [Compiler preprocessors](/guides/plugin-authoring/#6-compiler-preprocessors) for a plugin integration example.

## Path aliases (`alias`)

Use `alias` to map import path prefixes to target directories. The value is an object whose keys are alias prefixes and whose values are target paths:

```json avenx-build
{
  "alias": {
    "@": "src",
    "@components": "src/components"
  }
}
```

Imports using those prefixes are resolved through the configured target:

```javascript
import Header from '@/components/Header.js';
import Button from '@components/Button.js';
```

An import matches an alias only when it is an exact match for the alias key or starts with that key followed by `/`. For example, `@components/Button.js` matches `@components`, while `@componentsButton.js` does not.

Relative alias targets are resolved from the project root. Absolute target paths are used as-is, and imports that match no alias are left unchanged.

The `alias` value itself must be an object. Using a string, array, `null`, or another non-object value causes configuration loading to fail with:

```text
alias must be an object
```

The `.vscode/jsconfig.json` scaffolded by `avenx init` does not currently add `compilerOptions.paths` entries for aliases, so configuring an Avenx alias does not automatically configure editor path suggestions or autocomplete.

## Incremental rebuilds (`incremental`)

Every rebuild recompiles the whole project by default. Editing one line of one
component costs what a cold build costs, and it grows with the project.

Setting `incremental` to `true` lets the long-lived commands — `avenx serve`,
`avenx watch` and `avenx check --watch` — reuse the compilation of any file whose
inputs have not changed:

```json avenx-build
{
  "incremental": true
}
```

On a 300-component project this makes a rebuild after a one-line edit about 1.6x
faster than a cold build, and the gap widens as the project grows
(`npm run bench` reports the current numbers). Each watch cycle prints how long
it took, so the effect is visible rather than claimed.

### What it does not change

`avenx build` is never incremental, whatever this option says. A production
artifact must not depend on the state of an in-memory cache, so a build always
starts cold — which is also why the cache is never written to disk.

A rebuild's output is identical to a cold build's, byte for byte, including the
source maps, the trace sidecar and the Atlas. Warnings are reported on a reused
file exactly as they were on a compiled one, so `check --watch` cannot disagree
with itself between passes.

### What invalidates it

A file is recompiled when its own source changes, when its stylesheet changes, or
when anything it resolves against changes: a bridge's declared surface, the set of
component names in the project, the route parameters of a page, the build mode,
`avenx.config.json`, or the compiler itself. Adding, renaming or deleting any file
changes the set of component names, so the rebuild that follows is a full one.

### Why it is off by default

The option exists so that projects can adopt it deliberately. Reusing a previous
compilation is only safe while the cache key covers everything a unit was derived
from, and the test that demonstrates that — an edit sequence whose incremental
output is compared byte for byte against a cold build at every step — is younger
than the code it checks. It will default to `true` once it has run for a while.

## Plugin-provided template globals

A plugin installed with `app.use()` can publish helpers into every component's
template scope — that is what `app.mixin()` does, and it is how
[`@avenx/i18n`](/guides/i18n) makes `t()` available everywhere without an
import in each file.

The compiler cannot see that. It reads your source, not your running
application, so a template calling a name it never saw declared is reported as
an undeclared reference (`AVX_W03`). `templateGlobals` is where a project says
which names a plugin provides:

```json avenx-build
{
  "templateGlobals": ["t", "tHtml", "n", "d", "rel", "locale", "$i18n"]
}
```

Every other identifier in the template is still checked, which is the point of
declaring the names rather than switching `AVX_W03` off.

## CSP-strict builds (`csp.strict`)

A production build already needs no `'unsafe-eval'`: every template
expression, directive binding, list key, inline handler and `<action>` body is
compiled to a real JavaScript function at build time, and the expression
interpreter that used to evaluate them is not in the bundle. A _development_
build does carry it, so that a template you are still editing keeps rendering
when it contains something the compiler could not compile — and the interpreter
is the framework's last `new Function`.

If a development build has to run under the same policy as production — a
browser extension, an Electron renderer with a hardened CSP, a staging
environment that mirrors the production headers — turn on CSP-strict mode:

```json avenx-build
{
  "csp": {
    "strict": true
  }
}
```

`avenx build --csp-strict` sets it for one invocation, and the Vite plugin takes
it as `avenxVite({ csp: { strict: true } })`.

### What it changes

1. **A development build leaves the interpreter out**, which is what removes
   `new Function` from it. The bundle is around 80 KB smaller (18 KB gzipped).
2. **An expression the compiler could not turn into a function fails the
   build** with `AVX_C31`, in development as well as production, naming the
   component, the file, the line and the reason. It never falls back silently,
   because the fallback is the interpreter.
3. **The emitted bundle is parsed, and refused if it can still evaluate
   source** — `eval`, the `Function` constructor or a `with` statement, from
   anywhere in the graph, your own modules and dependencies included. That is
   `AVX_C32`, and nothing is written when it fires.

The third check is the one that is worth something even in production, where
the first two change nothing: it is a statement about the file a browser
downloads rather than about what the compiler meant to link.

### What it does not change

The default build path. With the option off — which is the default — output is
byte-identical to a build from before the option existed, and a production
build produces the same bytes whether it is on or off.

It is also not about styles. A component stylesheet is mounted as a `<style>`
element the runtime creates, so an Avenx page needs `style-src 'self'
'unsafe-inline'` in every mode, or a per-response nonce passed to
`Avenx.styleMountManager.setCspNonce()`. The [deployment
guide](/guides/deployment#content-security-policy-csp) has the directives for
each mode.

## Build mode (`mode`)

`avenx build` produces a production build by default: it bundles the minified runtime and writes the CSS source map as a separate linked file. Development builds bundle the readable runtime and inline the CSS source map instead.

Pin the mode in `avenx.config.json` when a project should always build one way:

```json avenx-build
{
  "mode": "production"
}
```

Resolution order, first match wins:

1. `--dev` / `--prod` on the command line.
2. `mode` in `avenx.config.json`.
3. `NODE_ENV=development`.
4. The command's default — development for `avenx serve` and `avenx watch`, production for everything else.

The active mode is printed in the build header, so it is never ambiguous which one ran:

```text
--- Avenx-JS Compiler (production) ---
```

Both modes compile the same application and link the same framework, while a development build additionally carries the expression interpreter (which requires `'unsafe-eval'` unless `--csp-strict` is enabled) and the statement sources used by diagnostics. Because a production build omits them, it refuses expressions the interpreter would have run (`AVX_C27`) and reports some diagnostics (e.g. `AVX_R09`) in less detail. See the [deployment guide](/guides/deployment#build-modes) for the full comparison.

## Custom void tags

If your templates use custom or web-component tags that are always self-closing by convention (e.g. `<my-video>` without a trailing slash), list them under `voidTags` so the compiler doesn't wait for a closing tag that will never arrive:

```json avenx-build
{
  "voidTags": ["my-video", "custom-icon"]
}
```

Tags written with an explicit self-closing slash, like `<my-video />`, are already parsed correctly without any configuration — `voidTags` is only needed for the no-slash convention.

## Tree Shaking Components

By default, Avenx-JS removes components that are not referenced by your application during compilation. This helps reduce the final bundle size and improves application performance.

If your project loads components dynamically or registers components through plugins, you may want to disable component tree shaking.

### Configuration

```json avenx-build
{
  "treeShakeComponents": false
}
```

### Behavior

When `treeShakeComponents` is:

| Value   | Behavior                                                                                          |
| ------- | ------------------------------------------------------------------------------------------------- |
| `true`  | Only components referenced by pages or other used components are included in the compiled bundle. |
| `false` | All discovered components are compiled, even if they are not referenced directly.                 |

In most applications, the default value of `true` should be used. Disable tree shaking only when your application depends on components that cannot be detected during compilation.

## Code splitting (`codeSplitting`)

By default `avenx build` writes one script, `<distDir>/<outputName>.js`, with every page class in it. With `codeSplitting` on, each page under `src/pages/` becomes its own ES module chunk that the browser fetches the first time the router navigates to it, so the initial download carries the runtime, the components and `main.app.js` but no page.

### Configuration

```json avenx-build
{
  "codeSplitting": true
}
```

`avenx build --code-splitting` (alias `--split`) turns it on for one build without touching the config. The config value is read by every command that compiles, so `avenx serve` and `avenx watch` build split output too; the flag is accepted by `avenx build` only.

### What it emits

For a project with `src/pages/home.page.js` and `src/pages/admin/users.page.js`, the default `outputName` and `distDir` produce:

```text
dist/
├── bundle.js
├── bundle.css
├── bundle.css.map
└── pages/
    ├── home.page.js
    └── admin/
        └── users.page.js
```

- **One chunk per page**, at `<distDir>/pages/<path>`, where `<path>` is the page's path under `src/pages/`, subdirectories included. The chunk name does not depend on `outputName`: with `"outputName": "app"` the bundle is `dist/app.js` and the chunks are still `dist/pages/*.page.js`.
- **Each chunk is an ES module** that uses top-level `await` and exports the page class as its default export. In production it is minified like the bundle.
- **The bundle contains no page class.** Where an unsplit build imports and registers each page, a split build registers a loader:

  ```javascript
  app.registerPage('Home', () => import('./pages/home.page.js'));
  app.registerPage('Users', () => import('./pages/admin/users.page.js'));
  ```

  The router calls the loader on the first navigation to that page and keeps the loaded class in its place, so each chunk is fetched once.

- **Styles are not split.** A page's `.page.css` is still compiled into `<outputName>.css`, so the stylesheet link in `index.html` does not change.

The build lists the chunks under **Asset sizes** with the other output files.

### How `index.html` loads them

Nothing changes in `index.html`: it loads `<distDir>/<outputName>.js` with the same `<script src>` tag as an unsplit build. The browser resolves the `./pages/...` specifier against the bundle's own URL, so the chunks are fetched from `<distDir>/pages/` wherever the bundle is served from, and `<distDir>` has to be deployed as one tree. A chunk reads the runtime from the `Avenx` global the bundle installs, so the bundle must have run before a chunk is evaluated; registering the loaders from the bundle guarantees that order.

### What it does not change

Page names, routes and `initRouter` are the ones of an unsplit build. Components and bridges are never split: they are bundled into `<outputName>.js` whichever pages use them. A dynamic `import()` in your own code is still bundled eagerly, as described in [Dynamic imports, and code splitting](/guides/deployment#dynamic-imports-and-code-splitting).

## Size budgets (`budgets`)

A budget is a size limit that `avenx build` enforces: a production build that exceeds one fails with [`AVX_W94`](/troubleshooting/errors#avx_w94--compiler_bundle_budget). There are no budgets by default.

```json avenx-build
{
  "codeSplitting": true,
  "budgets": {
    "total": "900kb",
    "css": "60kb",
    "pages": {
      "Home": "750kb"
    },
    "warnAtPercent": 90
  }
}
```

| Option                  | What it limits                                                                                                      |
| :---------------------- | :------------------------------------------------------------------------------------------------------------------ |
| `budgets.total`         | Every JavaScript and CSS file of the build, each counted once.                                                      |
| `budgets.css`           | The stylesheet.                                                                                                     |
| `budgets.pages`         | What each page loads, keyed by the page's name (`UserProfile`) or its file name without `.page.js` (`user-profile`). |
| `budgets.warnAtPercent` | Share of a budget, in percent, above which the build warns before the limit is reached. Defaults to `90`; `100` turns the early warning off. |
| `budgets.baseline`      | The file [growth budgets](#growth-budgets) compare with, relative to the project root or absolute. Defaults to `.avenx/size-baseline.json`. |

`total`, `css` and each page take either a size, or an object with `max` (the same size), `growth` (see [Growth budgets](#growth-budgets)) or both.

A size is a string with a unit, `b`, `kb` or `mb`, such as `"250kb"` or `"1.5mb"`. A kilobyte is 1024 bytes, as in the rest of the build output. An invalid size stops every command when the configuration is loaded, with the key that holds it. A size equal to the limit is within it.

### What is measured

**Raw size.** Budgets are compared with the size of the emitted files, not the gzipped size. Like `bundleSizeWarningKb`, that keeps the result the same whichever compressor version a machine has. The gzipped size, with each file compressed on its own, is printed beside every measurement. Source maps and the `.json` files beside the bundle are not counted.

**A page is charged for everything a first visit to it downloads**: `<outputName>.js`, `<outputName>.css`, its own chunk when [`codeSplitting`](#code-splitting-codesplitting) is on, and the chunk of the `layout` its route names. A page used with several layouts is charged for the largest one. This has three consequences:

- Code shared between pages, the Avenx runtime included, counts in full for every page, so page sizes do not add up to `total`. A component that only one page uses is still in the main bundle, and counts for every page.
- Without `codeSplitting` every page is in the main bundle, so all pages measure the same. Turn it on before giving pages different budgets.
- A layout is read from the route table in `main.app.js`. One that is not written there as a literal name is not charged.

Run `avenx build` and then `avenx stats` to see the current sizes before you choose limits.

### What each build does

| Build                                                     | Exceeded budget                                                    | Past `warnAtPercent`  |
| :-------------------------------------------------------- | :----------------------------------------------------------------- | :-------------------- |
| `avenx build`                                             | **Fails**, naming the size, the overage and the largest contributors | Warns                 |
| `avenx build --dev`, `avenx serve`, `avenx watch`         | Listed under **Size budgets** in the output, never fails           | Listed, never fails   |
| `avenx serve --prod`, `avenx watch --prod`                | Warns, never fails                                                 | Warns                 |

A development bundle is not minified and carries the expression interpreter, so it is much larger than what ships. That is why it is listed without a warning.

A build that fails on a budget writes nothing to `distDir`: the files of the last successful build stay there, and the `postbuild` hook does not run.

A key under `budgets.pages` that matches no page is reported by every build, because its budget would otherwise never be checked.

### Severity

`AVX_W94` follows the [`warnings`](#compiler-warning-configurations-warnings) map, by code or through the `compiler` category:

| `"AVX_W94"`          | In a production build                                                                      |
| :------------------- | :----------------------------------------------------------------------------------------- |
| not set              | An exceeded budget fails; the early warning and an unknown page warn.                      |
| `"warn"`             | Everything warns and nothing fails, for a team that is still choosing its limits.          |
| `"error"`            | The early warning and an unknown page fail as well.                                        |
| `"off"` / `"ignore"` | Nothing is reported or enforced. The sizes are still listed under **Size budgets**.       |

`avenx check` does not build, so it does not check budgets.

### Growth budgets

A limit catches a page that is too heavy. `growth` catches a page that is getting heavier: it is how much a build may add to the sizes stored in a baseline file.

```json avenx-build
{
  "codeSplitting": true,
  "budgets": {
    "total": { "max": "900kb", "growth": "2%" },
    "pages": {
      "Home": { "max": "750kb", "growth": "5kb" }
    }
  }
}
```

`growth` is a percentage of the baseline size (`"2%"`) or a size (`"5kb"`). Growth equal to the budget is within it, and `"0%"` allows none. A percentage of an empty baseline allows nothing, so use a size there. Leave `max` out to limit only growth. `warnAtPercent` applies to `max` only.

Create the baseline once and commit it:

```bash
npx avenx build
npx avenx stats --save      # writes .avenx/size-baseline.json
```

From then on `avenx build` compares every production build with it, and fails with `AVX_W94` when something grew past its budget. The message gives the baseline size, the current size, the growth, the budget and the files that changed:

```text
[AVX_W94] Bundle size budget: budgets.pages.Home grew too much: 571.08 KB in the baseline, 577.21 KB now, +6.13 KB (+1.1%), over the growth budget of 5.00 KB.
  Changed files (raw):
       +6.13 KB  pages/home.page.js
  If this growth is intended, run avenx stats --save --build to update .avenx/size-baseline.json.
```

#### Accepting an intended increase

```bash
npx avenx stats --save --build
git add .avenx/size-baseline.json
```

`--build` runs the build without the growth budgets and saves its sizes. It is needed because a build that fails leaves the previous output in `distDir`, so `avenx stats --save` alone would save the old sizes again. The `max` limits still apply. Commit the file with the change that caused the increase: it has one size on each line, so a reviewer sees which files grew and by how much. If two branches both changed it, resolve the conflict by running the command again.

`avenx build` never writes the baseline. Also save it again after a release that made the app smaller, or the saved size leaves room to grow back, and after upgrading `avenx-core`, because the runtime is part of every page.

#### What is compared

Growth is measured like the limits: raw size, with each page charged for everything it loads. Raw size does not depend on the zlib of a Node release. The baseline also stores gzipped sizes for `avenx stats --compare`, and those can differ by a few bytes when another machine writes the file, but no build fails because of them. Raw size does follow the source files, line endings included. If some machines check out CRLF, add `* text=auto eol=lf` to `.gitattributes`.

| Situation                                                  | Result of a production build                                              |
| :--------------------------------------------------------- | :------------------------------------------------------------------------ |
| There is no baseline file                                  | Passes, with a note                                                       |
| A page is not in the baseline                              | Passes, with a note; the page is compared after the next save             |
| The file is damaged, or was saved by a version of Avenx or a configuration that did not record what growth needs | Fails, as `AVX_W94` |
| The baseline was saved from a development build            | Fails, as `AVX_W94`                                                       |
| Several pages grew because of a file they share            | Fails once, naming the shared files and listing the pages                 |

The last row matters because a file that several pages load, such as `<outputName>.js` or a layout, counts in full for each of them. When that alone takes pages past their budget, they are reported as one finding about shared code. It also says how much the whole build changed, which tells code that was added from code that only moved out of a page into a shared file.

Growth budgets follow the `AVX_W94` [severity](#severity) like the limits. `avenx build --dev`, `avenx serve` and `avenx watch` do not check growth. With `--prod`, the last two warn and never fail.

#### A baseline from CI

A committed file needs no infrastructure, but it only says what was last accepted. To compare with the current default branch instead, let a job on that branch run `avenx stats --save --build` and store the file as an artifact or in a cache, and download it to `budgets.baseline` before `avenx build` in a pull request. Leave the file out of version control in that case. While the artifact does not exist yet, the build passes with a note. There is no file to commit to accept an increase, so run the pull request with `"warnings": { "AVX_W94": "warn" }` or raise the budget; the next build of the default branch updates the baseline.

To check the growth of the whole output without a budget, use [`avenx stats --compare --max-increase`](/cli-reference/commands#save-and-compare-a-built-bundle). It reads the same file.

## CSS Preprocessor & Style Settings (`style`)

Avenx-JS supports configuring CSS preprocessors and source maps through the `style` object in `avenx.config.json`.

### Configuration

```json avenx-build
{
  "style": {
    "preprocessor": "scss",
    "sourceMap": true,
    "inlineSourceMap": false
  }
}
```

### Style Options Breakdown

| Option                  | Type                  | Default     | Description                                                                                                                                                                                                                        |
| :---------------------- | :-------------------- | :---------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `style.preprocessor`    | `string`              | `undefined` | Specifies the CSS preprocessor (`"scss"`, `"sass"`, `"postcss"`, `"less"`).                                                                                                                                                        |
| `style.sourceMap`       | `boolean \| "inline"` | `false`     | Enables CSS source map generation for component styles and global CSS. When set to `true`, writes an external `.map` file (e.g. `bundle.css.map`). When set to `"inline"`, embeds base64 source maps directly into the CSS bundle. |
| `style.inlineSourceMap` | `boolean`             | `false`     | When `true`, forces source maps to be embedded inline into the output CSS bundle as a base64 Data URL.                                                                                                                             |
| `style.dev`             | `boolean`             | `false`     | Development mode override flag. When `true`, automatically enables inline source maps during CSS compilation.                                                                                                                      |

### Supported Preprocessors

The `preprocessor` option accepts one of the following values:

| Value     | Description                           |
| --------- | ------------------------------------- |
| `sass`    | Uses the Sass indented syntax.        |
| `scss`    | Uses the SCSS syntax for Sass.        |
| `postcss` | Uses PostCSS for CSS transformations. |
| `less`    | Uses the Less CSS preprocessor.       |

### Fallback Behavior

If the configured preprocessor package is not installed, Avenx-JS falls back to raw CSS processing and emits the `AVX_W24` (`COMPILER_PREPROCESSOR_MISSING`) warning.

## Example

```json avenx-build
{
  "srcDir": "app",
  "distDir": "public/build",
  "templatesDir": ".avenxtemplates",
  "server": {
    "port": 5173,
    "host": "0.0.0.0",
    "liveReload": false,
    "errorOverlay": true
  },
  "treeShakeComponents": false,
  "voidTags": ["my-video"]
}
```

The configuration is merged with the defaults, so you can override only the settings your project needs.

Set `server.liveReload` to `false` when the dev server should serve HTML without watching for changes or injecting the live-reload and inspection client script.

---

## Build error overlay (`server.errorOverlay`)

While `avenx serve` is running, a failed rebuild is pushed to the browser over the live-reload channel and rendered as an overlay on the page, so a compile error does not stay hidden in a terminal window behind the browser:

```json avenx-build
{
  "server": {
    "liveReload": true,
    "errorOverlay": true
  }
}
```

The overlay shows the severity, the `AVX_*` code, the source file with line and column, the message, and the code frame. Errors are presented as a blocking panel; warnings as a dismissible panel in the corner that does not block interaction with the page. A successful rebuild removes the overlay again.

| Value            | Behaviour                                                                                                         |
| ---------------- | ----------------------------------------------------------------------------------------------------------------- |
| `true` (default) | `avenx serve` injects the overlay client alongside the live-reload client and broadcasts build diagnostics to it. |
| `false`          | `avenx serve` behaves exactly as it did before the overlay existed: diagnostics go to the terminal only.          |

Notes:

- The option affects the development server only. A production build never contains the overlay, whatever the value.
- The overlay rides on the live-reload channel, so `server.liveReload: false` (or `--no-live-reload`) disables it as well.
- `avenx serve --no-error-overlay` turns it off for a single run without changing `avenx.config.json`.
- The overlay is self-contained: it uses no application CSS and no framework runtime, it styles itself with `!important` declarations in style attributes under the element id `__avenx-error-overlay` so the application cannot hide it, and all diagnostic text is HTML-escaped before insertion.

---

## Dev-server response headers (`server.headers`)

Use `server.headers` to attach custom HTTP response headers to every response served by the local development server (`avenx serve`). The value is an object mapping header names to header values:

```json avenx-build
{
  "server": {
    "headers": {
      "Content-Security-Policy": "default-src 'self'",
      "Access-Control-Allow-Origin": "*"
    }
  }
}
```

This is useful when testing a Content-Security-Policy locally before deploying it, or adding CORS headers so a local API or external service accepts requests from the dev server during development.

### Dev-server scope

These headers apply to `avenx serve` only. They are not bundled into production builds created by `avenx build`. Custom headers configured here are a way to test header policies locally, not to deploy them; production response headers must be configured on whichever web server, reverse proxy, or CDN serves your `dist/` directory. See the [deployment guide](/guides/deployment) for production configuration details.

### Timing and override behavior

Headers are applied per-request in `avenx serve` using Node.js's `res.setHeader()` as soon as an incoming request is received (via `applyCustomHeaders`).

Because custom headers are set using `res.setHeader()`, headers explicitly written by the dev server using `res.writeHead()` take precedence:

- Server-managed headers such as `Content-Type` (which the dev server sets dynamically according to the file extension or internal endpoint response) cannot be overridden by `server.headers`.
- Custom headers are sent on both successful (200) responses and error responses (such as 404 or 500).

### Validation

`server.headers` defaults to `{}`. If specified, it must be an object. Supplying a string, array, `null`, or any other non-object value causes configuration loading to fail with:

```text
server.headers must be an object
```

## Performance Profiling

Avenx-JS can generate high-resolution browser performance timings (marks and measures) for monitoring component rendering, mounting, and DOM patching.

### Activation Modes

Profiling can be enabled in two ways:

1. **App constructor**:
   Pass `enableProfiling: true` when creating the app. See the [AvenxApp API reference](../api-reference/app.md) for the constructor options.

2. **Dynamic Runtime Flag (`window.__avenx_enable_profiling`)**:
   Activate profiling dynamically in the browser console at runtime without restarting the application:
   ```javascript
   window.__avenx_enable_profiling = true;
   ```

---

### Performance Measure Format & Phases

When profiling is enabled, Avenx-JS wraps operations in native browser `performance.mark()` calls and outputs measures formatted as:

```text
[Avenx] ${componentName} - ${phase}
```

#### Measured Lifecycle Phases

| Phase            | Description                                                                 |
| ---------------- | --------------------------------------------------------------------------- |
| `mount`          | Initial mounting of the component instance and attachment to the DOM.       |
| `render`         | Resolving interpolations, directives, and compiling component templates.    |
| `patch`          | Reactive DOM diffing and patching when component `state` or `props` change. |
| `onMount`        | Execution time for the component's `onMount()` lifecycle hook.              |
| `onBeforeUpdate` | Execution time for the `onBeforeUpdate()` lifecycle hook prior to patching. |
| `onUpdate`       | Execution time for the `onUpdate()` lifecycle hook post-patching.           |
| `onUnmount`      | Cleanup execution time during `onUnmount()`.                                |

---

### Programmatic Querying & Analysis

In addition to inspecting measures in the Chrome or Firefox DevTools **Performance** tab, you can query and analyze measures programmatically in the browser console using the native `Performance` API:

```javascript
// Retrieve all Avenx performance measure entries
const measures = performance.getEntriesByType('measure').filter((entry) => entry.name.startsWith('[Avenx]'));

// Display measure summary table in browser console
console.table(
  measures.map((m) => ({
    Measure: m.name,
    'Duration (ms)': m.duration.toFixed(3),
    'Start Time (ms)': m.startTime.toFixed(2),
  })),
);

// Calculate total time spent patching DOM
const totalPatchTime = measures.filter((m) => m.name.endsWith('- patch')).reduce((sum, m) => sum + m.duration, 0);

console.log(`Total DOM Patching Time: ${totalPatchTime.toFixed(2)} ms`);
```

---

## Reactivity Tracing & Debugging (`debug.debugReactivity`)

Avenx-JS provides a reactivity tracing mode for diagnosing state updates, tracking Proxy dependency registrations, and identifying unnecessary component re-renders.

### Configuration (`avenx.config.json`)

Enable reactivity tracing project-wide by setting `debug.debugReactivity` to `true`:

```json avenx-build
{
  "debug": {
    "debugReactivity": true
  }
}
```

### Runtime & Programmatic Tracing

In addition to `avenx.config.json`, reactivity debugging can be toggled dynamically:

1. **Browser Console Flag**:
   ```javascript
   window.__avenx_debug_reactivity__ = true;
   ```
2. **Programmatic API**:
   ```javascript
   import { setDebugReactivity } from 'avenx-core/runtime';

   setDebugReactivity(true);
   ```

When active, the framework outputs detailed logs to the browser console for Proxy property reads, dependency tracking events, and watcher job executions.

## Logging Options

Avenx-JS includes a configurable logging system that can be customized through the `logging` section in `avenx.config.json`.

This setting only controls the **CLI's build-time output** — the messages printed to your terminal while running commands like `avenx build` or `avenx serve`. It has no effect on logging inside your compiled application (the `logger` calls that run in the browser). To configure logging for your running app, pass a `logging` option to the `AvenxApp` constructor, or use the `AvenxLogger` class directly — see [AvenxLogger](/api-reference/utils/#9-avenxlogger) in the API reference.

### Configuration

```json avenx-build
{
  "logging": {
    "level": "info",
    "silent": false
  }
}
```

### Available Options

| Option   | Type      | Default  | Description                                        |
| -------- | --------- | -------- | -------------------------------------------------- |
| `level`  | `string`  | `"info"` | Sets the minimum log level that will be displayed. |
| `silent` | `boolean` | `false`  | Disables all logging output when set to `true`.    |

### Supported Log Levels

Log levels are ordered by severity. Messages below the configured level are ignored.

| Level    | Description                                      |
| -------- | ------------------------------------------------ |
| `trace`  | Very detailed diagnostic information.            |
| `debug`  | Debugging information useful during development. |
| `info`   | General informational messages.                  |
| `warn`   | Warning messages that do not stop execution.     |
| `error`  | Errors encountered during execution.             |
| `fatal`  | Critical errors requiring immediate attention.   |
| `off`    | Disables all logging.                            |
| `silent` | Alias for `off`.                                 |

---

## Custom Output Bundle Naming (`outputName`)

By default, the Avenx compiler outputs JavaScript and CSS distribution files named `bundle.js` and `bundle.css` in your configured `distDir`.

You can customize the base name of the generated bundle files using the top-level `outputName` property in `avenx.config.json`:

```json avenx-build
{
  "outputName": "app.bundle"
}
```

### Generated Files

When `outputName` is set to `"app.bundle"`, running `avenx build` generates:

```text
dist/
├── app.bundle.js
├── app.bundle.css
└── app.bundle.css.map (if source maps are enabled)
```

### HTML Entry Point Update

Be sure to update your `index.html` file to reference the customized bundle filenames:

```html
<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Avenx App</title>
    <link rel="stylesheet" href="dist/app.bundle.css" />
  </head>
  <body>
    <div id="app"></div>
    <script src="dist/app.bundle.js"></script>
  </body>
</html>
```

### Example: Enable Debug Logging

```json avenx-build
{
  "logging": {
    "level": "debug"
  }
}
```

### Example: Disable All Logging

```json avenx-build
{
  "logging": {
    "silent": true
  }
}
```

When both `silent` and `level` are provided, setting `silent` to `true` suppresses all log output regardless of the configured log level.

---

## Compiler Warning Configurations (`warnings`)

The Avenx compiler allows project maintainers to customize how template validation and build warnings are handled across the project. Using the `warnings` configuration map in `avenx.config.json`, you can override the default severity of specific warning codes (e.g. `AVX_W01`, `AVX_W03`, `AVX_W09`). Run `npx avenx explain --list --severity warning --configurable` to see every warning code that `warnings` can configure.

### Supported Severity Levels

Each warning code in the `warnings` map accepts one of the following severity string values:

| Severity             | Behavior                                                                                                     |
| :------------------- | :----------------------------------------------------------------------------------------------------------- |
| `"warn"`             | _(Default)_ Prints a warning message to the console / build logs without halting compilation.                |
| `"off"` / `"ignore"` | Suppresses the warning completely. It will not be logged to the console or build output.                     |
| `"error"`            | Elevates the warning to a **fatal compilation error**. The compiler throws an exception and halts the build. |

---

### Configuration Example

```json avenx-build
{
  "warnings": {
    "AVX_W03": "error",
    "AVX_W01": "off",
    "AVX_W02": "ignore"
  }
}
```

In this example:

- **`AVX_W03` (`COMPILER_UNDECLARED_REFERENCE`)** is elevated to `"error"`. If a template references a variable or method that is not declared in `<state>`, `<computed>`, or `<action>`, the build fails immediately.
- **`AVX_W01` (`COMPILER_BUNDLE_SIZE_EXCEEDED`)** is set to `"off"`, suppressing bundle size budget warnings.
- **`AVX_W02` (`COMPILER_EMPTY_TEMPLATE`)** is set to `"ignore"`, suppressing empty component warnings.

---

### Warning categories and named rules

The `warnings` map accepts diagnostic categories from `avenx explain`, as well
as exact warning codes and the named accessibility rules:

```json avenx-build
{
  "warnings": {
    "accessibility": "error",
    "img-alt": "off",
    "AVX_W68": "warn",
    "styling": "off"
  }
}
```

An exact code wins over a rule name, which wins over its category; warnings
without an override keep their default severity. The order of the keys does
not matter. Category settings also cover future warning codes added to that
category. Error codes cannot be demoted by this map. Unknown categories,
rules and codes produce a warning, with a spelling suggestion when possible.

Rule names are `img-alt`, `interactive-role`, `anchor-href`,
`form-control-label`, `button-name`, `positive-tabindex`, `aria-unknown-role`,
`aria-unknown-attribute`, `aria-invalid-value`, `aria-hidden-focusable`,
`iframe-name` (`AVX_W83`), `idref-target` (`AVX_W89`) and `chart-name`
([`AVX_W95`](/troubleshooting/errors/#avx_w95--compiler_a11y_chart_name)). The iframe rule requires a non-empty `title`,
`aria-label` or `aria-labelledby`; interpolated or bound names are accepted.
It skips `aria-hidden="true"` frames, which remain subject to `AVX_W75`.
This rule covers `<iframe>` only; `<object>` and `<embed>` are not checked.
`idref-target` reports a `for`, `aria-labelledby`, `aria-describedby`,
`aria-controls`, `aria-owns`, `aria-details`, `aria-errormessage`,
`aria-flowto` or `aria-activedescendant` that names an id no template in the
project and no `index.html` declares; see
[`AVX_W89`](/troubleshooting/errors/#avx_w89--compiler_a11y_idref_missing).

Its companion is the duplicate id check,
[`AVX_W30`](/troubleshooting/errors/#avx_w30--compiler_duplicate_id_attribute):
a reference to an id declared twice resolves, but only to the first element.
`AVX_W30` reports a static id (including a constant `:id="'x'"`) declared twice
in one template, naming both lines, and a static id inside a `<@for>` body,
which repeats once per row. The same id in different arms of one `<@if>` chain
is not reported, and interpolated or bound ids are not checked. Ids are
compared within one template only: two components that each declare the same
id collide only when both are mounted, which the compiler cannot know, so
cross-component duplicates are out of scope. `AVX_W30` is in the `compiler`
category, not `accessibility`, so raise it by code, for example
`"AVX_W30": "error"`.

`avenx check --strict-a11y` remains a command-line gate for accessibility
warnings. Setting `warnings.accessibility` to `error` also promotes them in
ordinary builds; individual code or rule exceptions still take precedence.

### Warning Codes Must Name a Real Warning

A key selecting an exact warning must be the canonical code of a warning the compiler can emit — an `AVX_W*` code from the diagnostic registry (`lib/core/runtime/AvenxError.js`), spelled exactly as documented, e.g. `AVX_W55`. Only the canonical spelling takes effect.

A key that names no warning does not stop the build, but it is reported when the configuration is loaded, with a suggestion when the key looks like a variant of a real code:

```text
[Avenx warn] Unknown warning code "W55" in avenx.config.json. Did you mean "AVX_W55"?
```

That covers the short form `avenx explain` accepts (`W55`), lowercase spellings, truncated codes such as `AVX_W5`, and codes that do not exist at all. Keys naming a diagnostic that is not a warning (`AVX_C*` / `AVX_R*` errors) are reported too: a severity override in `warnings` can only steer warnings, so such an entry would otherwise sit in the file doing nothing.

---

### CI/CD Integration & Strict Mode

Promoting specific warnings to `"error"` is a powerful tool for enforcing code quality checks in Continuous Integration (CI/CD) pipelines.

By setting critical warnings (such as undeclared variables `AVX_W03` or invalid preprocessor configs `AVX_W25`) to `"error"`, your automated build checks (e.g. `avenx build` or `npm run build`) fail automatically if any component contains template errors, preventing buggy code from being merged or deployed to production.

---

## Rewind Configuration (`rewind`)

Project-wide defaults for [Avenx Rewind](/core-concepts/rewind), the transaction
behaviour behind `atomic` actions. Both keys are optional; an action may
override `onConflict` for itself.

```json avenx-build
{
  "rewind": {
    "onConflict": "safe",
    "maxSnapshotItems": 10000
  }
}
```

| Option             | Type                           | Default  | Description                                                                                                                                                                                                        |
| :----------------- | :----------------------------- | :------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onConflict`       | `"safe" \| "force" \| "abort"` | `"safe"` | What a rewind does when a path no longer holds the value the transaction wrote. `safe` leaves the newer value alone and reports `AVX_R29`; `force` restores regardless; `abort` restores what it can, then throws. |
| `maxSnapshotItems` | `number`                       | `10000`  | How many entries an array, `Map` or `Set` may hold before the journal stops taking a savepoint of it. A collection past the limit is reported through `AVX_R29` on rewind rather than truncated silently.          |

A project that leaves this section alone emits no configuration into the bundle
at all — the defaults are already in the runtime.

---

## Build Lifecycle Hooks (`hooks`)

Use `hooks` to define synchronous shell commands that execute before and after the compiler runs:

```json avenx-build
{
  "hooks": {
    "prebuild": "npm run prepare",
    "postbuild": "npm run verify"
  }
}
```

| Option            | Type     | Default     | Description                                                           |
| :---------------- | :------- | :---------- | :-------------------------------------------------------------------- |
| `hooks.prebuild`  | `string` | `undefined` | Synchronous shell command executed before the compiler builds.        |
| `hooks.postbuild` | `string` | `undefined` | Synchronous shell command executed after a successful compiler build. |

Both commands execute from the project root directory in the sequence: `prebuild` → compiler build → `postbuild`.

If defined, `hooks` must be an object (`hooks must be an object`), and `prebuild` / `postbuild` must be strings (`hooks.prebuild must be a string`, `hooks.postbuild must be a string`).

For complete execution lifecycle and CI/CD integration details, see [Build Lifecycle Hooks](/guides/deployment#build-lifecycle-hooks) in the deployment guide.

---

## Causality Trace Settings (`trace`)

Configure runtime causal trace recording when running `avenx serve --trace` or using `@avenx/testing`:

```json avenx-build
{
  "trace": {
    "redact": ["auth.token", "user.*", "*.password", "billing.**"],
    "maxNodes": 5000
  }
}
```

| Option           | Type       | Default | Description                                                                                                                                 |
| :--------------- | :--------- | :------ | :------------------------------------------------------------------------------------------------------------------------------------------ |
| `trace.redact`   | `string[]` | `[]`    | Array of property-path patterns redacted from causal trace recordings at record time.                                                       |
| `trace.maxNodes` | `number`   | `0`     | Maximum number of nodes retained in the trace ring buffer before evicting the oldest nodes (recorder defaults to `5000` when unset or `0`). |

Redacted values never enter the recording ring buffer, ensuring sensitive properties cannot leak through trace exports.

For pattern matching syntax and privacy guarantees, see [Privacy and redaction](/core-concepts/trace#6-privacy-and-redaction) in the Avenx Trace guide.

---

## Environment Variable Interpolation

Avenx-JS supports global environment variable interpolation in `avenx.config.json`. This feature allows developers to parameterize project configurations — such as dev server ports, hostnames, output directories, and bundle budgets — dynamically using environment variables from your shell, `.env` files, or CI/CD pipelines.

### Interpolation Syntax

Environment variable expansion supports both basic variable replacement and fallback default values:

| Syntax Pattern                                      | Description                                                                                                           | Example           | Resolved Value                   |
| :-------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------- | :---------------- | :------------------------------- |
| **Basic Syntax**<br>`${VAR_NAME}` or `$VAR_NAME`    | Expands to `process.env.VAR_NAME`. If the environment variable is not defined, it resolves to an empty string (`""`). | `"${HOST}"`       | `"localhost"` (or `""` if unset) |
| **Fallback Syntax**<br>`${VAR_NAME:-default_value}` | Expands to `process.env.VAR_NAME` if set. If `VAR_NAME` is unset or empty, it uses `default_value`.                   | `"${PORT:-3000}"` | `"3000"` (if `PORT` is unset)    |

### Quoted and Multi-line Values in `.env`

A value in single quotes, double quotes or backticks can span several lines, which is how keys and certificates are usually stored:

```dotenv
PRIVATE_KEY="-----BEGIN KEY-----
MIIB=abc
-----END KEY-----"
```

The line breaks become part of the value. In double quotes, `\n` and `\r` are also expanded to line breaks. An unquoted value ends at the end of its line or at a `#`.

### Supported Configuration Fields & Type Conversion

Environment variable expansion is recursively applied across string and numeric values in `avenx.config.json`, including:

- **Server Options**: `server.port`, `server.host`
- **Build & Path Options**: `srcDir`, `distDir`, `templatesDir`, `outputName`
- **Compiler & Style Options**: `style.preprocessor`, `voidTags`, the bundle size limit (`bundleSizeWarningKb`), the sizes in `budgets`, and logging settings

#### Automatic Numeric Type Conversion

Config options that expect numeric values (such as `server.port`) are automatically converted to JavaScript `number` types after interpolation if the resolved string contains a numeric value. For instance, `"${PORT:-3000}"` resolves to the numeric value `3000`.

### Sample Parameterized Configuration

The following `avenx.config.json` snippet illustrates how to parameterize server and build outDir settings with fallback values:

```json
{
  "server": {
    "port": "${PORT:-3000}",
    "host": "${HOST:-localhost}",
    "open": false
  },
  "build": {
    "outDir": "${BUILD_OUT_DIR:-dist}"
  },
  "bundleSizeWarningKb": 500
}
```

---

### Multi-Environment Setup Examples

Using environment variable interpolation allows a single `avenx.config.json` file to adapt seamlessly across local development, containerized deployments, and automated CI/CD pipelines without modifying configuration source files.

#### 1. Local Development

For day-to-day local development, no environment variables need to be set manually if default fallbacks are provided:

```bash
# Uses fallbacks: port 3000, host localhost, outDir dist
avenx serve
```

#### 2. Docker Containers

When running inside Docker, inject container environment variables via `docker run` or Docker Compose:

```bash
docker run -e HOST=0.0.0.0 -e PORT=8080 -p 8080:8080 my-avenx-app
```

#### 3. Continuous Integration (CI/CD) Pipelines

In CI pipelines (e.g. GitHub Actions, GitLab CI), override build output directories and enforce stricter bundle budgets during automated build checks:

```yaml
# GitHub Actions workflow example
- name: Run Build with Custom Settings
  env:
    BUILD_OUT_DIR: 'dist/release'
    MAX_JS_SIZE: '250'
  run: npm run build
```

---

### Security & Best Practices

1. **Do Not Commit Secrets in `avenx.config.json`**: Avoid hardcoding sensitive keys, API credentials, or private tokens in `avenx.config.json` or fallback values.
2. **Use `.env` Files Responsibly**: Store environment secrets in `.env` files and ensure `.env` is included in your `.gitignore`.
3. **Always Provide Default Fallbacks**: Use the `${VAR_NAME:-fallback}` syntax for non-critical options so local development works out of the box without requiring manual environment exports.
