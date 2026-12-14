---
title: 'Project Structure'
description: 'Understand the folder and file structure of an Avenx-JS application workspace.'
---

When you scaffold a project using `avenx init`, the CLI creates a workspace layout based on the `--layout` option (`routing` by default, or `blank`).

## Routing Layout (`avenx init --layout routing`)

The default `routing` layout scaffolds a multi-page starter with `home` and `about` pages and a shared `navbar` component:

```text
my-avenx-app/
├── .vscode/                        # Editor configurations for VS Code
│   ├── avenx.html-data.json        # HTML tag/attribute completion and hover docs for Avenx tags
│   ├── jsconfig.json               # Enables path intelligence
│   └── settings.json               # Custom file association bindings
├── dist/                           # Compilation target output (populated by `avenx build`)
├── src/                            # Main application source directory
│   ├── components/                 # Conventional location for reusable UI components
│   │   └── navbar/
│   │       ├── navbar.component.css
│   │       └── navbar.component.js
│   ├── global/                     # Shared global assets, styles, and bridges (populated by `avenx generate bridge`)
│   ├── guards/                     # Route transition guards (populated by `avenx generate guard`)
│   ├── pages/                      # Page components (routed views)
│   │   ├── about.page.css
│   │   ├── about.page.js
│   │   ├── home.page.css
│   │   └── home.page.js
│   └── main.app.js                 # Main application bootstrap and router setup
├── .gitignore                      # Ignores node_modules, dist, .env files, and traces (checked by `avenx doctor`)
├── .prettierrc                     # Loads the Avenx Prettier plugin for component formatting
├── avenx.config.json               # Project configuration and `$schema` reference
├── index.html                      # Application entry document
└── package.json                    # Node dependencies and project scripts
```

## Blank Layout (`avenx init --layout blank`)

The `blank` layout scaffolds the same root configuration and directories without starter pages or components, leaving `src/main.app.js` minimal so you can mount your own root component:

```text
my-avenx-app/
├── .vscode/                        # Editor configurations for VS Code
│   ├── avenx.html-data.json        # HTML tag/attribute completion and hover docs for Avenx tags
│   ├── jsconfig.json               # Enables path intelligence
│   └── settings.json               # Custom file association bindings
├── dist/                           # Compilation target output (populated by `avenx build`)
├── src/                            # Main application source directory
│   ├── components/                 # Conventional location for reusable UI components
│   ├── global/                     # Shared global assets, styles, and bridges (populated by `avenx generate bridge`)
│   ├── guards/                     # Route transition guards (populated by `avenx generate guard`)
│   ├── pages/                      # Page components (routed views)
│   └── main.app.js                 # Minimal application bootstrap
├── .gitignore                      # Ignores node_modules, dist, .env files, and traces (checked by `avenx doctor`)
├── .prettierrc                     # Loads the Avenx Prettier plugin for component formatting
├── avenx.config.json               # Project configuration and `$schema` reference
├── index.html                      # Application entry document
└── package.json                    # Node dependencies and project scripts
```

## Static Assets

Avenx-JS does not scaffold an assets directory, and there is no special build step for one. Put images, fonts, icons, a `robots.txt` and other static files anywhere in the project; `public/` is the conventional home, and `avenx serve` watches both `public/` and `assets/`, reloading the browser when a file in either changes.

Static files are served from the project root — they are **not** mapped to `/`. A file at `public/logo.png` is served at `/public/logo.png` (requesting `/logo.png` returns a 404), so reference it by its path from the project root:

```html
<img src="/public/logo.png" alt="Logo" />
```

`avenx build` compiles `src/` into `dist/` and does **not** copy `public/` or `assets/`, so they are not part of `dist/`. Deploy them alongside `dist/` and `index.html`, keeping the same relative layout, so `/public/logo.png` resolves in production exactly as it does with `avenx serve`. See the [Deployment Guide](/guides/deployment/) for the complete set of files to deploy.

## Key Configuration and Editor Files

- **`avenx.config.json`** — Controls source/output directories, style preprocessors, and compiler options, and includes a `$schema` reference checked by `avenx doctor`. See the [Configuration Reference](/getting-started/configuration/).
- **`.prettierrc`** — Registers the Avenx Prettier plugin so editor formatting and `avenx format` understand Avenx component syntax. See the [Prettier Guide](/guides/prettier/).
- **`.vscode/avenx.html-data.json`** — Provides VS Code's HTML language service with tag and attribute completion and hover documentation for Avenx tags (referenced from `.vscode/settings.json`).
- **`.gitignore`** — Excludes `node_modules/`, `dist/`, `.env*` secrets, and `.avenx/traces/` recordings; `avenx doctor` checks that these rules are present.
- **`eslint.config.mjs` (optional, authored by hand)** — Not created by `avenx init`. Create it manually when you want IDE or CI component tag casing validation with `avenxTemplateParser` and `componentTagNamingRule`. See the [ESLint Template Validation Guide](/guides/eslint/).

:::note
**Compilation Note:** During builds, Avenx-JS compiles every `.component.js` file under `src/`, plus pages under `src/pages/`, bridges in `src/global/`, and guards in `src/guards/`. It bundles the modules used by your app into `dist/bundle.js` and `dist/bundle.css`. `src/components/` is the conventional component location; components can also live beside the code that uses them, such as in `src/layouts/` or `src/features/`. `avenx generate component <name> --dir src/features/<feature>` writes one there and imports it from that folder in `main.app.js`, and `scaffold.componentsDir` in `avenx.config.json` makes such a folder the default (see [`avenx generate`](/cli-reference/commands/)). No runtime bundler like Webpack/Vite is needed.
:::
