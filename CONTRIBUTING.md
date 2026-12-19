# Contributing to Avenx.js

First of all, thank you for your interest in contributing to Avenx.js!

Avenx.js is an open-source JavaScript framework focused on simplicity, maintainability, and developer experience. Every contribution, whether it's code, documentation, bug reports, or ideas, helps improve the project.

## Before You Start

Before creating a contribution, please:

* Search existing issues and pull requests to avoid duplicates.
* Open an issue for larger changes or new features before implementing them.
* Ensure your proposal aligns with the goals of Avenx.js.

## Architecture & Codebase Overview

Before contributing to the compiler, runtime, or CLI, please read the [Contributor Architecture Guide](https://docs.avenx-js.com/contributing/architecture/) for an in-depth map of the compile pipeline, runtime data flow, and test tiers.

For an in-depth guide on the compiler pipeline passes, node structures, and invariants, see [Compiler Internals](docs/compiler-internals.md).

## Diagnostic Codes

Avenx.js uses stable diagnostic codes for compiler errors, runtime errors, and warnings. The authoritative registry of diagnostic codes is `lib/core/runtime/AvenxError.js`, which exports `AvenxErrorCodes`.

When adding a new diagnostic code:

1. Add the new code to `AvenxErrorCodes` in `lib/core/runtime/AvenxError.js`.
2. Add its human-readable message template to `AvenxErrorMessages` in the same file.
3. Add the corresponding structured entry to `lib/core/diagnostics/catalogue.js`, including its name, severity, category, summary, causes, remedies, and documentation URL.
4. Update the diagnostic documentation in `docs/src/content/docs/troubleshooting/errors.md` when the new code requires user-facing troubleshooting guidance.
5. Add or update tests covering the new diagnostic where appropriate.

Do not maintain a separate manual list of diagnostic codes in root-level documentation. The runtime registry is the source of truth for which codes exist, while the diagnostic catalogue provides their structured descriptions.

For compiler error classes, see `docs/src/content/docs/troubleshooting/errors.md`, which documents `CompilerError`, `TemplateValidationError`, `StyleCompilerError`, and `BuildError`.

## Local Development Workflow

A quick start for working on the codebase:

1. **Clone and install dependencies.** From the repository root, run:

   ```bash
   npm install
   ```

2. **Run the full test suite.** This runs the unit, integration, and system test tiers:

   ```bash
   npm test
   ```

3. **Run a single test tier** when you only need to check one area:

   ```bash
   npm run test:unit
   npm run test:integration
   npm run test:system
   ```

   The unit tier includes the deterministic JavaScript parser differential checks
   (repository sources and hand-written cases) and bounded bundle minifier safety
   invariant checks (`test/unit/minifyInvariants.test.js`). Full property-based
   fuzz suites live under `test/fuzz/` (`templateParser.test.js`, `jsParser.test.js`,
   and `minify.test.js`); run all fuzz suites with `npm run test:fuzz`. JavaScript
   fuzzing defaults to 2,000 cases per corpus locally and 20,000 nightly; template
   and minifier property suites default to 100 runs locally and 1,000 nightly. Set
   `FAST_CHECK_NUM_RUNS` to override that count; the nightly workflow's manual
   `num_runs` input sets it across the fuzz suites.

4. **Run a specific test or matching group.** The test runner accepts a file path or a substring:

   ```bash
   node test/run-tests.js test/unit/router.test.js
   node test/run-tests.js router
   ```

   Test files execute concurrently across a bounded worker pool by default (defaulting to available CPU cores minus 1).
   Pass `--concurrency <n>` (or `-c <n>`) to customize the worker pool size. Setting `--concurrency 1` (or `-c 1`) runs the suite strictly sequentially with unbuffered stdio for debugging.

   If a test file requires exclusive access to shared resources, declare the `@avenx-serial` marker in the test file; the test runner will isolate and run any such files serially after parallel pool execution completes.

   Add `--watch` (or `-w`) to rerun matching tests when files change. Add `--update-snapshots` (or `-u`) to rewrite stored snapshots; review those changes before committing.

   The compiler snapshot check is not part of `npm test`. Run it with `npm run test:snapshots`; CI runs it on every pull request. If the compiler output changed on purpose, run `npm run test:snapshots:update` and commit the result.

5. **Run the browser tests.** Install Chromium once, then run the Playwright suite:

   ```bash
   npx playwright install chromium
   npm run test:e2e
   ```

   See the [E2E test guide](test/e2e/README.md) for the suite's conventions and coverage.

6. **Run the official plugin test suites** with `npm run test:plugins`. See [Plugin tests](#plugin-tests) below for details.

7. **Check code style and formatting:**

   ```bash
   npm run lint
   npm run format
   ```

8. **Create a coverage report** with `npm run test:coverage`. It writes a text summary and an HTML report.

Unit and integration tests belong in their matching `test/unit` and `test/integration` directories. Use E2E tests when the behavior needs a real compiled Avenx app running in a browser; see the E2E guide for the distinction.

### What must be green before a merge

A pull request can be merged into `main` once these checks pass on a branch
that is up to date with `main`:

| Check | What it runs | Run it locally |
| --- | --- | --- |
| `test (18)` | The unit, integration and system tests and the plugin tests | `npm test`, `npm run test:plugins` |
| `test (20)` | The same, plus lint | `npm run lint` |
| `test (22)` | The same, plus the documentation, README, snapshot, schema and type checks | The scripts listed in [`ci.yml`](.github/workflows/ci.yml) |
| `Documentation site` | The build of the documentation site | `npm ci` and `npm run build` in `docs/` |

The other checks do not block a merge, but look at a failure in them: it can
still come from your change. If a required check fails for a reason that has
nothing to do with your pull request, say so in a comment.

Two checks in `test (22)` often need a small update in the same pull request:

- If you add or remove a test file, run
  `npm run test:readme-figures -- --fix` and commit `README.md`.
- If you add a documentation code block, see
  [Documentation examples](#documentation-examples) for when to mark it.

### Writing tests that pass on every platform

Avenx supports Linux, macOS and Windows, and CI runs the unit and system tiers
on all three. Each of these rules comes from a test that passed on Linux and
failed on Windows:

- **Canonicalise temp directories with `fs.realpathSync.native`**, not
  `fs.realpathSync`. The bundler keys modules by native real path. On Windows
  only the native call expands 8.3 short names such as `RUNNER~1` (the CI
  runner's temp directory), so the JavaScript version gives a different
  path for the same file.
- **Link directories with `process.platform === 'win32' ? 'junction' : 'dir'`.**
  A Windows directory symlink needs administrator rights or Developer Mode; a
  junction does not.
- **Assert paths in output with forward slashes**, and print them that way.
  The build's diagnostics and the CLI report `src/main.app.js`, not
  `src\main.app.js`. Build an expected path from a string, not `path.join`.
- **Pass a module to `--import` (or any loader flag) as
  `pathToFileURL(file).href`.** On Windows a bare `C:\...` reads as a URL
  with the scheme `c:` and is refused.
- **Use `fileURLToPath`, never `new URL(...).pathname`**, to turn a module URL
  into a path. On Windows the pathname is `/C:/...`.
- **Accept `\r\n` when a regex reads a checked-out file.** Git checks the
  repository out with CRLF on Windows, and generated files keep the template's
  line endings.
- **Wait for a spawned process's `exit` before deleting its directory.** A kill
  signal returns before the process is gone, and Windows refuses to remove a
  directory a live process holds.

### Compiler changes and regression tests

Changes under `lib/compiler/` (or to `lib/compiler.js`) should include a corresponding test file in the same pull request. For compiler changes, the Compiler Test Coverage workflow runs the tests with coverage instrumentation and posts or updates a PR comment, like the bundle size report, showing the test result, overall compiler line and branch coverage, diff size, changed-line coverage, and any changed uncovered lines or branches. The comment includes a non-blocking warning when compiler source changes without a changed `*.test.*` or `*.spec.*` file. This report is based on the PR version of the code; changed executable lines not covered by its tests are identified as uncovered. For fork PRs where GitHub does not grant the workflow a write token, the report is available in the CI job summary instead.

For a legitimate change that does not need new or updated tests, such as a pure refactor already covered by existing tests, add `[no-test-needed]` to the pull request description and explain why no test change is needed. This suppresses the reminder; it does not waive the usual expectation to maintain adequate compiler coverage.

## Documentation examples

Code blocks in `docs/src/content/docs` that present themselves as Avenx source
or configuration are compiled in CI by `npm run test:docs`
(`scripts/check-doc-examples.js`). A block takes part when its fence carries
an `avenx-build` marker. An unmarked block is not checked, so mark every new
block that a reader could copy into a project.

### Marking a block

Put the marker after the language, then any options:

````markdown
```html avenx-build name=counter
<state count="0" />
<p>{{ count }}</p>
```
````

| Fence                                   | What the harness does                                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| ` ```js avenx-build `                   | Writes the block to `src/main.app.js` and runs `avenx build`.                                          |
| ` ```html avenx-build `                 | Writes the block to `src/components/example/example.component.js` and builds.                          |
| ` ```html avenx-build kind=page name=x` | Writes the block to `src/pages/x.page.js` and builds.                                                  |
| ` ```css avenx-build name=x `           | Builds the block as the stylesheet of the page or component block named `x` on the same page.          |
| ` ```json avenx-build `                 | Checks the block against `schema/avenx.config.schema.json`, then loads it with the real config loader. |

Options:

- `kind=entry|page|component|bridge|style|config` overrides the kind inferred from the
  language (`js`/`javascript` → entry, `html` → component, `css` → style,
  `json` → config). A component written as a `javascript` fence needs
  `kind=component`.
- `name=<kebab-case>` names the page, component or bridge file. The default is
  `example`. A `style` block always needs `name=` to say which block it styles.
  The nearest page or component block with that name before it is used, or else
  the first one after it.
- `avenx-build=<fixture>` builds in `test/fixtures/docs/<fixture>` instead of
  `basic`. Use it when the example depends on other files, such as the route
  table and pages in `routing`. To add a fixture, copy `basic` and add only the
  supporting files the example imports or refers to. Do not edit the example to
  make it pass, for instance by adding imports a reader would not see.
- `expect=AVX_W03` (comma-separated for several) says the block exists to show
  a diagnostic. The build must report exactly those codes, and it may fail
  when one of them is an error. Use it for "Incorrect" examples, so that the
  example keeps producing the diagnostic the page describes.

A block without `expect=` must build with no `AVX_*` diagnostic at all,
warnings included. If a warning is the point of the example, add `expect=`. If
it is not, fix the example.

### What not to mark

Leave a block unmarked when it is not something a reader would compile as it
stands, for example:

- shell commands, terminal output, directory trees and diagrams
- fragments that are deliberately partial, such as a single attribute or a
  line taken out of a larger file
- `index.html`, editor settings and other non-Avenx files
- an "incorrect" example the compiler does not diagnose. Marking it would only
  check that it builds, which says nothing about why it is wrong.

To record why a block is exempt, put a comment such as
`<!-- avenx-build-skip: Partial template fragment. -->` above the opening fence.
The checker counts these blocks as explicitly exempt within the unmarked total.

Bridge and guard modules (`*.bridge.js`, `*.guard.js`) are only compiled when
something imports them. For a `kind=bridge` block, add an importer to the
selected fixture. For a guard module, add it to a fixture and put the importing
code in the block.

For examples that import an official plugin, list its workspace name without
the `@avenx/` prefix in a fixture's `plugins.json` array, for example `["i18n"]`.
The harness links the plugin from the checkout so the example builds against
the same source as the core.

### Coverage floor

`npm run test:docs` prints the covered and unmarked counts for each section.
It fails when the covered count or the covered percentage drops below
`doc-examples-thresholds.json`. When you mark more blocks, raise both numbers
in that file to the new values in the same pull request. Do not lower them to
make a change pass.

Run `node scripts/check-doc-examples.js <directory>` to check a single
directory, for example one section, while you work. The floor applies only to
a full run.

## Plugin tests

Official plugins under `plugins/` ship their own suites. From the repository root run:

```bash
npm run test:plugins
```

CI runs this after `npm test`. Prefer fixing a plugin failure against the working-tree core rather than a published `avenx-core`.

Plugin sources import the core the way an installed plugin does, as `avenx-core/runtime` or `avenx-core/integration`, never as a relative path into `lib/`. Such a path resolves only in a checkout and breaks the published package. Inside the repository these specifiers resolve to the working tree through `plugins/node_modules/avenx-core`, a link `scripts/link-plugin-core.js` creates. `npm ci`, `npm test` and `npm run test:plugins` create it for you. If a plugin needs a compiler piece core does not export yet, add it to `lib/compiler/integration.js` (and its `.d.ts`). `test/system/packageIntegrity.test.js` fails on an import that would not resolve once published.

The plugins are versioned in lockstep with `avenx-core`. Do not bump a plugin's version by hand: `npm version` updates all of them (`scripts/sync-plugin-versions.js`).
