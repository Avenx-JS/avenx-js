---
title: 'Editor Setup'
description: 'Use the Avenx language server in VS Code, Neovim, Zed, Helix, Sublime Text and JetBrains IDEs for diagnostics, completion, hover and navigation in Avenx files.'
---

The [Avenx language server](https://github.com/Avenx-JS/language-server) brings `avenx check` diagnostics, completion, hover, go to definition, rename, formatting and code actions into any editor that speaks the Language Server Protocol.

## VS Code

Install the [Avenx extension](https://github.com/Avenx-JS/vscode-extension). It ships the language server and needs no further setup.

## Other editors

Install the server globally (Node.js 20.19 or later):

<!-- avenx-build-skip: Shell commands for the language server. -->

```bash
npm i -g avenx-language-server
avenx-language-server --stdio
```

Then follow the guide for your editor:

- [Neovim](https://github.com/Avenx-JS/language-server/blob/main/docs/editors/neovim.md)
- [Zed](https://github.com/Avenx-JS/language-server/blob/main/docs/editors/zed.md)
- [Helix](https://github.com/Avenx-JS/language-server/blob/main/docs/editors/helix.md)
- [Sublime Text](https://github.com/Avenx-JS/language-server/blob/main/docs/editors/sublime-text.md)
- [JetBrains IDEs (LSP4IJ)](https://github.com/Avenx-JS/language-server/blob/main/docs/editors/jetbrains.md)

Use the `avenx` language ID for `*.component.js`, `*.page.js`, `*.component.css` and `*.page.css`. Keep `*.app.js`, `*.bridge.js` and `*.guard.js` as JavaScript, and keep `avenx.config.json` as JSON. On those JavaScript files, the Avenx server runs alongside your editor's JavaScript and TypeScript tooling to provide Avenx diagnostics, navigation and document links. JavaScript completion still comes from the editor's JavaScript tooling.

The [overview](https://github.com/Avenx-JS/language-server/blob/main/docs/editors/README.md) lists the file patterns, initialization options and settings shared by all guides.

## What `avenx init` still sets up

The language server does not replace the editor setup `avenx init` writes: the `jsconfig.json` exclusions for `*.component.js` and `*.page.js`, the HTML-mode file association and `avenx.html-data.json`. Those give tag and attribute completion with no install, and they stay in place once the server is running. See [TypeScript & JSDoc Support](/getting-started/typescript/) for that setup.

## Relationship to ESLint and Prettier

The server surfaces `avenx check` diagnostics and formats Avenx files while you edit. The [ESLint guide](/guides/eslint/) covers template validation on the command line and in CI, and the [Prettier guide](/guides/prettier/) covers formatting the rest of the project; those two are what run outside the editor.
