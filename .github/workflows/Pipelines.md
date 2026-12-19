# 🚀 Avenx-JS CI/CD Pipelines & Workflows

This document provides a comprehensive overview of all GitHub Actions workflows configured in `.github/workflows/` for the Avenx-JS project.

---

## 📊 Overview

| Workflow                        | File                                             | Trigger                                                                    | Purpose                                               | Output / Target                                                                                                                      |
| :------------------------------ | :----------------------------------------------- | :------------------------------------------------------------------------- | :---------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------- |
| **CI / CD Pipeline**            | [`ci.yml`](ci.yml)                               | Push/PR to `main`, Release creation                                        | Runs test suite, linter and documentation site build  | Build & multi-version compatibility verification                                                                                     |
| **Parser & Minifier Fuzz**      | [`fuzz-nightly.yml`](fuzz-nightly.yml)           | Schedule (`0 2 * * *`), `workflow_dispatch`                                | Runs property-based fuzz tests                        | Template/JS parser & bundle minifier invariants verification                                                                         |
| **NPM Package Release**         | [`npm-publish.yml`](npm-publish.yml)             | Release creation                                                           | Publishes `avenx-core` and plugins                    | npm registry                                                                                                                         |
| **Bundle Size Monitor**         | [`size-check.yml`](size-check.yml)               | Pull Request to `main`                                                     | Monitors JS bundle sizes vs `main`                    | PR comment report                                                                                                                    |
| **Test Coverage & Area Gates**  | [`coverage.yml`](coverage.yml)                   | Pull Request to `main`, Push to `main`, `workflow_dispatch`                | Enforces global and per-area test coverage thresholds | PR comment report, step summary & main artifact                                                                                      |
| **Compiler Test Coverage**      | [`compiler-coverage.yml`](compiler-coverage.yml) | Pull Request to `main`                                                     | Checks compiler changes have tests                    | PR comment report                                                                                                                    |
| **Benchmark Comparison**        | [`benchmark-compare.yml`](benchmark-compare.yml) | Pull Request to `main` (measures only on render/reactive/compiler changes) | Gates benchmark regressions vs base                   | PR comment report                                                                                                                    |
| **GitHub Pages Docs**           | [`static.yml`](static.yml)                       | Push to `main`, `workflow_dispatch`                                        | Deploys Astro documentation site                      | GitHub Pages                                                                                                                         |
| **E2E (All Browsers)**          | [`e2e-nightly.yml`](e2e-nightly.yml)             | Schedule (`0 3 * * *`), `workflow_dispatch`                               | Runs E2E tests on three browsers                      | Per-browser Playwright report on failure                                                                                             |
| **Compiler Snapshots**          | [`snapshot.yml`](snapshot.yml)                   | Schedule (`0 3 * * 1`), `workflow_dispatch`                               | Checks compiler output snapshots                      | Job pass/fail on a snapshot diff                                                                                                     |

Which of these checks a pull request needs to pass before it can be merged, and why the others are not required, is recorded in the [Maintainer Guidelines](../../MAINTAINER_GUIDE.md#35-required-checks).

API reference, test coverage and benchmark history are no longer published from this repository. [`Avenx-JS/dev-dashboard`](https://github.com/Avenx-JS/dev-dashboard) checks it out read-only, runs `npm run docs`, `npm run test:coverage` and `benches/run.js --json`, and publishes the results at [dev.avenx-js.com](https://dev.avenx-js.com). The `npm run test:coverage` script generates HTML output directly into `./coverage/` to support this dashboard integration while enforcing threshold gates.

---

## 🛠️ Detailed Workflow Documentation

### 1. CI/CD Pipeline (`ci.yml`)

- **Triggers**: Push or Pull Request to `main`, or Release creation.
- **Node.js Compatibility Matrix**:
  To guarantee full compatibility with the declared `engines` field (`>=18`), the `test` job executes in parallel across all supported Node.js major versions using `strategy.matrix`:
  - **Node.js 18** (Lowest supported version floor)
  - **Node.js 20**
  - **Node.js 22**
  - **Configuration**: Uses `fail-fast: false` to ensure test results across all versions complete even if one fails.
- **Jobs**: `test` on Linux across the Node.js matrix; `platforms` on Windows and macOS (Node.js 22, `npm run test:unit` and `npm run test:system`, where path- and spawn-sensitive bugs show up); `e2e` on Linux with Chromium only (Node.js 22); `docs` on Linux, which builds the documentation site (see below).
- **Steps in the `test` job**:
  1. Checks out code.
  2. Configures Node.js (`actions/setup-node@v4`) with `cache: npm` enabled.
  3. Installs dependencies (`npm ci`).
  4. Runs complete test suite (`npm test`).
  5. Checks the compiler snapshots (`npm run test:snapshots`, executed on Node 22 only, since the output does not depend on the Node version).
  6. Runs the official plugin suites (`npm run test:plugins`).
  7. Builds the documentation examples (`npm run test:docs`) and checks the diagnostic documentation (`npm run test:diagnostic-docs`), both on Node 22 only.
  8. Executes ESLint (`npm run lint`, executed on Node 20 & 22; skipped on Node 18 as ESLint 10 requires Node >= 20).
- **Documentation site build (`docs` job)**: Runs `npm ci` and `npm run build` in `docs/` on Node.js 22 with the `docs/package-lock.json` npm cache — the same Node version, lockfile and commands as the deploy in [`static.yml`](static.yml) (section 4). A pull request that breaks the Astro build fails here, with the build error in the job log, instead of on the deploy from `main`. The `test` job's documentation steps check content only (examples compile, diagnostic codes match the catalogue). This build catches what breaks a deploy: links Starlight resolves at build time, frontmatter, component imports, MDX parsing, and Astro or integration updates in the docs lockfile (Dependabot updates it separately from the root). It runs on every pull request, without a `paths` filter: `docs/` is a self-contained project, its build is short, and a filter would skip the build whenever a change outside it still affects the site.
- **Browser coverage on pull requests**: The `e2e` job runs `npm run test:e2e` on Chromium only. Firefox and WebKit run nightly in [`e2e-nightly.yml`](e2e-nightly.yml) (section 8); failed runs upload the Playwright report as an artifact.

### 2. NPM Package Release (`npm-publish.yml`)

- **Triggers**: Release creation (`types: [created]`).
- **Steps**:
  1. **Build Job** (`build`): On Node.js 18, 20 and 22, installs dependencies (`npm ci`), runs the test suite (`npm test`) and the plugin suites (`npm run test:plugins`).
  2. **Core Publish Job** (`publish-npm`): On Node.js 20, publishes `avenx-core` with provenance (`npm publish --provenance`).
  3. **Plugin Publish Job** (`publish-plugins`): Runs only after the core publish succeeded, once per plugin (`@avenx/i18n`, `@avenx/persistence`, `@avenx/charts`, `@avenx/vite`), in parallel:
     - Installs the root dependencies, which provide esbuild for the plugin builds and link `avenx-core` for the plugins' own imports (`scripts/link-plugin-core.js`).
     - Skips the plugin if that exact version is already on npm, so a re-run after a partial failure finishes the rest instead of failing.
     - Builds it (`npm run build --if-present`), which populates the `dist/` that the manifests for i18n, persistence and charts ship.
     - Publishes with `npm publish --provenance --access public --tag <tag>`. The tag is `latest` for a release version and the prerelease identifier otherwise (`1.0.0-rc.2` → `rc`).
- **Versioning**: The plugins are versioned in lockstep with `avenx-core` and require `avenx-core` `^<version>`. `npm version <bump>` runs `scripts/sync-plugin-versions.js` and stages the plugin manifests in the same commit. `test/system/packageIntegrity.test.js` fails if a plugin's version or peer range drifts from the core.
- **Credentials**: The plugin job publishes with the `NPM_TOKEN` repository secret (`NODE_AUTH_TOKEN`). npm trusted publishing is configured per package on npmjs.com and needs the package to exist first, so at least the first publish of each plugin needs the token. The `@avenx` scope must belong to the npm account or organisation the token is for.
- **Integrity**: `test/system/packageIntegrity.test.js` packs each plugin and checks that every `exports` target, including a `types` condition for every subpath, is in the tarball, that `dist/` is built where `files` lists it, and that every module reachable from the entry points resolves inside the tarball or to a declared (peer) dependency, with `avenx-core/*` imports limited to subpaths core exports.

### 3. Bundle Size Monitor (`size-check.yml`)

- **Triggers**: Pull Request to `main`.
- **Steps**: Builds bundle size for both base branch (`main`) and PR branch, compares bundle size deltas, and posts an interactive summary report comment directly on the Pull Request.

### 4. Static GitHub Pages Deployment (`static.yml`)

- **Triggers**: Push to `main`, `workflow_dispatch`.
- **Steps**: Builds the Astro documentation project in `docs/` and deploys static site artifacts to GitHub Pages.
- **Pull-request gate**: The same build runs on every pull request as the `docs` job in [`ci.yml`](ci.yml) (section 1), so a change that breaks the site fails before it is merged. The deploy still builds from source instead of reusing that job's output, so what it ships is always built from the commit it deploys.

### 5. Template Parser, JavaScript Parser, and Bundle Minifier Fuzz Testing (`fuzz-nightly.yml`)

- **Triggers**:
  - Scheduled cron: `0 2 * * *` (Nightly at 02:00 UTC = 04:00 CEST / 03:00 CET).
  - Manually via `workflow_dispatch` with optional `num_runs` parameter (defaults to 1000).
- **Purpose**:
  Runs property-based fuzz testing using `fast-check` to validate template compiler, JavaScript parser, and bundle minifier safety invariants. Deliberately kept off the standard pull request gate to prevent slowing down PR checks, with fast, bounded versions running on the PR gate in `test/unit/`.
  - **Template Parser Invariants (`test/fuzz/templateParser.test.js`)**: Validates compiler and parser invariants across randomized-but-valid template structures (combinations of `<@for>`, `<@empty>`, slots, conditionals, dynamic bindings, and deep nesting).
  - **JavaScript Parser Differential (`test/fuzz/jsParser.test.js`)**: 20,000 generated programs and 20,000 damaged sources are compared with Acorn on scheduled runs. Deterministic repository and hand-written JavaScript cases remain in `test/unit/jsParserDifferential.test.js` under the normal PR gate.
  - **Bundle Minifier Safety Invariants (`test/fuzz/minify.test.js`)**: Asserts that `lib/bundler/minify.js` strips comments and trims line margins without altering program semantics, line counts, or string/template literal values across synthetic programs mixing escaped strings, regex literals, multiline indentation, and division chains. A fast bounded property suite and deterministic regression cases run on every PR in `test/unit/minifyInvariants.test.js`.
    The manual `num_runs` input overrides `FAST_CHECK_NUM_RUNS` for all steps (manual default: 1,000).
- **Node.js Compatibility Matrix**:
  Executes across all supported major Node.js versions (`[18, 20, 22]`).
- **Template Invariants Verified**:
  1. **Compiler Resilience**: The compiler never throws or crashes on valid syntax.
  2. **Dynamic Binding & Slot Classification**: Dynamic bindings and transclusion slots result in non-static nodes (preventing slot-classification regressions like #200).
  3. **Round-Trip Idempotency & AST Isomorphism**: `serializeHTML(parseHTML(template))` preserves semantics and stabilizes immediately.
  4. **Structural Conservation**: Counts, ordering, and nesting of slots, loops with empty blocks, and conditional chains are conserved in the generated AST and IR.
- **Bundle Minifier Invariants Verified**:
  1. **Line Count Preservation**: `minify(src).split('\n').length === src.split('\n').length`, ensuring development and production build source maps stay aligned.
  2. **Semantic Equivalence**: Both original and minified sources parse cleanly with Acorn and evaluate to identical results in isolated execution contexts.
  3. **AST Literal Value Preservation**: Every string `Literal` and `TemplateElement` in the Acorn AST is byte-identical in value, raw text, and cooked text.
  4. **Idempotence**: `minify(minify(src)) === minify(src)`.
  5. **Non-Increasing Length**: `minify(src).length <= src.length`.
  6. **Complete Comment Removal**: Acorn reports 0 comment tokens in the minified program.

### 6. Compiler Test Coverage (`compiler-coverage.yml`)

- **Triggers**: Pull Request to `main`.
- **Steps**: Diffs the PR against its base. If `lib/compiler/` or `lib/compiler.js` changed, runs the test suite with `c8` coverage instrumentation and posts or updates a PR comment (like the bundle size report) with the test result, overall compiler line/branch coverage, diff size, coverage of changed executable lines, and any uncovered changed lines or branches.
- **Missing tests**: The comment warns when no `*.test.*` or `*.spec.*` file changed, unless the PR description contains `[no-test-needed]`; see [CONTRIBUTING.md](../../CONTRIBUTING.md#compiler-changes-and-regression-tests).
- **Advisory only**: The check never fails the build; the CI/CD Pipeline's test job is the gate. Fork PRs, which get a read-only token, show the report in the job summary instead of a comment.

### 7. Benchmark Comparison (`benchmark-compare.yml`)

The timing counterpart of the Bundle Size Monitor. The [Developer Dashboard](https://github.com/Avenx-JS/dev-dashboard) records absolute numbers weekly; this job answers whether _this_ pull request made an update slower, before it lands.

- **Triggers**: Pull Request to `main`. A new push cancels the run in progress for the same pull request.
- **When it measures**: Only when the diff against the base touches `lib/core/renderer/`, `lib/core/reactive/`, `lib/core/expression/`, `lib/compiler/`, `lib/compiler.js`, `benches/`, or the job's own files (`scripts/bench-compare.js`, this workflow). Otherwise it passes without measuring. Changed-file detection is the same `git diff` used by `compiler-coverage.yml`, not a `paths:` filter, so the check always reports a status.
- **Steps**:
  1. Checks out the PR branch, and the base branch into `base/`, as `size-check.yml` does. Installs dependencies in both.
  2. Runs `node scripts/bench-compare.js measure`, which runs each checkout's own `benches/run.js --json` (the output `npm run bench:report` produces) `BENCH_ROUNDS` times per side (currently **5**).
  3. Runs `node scripts/bench-compare.js compare`, which takes the median of each benchmark's samples and reports base, PR, absolute and relative change, and each side's noise for every benchmark.
  4. Posts or updates a PR comment (`### ⏱️ Benchmark Comparison`), writes the same report to the job summary, and uploads the raw samples as the `bench-samples` artifact.
- **Noise handling**: Both branches run in the same job on the same runner, interleaved (base, PR, PR, base, …) so drift on the shared machine lands on both sides. The figure compared is a median across rounds, and the comment states the number of rounds and each side's spread.
- **What fails the job**: Only the benchmarks listed in [`benches/regression-gate.js`](../../benches/regression-gate.js), when their PR median is slower than the base median by more than their threshold (currently **+25%** for `dom-patching` and `list-rendering`, **+35%** for `reactivity-lookup`), or when one crashes on the PR but ran on the base. Every other benchmark is reported only. The thresholds, the gating set, and the A/A calibration behind them are documented in that file.
- **Override**: A maintainer adds the `benchmark-regression-accepted` label and re-runs the job. Labels are read live from the API, since a re-run replays the original event payload, which predates the label. The report still shows the regression and says it was accepted. The job deliberately does not trigger on `labeled`. A run skipped for an unrelated label would replace a failing check with a passing one.
- **Fork PRs**: The read-only token cannot comment, so the report is in the job summary. The gate still applies.
- **Cost**: About one minute per suite run on a typical runner, so roughly 10–12 minutes with 5 rounds per side, spent only on pull requests that change what the benchmarks measure.

### 8. E2E (All Browsers) (`e2e-nightly.yml`)

- **Triggers**: Scheduled cron `0 3 * * *` (nightly at 03:00 UTC), or manually via `workflow_dispatch` from the Actions tab.
- **Browser matrix**: `chromium`, `firefox` and `webkit` on `ubuntu-latest`, Node.js 22, with `fail-fast: false` so a failure in one engine does not cancel the others. Each job installs its own browser (`npx playwright install --with-deps <browser>`) and runs `npx playwright test --project=<browser>` with `E2E_ALL_BROWSERS=1`; the global setup compiles every fixture app with the real CLI before the tests run. See the [E2E test guide](../../test/e2e/README.md).
- **Why only Chromium gates a pull request**: Chromium catches framework regressions first, and a three-engine fan-out on every push costs more than it returns for a pre-v1 project. Genuine engine differences are still worth finding, so Firefox and WebKit run once a day here instead — the same decision is recorded in the workflow header and in [`ci.yml`](ci.yml)'s E2E job.
- **Output**: One green or red job per browser. On failure, the Playwright HTML report is uploaded as the `playwright-report-<browser>` artifact, retained for 7 days.
- **Run it locally**: Install a browser once (`npx playwright install chromium`) and run `npm run test:e2e` for the Chromium-only default. To reproduce a nightly engine locally, install it (`npx playwright install firefox`) and select it with `E2E_ALL_BROWSERS=1 npx playwright test --project=firefox` (or `webkit`). Use `workflow_dispatch` to run all three on a runner before merging.

### 9. Compiler Snapshots (`snapshot.yml`)

- **Triggers**: Scheduled cron `0 3 * * 1` (Mondays at 03:00 UTC), or manually via `workflow_dispatch` from the Actions tab. Pull requests already run the same check in [`ci.yml`](ci.yml) on Node.js 22, so this weekly run is a backstop for drift on `main`.
- **Steps**: On Node.js 22, installs dependencies (`npm ci`) and runs `npm run test:snapshots`. The script regenerates the template IR, lowered render program and generated source for every fixture in `test/fixtures/compiler-snapshots/templates/` and compares them with `test/unit/snapshots/compiler-output.json`.
- **What a failure means**: The compiler output for a fixture changed and the stored snapshots no longer match. Review the diff first: an unintended change is a regression to fix; an intentional change must be accepted deliberately.
- **Output**: A passing or failing job, with no report artifact. The assertion message points to the update command when the check fails.
- **Run it locally**: `npm run test:snapshots` checks without writing anything. `npm run test:snapshots:update` rewrites the stored snapshots — review the resulting diff before committing them, and commit the regenerated file alongside the compiler change (see [CONTRIBUTING.md](../../CONTRIBUTING.md#local-development-workflow)).

### 10. Test Coverage & Area Gates (`coverage.yml`)

The authoritative test coverage and regression gate for `avenx-core`.

- **Triggers**:
  - Pull Request to `main`.
  - Push to `main`.
  - Manual execution via `workflow_dispatch`.
- **Concurrency**: Cancels in-progress runs for the same pull request on subsequent pushes (`coverage-${{ github.event.pull_request.number || github.ref }}`).
- **Threshold Enforcement**:
  Executes `npm run test:coverage`, which instruments the complete test suite under `c8` and evaluates both global and per-area minimum coverage floors:
  1. **Global Thresholds** (configured in `.c8rc.json` with `all: true` for `lib/**` and `bin/**`):
     - **Lines**: **92%**
     - **Branches**: **84%**
     - **Functions**: **93%**
     - **Statements**: **92%**
  2. **Per-Area Thresholds** (enforced by `scripts/check-coverage.js` via `coverage-thresholds.json`):
     - `lib/compiler`: lines **95%**, branches **85%**, functions **95%**, statements **95%**
     - `lib/core/runtime`: lines **91%**, branches **81%**, functions **88%**, statements **91%**
     - `lib/core/renderer`: lines **92%**, branches **83%**, functions **93%**, statements **92%**
     - `lib/core`: lines **92%**, branches **82%**, functions **91%**, statements **92%**
     - `lib/bundler`: lines **96%**, branches **88%**, functions **99%**, statements **96%**
     - `bin`: lines **82%**, branches **85%**, functions **97%**, statements **82%**
- **Authoritative Gating**:
  Unlike `compiler-coverage.yml` (which is advisory and limited to compiler diffs), `coverage.yml` is an authoritative gate: if the test suite fails or any global or per-area threshold drops below its required floor, the workflow fails.
- **PR Delta Reporting & Changed Source Files**:
  - Compares pull request coverage against the latest `coverage-summary-main` artifact produced on `main` (falling back cleanly to the committed baseline in `coverage-thresholds.json` if no artifact exists or permissions restrict access).
  - Diffs changed files against the base commit and generates a markdown table of changed source files under `lib/` and `bin/`.
  - Posts or updates a sticky comment (`<!-- avenx-coverage-report -->`) on same-repository pull requests, and always appends the full report to `$GITHUB_STEP_SUMMARY`.
  - On pull requests from forks, read-only token restrictions cause the comment step to skip safely while the step summary report and gate checks remain fully active.
- **Main Artifact & Dashboard Compatibility**:
  - On pushes to `main`, `coverage/coverage-summary.json` is uploaded as the `coverage-summary-main` artifact with a 30-day retention period.
  - `npm run test:coverage` generates `./coverage/index.html` to ensure continuous compatibility with [`Avenx-JS/dev-dashboard`](https://github.com/Avenx-JS/dev-dashboard) and [dev.avenx-js.com](https://dev.avenx-js.com).
