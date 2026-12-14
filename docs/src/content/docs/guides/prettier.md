---
title: 'Prettier Formatting'
description: 'Configure Prettier and editor format-on-save with avenx-core/tooling/prettierPlugin so SFCs and .component.css/.page.css files format identically to avenx format.'
---

`avenx format` formats `.component.js`, `.page.js`, `.component.css`, `.page.css`, JavaScript, Markdown, and JSON files using Avenx's built-in Prettier plugin (`avenx-core/tooling/prettierPlugin`). Configuring the same plugin in `.prettierrc` lets your editor's format-on-save and standalone `prettier` commands match `avenx format --check`.

---

## Why Plain Prettier Fails on SFCs

Avenx Single-File Components (`.component.js` and `.page.js`) use HTML-like template syntax and metadata tags (`<state>`, `<computed>`, `<action>`, `<resource>`, `<@if>`, `<@for>`) inside `.js` files. Without the Avenx plugin, Prettier parses those files as standard JavaScript and fails with a syntax error:

<!-- avenx-build-skip: Example formatter output. -->

```text
$ prettier src/pages/home.page.js
[error] src/pages/home.page.js: SyntaxError: Adjacent JSX elements must be wrapped in an enclosing tag.
```

---

## Configuration (`.prettierrc`)

Add `"avenx-core/tooling/prettierPlugin"` to the `"plugins"` array in your project's `.prettierrc`:

<!-- avenx-build-skip: Prettier configuration file. -->

```json
{
  "tabWidth": 2,
  "useTabs": false,
  "semi": true,
  "singleQuote": true,
  "printWidth": 120,
  "plugins": ["avenx-core/tooling/prettierPlugin"]
}
```

With this configuration in place, running `prettier` directly from your project root produces the exact same output as `avenx format`:

<!-- avenx-build-skip: Shell formatting command. -->

```bash
npx prettier src/pages/home.page.js
```

You can also pass the plugin explicitly on the command line without modifying `.prettierrc`:

<!-- avenx-build-skip: Shell formatting command. -->

```bash
npx prettier --plugin avenx-core/tooling/prettierPlugin src/pages/home.page.js
```

---

## Component & Page Stylesheets (`.component.css` / `.page.css`)

The same `avenx-core/tooling/prettierPlugin` plugin handles Avenx-specific style blocks (`<@global>` and `<@css>`) inside `.component.css` and `.page.css` files. No separate CSS plugin entry is needed—adding `"avenx-core/tooling/prettierPlugin"` to `.prettierrc` covers both SFC templates and their companion stylesheets.

---

## Editor & Workspace-Root Resolution

If your editor reports **"Cannot find package 'avenx-core/tooling/prettierPlugin'"** or **"plugin not found"**:

1. **Monorepo / nested app folder:** Some editors resolve Prettier plugins relative to the workspace root rather than the edited file's directory. Open the Avenx project folder directly as the workspace root, or point the editor's Prettier working directory to the folder containing `package.json` and `node_modules`.
2. **Global Prettier binary:** Configure your editor extension to use the project's local `node_modules/prettier` instead of a global Prettier installation, which cannot resolve project-local `node_modules/avenx-core`.
3. **Explicit relative path fallback:** If your editor still fails to resolve the package export specifier, reference the plugin path relative to the `.prettierrc` file: `"./node_modules/avenx-core/lib/core/tooling/prettierPlugin.js"`.

---

## See Also

- [`avenx format`](/cli-reference/commands#19-avenx-format) — Format or `--check` all project files from the CLI.
- [ESLint Template Validation](/guides/eslint) — Lint Avenx SFC templates in your editor and CI.
