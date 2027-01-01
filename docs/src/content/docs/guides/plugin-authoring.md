---
title: "Plugin Authoring Guide"
description: "A comprehensive guide to authoring, packaging, and testing third-party plugins for Avenx-JS."
---

This guide covers building third-party plugins for Avenx-JS, from extension mechanisms and compiler contracts to packaging and distribution.

---

## 1. When to Write a Plugin

Before writing a plugin, determine whether a plugin is the right abstraction:

* **Global Mixin (`app.mixin`)**: Use when sharing component lifecycle hooks or lightweight methods across all components without needing global registration or external configuration.
* **Bridge (`AvenxBridge`)**: Use when managing shared, reactive domain state (e.g., authentication, shopping cart) across components.
* **Plugin (`app.use`)**: Use when packaging reusable functionality that configures an application, registers global components, injects template helpers, hooks into bridge lifecycles, or extends the compilation pipeline.

---

## 2. The Installer Contract

Avenx-JS plugins follow an installer contract. A plugin can be authored as an **Object** with an `install` method or as a **Function**.

### Object Plugin

```javascript avenx-build
export const myPlugin = {
  name: "MyPlugin",
  install(app, options = {}) {
    // app provides access to:
    // app.register(name, componentClass)
    // app.mixin(mixinObject)
    // app.config
  }
};
```

### Functional Plugin

```javascript avenx-build
export function myPlugin(app, options = {}) {
  // Same installer logic
}
```

### Installation Guarantees

* **Once-only installation (Idempotency)**: `app.use()` maintains an internal registry of installed plugins. Registering the same plugin multiple times is safely ignored.
* **Option forwarding**: The second argument passed to `app.use(plugin, options)` is forwarded directly to `install(app, options)`.
* **Async installation**: If your plugin performs asynchronous setup (e.g., loading remote config), return a Promise from `install(app, options)`. Consumers awaiting initialization can call `await app.use(...)`.

---

## 3. Registering Components from a Plugin

Plugins register reusable components globally with `app.register(name, componentClass)`. The name is the PascalCase tag used by templates:

<!-- avenx-build-skip: Plugin module requiring its own icon component. -->

```javascript
import IconComponent from "./IconComponent.js";

export const IconPlugin = {
  name: "IconPlugin",
  install(app) {
    app.register("IconComponent", IconComponent);
  }
};
```

### Tag-Naming Rules
* Component names use PascalCase and match the class name, for example `IconComponent`.
* Use the same PascalCase tag in templates: `<IconComponent />`.
* Hyphenated tags such as `<ax-icon>` are web components; they are not names registered by `app.register()`.

---

## 4. Template Globals Contract (`templateGlobals`)

When a plugin injects helper functions or variables into component templates (such as `$t`, `n`, `d`, or `$i18n` in `@avenx/i18n`), the Avenx compiler statically validates template identifiers via `ComponentParser.validateTemplate()`.

Because compilation occurs ahead of time, the compiler cannot detect runtime `app.use()` calls. Any template global not known to the compiler will trigger an undeclared reference warning or failure during `avenx check`.

### The Author's Contract
Always document the required globals in your plugin's README so consumers know which identifiers to register.

The author's other half is publishing the values at runtime. A plugin does that from `install(app)`, by passing a mixin to `app.mixin()` whose **top-level members** are the globals:

```javascript avenx-build
export const MyPlugin = {
  install(app) {
    app.mixin({
      t: (key) => `T:${key}`,
      sharedValue: 'from-mixin'
    });
  }
};
```

With `"templateGlobals": ["t", "sharedValue"]` in `avenx.config.json`, a template can use `{{ t('hi') }}` and `{{ sharedValue }}`. `@avenx/i18n` is the reference: see `createMixin()` in `plugins/avenx-i18n/src/plugin.js`.

#### Top-level members, not `methods`
Put each global at the top level of the mixin, not in a `templateGlobals` key and not in `methods`:

<!-- avenx-build-skip: Runtime-only incorrect example that builds cleanly. -->

```javascript
// Builds cleanly, but the values are missing at runtime
app.mixin({ templateGlobals: { t: (key) => `T:${key}`, sharedValue: 'from-mixin' } });
```

`templateGlobals` is not a mixin option, so that object is just one more top-level member named `templateGlobals`, and `t` and `sharedValue` are never published. The names are still declared in `avenx.config.json`, so the build passes.

`methods` is the obvious place for a function, but it behaves differently. A mixin's `methods` entries are merged into the component's action map, so they are component actions. Top-level members are passed through as plain mixin properties, which is what a value such as `@avenx/i18n`'s `locale`, an object with reactive getters, needs.

#### Where mixin members sit in scope resolution
A component resolves names in this order, highest first: per-call bindings (a `<@for>` item, an `event`), injected values, framework names (`props`, `styles`, `$route`, `$emit`, ...), the component's own actions, state and computed values, resources, bridges, then **mixin properties**, then `state` itself, then the names the component's module imported. So the component's own state, computed values, actions, resources and bridges win a name collision: a component that declares its own `t` keeps it, and a plugin never shadows application code. The order is documented at the top of `lib/core/runtime/ComponentScope.js`.

#### The config declaration is compile-time only
Declaring a name in `avenx.config.json` only tells the compiler to treat it as a valid global, which silences the undeclared-reference warning `AVX_W03`. It publishes nothing at runtime. If a name is declared but the plugin does not publish it as a top-level mixin member, the build is clean and the value is empty, and rendering the expression reports a warning such as `[AVX_R08] Failed to render interpolation expression`. If a name is published but not declared, `avenx check` reports `AVX_W03` instead. Keep the two lists identical, and list them in your README.

### The Consumer's Contract
Consumers must declare these names in their project's `avenx.config.json` under `templateGlobals`:

```json avenx-build kind=config
{
  "templateGlobals": ["t", "tHtml", "n", "d", "rel", "locale", "$i18n"]
}
```

Declaring them informs the compiler to treat those identifiers as valid globals across all component templates.

---

## 5. Extending Bridges via `setup()`

Stateful or persistence plugins (like `@avenx/persistence`) can integrate directly with bridge lifecycles via the bridge's `setup()` extension hook. This enables capturing snapshots, hydration, or synchronizing reactive state with browser storage or WebSockets:

```javascript avenx-build
export const persistencePlugin = {
  install(app, options = {}) {
    const storageKey = options.key || "avenx_state";

    if (app.bridge && typeof app.bridge.setup === "function") {
      app.bridge.setup((bridgeInstance) => {
        // Hydrate from stored state
        const saved = localStorage.getItem(storageKey);
        if (saved) {
          bridgeInstance.hydrate(JSON.parse(saved));
        }

        // Subscribe to subsequent state mutations
        bridgeInstance.subscribe((state) => {
          localStorage.setItem(storageKey, JSON.stringify(state));
        });
      });
    }
  }
};
```

---

## 6. Compiler Preprocessors

Plugins that transform component syntax or perform compile-time code generation (such as `@avenx/charts`) can export a compiler preprocessor entry point (e.g., `preprocessor.js`).

A preprocessor runs before component templates are parsed into AST nodes:

```javascript avenx-build
// preprocessor.js
export function preprocess(source, context) {
  return source.replace(/<ax-chart\s+([^>]+)>/g, "<canvas data-ax-chart $1>");
}
```

Consumers import the function into a JavaScript build script and pass it as the top-level `preprocessors` option:

<!-- avenx-build-skip: Custom build script requiring the charts preprocessor package. -->

```javascript
import AvenxCompiler from 'avenx-core';
import { preprocess } from '@avenx/charts/preprocessor';

const compiler = new AvenxCompiler({
  preprocessors: { template: preprocess },
});
compiler.build();
```

The hook receives `(source, { filePath, lang })` and must return the transformed template as a string synchronously. It may also be keyed by a `<template lang="...">` language, or supplied directly as `preprocessors: preprocess`. See [Template preprocessors](/getting-started/configuration/#template-preprocessors-preprocessors) for selection and fallback rules.

`avenx.config.json` cannot contain functions. A nested `compiler.preprocessors` array of package names is not supported and does not load a plugin; the build script must import the function itself.

---

## 7. Packaging & Distribution

Structure your plugin package so it can be consumed in both ESM and CommonJS environments, while providing TypeScript typings:

<!-- avenx-build-skip: Example plugin file tree. -->

```
my-plugin/
├── src/
│   └── index.js
├── dist/
│   ├── index.cjs
│   ├── index.mjs
│   └── index.d.ts
├── scripts/
│   └── build.js
├── package.json
└── README.md
```

### `package.json` Configuration
Always declare `avenx-core` as a `peerDependency`:

<!-- avenx-build-skip: Plugin package manifest. -->

```json
{
  "name": "avenx-toast",
  "version": "1.0.0",
  "type": "module",
  "main": "./dist/index.cjs",
  "module": "./dist/index.mjs",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "import": "./dist/index.mjs",
      "require": "./dist/index.cjs",
      "types": "./dist/index.d.ts"
    }
  },
  "peerDependencies": {
    "avenx-core": "^1.0.0"
  }
}
```

### The Plugin Manifest

A manifest lets `avenx add <your package>` install and wire your plugin in one step: the import, the `app.use()` call, and the compiler configuration that is easy to miss. It is the `avenx.plugin` object in your `package.json`. The official plugins use the same format.

Here is a complete example. The plugin publishes a template global, `notify`, and is configured with options:

```javascript avenx-build
// src/index.js
export const toastPlugin = {
  name: "toastPlugin",
  install(app, options = {}) {
    const timeout = options.timeout ?? 3000;
    app.mixin({
      notify: (text) => console.log(`[Toast ${timeout}ms]: ${text}`)
    });
  }
};
```

<!-- avenx-build-skip: Plugin package manifest. -->

```json
{
  "name": "avenx-toast",
  "version": "1.0.0",
  "type": "module",
  "exports": "./src/index.js",
  "files": ["src/"],
  "keywords": ["avenx", "avenx-plugin"],
  "peerDependencies": {
    "avenx-core": "^1.0.0"
  },
  "avenx": {
    "plugin": {
      "name": "toast",
      "import": { "from": "avenx-toast", "named": "toastPlugin" },
      "register": "toastPlugin",
      "options": { "timeout": 5000 },
      "config": { "templateGlobals": ["notify"] },
      "postInstall": "Call notify('Saved') from a template.",
      "guide": "https://example.com/avenx-toast"
    }
  }
}
```

`avenx add avenx-toast` then adds this to `src/main.app.js`, and `"templateGlobals": ["notify"]` to `avenx.config.json`:

<!-- avenx-build-skip: App entry requiring an installed plugin package. -->

```javascript
import { toastPlugin } from 'avenx-toast';

app.use(toastPlugin, {
  timeout: 5000,
});
```

#### Fields

| Field | Required | Meaning |
| :--- | :--- | :--- |
| `name` | Yes | A short name: lower-case letters, digits and hyphens. |
| `import` | Yes | `from` is your package or a path inside it, such as `avenx-toast/plugin`. `named` is the export to import; use `default` instead of it to import the default export under that name. |
| `register` | Yes | What is passed to `app.use()`: the imported name, or a call of it with JSON arguments, such as `"toast({\"position\": \"top\"})"`. |
| `options` | No | The second argument of `app.use()`, as an object. |
| `sideEffectImports` | No | Modules the application has to import besides the plugin, inside your package or `avenx-core/runtime`. A plugin that ships uncompiled components needs `avenx-core/runtime/string-renderer`. |
| `config` | No | What to add to `avenx.config.json`; see below. |
| `peerRange` | See below | `{ "avenx-core": "<range>" }`, the versions the plugin works with. |
| `detect` | No | Helps to recognise an existing registration: `factory` is another export that returns the plugin, `global` is the global your script build defines. |
| `postInstall` | No | One line of text printed at the end, for the step only the user can do. |
| `guide` | No | The `https://` address of your documentation. |

Unknown fields are ignored, so later versions can add some. A known field with a wrong value stops the command before it changes anything, with a message that names the field.

#### Why the values are restricted

A manifest leads to edits in somebody else's source, so it is data and nothing else. `avenx add` never imports or runs anything from your package, and there is no field for a script. In particular:

* `register` and `options` accept JSON values only. The CLI parses them and writes the code itself. Variables, functions, template literals and comments are refused, and so are the keys `__proto__`, `constructor` and `prototype`. If your plugin needs a function as an option, leave it out and say so in `postInstall`.
* `import.from` cannot name another package or a file of the project.
* `postInstall` cannot contain line breaks, terminal escape sequences or invisible formatting characters.

#### Configuration

`config` can add to three options, which are the ones that tell the compiler what a plugin brings:

| Option | Value | When the project already has the option |
| :--- | :--- | :--- |
| `templateGlobals` | Array of names | Missing names are added at the end. |
| `voidTags` | Array of tag names with a hyphen | Missing tags are added at the end. |
| `warnings` | `AVX_W` codes and a severity | Missing codes are added. A code that is set to another severity is kept and reported. |

So two plugins can add to the same option, nothing is added twice, and running the command again changes nothing. If two plugins want a different severity for the same code, the one that was there first stays and the user is told.

Any other option is an error rather than ignored, because the plugin would be installed and then not work. `hooks`, `validationRules`, `alias` and the directories would let a package run commands or reach other files. The remaining options are decisions of the application. A [preprocessor](#6-compiler-preprocessors) is a function, which `avenx.config.json` cannot hold; describe that step in `postInstall` and your guide.

#### Versions

The `avenx-core` range is read from `peerRange` and from your `peerDependencies`. One of them is required, `peerDependencies` is enough, and if both are there both have to match. An incompatible project is refused before anything is installed.

Exact and partial versions, `^`, `~`, comparisons, `a - b` and `||` are understood. As in npm, a range only accepts a prerelease if it names one of the same version: `^1.0.0` does not accept `1.0.0-rc.1`, and `^1.0.0-rc.1` accepts it as well as every later `1.x` release.

#### Trying it out

An installed package is wired from its own `package.json`, without asking the registry. Install your plugin from its folder in a test project, then preview the result:

```bash
npm install ../avenx-toast
npx avenx add avenx-toast --dry-run
```

`avenx add --list` shows the official plugins only. Finding third-party plugins is not supported, because npm has no list of packages with a manifest. The keyword `avenx-plugin` makes yours easy to find in an npm search, but the CLI does not use it.

---

## 8. Testing Plugins

Test your plugin against real compiled components and test harnesses using `mountTestComponent` from `avenx-core/testing` or `AvenxMock`:

<!-- avenx-build-skip: Node test requiring the separate plugin package source. -->

```javascript
import { test } from "node:test";
import assert from "node:assert/strict";
import { AvenxApp } from "avenx-core";
import { mountTestComponent } from "avenx-core/testing";
import { toastPlugin } from "../src/index.js";

test("registers plugin and exposes global helper", () => {
  const app = new AvenxApp();
  app.use(toastPlugin, { duration: 2000 });

  assert.equal(typeof app.config.globalProperties.$notify, "function");
});
```

---

## 9. Minimal End-to-End Example

Here is a complete, minimal plugin providing a notification banner:

<!-- avenx-build-skip: Plugin module requiring its toast component. -->

```javascript
// src/index.js
import ToastComponent from "./components/ToastComponent.component.js";

export const toastPlugin = {
  name: "toastPlugin",
  install(app, options = {}) {
    const timeout = options.timeout || 3000;

    // 1. Register component
    app.register("ToastComponent", ToastComponent);

    // 2. Attach global property
    app.config.globalProperties.$notify = (text) => {
      console.log(`[Toast ${timeout}ms]: ${text}`);
    };
  }
};

export default toastPlugin;
```

### Consuming the Plugin

With a [plugin manifest](#the-plugin-manifest), `avenx add avenx-toast` does the installation and the wiring. Document the steps in your README as well, for projects where the command cannot edit a file:

<!-- avenx-build-skip: App entry requiring an installed plugin package and its app component. -->

```javascript
import { AvenxApp } from "avenx-core/runtime";
import toastPlugin from "avenx-toast";
import App from "./components/App.component.js";

const app = new AvenxApp({ target: "#app" });
app.use(toastPlugin, { timeout: 5000 });
app.register("App", App);
app.mount("App");
```

If an object plugin's `install()` throws or rejects, Avenx reports `[AVX_R17]` with the plugin name and original cause. Set a `name` property on object plugins so the diagnostic can identify them.
