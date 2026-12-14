# @avenx/vite

Official [Vite](https://vitejs.dev/) plugin for [Avenx.js](https://github.com/avenx-js/avenx-js).

`@avenx/vite` integrates Avenx Single-File Components (SFCs), pages, scoped styles, and Hot Module Replacement (HMR) into the Vite build toolchain. It runs as a pre-transform plugin (`enforce: 'pre'`), compiling Avenx templates and companion stylesheets into standard ES modules during development and production builds.

---

## Features

- **Pre-transform compilation**: Compiles `.component.js` and `.page.js` files before Vite processes them.
- **Scoped CSS processing**: Extracts and scopes `<@css>` blocks from co-located `.component.css` and `.page.css` stylesheets.
- **Hot Module Replacement (HMR)**: Listens for component and stylesheet changes, dispatching reload signals to the browser through Vite's WebSocket server.
- **Template Source Maps**: Generates VLQ-encoded Source Map v3 data so browser DevTools can map compiled JavaScript lines directly back to original template lines.
- **Vite ecosystem access**: Seamlessly combines with other Vite plugins, PostCSS, Tailwind CSS, path aliases, and modern bundler tooling.

---

## Installation

`@avenx/vite` is not on npm yet. Until a release publishes it, install it from a
checkout, together with the `avenx-core` from the same checkout, as described in
the [installation guide](https://docs.avenx-js.com/cli-reference/vite-plugin/#package-installation).
`vite` itself installs from npm as usual.

### Peer Dependencies

`@avenx/vite` requires the following peer dependencies declared in `package.json`:

| Package      | Supported Version Range |
| :----------- | :---------------------- |
| `vite`       | `^7.0.0 \|\| ^8.0.0`    |
| `avenx-core` | `^` this plugin's own version (versioned in lockstep) |

---

## Quick Start

Register the plugin in your `vite.config.js`:

```javascript
// vite.config.js
import { defineConfig } from 'vite';
import { avenxVite } from '@avenx/vite';

export default defineConfig({
  plugins: [avenxVite()],
});
```

> **Note:** Both named imports (`avenxVite`, `avenxPlugin`) and the default
> export (`import avenxVite from '@avenx/vite'`) are supported.

---

## Plugin Options

`avenxVite(options)` accepts an optional configuration object:

```javascript
// vite.config.js
import { defineConfig } from 'vite';
import { avenxVite } from '@avenx/vite';

export default defineConfig({
  plugins: [
    avenxVite({
      debug: false,
      csp: { strict: true },
    }),
  ],
});
```

| Option | Type | Default | Description |
| :----- | :--- | :------ | :---------- |
| `debug` | `boolean` | `false` | Logs resolution, loading, compilation, and HMR events. Also prints each compiled component or page module. |
| `csp` | `{ strict?: boolean }` | Not set | `strict: true` fails a transform with `AVX_C31` when expressions cannot all be compiled, instead of relying on the runtime interpreter, which needs `'unsafe-eval'`. Either this option or `config.csp.strict` can enable strict mode. |
| `config` | `Record<string, unknown>` | Not set | Parsed `avenx.config.json` object passed to the compiler and style processor. |
| `style` | `Record<string, unknown>` | `{}` | Options passed to the style processor. |
| `voidTags` | `string[]` | `[]` | Extra tag names to treat as void elements. |

The supported options are declared in [`src/index.d.ts`](./src/index.d.ts).
The plugin returns template source maps to Vite during compilation. To emit
bundle maps for a production build, set Vite's `build.sourcemap` option.

---

## File Conventions

The plugin detects and processes Avenx files based on standard naming conventions:

| File Type           | Recognized Suffixes / Patterns                          | Description                                                                                         |
| :------------------ | :------------------------------------------------------ | :-------------------------------------------------------------------------------------------------- |
| **Component**       | `*.component.js`, `*.component.html`, `*.component.avx` | Compiled via `ComponentParser` and wrapped as an ES module exporting the generated component class. |
| **Page**            | `*.page.js`, `*.page.html`, `*.page.avx`                | Compiled as a page module and wrapped with `AvenxPage` runtime imports.                             |
| **Component Style** | `*.component.css`                                       | Co-located stylesheet whose `<@css>` blocks are scoped to the matching component.                   |
| **Page Style**      | `*.page.css`                                            | Co-located stylesheet whose `<@css>` blocks are scoped to the matching page.                        |

> **Important:** Do not write explicit `export default` statements inside
> `.component.js` or `.page.js` source files. The plugin automatically generates
> and appends `export default ClassName;` during compilation.

---

## Example Project

A complete, runnable Vite application using `@avenx/vite` is located in [`example/`](./example).

To run the example:

```bash
cd plugins/avenx-vite/example
npm install
npm run dev
```

---

## Documentation

For full architectural details, compiler lifecycle explanations, and advanced debugging tips, refer to the [Vite Plugin Reference Guide](https://docs.avenx-js.com/cli-reference/vite-plugin/) in the official documentation.

---

## License

MIT © Avenx Team
