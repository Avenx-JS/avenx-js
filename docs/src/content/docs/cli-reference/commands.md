---
title: 'CLI Commands'
description: 'Explore the command-line interface of Avenx-JS to create, compile, run, and watch projects.'
---

The `avenx` command line interface streamlines your development workflow. It handles application scaffolding, code generation, destruction, building, watching, serving, project architecture inspection, template validation, environment health diagnostics, environment inspection/configuration, offline diagnostic code explanation, and semantic data-flow queries.

## Command Syntax

```bash
npx avenx <command> [type] [name] [options]
```

---

## Global Flags & Options

The following flags can be passed globally to `avenx` commands:

| Option         | Alias | Description                                                                                                                                                                                                                                                          | Supported Commands                                                                                                                        |
| :------------- | :---- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- |
| `--dry-run`    | `-d`  | Previews file creation, modification, or deletion actions without modifying disk.                                                                                                                                                                                    | `init`, `generate`, `destroy`, `add`, `check --fix`                                                                                       |
| `--force`      | `-f`  | Forces command execution by bypassing uncommitted Git working tree status checks. The check reads the project directory, and is skipped when the project is not in a Git repository. Declining its prompt exits `1`.                                                 | `init`, `generate`, `destroy`, `add`, `build`, `check --fix`                                                                              |
| `--dev`        |       | Selects development mode: readable runtime, inline CSS source maps.                                                                                                                                                                                                  | `build`, `serve`, `watch`, `stats`                                                                                                        |
| `--prod`       |       | Selects production mode: minified runtime. The default for `build`.                                                                                                                                                                                                  | `build`, `serve`, `watch`, `stats`                                                                                                        |
| `--quiet`      | `-q`  | Suppresses progress, success summaries, asset sizes and CSP reports while keeping warnings and errors. Overrides `logging.level` for this invocation without changing the config file; `logging.silent` retains its meaning. JSON and SARIF output remain available. | `build`, `check`                                                                                                                          |
| `--csp-strict` |       | Refuses to emit anything needing `script-src 'unsafe-eval'`, in a development build too. Equivalent to `"csp": { "strict": true }`.                                                                                                                                  | `build`, `serve`, `watch`                                                                                                                 |
| `--json`       | `-j`  | Machine-readable output.                                                                                                                                                                                                                                             | `check`, `doctor`, `stats`, `atlas`, `atlas diff`, `impact`, `why`, `explain`, `inspect`, `env`, `trace list`, `trace view`, `trace diff` |
| `--depth=<n>`  |       | How many hops a graph query follows. Defaults to 12.                                                                                                                                                                                                                 | `impact`, `why`                                                                                                                           |
| `--no-color`   |       | Disables colored terminal output.                                                                                                                                                                                                                                    | Global                                                                                                                                    |
| `--help`       |       | Prints the command and option summary and exits before the command runs.                                                                                                                                                                                             | Global                                                                                                                                    |
| `--version`    | `-v`  | Displays the installed version of the Avenx-JS CLI package.                                                                                                                                                                                                          | Global                                                                                                                                    |

## Terminal Formatting & CI Environment

The Avenx-JS CLI features a zero-dependency ANSI styling system (implemented in `bin/colors.js`) that provides color-coded terminal diagnostics, clear section headings, and status badges across all commands (`build`, `serve`, `doctor`, `inspect`, `check`, etc.).

### Automatic TTY & Color Support Detection

By default, the CLI automatically detects whether the active output stream can render ANSI escape sequences using standard terminal detection heuristics:

- **Interactive TTY**: If `process.stdout.isTTY` is `true` and the terminal reports color capability (`stdout.hasColors()`), ANSI colors are enabled automatically.
- **Pipes & Non-TTY Streams**: When output is redirected to a file (e.g. `avenx build > build.log`) or piped to another process (e.g. `avenx build | grep error`), ANSI color codes are automatically stripped to keep the output clean and parseable.
- **Dumb Terminals**: When `TERM=dumb` is detected, ANSI styling is disabled.
- **Machine-Readable Modes**: Commands producing structured output (e.g. `avenx check --json` or `avenx inspect --json`) always emit uncolored, valid JSON regardless of environment settings.

---

### Environment Variables & CI/CD Integration

You can customize or override automatic terminal color detection in automated CI/CD pipelines (such as GitHub Actions, GitLab CI, CircleCI, Jenkins), scripts, and log collectors:

| Variable / Flag                 | Behavior & Purpose                                                                                                                                                         | Examples                                                                |
| :------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------- |
| `NO_COLOR`                      | Disables all ANSI styling according to the [no-color.org](https://no-color.org) standard when set to any non-empty string.                                                 | `NO_COLOR=1 avenx build`                                                |
| `FORCE_COLOR`                   | Forces ANSI color codes on non-TTY streams and CI runners (unless explicitly set to `'0'` or `'false'`). Useful for preserving color output in GitHub Actions log viewers. | `FORCE_COLOR=1 avenx build`<br />`FORCE_COLOR=0 avenx build` (disables) |
| `TERM=dumb`                     | Disables ANSI escape codes for basic or restricted terminal emulators.                                                                                                     | `TERM=dumb avenx serve`                                                 |
| `--no-color`<br />`--no-colors` | CLI argument to disable colored output for a single invocation.                                                                                                            | `npx avenx build --no-color`                                            |

#### GitHub Actions Workflow Example

Preserve colored build diagnostics in GitHub Actions summary logs:

```yaml
name: Build and Check
on: [push, pull_request]

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm install
      # Force colored CLI output in CI console logs
      - name: Build Project
        run: npx avenx build
        env:
          FORCE_COLOR: '1'
      # Machine-readable checks without color
      - name: Validate Templates
        run: npx avenx check --json > report.json
```

---

### Programmatic Color API (`bin/colors.js`)

Developers creating custom CLI extensions, pre-build scripts, or build plugins on top of Avenx-JS can import and use the programmatic styling utilities:

```javascript
import {
  detectColorSupport,
  isColorEnabled,
  setColorEnabled,
  bold,
  dim,
  red,
  green,
  yellow,
  blue,
  cyan,
  gray,
  createSeverityFormatter,
} from './bin/colors.js';
```

#### API Methods

| Method                      | Return Type | Description                                                                                                                                         |
| :-------------------------- | :---------- | :-------------------------------------------------------------------------------------------------------------------------------------------------- |
| `detectColorSupport()`      | `boolean`   | Re-evaluates CLI flags (`--no-color`), environment variables (`NO_COLOR`, `FORCE_COLOR`, `TERM`), and `stdout.isTTY` to determine color capability. |
| `isColorEnabled()`          | `boolean`   | Returns whether ANSI color styling is currently active in the process.                                                                              |
| `setColorEnabled(value?)`   | `boolean`   | Manually enables (`true`) or disables (`false`) ANSI escape code generation. Calling without arguments re-runs automatic detection.                 |
| `createSeverityFormatter()` | `function`  | Creates a logging formatter for `AvenxLogger` that tints warnings in yellow and errors in red while preserving plain text and objects.              |

#### ANSI Styling Helpers

When color styling is active, styling helpers wrap strings with their corresponding ANSI open/close escape codes. When disabled, they return the input string unchanged:

```javascript
import { bold, green, red, yellow, cyan } from './bin/colors.js';

console.log(bold(cyan('=== Avenx Custom Build Step ===')));
console.log(green('✔ Assets compiled successfully.'));
console.log(yellow('âš  Bundle budget threshold reached.'));
console.log(red('✖ Critical compilation failure.'));
```

#### Custom Script Example

```javascript
import { setColorEnabled, isColorEnabled, green, red } from './bin/colors.js';

// Explicitly configure color emission for custom tool
if (process.argv.includes('--plain')) {
  setColorEnabled(false);
}

function logStatus(taskName, success) {
  const statusBadge = success ? green('PASS') : red('FAIL');
  console.log(`[${statusBadge}] ${taskName}`);
}

logStatus('Linting templates', true);
logStatus('Checking bundle size', false);
```

---

## Available Commands

### 1. `avenx init`

Scaffolds a new Avenx-JS application workspace structure in the current working directory, or with a name, in a new directory of that name.

```bash
avenx init [name] [--layout …] [--style …] [--git] [-y]
```

- With no name, the project is scaffolded into the current directory.
- With a name, `avenx init my-app` creates `./my-app`, scaffolds into it and prints `cd my-app` as the next step. The generated `package.json` takes the directory's name.
- If `avenx.config.json` already exists, initialization is refused before writing any files. Use `--force` to explicitly reinitialize the project, or `avenx init <name>` to create a new one. `--yes` only accepts wizard defaults; it does not authorize overwriting configuration. A `--dry-run` preview is still available without `--force`.
- The name follows the rules of the other scaffold commands (a leading letter, then letters, digits, `-` and `_`), so `avenx init ../foo` and `avenx init "my app"` are refused.
- An existing directory that is not empty is refused before anything is written, unless `--force` is passed.

#### Interactive Project Wizard (`runWizard`)

`--dry-run` (or `-d`) previews the directories and files without creating them, including the named project directory. Existing configuration and package files stay unchanged, and the output is labelled `[Dry Run]`.

When invoked in an interactive terminal, `avenx init` launches an interactive setup wizard prompting for project preferences:

1. **Style Preprocessor Choice:**
   - `1. None (Vanilla CSS)` (Default)
   - `2. Sass (SCSS)`
   - `3. Less`
   - `4. PostCSS`
     _(Writes chosen preprocessor to `avenx.config.json` under `"style": { "preprocessor": "..." }`)._

2. **Layout Template Choice:**
   - `1. Blank (Minimal setup)` (Default)
   - `2. Routing (Basic navigation with Navbar, Home, and About pages)`

3. **Initialize a git repository?**
   - `1. No` (Default)
   - `2. Yes`
     _(Runs `git init`, `git add -A`, and one commit, `Initial commit from avenx init`. Skipped, with a note, if git is unavailable or the directory is already inside a repository.)_

#### Generated Structure

- `src/components/`, `src/pages/`, `src/global/`, `src/guards/`, `dist/`
- `index.html`, `src/main.app.js`, `avenx.config.json`, `.vscode/settings.json`, `.vscode/jsconfig.json`

#### Options & Flags

| Flag / Option            | Alias | Description                                                                                                                                                                   |
| :----------------------- | :---- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--layout <name>`        |       | Specifies the starter project template layout (`blank` or `routing`). Default is `blank`.                                                                                     |
| `--style <preprocessor>` |       | Configures the CSS preprocessor in `avenx.config.json` (`none`, `sass`, `less`, or `postcss`). Default is `none`.                                                             |
| `--git`                  |       | After scaffolding, initializes a git repository and makes the first commit. Off by default.                                                                                   |
| `-y`, `--yes`            |       | Bypasses interactive wizard prompts in TTY terminals and uses default choices (`none` preprocessor, `blank` layout, no git repository). Recommended for CI/CD and automated scaffolding scripts. |
| `-i`, `--interactive`    |       | Forces interactive wizard prompts to run, even in non-TTY or piped terminal environments.                                                                                     |
| `-f`, `--force`          |       | Overwrites existing files or bypasses uncommitted Git working tree status checks.                                                                                             |

#### Environment Variables

- **`AVENX_FORCE_INTERACTIVE=true`**: When set in the environment, forces the interactive project wizard prompts to execute regardless of TTY status.

#### Usage Examples

```bash
# Interactive project scaffolding wizard
npx avenx init

# Create ./my-app and scaffold into it
npx avenx init my-app

# Non-interactive / CI scaffolding with default options
npx avenx init -y

# Also initialize a git repository and make the first commit
npx avenx init my-app --yes --git

# Force interactive wizard in piped or scripted environments
npx avenx init --interactive --force
```

---

### 2. `avenx generate` (alias: `g`)

Generates boilerplate code for components, pages, global state bridges, and navigation guards. Automatically registers new components in `src/main.app.js`; pages print instructions for adding a route.

#### Subtypes

- **Component (`component`, `c`)**: Creates `src/components/<name>/<name>.component.js` and `.css`, and registers it in `main.app.js` unless it is registered there already.
- **Page (`page`, `p`)**: Creates `src/pages/<name>.page.js` and `.css` for client-side routing.
- **Bridge (`bridge`)**: Creates a shared reactive state module at `src/global/<name>.bridge.js` built with the `bridge()` factory.
- **Guard (`guard`)**: Creates a navigation guard class at `src/guards/<name>.guard.js` extending `AvenxGuard`.
- **Test (`test`)**: Adds a colocated test to an existing component, page, bridge, or guard with `avenx generate test [<kind>] <name>`. The source, stylesheet and registrations are left intact. An existing test is protected unless `--force` is given.

#### Tests for Existing Files

With one name, `avenx generate test <name>` checks the four scaffold source paths and selects the kind whose file exists. Names use the same normalization as generation: `UserProfile`, `userProfile`, and `user_profile` resolve to `user-profile`. Paths below use the default `srcDir` of `src`; a configured `srcDir` is respected. A component is looked up in `scaffold.componentsDir` when that is set, and `--dir <path>` makes the lookup read `<path>` instead of the default folders (pages excluded).

| Kind        | Existing source                             | Generated test                                   |
| :---------- | :------------------------------------------ | :----------------------------------------------- |
| `component` | `src/components/<name>/<name>.component.js` | `src/components/<name>/<name>.component.test.js` |
| `page`      | `src/pages/<name>.page.js`                  | `src/pages/<name>.page.test.js`                  |
| `bridge`    | `src/global/<name>.bridge.js`               | `src/global/<name>.bridge.test.js`               |
| `guard`     | `src/guards/<name>.guard.js`                | `src/guards/<name>.guard.test.js`                |

If no source file exists, the command exits 1 and lists the checked paths. If multiple kinds share the name, it exits 1 with an ambiguity message and lists each choice and path. It writes nothing, even with `--force` or `--dry-run`. Select the intended kind explicitly, for example `avenx generate test page home` or `avenx generate test component home`. Explicit kinds are `component`, `page`, `bridge`, and `guard`; unknown kinds and surplus arguments are refused.

The built-in component test mounts the component and checks that it renders; a `TODO` comment marks where to add behavior assertions. It retains the `component.test.js.template` override used by `--with-test`. The page test checks the scaffold's title, content, and mocked route params. The bridge test checks `value`, `isEmpty`, and the `change` event after `setValue()`. The guard test checks authentication allow/redirect outcomes and uses an explicitly mocked deny decision to demonstrate blocked navigation. Adapt scaffold assertions when changing the generated page, bridge, or guard.

Follow each generated file's setup comment to run it with Vitest. Pages require `@avenx/vite` and `happy-dom`; guards require `happy-dom` for `localStorage`. Bridge tests run in Node without a DOM or the Vite plugin.

#### Options

- `--dry-run` / `-d`: Previews generated files without writing to disk.
- `--force` / `-f`: Allows overwriting existing generated files and bypasses Git working tree status checks. For `generate test`, only the test file is replaced; the target must still exist and resolve unambiguously.
- `--with-test`: Also writes a colocated unit test next to a generated component or page, for example `avenx generate page dashboard --with-test`. `--no-test` skips it and takes precedence if both flags are present. Tests are disabled by default.
  The built-in `--with-test` tests exercise the default scaffolds; adapt their assertions as the component or page changes. To add a test later, use `avenx generate test [<kind>] <name>`; it also accepts `--dry-run` and `--template`. Page templates are validated before any source, stylesheet, or test file is written.
- `--no-style`: Writes a component or page without its stylesheet (`.component.css` or `.page.css`), for projects that style components another way. The generated template then has no `@css` references, so it builds without `AVX_W49`.
- `--dir <path>`: Writes a component, bridge, or guard into `<path>` instead of its default folder, for projects organised by feature. The path is read from the project root and has to be inside `srcDir`; a path outside it is refused. A component keeps its own folder (`--dir src/features/checkout` writes `src/features/checkout/card/`), and the import added to `main.app.js` points there. Bridges are only found in `src/global/` and `src/bridges/`, so a bridge's `--dir` has to be a folder inside one of them, such as `src/global/auth`. Pages do not take `--dir`, because the compiler finds pages in `src/pages/` only. A guard outside `src/guards/` and `src/global/` has to be attached to a route by its class (`guards: [AuthGuard]` with the import the generator prints), because a guard named by string only resolves from those two folders (`AVX_W76`). `generate test` and `avenx destroy` take the same `--dir` to find what was written there. The inline `--dir=<path>` form is also accepted.

Project defaults can be set with `scaffold.test`, `scaffold.style`, `scaffold.template`, and `scaffold.componentsDir` (the folder components are generated in when `--dir` is not given) in `avenx.config.json`. Explicit flags override configuration; see [Scaffold defaults](/getting-started/configuration/#scaffold-defaults-scaffold).

- `--template <name>` / `-t <name>`: Generates from the override named `<name>` under `templatesDir` (for example `.avenxtemplates/component/<name>/component.js.template`) instead of the default template. For tests, use `<kind>.test.js.template`, such as `.avenxtemplates/page/house/page.test.js.template`. Inline `--template=house` and `-t=house` forms are also accepted. Unknown template names fail without writing files; `generate test` validates templates during `--dry-run` too. See [Custom Templates](/cli-reference/custom-templates/).

#### Usage Examples

```bash
# Generate component
pnpm exec avenx g counter

# Generate page with alias
pnpm exec avenx g p dashboard

# Preview page generation without writing to disk
pnpm exec avenx g p user-profile --dry-run

# Generate shared reactive bridge
pnpm exec avenx g bridge shopping-cart

# Generate route guard
pnpm exec avenx g guard auth

# Generate a component in a feature folder, imported from there in main.app.js
pnpm exec avenx g component card --dir src/features/checkout

# Add a test to an existing component
pnpm exec avenx generate test counter

# Resolve the existing page, bridge, or guard automatically
pnpm exec avenx generate test dashboard
pnpm exec avenx generate test shopping-cart
pnpm exec avenx generate test auth

# Select a page when a component shares its name
pnpm exec avenx generate test page home

# Preview replacing a page test with a named override
pnpm exec avenx generate test page dashboard --template house --force --dry-run

# Generate a page and its test together
pnpm exec avenx generate page reports --with-test
```

---

### 3. `avenx destroy` (alias: `d`)

Removes scaffolded component, page, bridge, or guard files and automatically cleans up their import statements and registrations inside `src/main.app.js`.

Before deleting, `destroy` asks Atlas what still references the symbol (the same graph as `avenx impact`). References in the files being deleted and in `main.app.js` are ignored, because those are cleaned up. Any other remaining reference is printed, and the command exits 1 unless `--force` is passed.

#### Subtypes

- **Component (`component`, `c`)**: Deletes the files `generate` created in `src/components/<name>/` (`<name>.component.js`, `.component.css`, `.component.test.js`) and cleans up `main.app.js`. Any other file in the folder, such as an image or helper module added by hand, is kept, and `destroy` says which files it kept. The folder is removed only when it is empty afterwards. `--force` removes the whole folder, including those files.
- **Page (`page`, `p`)**: Deletes `src/pages/<name>.page.js` and `.css`.
- **Bridge (`bridge`)**: Deletes `src/global/<name>.bridge.js`.
- **Guard (`guard`)**: Deletes `src/guards/<name>.guard.js`.

#### Options

- `--dry-run` / `-d`: Previews files that would be removed, and any remaining references that would break, without deleting anything.
- `--force` / `-f`: Bypasses Git working tree status checks, and deletes even when remaining references would break.
- `--dir <path>`: Finds a component, bridge, or guard generated with `--dir <path>`. Components also follow `scaffold.componentsDir`. Pages do not take it. When a component or guard is not in the folder `destroy` looks in but `main.app.js` imports it from another one, nothing is changed and the error names the `--dir` to use.

#### Usage Examples

```bash
# Delete component and clean up registrations
npx avenx d counter

# Preview page deletion
npx avenx d p dashboard --dry-run

# Delete a component generated with --dir
npx avenx d component card --dir src/features/checkout
```

---

### 4. `avenx build` (alias: `b`)

Compiles all component templates, scoped stylesheets, page components, and global bridges into single distribution bundle files in `distDir`.

**`avenx build` is a production build.** It bundles the minified runtime and links the CSS source map as a separate file. Pass `--dev` for a development build, which bundles the readable runtime and inlines the CSS source map:

```bash
npx avenx build
```

```bash
npx avenx build --dev
```

The active mode appears in the build header, and can also be set with `mode` in `avenx.config.json` or via `NODE_ENV=development`. See the [deployment guide](/guides/deployment#build-modes) for what the two modes differ in.

**`--csp-strict`** is additive to the mode rather than a mode of its own. It
holds the build to a bundle that needs no `script-src 'unsafe-eval'`: the
expression interpreter is left out even of a development build, an expression
the compiler could not turn into a function fails the build (`AVX_C31`) instead
of being interpreted at run time, and the emitted JavaScript is parsed and
refused if it can still evaluate source (`AVX_C32`).

```bash
npx avenx build --dev --csp-strict
```

Every build prints the policy its output can run under, whether or not the flag
was passed:

```text
Content-Security-Policy: script-src 'self'; style-src 'self' 'unsafe-inline'
```

See [CSP-strict builds](/getting-started/configuration#csp-strict-builds-cspstrict)
and the [deployment guide](/guides/deployment#content-security-policy-csp).

**`--code-splitting`** (alias **`--split`**) emits every page under
`src/pages/` as its own ES module chunk in `<distDir>/pages/`, and the bundle
loads a page's chunk the first time the router navigates to it instead of
carrying every page class itself. It is the one-build form of
`"codeSplitting": true` in `avenx.config.json`; the output shape and the
current limitations are described under
[Code splitting](/getting-started/configuration#code-splitting-codesplitting).

```bash
npx avenx build --code-splitting
```

Deploy `dist/pages/` beside the bundle. See
[Dynamic imports, and code splitting](/guides/deployment#dynamic-imports-and-code-splitting)
in the deployment guide.

**Exit codes.** An unrecognised command exits `1` and names the closest match, so a mistyped command in a script never passes as success. `avenx build` exits `0` only on a successful build. Any fatal compiler error, a warning escalated to `"error"`, a failing lifecycle hook, or declining the working-tree prompt exits non-zero, so `avenx build && deploy` never deploys a failed build. See [Build Failures and Exit Codes](/guides/deployment#build-failures-and-exit-codes).

#### Features & Distribution Files

- Compiles `.component.js` files and extracts `<state>`, `<action>`, and `<computed>` tags.
- Bundles and scopes component CSS rules.
- Performs automatic component tree-shaking when `treeShakeComponents: true`.
- Evaluates build-time template validation rules.
- Minifies the bundled runtime in production mode.
- Verifies, with `csp.strict`, that the emitted bundle contains no `eval`, no `Function` constructor and no `with` statement.
- Generates JavaScript (`<outputName>.js`) and CSS (`<outputName>.css`) distribution bundles.
- Emits one chunk per page in `<distDir>/pages/` when `codeSplitting` is on.

#### Custom Output Bundle Names (`outputName`)

By default, `avenx build` generates `dist/bundle.js` and `dist/bundle.css`. Configure `outputName` in `avenx.config.json` to override filenames:

```json
{
  "outputName": "app.bundle"
}
```

Running `avenx build` with the above configuration produces:

```text
dist/
├── app.bundle.js
├── app.bundle.css
└── app.bundle.css.map
```

Be sure to reference the customized bundle filenames in your `index.html` entry point:

```html
<link rel="stylesheet" href="dist/app.bundle.css" />
<script src="dist/app.bundle.js"></script>
```

#### Output Directory Resolution & Troubleshooting

The build pipeline automatically creates the distribution output directory (`dist/` by default or as configured in `avenx.config.json`) if it does not already exist. If directory creation fails due to insufficient filesystem permissions or an existing blocking file, the compiler logs `[AVX_C01] Could not create dist directory`. See [AVX_C01 Troubleshooting](/troubleshooting/errors/#avx_c01--compiler_dist_creation_failed) for troubleshooting guidelines.

#### Usage Examples

```bash
npx avenx build
```

---

### 5. `avenx watch` (alias: `w`)

Runs an initial build and continuously watches for changes, automatically rebuilding the project distribution files when source or template files are edited.

Unlike `avenx serve`, `watch` does not launch a local web server or inject live-reload client scripts.

#### What `avenx watch` reacts to

- **Source and templates (`src/`, `templates/`, `.avenxtemplates/`)**: Triggers an incremental rebuild of the distribution bundle.
- **Static assets and HTML entry (`index.html`, `public/`, `assets/`)**: Acknowledged without rebuilding, because `avenx build` does not copy these files into `distDir`.
- **Configuration (`avenx.config.json`, `package.json`, `.env*`)**: Prompts you to restart `avenx watch` to load the updated configuration.
- **Other root files**: Ignored.

```bash
npx avenx watch
```

Press `Ctrl + C` to terminate watch mode.

---

### 6. `avenx check` (alias: `lint`)

Parses project templates and performs compile-time validation checks without building the project.

The command detects issues such as:

- Undeclared variables
- Undeclared computed properties
- Undeclared actions

Validation issues are reported as warnings.

**Exit codes.** `avenx check` separates errors from warnings:

- `0` — Clean, or warnings only (within `--max-warnings` when set).
- `1` — One or more compiler errors, or accessibility warnings when `--strict` / `--strict-a11y` is passed.
- `2` — Warning budget exceeded (`warningCount > n` with `--max-warnings <n>` and no errors).

> **Breaking change:** Warnings no longer fail `avenx check` by default, aligning `check` with `avenx build`. If your CI pipeline previously relied on `avenx check` failing on any warning, pass `--max-warnings 0` (which exits `2` on warnings and `1` on errors) or promote the codes you want to block on to `"error"` under `warnings` in `avenx.config.json`.

Pass `--max-warnings <n>` (or `--max-warnings=<n>`) to enforce a warning budget: `avenx check --max-warnings 0` fails when any warning is reported. Errors always take precedence and exit `1` even when the warning budget is also exceeded. In `--watch` mode, `--max-warnings` determines the colour of the per-run summary line (red when the budget is exceeded, yellow when warnings remain within budget, green when clean) rather than exiting.

Pass `--json` for machine-readable output: `{ valid, errorCount, warningCount, blockingWarningCount, maxWarnings, warningBudgetExceeded, exitCode, diagnostics[] }`, where each diagnostic carries `file`, `code`, `severity` and `message`. `file` is `null` when the diagnostic names no location.

Pass `--watch` (or `-w`) to keep checking as files under `srcDir` change.

Pass one or more file or directory paths (`avenx check <paths...>`) to check only those Avenx source files (`.component.js`, `.page.js`, `.bridge.js`, `.guard.js`, `main.app.js`) instead of the whole project. Referenced components and bridges are still resolved so cross-file checks do not produce false positives, while diagnostics and exit codes are scoped to the named targets. Paths outside the project, missing paths, or directories with no Avenx source files fail with a usage error.

Pass `--staged` to check only the Avenx source files under `srcDir` that are staged in Git, or `--changed` for the ones changed since the current branch left its base, whether the change is committed, staged or not staged yet. Only added, copied, modified and renamed files count, so deleting files selects none. `--changed` compares with the branch's upstream (`@{upstream}`, the remote branch it tracks); without one, with the first of `origin/HEAD`, `origin/main`, `origin/master`, `main` and `master` that exists. `--changed=<ref>` compares with a branch, tag or commit you name instead. Both flags work with `--json`, `--sarif`, `--quiet`, `--strict` and `--max-warnings`, but not with paths or `--watch`. When no Avenx source file is selected, `check` compiles nothing and exits `0`, and with `--changed` the line it prints says which changes that covers. Outside a Git repository both flags fail with a usage error that names the flag.

Which changes each flag reads:

| Change                       | `--staged` | `--changed` |
| ---------------------------- | ---------- | ----------- |
| Committed on the branch      | no         | yes         |
| Staged                       | yes        | yes         |
| Edited, not staged           | no         | yes         |
| New and not added to Git yet | no         | no          |

The table is about which files each flag picks: both then read those files as they are on disk (see the note under the hook below). `--changed` compares the working tree with the commit where the branch left its base (their merge base), so commits made on the base since then are not counted. Run `git add` on a new file to include it.

A pre-commit hook that checks the formatting and the templates of the files being committed:

```bash
#!/bin/sh
# .git/hooks/pre-commit
npx avenx format --staged --check || exit 1
npx avenx check --staged
```

Add `--fix` to the last line to correct what can be corrected and stage it again. Both commands read each file as it is on disk, not as it is staged. For a file with staged and unstaged edits, the working copy they read is not what will be committed, so stage the whole file (or stash the rest with `git stash --keep-index`) before relying on the hook.

Pass `--strict` (alias `--strict-a11y`) to fail the check (exit `1`) on accessibility warnings.

#### Fixing problems automatically

`avenx check --fix` corrects the diagnostics that have exactly one right answer, lists what it changed, and then reports everything that is left as usual:

```bash
npx avenx check --fix              # fix the whole project
npx avenx check --fix --dry-run    # print a diff and write nothing
npx avenx check --fix src/pages    # only these paths
npx avenx check --staged --fix     # only staged files, staged again afterwards
```

| Code      | What the fix does                                                                                                                                 | Left for you                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `AVX_C29` | `:[key]="{{ value }}"` becomes `:[key]="value"`, and `:[{{ key }}]` becomes `:[key]`                                                              | A slot that mixes text and braces, such as `:[key]="a {{ b }}"`                                    |
| `AVX_C34` | Drops empty entries and repeats from a `<@defer when="…">` list: `idle; idle; visible` becomes `idle; visible`                                    | A list with an entry that is not a literal trigger                                                 |
| `AVX_W34` | Drops `static`, `pure`, `deterministic` or `isolated` from an element that is already inside a `static` scope                                     | The same word on a component tag (there it is a prop), a `<@pure>` block tag, `data-ax-contract`   |
| `AVX_W86` | Drops the unit from a `<@suspense>` timing: `delay="200ms"` becomes `delay="200"`                                                                 | Any other value that is not a number                                                               |

`avenx explain --list --fixable` prints the same codes. Suggestions such as "Did you mean …?" are guesses and are never applied.

- **Edits.** A fix only deletes the characters that are wrong. Formatting, quotes, line endings and a byte order mark stay as they are. Comments, strings, `<script>`, `<style>` and declaration bodies are not touched. If you also use `avenx format`, run it after `--fix`.
- **Checked before writing.** Each fix is applied in memory and the file is checked again. A fix is dropped, and the reason printed, unless its problem is gone and no new diagnostic appeared. An error can hide other diagnostics of the same file; if fixing `AVX_C34` would bring one to light, correct the list by hand. A second run changes nothing.
- **Silenced codes.** A code set to `"off"` under `warnings` is not reported, so it is not fixed.
- **Files left alone.** Symbolic links, files outside the project, read-only files, files that are not valid UTF-8, and projects with template `preprocessors`. A file that changed while the fixes were prepared is not overwritten.
- **`--dry-run`** (`-d`) prints a unified diff, then the report and exit code a real run would give. Without `--fix` it is a usage error, as is `--force`.
- **Uncommitted changes.** `--fix` works on a dirty tree. If a file it is about to edit has changes that are not staged, or is not tracked, Git cannot give you back the version before the fix. On a terminal the command names those files and asks first; declining writes nothing and exits `1`. `--force` (`-f`) skips the question. It never asks when stdin or stdout is not a terminal, when `CI` is set, or with `--json` or `--sarif`: there it prints the warning and continues.
- **`--staged`.** A fixed file is staged again with `git add`, so the commit contains the fix. A staged file that also has unstaged changes is skipped and named, because staging it would add those changes to the commit.
- **`--json`** adds a `fix` object: `{ dryRun, applied[], notFixed[], restaged[] }`, plus `diff` with `--dry-run`. `diagnostics` holds what is left. `--sarif` describes what is left. `--quiet` hides the list of fixes but not the diff.
- **`--watch`** cannot be combined with `--fix`.

The exit code follows the rules above, applied to what is left: `0` when everything was fixed or only warnings within the limits remain, `1` for errors (or accessibility warnings with `--strict`), `2` when the remaining warnings exceed `--max-warnings`. Use `--max-warnings 0` to fail on any problem that remains. It is also `1` when a fix could not be written or staged.

#### SARIF for pull request annotations

`avenx check --sarif` writes a SARIF 2.1.0 log to stdout. Use
`avenx check --sarif --out avenx.sarif` to write a file instead (`-o` and
`--out=avenx.sarif` also work). Relative output paths and diagnostic file URIs
are resolved from the project root. The parent output directory must exist.
Rules use the diagnostic catalogue's descriptions and help links; findings
include line and column when the compiler has them. No position is invented
for a diagnostic without source coordinates.

The exit code follows the same rules as ordinary `check` (`0`, `1`, or `2`), including `--max-warnings` and `--strict`.
SARIF is a single-pass format and cannot be combined with `--watch` or `--json`.
After checkout and dependency installation, a GitHub Actions job with
`security-events: write` permission can upload the report even when check fails:

```yaml
- name: Check templates
  run: npx avenx check --sarif --out avenx.sarif
- name: Upload Avenx diagnostics
  if: always()
  uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: avenx.sarif
```

To annotate only the files a pull request changed, run `npx avenx check --changed=origin/main --sarif --out avenx.sarif` with the pull request's base branch in place of `main`. The checkout needs the history of both branches (`fetch-depth: 0` with `actions/checkout`). Name the base rather than relying on the upstream default: a branch pushed with `git push -u` tracks its own remote copy, so there `--changed` alone reports only the work that is not pushed yet.

This command is useful for checking templates in development and Continuous Integration (CI/CD) pipelines without generating build output.
Watch modes also react to source and project-template changes while they run.

```bash
npx avenx check

```

### 7. `avenx serve`

Launches a local live-reloading development server with automatic file watching and an embedded **Inspection Dashboard**.

#### Options & Flags

- `--port <number>`, `-p <number>` (or positional argument `avenx serve 8080`): Sets the development server TCP port (default: `3000`).
- `--host <string>`, `-h <string>`: Sets the host bind address (default: `localhost`). With an address that binds every
  interface (`0.0.0.0` or `::`), the startup message lists a `Local` URL and a `Network` URL for each external IPv4
  address: the addresses another device on the same network can open.
- `--no-live-reload` / `--live-reload=false`: Disables file watching, live reload SSE client script injection, and automatic browser refreshes.
- `--no-error-overlay` / `--error-overlay=false`: Keeps live reload, but stops build diagnostics from being shown as a browser overlay. See [Build error overlay](#build-error-overlay).
- `--trace`: Records a causal trace of the running application. Off by default. See [`avenx trace`](#14-avenx-trace) and the [Avenx Trace guide](/core-concepts/trace/).

  When a rebuild changes only `bundle.css`, `avenx serve` swaps the stylesheet in place and shows a brief “Styles updated” notice. The current route, application state, scroll position, and focus stay in place. Changes to JavaScript, or to both bundles, still reload the page. Failed builds keep the last successful stylesheet and show the build error overlay. `--no-live-reload` disables stylesheet swaps and page reloads.

- `--open [path]`, `-o [path]`: Opens the default browser once the development server is listening. Off by default; closing the browser does not stop the server. A bare `--open` opens the root. A value opens that URL fragment instead, which is useful when the page under development sits behind several navigations: `avenx serve --open /orders/4312` and `avenx serve --open "#/orders/4312"` open the same route, and `avenx serve 8080 --open` still opens the root on port 8080. `server.open` in `avenx.config.json` accepts `true` or the same string. The value is a URL, not a route, so a router `prefix` is not added for you.

Custom HTTP response headers (such as `Content-Security-Policy` or CORS headers) can be attached to every dev-server response via [`server.headers`](/getting-started/configuration#dev-server-response-headers-serverheaders) in `avenx.config.json`. These headers apply to `avenx serve` only and do not affect production builds.

#### Static files

Files are served from the project root, so `public/logo.png` is reached at `/public/logo.png` (not `/logo.png`). `avenx serve` watches `public/` and `assets/` in addition to `src/`, and reloads the browser when a file in either changes — it does not rebuild, because `avenx build` does not copy those directories into `distDir`. See [Project Structure](/getting-started/structure#static-assets) for where static files go and how to deploy them.

#### HTTPS for device testing

`--https --cert <file> --key <file>` serves the app, inspector and live-reload
channel over HTTPS. `--open` opens the same HTTPS address. Paths are resolved
relative to the project root; absolute paths are also accepted. The flags
override `server.https`, `server.cert` and `server.key` in `avenx.config.json`.

For example, generate a development certificate using [mkcert](https://github.com/FiloSottile/mkcert),
replacing `192.168.1.20` with your computer's LAN address (the `Network` line `avenx serve --host 0.0.0.0` prints):

```sh
mkcert -install
mkcert -cert-file ../dev.pem -key-file ../dev-key.pem localhost 127.0.0.1 ::1 192.168.1.20
avenx serve --host 0.0.0.0 --https --cert ../dev.pem --key ../dev-key.pem --open
```

On the device, trust mkcert's development CA and open `https://192.168.1.20:3000`.
Do not share the CA's private key or commit development private keys. Prefer
keeping certificate files outside your served project; the configured files and
symlinks to them are also refused by the static-file server.

Browsers treat `localhost` as a secure context, but a plain HTTP LAN address is
not one. A trusted HTTPS origin enables device testing of camera/microphone,
clipboard, service workers, geolocation and WebAuthn. `--https` without a pair
fails with a mkcert command; Avenx does not generate or install certificates.

#### Build error overlay

When a rebuild fails while `avenx serve` is running, the compiler diagnostics are pushed to the browser over the same `/__avenx_live_reload__` SSE channel that drives live reload and rendered as an overlay on the page. The overlay shows the severity, the `AVX_*` code, the source file with line and column, the message, and the caret-annotated code frame — the same information the terminal prints, in the window the developer is already looking at.

- **Errors block the page.** A failed build is shown as a full-page panel, because what is on screen is the previous build's output and no longer matches the source.
- **Warnings do not.** They appear as a dismissible panel in the corner that passes clicks through to the application underneath.
- **A successful rebuild clears the overlay** automatically. Reloading the page while the build is still broken brings it back, so a refresh cannot hide the reason.
- **Uncaught runtime errors and unhandled promise rejections** are shown in the same overlay while the dev server is running.
- The overlay styles itself entirely through `!important` declarations in style attributes under the element id `__avenx-error-overlay`, so an application stylesheet cannot restyle or hide it — which matters most when the stylesheet is what failed to build. Diagnostic text is HTML-escaped before it is inserted into the page.

The overlay is on by default and is controlled by [`server.errorOverlay`](/getting-started/configuration#build-error-overlay-servererroroverlay) in `avenx.config.json` or by `--no-error-overlay` on the command line. It is part of the development server only: `avenx build` emits no trace of it, and the overlay client script is injected under exactly the same conditions as the live-reload client — `text/html` responses, with live reload enabled. Turning live reload off turns the overlay off with it.

#### Visual Inspection Dashboard (`/__avenx-inspect`)

Access `http://localhost:3000/__avenx-inspect` while the dev server is running to inspect active routes, registered components, global bridges, and compiler options in real-time.

```bash
# Start server on default port 3000
npx avenx serve

# Custom port and host
npx avenx serve 8080 --host 0.0.0.0

# Disable live reload script injection
npx avenx serve --no-live-reload

# Keep live reload, but never show the build error overlay
npx avenx serve --no-error-overlay

# Start server and open the default browser
npx avenx serve --open
```

---

```bash
npx avenx check
```

For editor-integrated real-time linting and ESLint rule enforcement (PascalCase tag naming), see the [ESLint Template Validation Guide](/guides/eslint).

---

### 8. `avenx inspect` (alias: `i`)

Scans the project `src/` directory and outputs a formatted terminal tree view displaying pages (with mapped route paths), components (annotated with unused warnings), and global state bridges offline without launching a development server.

#### Command Purpose

The `avenx inspect` command analyzes application architecture, route mappings, and component utilization offline. It allows developers to quickly audit project structure, inspect route registrations, and detect orphaned components without launching a development server or browser environment.

#### Terminal Output Hierarchy

`avenx inspect` categorizes the project structure into three tree branches:

- **📄 Pages**: Lists page components (`src/pages/*.page.js`) alongside their mapped route paths (e.g. `/home`, `/user/:id`).
- **🧩 Components**: Lists UI components (`src/components/*`) annotated with `(⚠️ Unused)` warnings when unreferenced.
- **🌉 Bridges**: Lists global reactive state bridges (`src/bridges/*` or `src/global/*.bridge.js`).

#### Unused Component Detection

`avenx inspect` scans application templates, scripts, and `app.mount()` calls. If a component defined in `src/components/` is not referenced in any template tags or mount declarations, `avenx inspect` automatically flags it with `(⚠️ Unused)` in the hierarchy view.

#### Usage Example & Output Sample

```bash
# Print project route and component hierarchy
npx avenx inspect

# Or using the shorthand alias
npx avenx i

# Emit the project hierarchy as a Mermaid flowchart (default) or DOT graph
npx avenx inspect --graph
npx avenx inspect --graph --format dot
npx avenx inspect --graph --kinds pages,components --out structure.mmd
```

**Sample Output:**

```text
📦 Avenx Project Hierarchy (src/)
├── 📄 Pages (2)
│   ├── HomePage (/home) -> src/pages/home.page.js
│   └── UserPage (/user/:id) -> src/pages/user.page.js
├── 🧩 Components (2)
│   ├── Header -> src/components/header/header.component.js
│   └── UnusedBtn -> src/components/unused-btn/unused-btn.component.js (⚠️ Unused)
└── 🌉 Bridges (1)
    └── AuthBridge -> src/bridges/auth.bridge.js
```

---

### 9. `avenx doctor`

Runs environment, project configuration, directory structure, and Git working tree diagnostics to ensure your workspace meets Avenx-JS project health requirements.

#### Command Purpose & When to Run

The `avenx doctor` command performs comprehensive diagnostic health checks on your local development environment and project setup. Run this command when:

- Setting up or troubleshooting a newly scaffolded project workspace.
- Verifying environment compatibility and configuration in Continuous Integration (CI/CD) pipelines.
- Debugging unexpected build, styling, or routing issues.

#### Diagnostics Performed

`avenx doctor` checks the following areas:

1. **Node.js Environment**:
   - Verifies that Node.js version is `>= 18.0.0`.
2. **Project Configuration**:
   - Checks presence and JSON validity of `package.json`.
   - Validates `avenx.config.json` schema and emits warnings for unknown or unsupported configuration keys across top-level fields, `server`, `style`, `debug`, and `logging` blocks.
3. **Project Structure**:
   - Validates existence of the source directory (`src/` or custom `srcDir`) and build output directory (`dist/` or custom `distDir`).
   - Checks for recommended subdirectories: `src/components/`, `src/pages/`, and `src/global/`.
   - Checks the editor files (`.vscode/jsconfig.json`, `.vscode/avenx.html-data.json`, `.vscode/settings.json`), `.prettierrc`, `.gitignore` scaffold entries and root `index.html`.
4. **Git Repository Status**:
   - Checks Git status and warns if the working tree has uncommitted local changes.

#### Exit Codes

- `0`: Diagnostic checks passed successfully (or only non-critical warnings were reported).
- `1`: Diagnostic checks failed due to critical errors (e.g., Node.js version lower than required, missing or invalid `package.json`, or malformed configuration).

#### Usage Examples

```bash
# Run environment and project health diagnostics
npx avenx doctor

# Emit machine-readable output for CI tooling
npx avenx doctor --json

# Preview mechanical repairs without creating files or directories
npx avenx doctor --fix --dry-run

# Apply repairs and report their outcomes as JSON
npx avenx doctor --fix --json
```

`--json` (alias `-j`) writes a single JSON document to stdout with `root`, a `checks` array
(each with `area`, `status`, `message` and an optional `hint`), and the `pass`, `warn` and `fail`
counts. Section headings and the human summary are suppressed in this mode. Exit codes keep
their usual meaning: `0` when there are no failures, `1` when a check fails.

`--fix` creates missing companion files from the same templates as `init`, including local
template overrides, and appends missing `.gitignore` entries. Existing editor and formatter
files that differ from their templates are reported and preserved. It does not create source
files, change the configuration, install packages or initialize Git.

For `index.html`, it edits only the `src` / stylesheet `href` values that match known scaffold
bundle paths. Quotes, query strings, fragments, surrounding markup and comments are retained.
An unknown old bundle name or several possible entry points require a manual edit; doctor
reports the expected script and stylesheet paths instead of guessing. Missing `index.html`
uses the configured `distDir` and `outputName`. Repairs never follow symbolic links.

With `--fix`, an unresolved bundle reference, a refused/failed write, missing Git repository
or a critical diagnostic exits `1`; custom files, optional directories, an unbuilt project
and uncommitted changes remain informational warnings. A successful dry run exits `0` and
leaves every file unchanged. The JSON document additionally contains `dryRun` and `repairs`,
whose entries give `path`, `action` (`create`, `append`, `update`) and `status` (`planned`,
`applied`, `failed`), plus an `error` on failure. A repeated successful repair has no pending
entries. `--dry-run` requires `--fix`.

---

### 10. `avenx clean`

Deletes the target build distribution directory (typically `dist/` or configured `distDir`) to ensure a fresh build state.

```bash
npx avenx clean
```

Use `npx avenx clean --dry-run` (or `-d`) to preview the directory that would be
removed without changing any files. The preview exits successfully even when
the build output directory does not exist.

---

### 11. `avenx help`

Prints the CLI usage manual and command reference to the console.

```bash
npx avenx help
```

---

### 12. `avenx stats` (alias: `s`)

Analyzes the project's source files and reports component, page, bridge, and guard footprint metrics, including source file sizes, template sizes, scoped CSS payloads, and reactive state properties.

#### Runtime bundle composition

The default report also describes the last build's main JavaScript bundle:
per-module UTF-8 bytes and percentage of the bundle, directory roll-ups,
linked runtime capabilities, and the number of modules shaken out. Module
sizes include their emitted wrappers after any configured minification.
Shared prelude, hoisted bindings, footer and the source-map trailer appear as
**Bundle overhead**, so both sets of rows add up to the exact emitted file.
Gzip is measured once for the whole bundle; compressed module sizes are not
additive.

```bash
npx avenx build --prod
npx avenx stats --prod
npx avenx build --dev
npx avenx stats --dev --json
```

The mode follows the resolved configuration and `--dev` / `--prod`, and is
printed beside the artifact path. Build writes `<outputName>.stats.json`
beside the bundle; it is not downloaded by the browser. Stats reads that file
and verifies the bundle's size and SHA-256. Missing, invalid or mismatched
metadata produces a clear instruction to build in the requested mode, while
the source report remains available. Rebuild after source changes: this
section describes the **last build**, not unbuilt edits.

`--json` adds a `bundle` object to `summary` and `items`. When `available` is
true it contains `file`, `mode`, `bytes`, `gzipBytes`, `modules`, `directories`,
`overhead`, `capabilities`, and graph/emitted/shaken module counts. Each size
row has `bytes` and `share` (a percentage). When unavailable it contains the
requested `file` and `mode`, plus `reason` and `message` explaining how to
build. The composition covers the main JavaScript artifact; use `--save` or
`--compare` below to measure all assets, including code-split page chunks.

#### Size budgets

When `avenx.config.json` has [`budgets`](/getting-started/configuration#size-budgets-budgets), the report ends with each budget, the raw size measured in the last build, the margin left or exceeded, and the gzipped size:

```text
Size Budgets (raw, production, last build)
total: 610.32 KB of 900.00 KB (67.8%), 289.68 KB left (139.13 KB gzipped)
pages.Home: 608.35 KB of 620.00 KB (98.1%), 11.65 KB left (138.46 KB gzipped)
```

`stats` only reports: the exit code stays 0. `avenx build` is what fails, and a build that fails on a budget leaves the previous output in place, so `stats` then still describes that earlier build. With `--json` the same data is in a `budgets` object: `available`, `measure` (`"raw"`), `results` (each with `name`, `status`, `limitBytes`, `bytes`, `gzipBytes`, `marginBytes`, `percent` and `files`) and `unknownPages`. When there is no usable build it holds `available: false` and a `message`. The key is absent when no budgets are configured.

#### Ranking and truncating the table

On a large project the table is longer than the question it answers, which is usually "which ones are the big ones". Two flags shape the human table: `npx avenx stats --top 10` and `npx avenx stats --top 10 --sort css`.

`--sort` picks the column that ranks the rows, largest first: `file` (source file size, the default), `template` (compiled template bytes), `css` (scoped CSS bytes) or `state` (reactive state properties). Ties fall back to the file path, so the order is stable between runs. An unknown value stops the command and names the four valid ones.

`--top <n>` keeps the `n` largest units and adds one line stating how many were left out, for example `… and 190 more units`. A value at or above the number of units prints them all with no extra line. `--top` must be a positive integer. Both flags accept `--flag value` and `--flag=value`.

Both flags change the table only: the summary totals still describe the whole project, and `--json` keeps reporting every unit.

#### Save and compare a built bundle

Build first, then measure the JavaScript and CSS under the configured `distDir`,
including code-split chunks. Source maps and unrelated assets are not measured.
The command reads the current output without rebuilding it, so choose the same
build mode when comparing revisions:

```bash
npx avenx build --force
npx avenx stats --save
# Change the application, then rebuild:
npx avenx build --force
npx avenx stats --compare --max-increase 5%
```

`--save [file]` and `--compare [file]` use `.avenx/size-baseline.json` when the
path is omitted. Pass a different path to keep a baseline under version control.
Paths are relative to the project root; `--save` creates missing parent
directories. A missing build, unreadable baseline or invalid threshold exits 1.
The two operations cannot be combined.

The comparison lists raw, minified and gzipped bytes for each asset and their
totals, including added and removed files. `raw` is the emitted file's size and
`gzipped` is that file gzipped, the same figure `avenx build` prints and a server
transfers. `minified` is the size after Avenx's built-in minifier. It equals
`raw` for the JavaScript of a production build but can be smaller for CSS, which
the build leaves unminified. A baseline saved by an older version (`"version": 1`)
measured gzip on re-minified content and is rejected: run `avenx stats --save`
again. Minification and gzip settings are
shared with `scripts/size-check.js`, so identical emitted assets match CI.
Both use Avenx's built-in JavaScript minifier, keeping the installed CLI free of
external dependencies. These measurements replace CI's former Terser-based
figures; regenerate baselines when changing the measurement version.
`--max-increase 5%` exits 1 if **any total** (raw, minified or gzipped) grows by
more than 5%; equality passes. Growth from an empty baseline fails any finite
percentage limit. `--json` emits the same byte counts, deltas and threshold
result; a percentage with a zero baseline is `null` for newly added bytes.
Without `--save` or `--compare`, source footprint and runtime composition are reported together.

A pre-push hook can run `npx avenx build --force && npx avenx stats --compare
path/to/committed-baseline.json --max-increase 5%`. Save the baseline from the
revision you want to compare against; measuring stale output gives a stale
comparison.

#### Command Syntax

```bash
npx avenx stats [options]
npx avenx s [options]
```

#### Options

| Flag / Option | Alias | Description                                                          |
| ------------- | ----- | -------------------------------------------------------------------- |
| `--json`      | `-j`  | Outputs structured JSON containing `summary`, `items`, `bundle`, and `budgets` when configured. |
| `--dev`       |       | Requests composition from a development build.                       |
| `--prod`      |       | Requests composition from a production build.                        |

#### What It Analyzes

The command scans JavaScript and TypeScript files under the configured `srcDir` and classifies them as:

- **Component**: Component source files.
- **Page**: Page source files.
- **Bridge**: Shared state bridge files.
- **Guard**: Navigation guard files.
- **other**: Source files that do not match the recognized component, page, bridge, or guard patterns.

For components and pages, `avenx stats` also analyzes template and scoped CSS payloads.

#### Terminal Output

Without `--json`, the command displays a table containing the following columns:

| Column        | Description                                                      |
| ------------- | ---------------------------------------------------------------- |
| **Name**      | PascalCase component or class name.                              |
| **Type**      | Source type: `Component`, `Page`, `Bridge`, `Guard`, or `other`. |
| **File Size** | Size of the source file on disk.                                 |
| **Raw Tpl**   | Size of the uncompiled template markup.                          |
| **Comp Tpl**  | Size of the compiled/minified template.                          |
| **CSS Size**  | Size of the scoped component CSS.                                |
| **State**     | Number of reactive state properties declared in `<state />`.     |

Template and scoped CSS metrics apply to components and pages where those resources are available.

#### Summary Totals

The terminal output includes summary metrics after the file table:

- **Total Files**: Total number of source files analyzed.
- **Components**: Number of component source files.
- **Pages**: Number of page source files.
- **Bridges**: Number of bridge source files.
- **Total Source Size**: Combined size of all analyzed source files.
- **Raw Template Payload**: Combined size of all raw template markup.
- **Compiled Template**: Combined size of compiled templates and the calculated template size reduction.
- **Scoped CSS Payload**: Combined size of scoped component CSS.
- **State Properties**: Total number of reactive state properties detected.

The template reduction percentage is calculated as:

```text
((Raw Template Payload - Compiled Template Payload) / Raw Template Payload) × 100
```

---

### 13. `avenx env`

Inspects the project's environment variables and reports active configuration, separating public variables (which are inlined into the build) from system variables (which are kept private and masked).

#### Command Syntax

```bash
npx avenx env
```

#### Options

| Flag | Description |
| :--- | :---------- |
| `--json`, `-j` | Print the resolved environment as JSON. System values are masked exactly as in the table; public values are shown in full. |

#### How It Resolves Configuration

The command scans the project root directory and reads configuration files through the following mechanism:

1. It loads local environment variables from the `.env` file using the `loadEnv()` helper against the resolved project root (does not overwrite existing environment variables in `process.env`).
2. It separately parses the project's `.env` file using `parseEnv()` to identify local keys.
3. It compares keys in `.env` with keys in `process.env` to classify each variable as public or private/system.

#### Output Groups

The command organizes variables and file statuses into three distinct groups:

##### 1. Source Files

Reports the path and parsing status of the project's `.env` file:

- **Successful read**: Displays the absolute path of the `.env` file prefixed with a green checkmark (`✔`).
- **Missing file**: Prints a warning prefixed with a yellow warning symbol (`âš  No .env file found (only process env AVX_PUBLIC_* shown)`).
- **Unparseable/Invalid file**: Displays an error prefixed with a yellow cross (`✖ Failed to read <absolute-path-to-.env>: <error-message>`) and sets a non-zero exit code (`1`).

##### 2. Public Variables

Lists variables prefixed with `AVX_PUBLIC_`.

- **Source**: Collected from all keys in `process.env` (system environment) and keys in the project's `.env` file. Sorted alphabetically.
- **Display**: Values are displayed in full and unmasked.
- **Notes**:
  - `inlined` (gray): Indicates the variable contains a non-empty string and will be stringified and inlined into build outputs.
  - `empty` (yellow): Indicates the variable is empty (`""`).

##### 3. System Variables

Lists private or non-public variables.

- **Source**: Collected **only** from the project's local `.env` file (keys not starting with `AVX_PUBLIC_`). Shell environment variables present in `process.env` but absent from `.env` are excluded from this list. Sorted alphabetically.
- **Display**: Values are masked for security.

#### Security Boundary & Best Practices

Avenx enforces a strict build-time security boundary for environment variables:

- Only variables prefixed with `AVX_PUBLIC_` are exposed to client-side compiled outputs. The compiler replaces occurrences of `process.env.AVX_PUBLIC_<KEY>` in code with their stringified value.
- Any other variables (e.g. database credentials, server API keys) placed in the `.env` file are kept private. They are **not** replaced in code or bundled into compiled assets.
- Developers should run `avenx env` to verify that no sensitive credentials have been accidentally prefixed with `AVX_PUBLIC_`.

#### Secret Masking Rules

For private system variables, Avenx masks the values with `maskSecret()`. The mask reveals none of the value's characters (no prefix and no suffix) and does not vary with its length:

- **Non-empty values** are displayed as exactly 8 asterisks (`********`), whatever their length.
- **Empty values** are displayed as an empty string, so an unset variable can be told apart from a set one.

| Original Value          | Masked Output |
| :---------------------- | :------------ |
| `""` (empty)            | `` (empty)    |
| `abc`                   | `********`    |
| `hunter2`               | `********`    |
| `my_very_long_password` | `********`    |

The `--json` output applies the same rule to each entry of `system`. `public` values are never masked.

#### Exit Codes

- **`0`**: Normal execution (even if `.env` is missing).
- **`1`**: A `.env` file exists but failed to parse (e.g. contains syntax errors). If a parsing error occurs, the command sets `process.exitCode = 1` and continues executing to display any available environment details. This behavior is useful in CI pipelines to automatically fail builds if a configuration file is malformed.

#### Sample Output

```text
Avenx Environment
Project: /path/to/avenx-js

Source Files
  ✔ /path/to/avenx-js/.env

Public Variables (AVX_PUBLIC_* — inlined at build time)
  Key                          Value                    Notes
  AVX_PUBLIC_API_URL           https://api.example.com  inlined
  AVX_PUBLIC_APP_NAME                                   empty
  AVX_PUBLIC_EXTERNAL_VAR      external_val             inlined

System Variables (from .env — values masked)
  Key                          Value
  API_KEY                      ********
  DB_PASSWORD                  ********
```

---

### 14. `avenx trace`

Records why your application did what it did, and turns a recording into a regression test.

Traces are recorded by `avenx serve --trace` and stored in `.avenx/traces/`, one JSON file per recording. See the [Avenx Trace guide](/core-concepts/trace/) for the full picture; this is the command surface.

#### `avenx trace list`

Lists stored traces, newest first (alias: `avenx trace ls`).

A bare `avenx trace` is equivalent to `avenx trace list`.

```bash
npx avenx trace list
```

```text
TRACE ID        AGE     EVENTS   COMPONENTS   STATUS
trace-4f2a      2m      14       3            deterministic
trace-a91c      8m      42       7            best-effort
```

`--json` prints the listing as machine-readable JSON.

**Status** is either `deterministic` (the recording can become a regression test you rely on) or `best-effort` (something escaped the recording boundary; run `avenx trace view` for the reasons).

#### `avenx trace view <id|latest>`

Prints a trace as a causal tree (alias: `avenx trace show <id|latest>`). Every line sits under the thing that caused it.

```bash
npx avenx trace view trace-4f2a
npx avenx trace view latest
```

```text
â–¸ click <button.qty-inc> CartItem
  └─ action CartItem.incQty()  src/components/cart-item/cart-item.component.js:3
     └─ bridge cart · addQty("a", 1)
        ├─ write cart.items.0.qty 2 → 3
        │  ├─ woke CartItem#render
        │  │  └─ patched <span.qty> text "2" → "3"
        │  └─ woke CartSummary#render
        │     ├─ getter cart.total 36 → 48
        │     └─ patched <strong.total> text "$36.00" → "$48.00"
        └─ emit cart:changed → 0 listeners

Determinism: deterministic — this trace can be exported as a regression test.
```

Options:

- `--json`: Print the raw trace instead of the tree.
- `--roots=<n>`: Show only the first `n` causal roots, for a long session.
- `--filter <text>`: Keep only the branches with a line that contains `text`, ignoring case. It matches what the tree prints: state paths, action and bridge member names, element selectors, and an action's source location once the project is built. Each match keeps the nodes above it, so the chain that led to it stays readable. For example, `npx avenx trace view latest --filter cart.revision`.
- `--component <name>`: Keep only the branches with a node of that component: its events, actions, renders, computed values and DOM patches. A write records a state path rather than a component, so it shows when a matching node sits under it. Bridge actions and getters carry the bridge's name instead, which `--filter` finds. When no node belongs to the name, the output lists the components the trace has.

With either filter, a line under the header says how many nodes matched, such as `3 of 214 nodes match "cart.revision"`. Given both, a node has to match both. `--roots=<n>` counts the roots left after filtering. `--json` always prints the whole trace.

Source locations come from `dist/bundle.trace.json`, which the compiler writes beside the bundle. Build the project to get them.

#### `avenx trace diff <a> <b>`

Compare two recordings of the same interaction, grouped by recorded input and
causal parent. Both arguments accept a trace id, `latest`, or an exported JSON
file path.

```bash
npx avenx trace diff trace-4f2a latest
npx avenx trace diff test/baseline.trace.json latest --json --fail-on-change
```

The text and JSON reports contain added, removed and changed nodes for each
step, plus total node and DOM patch counts. Recording metadata is ignored.
Different interactions are refused. Withheld values establish presence only;
redacted, best-effort or truncated traces produce a partial comparison.

| Flag               | Meaning                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| `--json`           | Emit the structured comparison, including `comparable`, `changed`, `partial`, `steps`, `orphans` and `summary`. |
| `--fail-on-change` | Return status 1 when changes are found. Without it, a successful comparison returns 0.                          |

Unreadable recordings or different inputs always return status 1. See
[Comparing two recordings](/core-concepts/trace/#comparing-two-recordings) for
alignment and redaction semantics.

#### `avenx trace export <id|latest>`

Writes an executable regression test for a trace, plus a copy of the trace beside it so a committed test does not depend on `.avenx/traces/`.

The test is a Vitest file (`describe` / `it` / `expect`). Its header lists the setup: `npm install -D vitest happy-dom`, and `test: { environment: 'happy-dom' }` in `vitest.config.js`. Run it with `npx vitest run <file>` from the project root.

```bash
npx avenx trace export latest --out test/cart-qty.test.js
```

Options:

- `--out <file>`, `-o <file>`: Where to write the test. Defaults to `test/<component>-<event>.test.js`.
- `--force`, `-f`: Overwrite an existing file. Without it, an existing file is an error.
- `--dry-run`, `-d`: Print the generated test instead of writing it.

The command warns when a trace is best-effort, when values were redacted, and when a contract violation was observed during the recording.

#### `avenx trace prune`

Removes stored traces (alias: `avenx trace clean`).

```bash
npx avenx trace prune              # keep the 20 newest
npx avenx trace prune --keep=5     # keep the 5 newest
npx avenx trace prune trace-4f2a   # remove one
npx avenx trace prune --all        # remove everything
```

`--dry-run` / `-d` reports what would be removed without removing it.

#### Exit Codes

- **`0`**: The command completed.
- **`1`**: The named trace does not exist, a trace file could not be read, an output file already exists without `--force`, or an option value was invalid.

---

### 15. `avenx explain`

Explains a compiler error, runtime exception, or warning code offline, printing what triggered the diagnostic, its common causes, how to fix it, and a link to the full troubleshooting guide. It reads from the built-in diagnostic catalogue, so it works with no project and no network connection.

Codes surfaced by `avenx build`, `avenx check`, and the runtime (e.g. `AVX_C01`, `AVX_R18`, `AVX_W29`) can be passed straight to `avenx explain` to understand and resolve them.

#### Command Syntax

```bash
npx avenx explain <CODE> [options]
npx avenx explain --list [--severity <level>] [--configurable] [--fixable] [--category <name>] [--search <text>] [--json]
```

#### Code Normalization

The code argument is normalized before lookup, so you can type it however it appeared in your terminal:

- **Full code**: `AVX_W29`
- **Shorthand prefix**: `W29`
- **Lowercase**: `w29`

All three resolve to the same diagnostic. Normalization uppercases the input and prepends `AVX_` when it is missing (`w29` → `AVX_W29`, `AVXW29` → `AVX_W29`).

#### Options & Flags

| Flag / Option       | Description                                                                                                                                                                                                                         |
| :------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--json`            | Outputs the full diagnostic metadata as structured JSON. Ideal for IDE plugins, editor tooling, and CI/CD pipelines that consume diagnostics programmatically.                                                                      |
| `--list`            | Lists every catalogued code, grouped by category, with its default severity and whether a `warnings` entry in `avenx.config.json` can configure it. Takes an optional filter: `error`, `warning`, or a code letter (`C`, `R`, `W`). |
| `--category <name>` | With `--list`, keeps only one category (`compiler`, `runtime`, `styling`, `routing`, `accessibility`, `environment`).                                                                                                               |
| `--severity <level>` | With `--list`, keeps only diagnostics of that severity (`error` or `warning`). Also accepts `--severity=<level>`.                                                                                                                  |
| `--configurable`    | With `--list`, keeps only warnings that a `warnings` entry in `avenx.config.json` can configure.                                                                                                                                   |
| `--fixable`         | With `--list`, keeps only the codes [`avenx check --fix`](#fixing-problems-automatically) can correct. |
| `--search <text>`   | With `--list`, matches a substring in the diagnostic code, name or summary, ignoring case. Also accepts `--search=<text>`. |

#### Listing the Catalogue

`avenx explain --list` prints every code in the catalogue, so you can find a code without grepping the source:

```text
COMPILER (73)
  AVX_C01  error     not configurable  CompilerDistCreationFailed
  ...
```

With `--json`, the same entries are emitted as an array. Each entry has the fields of the single-code `--json` payload plus `configurable`, a boolean that is `true` only for `AVX_W*` warning codes. Both payloads have `fixable`, a boolean, and for a fixable code `fix`, a sentence saying what `avenx check --fix` does; the text output shows it as **Automatic Fix**. Filters combine: `avenx explain --list W --category runtime` lists the runtime warnings.

Search combines with category, severity, and code-letter filters. Human-readable output shows the number of matches out of the entire catalogue. An empty search result exits successfully and prints a message or, with `--json`, an empty array (`[]`).

#### Terminal Color Output

Human-readable output uses ANSI color: the severity badge is red for `[ERROR]` and yellow for `[WARNING]`, the category and documentation URL are cyan, and section labels are bold. Coloring is applied only when writing to an interactive terminal (`process.stdout.isTTY`) and is disabled when `NO_COLOR` is set or when output is piped or redirected. `--json` output is always uncolored and valid JSON regardless of environment.

#### Command Output Breakdown

Without `--json`, the command prints the following sections:

- **Header**: The code, its name, and a severity badge (`[ERROR]` in red or `[WARNING]` in yellow).
- **Category**: The subsystem the diagnostic belongs to (`compiler`, `runtime`, etc.).
- **Summary**: A concise explanation of what triggered the diagnostic.
- **Common Causes**: A bulleted list of the frequent oversights that produce the code.
- **How to Fix**: Actionable remediation steps.
- **Documentation**: A direct URL (`docsUrl`) to the full troubleshooting entry.

#### Fuzzy Suggestions & Error Handling

When an unknown code is provided, the command lists close matches from the catalogue prefixed with `Did you mean:` and exits non-zero. Partial inputs match every code sharing that prefix (e.g. `C0` suggests `AVX_C01` through `AVX_C06`).

#### Exit Codes

- `0`: A diagnostic or list was printed, including a search with no matches.
- `1`: The code is missing or unknown, a list filter is invalid, or a human-readable list without search has no matches.

#### Usage Examples

```bash
# Explain a warning by full code
npx avenx explain AVX_W29

# Shorthand and lowercase both resolve to the same code
npx avenx explain W29
npx avenx explain w29

# Machine-readable metadata for tooling and CI
npx avenx explain AVX_R18 --json

# List every code, or only the warnings
npx avenx explain --list
npx avenx explain --list --severity warning --json

# List only configurable warnings, or filter by severity and category
npx avenx explain --list --severity warning --configurable
npx avenx explain --list --severity warning --category accessibility

# Search diagnostic text, optionally within a category
npx avenx explain --list --search "style block"
npx avenx explain --list --category runtime --search=bridge --json
```

**Sample Output (warning):**

```text
AVX_W29: CompilerCircularDependency [WARNING]
Category: compiler

Summary:
  The compiler detected a circular dependency in the component import graph.

Common Causes:
  • Two components import each other, or a longer import chain loops back.

How to Fix:
  • Remove imports that close a cycle, or extract shared code into a separate module.

Documentation:
  https://docs.avenx-js.com/troubleshooting/errors/#avx_w29
```

**Sample Output (`--json`):**

```json
{
  "code": "AVX_R18",
  "name": "ReactivityLoopDetected",
  "severity": "error",
  "category": "runtime",
  "summary": "A circular reactive update loop exceeded the maximum update depth limit.",
  "causes": ["An action or effect synchronously mutates state that triggers itself continuously."],
  "remedies": ["Break recursive mutations or add termination conditions to reactive watchers."],
  "docsUrl": "https://docs.avenx-js.com/troubleshooting/errors/#avx_r18"
}
```

**Unknown Code with Suggestions:**

```text
❌ Unknown diagnostic code: 'C0'

Did you mean: AVX_C01, AVX_C02, AVX_C03, AVX_C04, AVX_C05, AVX_C06?
```

The same unknown-code case in `--json` form returns an `error` field and a `suggestions` array:

```json
{
  "error": "Unknown diagnostic code: 'C0'",
  "suggestions": ["AVX_C01", "AVX_C02", "AVX_C03", "AVX_C04", "AVX_C05", "AVX_C06"]
}
```

---

### 16. `avenx atlas`

Prints the compiler's semantic model of the application: how many components, pages, bridges, state keys, computed values, getters, actions, resources, bindings, handlers, routes and guards it declares, which routes resolve to which pages and what guards them, and a breakdown of anything the analyser could not resolve.

See the [Avenx Atlas guide](/core-concepts/atlas/) for the model itself, its confidence levels, and its limitations.

#### Command Syntax

```bash
npx avenx atlas
npx avenx atlas --json    # the whole model
npx avenx atlas diff <baseline.atlas.json> [--json] [--fail-on-change]
```

#### Options & Flags

| Flag / Option      | Description                                                                                                                            |
| :----------------- | :------------------------------------------------------------------------------------------------------------------------------------- |
| `--json`, `-j`     | Outputs the complete model — nodes, edges, unresolved entries and summary — as structured JSON (or differences when used with `diff`). |
| `--fail-on-change` | When used with `diff`, exits with status 1 if any differences are detected against the baseline (defaults to 0).                       |

#### Baseline Comparison (`diff`)

`avenx atlas diff <baseline.atlas.json>` compares the current application model against an Atlas baseline artifact. It categorizes changes into `Nodes`, `Edges`, `Routes`, and `Unresolved`. It exits 0 by default, or 1 with `--fail-on-change` when any differences exist. A missing file, invalid JSON, or mismatched `atlasVersion` fails with a diagnostic.

#### Generated Artifact

`avenx build` writes the same model to `dist/<outputName>.atlas.json`, beside the bundle. It is never referenced by the bundle, so it costs a browser nothing.

---

#### Diagrams

`avenx atlas --graph` writes a Mermaid flowchart of routes, pages, components and bridges to stdout. Use `--format dot` for Graphviz, `--out architecture.dot` (or `-o`) to save it, or `--kinds state,action --focus cart.items --depth 2` to inspect a bounded part of the model. Singular and plural kind names are accepted. Possible relationships are dashed; every diagram reports unresolved relationships and analysis errors from the full model. `--graph` and `--json` are mutually exclusive.

See the [Atlas guide](/core-concepts/atlas/) for examples.

### 17. `avenx impact`

What can be affected if a symbol changes, or any symbol in a file or directory. Follows relationships _into_ it — every computed, action, template binding, handler, component, page and route that depends on it, transitively.

#### Command Syntax

```bash
npx avenx impact <symbol|path> [options]
```

```bash
npx avenx impact cart.items
npx avenx impact cart.items --json
npx avenx impact cart.items --depth=4
npx avenx impact cart.items --graph
npx avenx impact cart.items --graph --format dot --out impact.dot
npx avenx impact src/components/cart-item/cart-item.component.js
npx avenx impact src/components/ --json
```

#### Options & Flags

| Flag / Option               | Description                                                                                                                    |
| :-------------------------- | :----------------------------------------------------------------------------------------------------------------------------- |
| `--json`, `-j`              | Outputs the target, everything reached, and the unresolved entries bearing on the answer, as structured JSON.                  |
| `--depth=<n>`               | How many hops to follow. Defaults to 12.                                                                                       |
| `--graph`                   | Draws the same traversal as Mermaid, highlighting the queried symbol. Mutually exclusive with `--json`.                        |
| `--format mermaid\|dot`     | Chooses the diagram language; Mermaid is the default.                                                                          |
| `--out <file>`, `-o <file>` | Writes the diagram to a file with no stdout output.                                                                            |
| `--kinds <list>`            | Filters diagram nodes by kind, accepting the same singular/plural names as `atlas --graph`. All kinds are included by default. |

Diagram arrows follow the query away from its highlighted root: toward dependents for `impact`, or toward dependencies for `why`. Edge labels, colors and dashed possible relationships use the Atlas renderer. The graph contains only the edges selected by the text traversal, honors its depth limit, and reports unresolved relationships and analysis errors from the full model. A kind filter can omit the root if it excludes its kind.

#### Naming a Symbol

The symbol argument accepts, in order of precision:

- **Full node id**: `state:bridge:cart.items`
- **Qualified member**: `cart.items`
- **Owner**: `CartItem`
- **Bare member name**, when only one exists: `qty`
- **Route**: `/checkout`

An ambiguous name lists its candidates rather than picking one.

#### Naming a File or Directory

`impact` also takes a path, and answers for every symbol Atlas records there: the component, page, bridge or guard a file declares, its state, computed values, getters, actions, resources, events and provide and inject entries, and the routes `main.app.js` declares. Each symbol gets its own answer, so every line of the result stays attributable to the declaration it is about. A directory covers every file beneath it.

- **Symbol or path.** The argument is looked up as a symbol first, exactly as above. Only an argument that names no symbol is read as a path, and only a file or directory that exists inside the project counts. So `/checkout` stays the route, and every argument that named a symbol before still does. To ask about a folder that shares its name with a symbol, write it as a path: `./cart` or `cart/`.
- **Where a path is read from.** A relative path is read from the project root, as `avenx check <paths>` reads it. Absolute, relative and `./`-prefixed paths to the same file give the same answer, and so does a path that reaches the file through a symlink.
- **What is listed.** Template bindings and `@event` handlers are not listed one by one: no symbol names them, and the answer for the component that declares them covers them. Nothing in the model depends on a route, so `impact src/main.app.js` says so for each one; `why src/main.app.js` follows each route to the page it shows.
- **No symbols.** A path Atlas records nothing in, such as a stylesheet or a plain module, is reported as `No symbols recorded in "<path>"`, a different answer from an unknown symbol. It exits `1`.

`--depth` applies to each symbol. `--graph` draws one symbol, so it refuses a path. With `--json`, a path answer is grouped by file: `{ query, direction, path, pathKind, files: [{ file, symbols: [{ target, reached, unresolved, truncated }] }], unresolved, truncated }`. `path` is the path as Atlas records it (`.` for the project root) and `pathKind` is `file` or `directory`. Each entry under `symbols` has the same fields as a symbol answer, and the top-level `unresolved` and `truncated` cover the whole answer. A path with no symbols prints `{ query, error: "no-symbols", path, pathKind }`.

#### Reading the Answer

Each line names the relationship (`reads`, `writes`, `invokes`, `renders`, `routes-to`, `guarded-by`), what it reached, the member path where one applies, and the file and line. An edge the analyser could not prove is marked `[possible]`.

Every answer ends with the number of unresolved relationships bearing on it, **including when that number is zero**. That line is part of the answer: it says how complete the rest of it is.

#### Exit Codes

- **`0`**: The query was answered.
- **`1`**: The symbol was not found, or was ambiguous, or none was given; or the path holds no symbols Atlas records.

---

### 18. `avenx why`

Where a value comes from — the same traversal as [`avenx impact`](#17-avenx-impact) in the opposite direction, following relationships _out of_ a symbol to everything it is derived from.

#### Command Syntax

```bash
npx avenx why <symbol|path> [options]
```

```bash
npx avenx why cart.total
npx avenx why CartSummary.total --json
npx avenx why src/pages/checkout.page.js
```

It takes the same `--json`, `--depth` and graph options, resolves symbols and paths the same way, and uses the same exit codes as `avenx impact`. Given a file or directory, it answers what each symbol there depends on.

```bash
npx avenx why cart.total --graph --format dot --out why.dot
```

---

### 19. `avenx format`

Formats project components, pages, stylesheets, JavaScript, Markdown and JSON files in place with Prettier. The command loads Avenx's Prettier plugin (`avenx-core/tooling/prettierPlugin`) so Prettier can parse Avenx template syntax in component and page files as well as `<@global>` / `<@css>` blocks in `.component.css` and `.page.css` files. See the [Prettier Formatting guide](/guides/prettier) to configure `.prettierrc` for editor format-on-save.

#### Modes

- `avenx format` formats the files in place.
- `avenx format --dry-run` (or `-d`) lists the files that would change and writes nothing. It exits 0 when files would change.
- `avenx format --check` writes nothing, lists the files that are not formatted, and exits non-zero if any are found. It exits 0 on a formatted project. Use it in CI or a pre-commit hook.
- `avenx format --staged` formats only the staged files the globs below match, leaving every other file untouched, and `avenx format --changed[=<ref>]` the files changed since the branch left its base, committed or not, chosen as for [`avenx check --changed`](#6-avenx-check-alias-lint). Both combine with `--dry-run` and `--check`, and exit 0 without running Prettier when no file matches. Formatting rewrites the files on disk and stages nothing, so a pre-commit hook uses `--staged --check` (see the hook under `avenx check`) or runs `git add` after formatting.

Any other flag is rejected with an error and the command exits non-zero, so a typo such as `--wirte` never formats files in place.

#### Files Formatted

The command passes these globs to Prettier:

- `src/**/*.component.js`
- `src/**/*.page.js`
- `src/**/*.css`
- `**/*.js`
- `**/*.md`
- `**/*.json`

With `--staged` or `--changed`, Prettier gets the files Git reports that these globs match instead.

Prettier uses the project's `.prettierrc` when present. New projects created with `avenx init` include one.

#### Usage Example

Run this from the project root to format the project files:

```bash
npx avenx format
```

The command exits with a non-zero status if Prettier fails. Because it uses `--write`, review the resulting changes before committing them. To check formatting without changing files, use `npx avenx format --check`.

---

### 20. `avenx add`

Installs a plugin and wires it into the project: the package, the import and `app.use()` call in `src/main.app.js`, and the `avenx.config.json` entries the compiler needs. It ends with the step only you can do, such as adding messages.

```bash
npx avenx add <persistence|charts|i18n> [--dry-run] [--force]
npx avenx add <npm package>[@<version>] [--dry-run] [--yes] [--force]
npx avenx add --list
```

It works for the official plugins and for every npm package that publishes a [plugin manifest](/guides/plugin-authoring/#the-plugin-manifest), which says how the plugin is imported, registered and configured. The official plugins have short names:

| Plugin        | `src/main.app.js`                                       | `avenx.config.json`                     |
| :------------ | :------------------------------------------------------ | :-------------------------------------- |
| `persistence` | Import and `app.use(avenxPersistence)`                  | Nothing                                 |
| `charts`      | Import, the string renderer and `app.use(avenxCharts)`  | `"warnings": { "AVX_W46": "off" }`      |
| `i18n`        | Import and `app.use(avenxI18n, { … })` with one locale  | The seven names under `templateGlobals` |

- `--list` prints the official plugins with one line each. It works outside a project. Third-party plugins are not listed, because npm has no list of packages with a manifest.
- `--dry-run` (or `-d`) prints the install command and a diff of each file. It writes and installs nothing.
- `--yes` (or `-y`) answers yes to the questions below.
- `--force` (or `-f`) skips the check for uncommitted Git changes.

The version is an exact version or a tag such as `next`, and defaults to `latest` for third-party plugins. A name one letter away from an official plugin is taken for a typo; write `<name>@latest` if you mean that package.

:::note
The plugins are not on npm yet, so looking them up fails with a 404. Install the package from a checkout as the plugin's guide describes, then run `avenx add`: it skips the install and does the wiring.
:::

#### What happens

1. The manifest is read: from `node_modules` if the package is installed and in your `package.json`, otherwise from the registry with `npm view`, which downloads and installs nothing. `--dry-run` does this too, so it needs the network for a plugin that is not installed. If the lookup fails, install the package yourself and run the command again.
2. An invalid manifest, a package without one, or a plugin that does not accept your `avenx-core` version is refused. Nothing has been changed at that point.
3. A summary shows the install command and every line that will be added.
4. For a third-party plugin you are asked whether to go on. Without a terminal, as in CI, the command goes on without asking.
5. The exact version from step 1 is installed, and its manifest is compared with the one you were shown. If they differ, `package.json` and the lockfile are put back and nothing is wired.
6. The files are edited, and the plugin's note is printed.

#### Third-party plugins and trust

The manifest is data. The CLI applies a fixed set of edits from it and never runs code from the package. Third-party plugins are also installed without running install scripts, neither theirs nor those of their dependencies (`--ignore-scripts`, or `--mode=skip-build` for Yarn 2 and later). If a package needs its script, the summary says that it has one, and you can run it with `npm rebuild <package>`.

This does not make an unknown package safe. The plugin's code becomes part of your application and runs wherever that runs, including your tests, and a later install without `--ignore-scripts` runs the scripts of every package. Check who publishes a plugin before you add it.

#### What it edits

Both files are edited in place: your formatting, comments, quote style and line endings stay, arrays gain the entries they lack, and a warning severity you set yourself is kept and reported. `main.app.js` is only edited when there is one clear place for the code, which means one `new AvenxApp()` assigned to a top-level variable. Otherwise the file is left alone and the exact code to paste is printed. The same goes for a configuration that is not in `avenx.config.json`, such as a Vite project's. If `avenx.config.json` is not valid JSON, nothing is installed or edited.

If the plugin is already registered, in `main.app.js` or another module under `srcDir`, the command says so, lists anything its setup lacks, and changes nothing.

#### Package manager and version

The lockfile decides between npm, pnpm, Yarn and Bun, including the one at a workspace root. `packageManager` in `package.json` settles a project with several lockfiles or none; without it, several are an error and none means npm.

The official plugins are released in step with `avenx-core`, so the version installed is that of the project's `avenx-core`. A plugin that is already installed but does not accept that `avenx-core`, or an `avenx-core` older than the plugins, is reported as a mismatch and nothing is changed.

#### When the install fails

All edits are worked out first and written only after the install succeeds, so `main.app.js` and `avenx.config.json` stay as they were. If the package manager had already changed `package.json` or the lockfile, those are put back too. `node_modules` is not restored and may hold a partial install.

The exit code is 0 only when the plugin is fully wired. It is 1 after an error, and also when something is left for you to paste.
