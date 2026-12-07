---
title: 'Editor Setup'
description: 'Use the Avenx language server in VS Code, Neovim, Zed, Helix, Sublime Text and JetBrains IDEs for diagnostics, completion, hover and navigation in Avenx files.'
---

The [Avenx language server](https://github.com/Avenx-JS/language-server) brings `avenx check` diagnostics, completion, hover, go to definition, rename, formatting and code actions into any editor that speaks the Language Server Protocol.

## VS Code

Install the [Avenx extension](https://github.com/Avenx-JS/vscode-extension). It ships the language server and needs no further setup.

## Other editors

Install the server globally (Node.js 18 or later):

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

Every editor has to recognize Avenx files as their own file type (language id `avenx`) instead of JavaScript or CSS: `*.component.js`, `*.page.js`, `*.bridge.js`, `*.guard.js`, `*.component.css` and `*.page.css`. `avenx.config.json` stays JSON. The [overview](https://github.com/Avenx-JS/language-server/blob/main/docs/editors/README.md) lists the file patterns, initialization options and settings shared by all guides.
