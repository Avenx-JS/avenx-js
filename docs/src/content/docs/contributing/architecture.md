---
title: Contributor Architecture Guide
description: Technical architecture, compilation pipeline, runtime module map and test tiers for Avenx‑JS contributors.
sidebar:
  order: 1
---

This guide provides a structural breakdown of the Avenx‑JS codebase to help contributors understand how compilation, runtime reactivity, and testing are organized across the repository.

---

## 1. Repository Directory Map

| Directory                    | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                      | When You Would Touch It                                                                                                                                                                                                                                                                                                   |
| :--------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lib/compiler/`              | Template parsing, AST transformation, style scoping, and turning compiled units into ES modules (`modules.js`).                                                                                                                                                                                                                                                                                                                              | Adding template syntax, or changing what a generated module looks like.                                                                                                                                                                                                                                                   |
| `lib/bundler/`               | Avenx's own bundler: module reading (`parseModule.js`), specifier resolution (`resolve.js`), the dependency graph (`graph.js`), tree shaking (`treeshake.js`), emission and source maps (`emit.js`), minification (`minify.js`).                                                                                                                                                                                                             | Changing how modules are resolved, linked, shaken or emitted. Never for anything Avenx-specific — the bundler knows nothing about components.                                                                                                                                                                             |
| `lib/compiler/atlas/`        | The retained semantic model: nodes, edges, expression resolution, builder collaborators (`expressions.js`, `bridges.js`, `templates.js`, `components.js`), source locations, the fragment cache and the Atlas diagnostics.                                                                                                                                                                                                                   | Teaching Atlas about a new template construct, or changing what a query reports.                                                                                                                                                                                                                                          |
| `lib/compiler/ir/`           | The typed template IR: the node vocabulary, the builder that reads a template into it, and the lowering pass that turns it into a render program.                                                                                                                                                                                                                                                                                            | Teaching the compiler a construct that currently falls back.                                                                                                                                                                                                                                                              |
| `lib/compiler/render/`       | The render program format and the op vocabulary.                                                                                                                                                                                                                                                                                                                                                                                             | Adding an op kind.                                                                                                                                                                                                                                                                                                        |
| `lib/compiler/parser/`       | The template front-end that `ComponentParser.js` orchestrates: markup lexing and the node tree (`tokenizer.js`, `htmlTree.js`), declaration reading (`declarations.js`), template validation and diagnostics (`validate.js`, `identifiers.js`), one desugaring pass per directive (`directives/`, whose `index.js` states the pass order), static-subtree marking (`staticSubtrees.js`) and `avenx.config.json` lookup (`projectConfig.js`). | Adding or changing a template diagnostic (`validate.js`), or a directive's string-renderer rewrite (`directives/`).                                                                                                                                                                                                       |
| `lib/compiler/parser/js/`    | The compiler's own ECMAScript parser: a re-windable tokenizer (`tokenizer.js`) and a recursive-descent parser producing ESTree with source offsets (`parser.js`). It is what the action compiler, the `csp.strict` scan, the component reader and the declaration reader parse JavaScript with, and it is the reason the published package has no dependencies.                                                                              | Teaching the compiler a JavaScript feature it refuses. Any change here must keep `test/unit/jsParserDifferential.test.js` green: that test parses this whole repository, plus generated and damaged sources, with both this parser and `acorn`, and fails on any disagreement about the tree, the offsets or the refusal. |
| `lib/compiler/codegen/`      | Expression and action bodies → JavaScript: the scan that finds every expression an application will evaluate (`collect.js`), the expression generator (`expression.js`, over `emit.js` and `scope.js`), the action compiler (`actions.js`), and the tables they are emitted into (`table.js`).                                                                                                                                               | Changing what an expression compiles to, or teaching the scan about a new place an expression can hide.                                                                                                                                                                                                                   |
| `lib/core/expression/`       | What a compiled expression calls at run time (`ops.js`), where the interpreter plugs in (`fallback.js`), and the development-only interpreter itself (`interpreter.js`, plus `tokenizer.js`, `parse.js`, `parser.js`, `evaluator.js`, `compile.js`).                                                                                                                                                                                         | Changing a security guard, or the development fallback. `ops.js` ships to production; nothing else here does.                                                                                                                                                                                                             |
| `lib/core/renderer/program/` | The runtime that executes a render program: skeleton preparation, per-op DOM writes, per-binding effects.                                                                                                                                                                                                                                                                                                                                    | Adding an op kind, or changing what one does to the DOM.                                                                                                                                                                                                                                                                  |
| `lib/core/`                  | Zero‑dependency client runtime (`reactive/`, `renderer/`, `runtime/`, `events/`, `security/`, `validation/`, `tooling/`, `utils/`).                                                                                                                                                                                                                                                                                                          | Modifying reactivity proxies, DOM patcher, component lifecycle, or error codes.                                                                                                                                                                                                                                           |
| `bin/`                       | CLI command entry points and dispatch logic (`avenx generate`, `build`, `doctor`, etc.).                                                                                                                                                                                                                                                                                                                                                     | Adding or modifying CLI flags, subcommands, or scaffolding behavior.                                                                                                                                                                                                                                                      |
| `plugins/`                   | Build tool integration plugins (e.g., Vite plugin).                                                                                                                                                                                                                                                                                                                                                                                          | Fixing development server hooks or HMR behaviors in third‑party bundlers.                                                                                                                                                                                                                                                 |
| `templates/`                 | Default code templates used by `avenx generate` for components, pages, guards, and bridges.                                                                                                                                                                                                                                                                                                                                                  | Updating boilerplate generator code or testing templates.                                                                                                                                                                                                                                                                 |
| `test/`                      | Automated test suites across all 4 tiers (unit, integration, system, e2e).                                                                                                                                                                                                                                                                                                                                                                   | Writing regression tests for bug fixes or test coverage for new features.                                                                                                                                                                                                                                                 |
| `benches/`                   | Micro‑benchmarks for compilation throughput and runtime rendering speed.                                                                                                                                                                                                                                                                                                                                                                     | Profiling performance bottlenecks in parser or patch algorithms.                                                                                                                                                                                                                                                          |
| `docs/`                      | Documentation website built with Starlight/Astro.                                                                                                                                                                                                                                                                                                                                                                                            | Adding user guides, API reference, or troubleshooting entries.                                                                                                                                                                                                                                                            |

---

## 2. Compile Pipeline Walkthrough

When `avenx build` executes, `lib/compiler/compiler.js` orchestrates the source‑to‑bundle process:

1. **Source Discovery** – Reads component files and companion stylesheets (`.component.js`, `.component.css`).
2. **ComponentParser** – Extracts `<state>`, `<computed>`, `<action>`, `<resource>`, `<contract>` and template markup into an intermediate representation (`lib/compiler/ComponentParser.js`). The parser orchestrates the work and owns the incremental-cache contract. The template passes it runs live in `lib/compiler/parser/`: validation in `validate.js`, directive desugaring in `directives/` (in the order `directives/index.js` states), and static-subtree marking in `staticSubtrees.js`.
3. **StyleProcessor** – Parses companion CSS files, generates deterministic scope IDs, and hashes class names for CSS isolation (`lib/compiler/StyleProcessor.js`).
4. **ContractValidator** – Performs static analysis against declared state variables, action definitions, and template expressions, using `AvenxErrorCodes` for diagnostics (`lib/compiler/ContractValidator.js`).
5. **Atlas** – Retains what the parser just produced as a semantic model (`lib/compiler/atlas/`). Nothing is re‑parsed: `addComponentUnit` receives the same objects step 2 produced. The model is emitted as `dist/bundle.atlas.json` and never referenced by the bundle.
6. **Template IR** – Reads the _semantic_ template — after styles and two-way bindings, before any directive rewrite — into typed nodes (`lib/compiler/ir/build.js`). `<@for row in rows key="row.id">` becomes a node with a list expression, a binding name, a key and a body fragment, so nothing downstream has to re-read markup to find out what it was. A construct the IR does not model is refused by name.
7. **Lowering** – Turns the IR into a render program: a skeleton, a list of ops, and a list of blocks for control flow (`lib/compiler/ir/lower.js`). Expressions are interned and addressed by index. A template that could not be built or lowered produces no program and is reported as `AVX_W47`.
8. **Expression codegen** – Compiles the interned sources into positional closure tables (`lib/compiler/codegen/table.js`). If any of them will not compile, the whole program is withdrawn: an index names a closure and nothing else, so a missing entry would be a binding the runtime could neither evaluate nor name.
9. **Module generation** – Frames each compiled class as an ES module: an import of the runtime, the developer's own imports verbatim, and a default export (`lib/compiler/modules.js`). `ComponentParser.parse()` still returns a bare `class X extends AvenxComponent`; how a unit is _linked_ is not a reason to change how it is _compiled_, and that output shape is what `avenx-core/testing` and the Vite plugin consume.
10. **Bundling** – `lib/bundler/` resolves every specifier, builds the dependency graph, drops what nothing reaches, and emits `dist/bundle.js` with a source map. The Avenx runtime is an ordinary dependency in that graph, resolved through `avenx-core/runtime`.

### The compiler/runtime boundary

The rule is that the compiler does the work and the runtime does as little as it
can. Concretely, everything executable is turned into a real JavaScript function
at build time:

```text
count * 2                ->  ($s) => (axGet($s, "count") * 2)
item.qty                 ->  ($s) => axRead(axGet($s, "item"), "qty", false)
if (!text) { return; }   ->  ($s) => { if (!axGet($s, "text")) { return; } … }
```

Those functions are written into the component's module and linked like any
other code, so the browser's engine compiles them. Three things follow:

- **No dynamic evaluation.** Nothing in a production bundle calls `eval`,
  constructs a function from a string, or uses `with`. The parser, the
  tree-walking evaluator and the source-text sandbox are development-only and
  are not reachable from a production entry, so the bundler drops them.
- **The security boundary did not move.** A member read is emitted as a call to
  `readMember` with the key already resolved, exactly where the interpreter made
  the same call, so `x['const'+'ructor']` still meets one check as one string.
  Naming a restricted global in a template expression or inline handler, or
  writing a forbidden key, is refused at build time instead. `<action>` and
  `<resource>` bodies resolve free names through the ambient primitives
  (`axGetAmbient`, `axSetAmbient`, `axTypeofAmbient`, `axAmbientTarget`): scope,
  then the expression globals, then the page global; only `eval` and `Function`
  are refused.
- **Trace is unaffected.** What the recorder needs is the _substitution point_
  for globals, not the interpreter: a compiled expression naming `Date` emits a
  call to the same resolver, so recording and deterministic replay work as they
  did.

What still travels as data rather than as code is the scope — the object a
compiled closure is handed, which decides what its names resolve to
(`lib/core/runtime/ComponentScope.js`).

The one place the compiler _cannot_ answer statically is which expressions exist
at all, because they hide in template text, in `data-ax-*` attributes and in
authored `@event` attributes. That scan lives in `lib/compiler/codegen/collect.js`,
its failure mode is an absence rather than an error, and
`test/system/expressionCoverage.test.js` exists solely to catch it: it compiles
every fixture application and requires zero uncompiled expressions.

### The compiler/bundler boundary

Keep it clean. The compiler owns Avenx semantics — templates, declarations,
expressions, scoped CSS, Atlas, the shape of a generated class. The bundler owns
modules — resolution, the graph, dead-code elimination, format interop, emission.
The moment the bundler needs to know what a `.page.js` is, the two halves have
grown back together.

The compiler communicates through _virtual modules_: a `Map` from a source
file's absolute path to the module source it generated. The bundler resolves
against that table first, so `import './counter.component.js'` reaches the
compiled class rather than the template file, which is not JavaScript.

### What the bundler guarantees

```text
avenx build reports success
  => every import resolved, and every name it imported is exported
```

For a package with an `exports` map, an exact subpath takes precedence.
Among matching patterns, the longest prefix wins, then the longest suffix.
A `null` entry excludes that subpath even if a broader pattern or a file on
disk would otherwise match. A missing target is reported with its subpath.

There is no path through `lib/bundler/graph.js` that drops an edge. This
replaced `rewriteRuntimeImports`, which deleted every import that was not the
runtime entry — the reason a component could import an npm package, build green,
and throw `ReferenceError` in the browser.

Three things the emitter has to get right, each documented at length in
`lib/bundler/emit.js`: **live bindings** (`export let activeWatcher` is
reassigned in `reactive/watcher.js` and read across a module boundary by
`AvenxComponent`, so it is hoisted to bundle scope rather than copied),
**cycles** (only function declarations may cross one, exactly as in the
language), and **line fidelity** (rewritten declarations are padded back to the
line count they replaced, which is what makes the source map exact and keeps it
valid across minification).

`AvenxCompiler.analyze()` runs steps 1–5 without emitting anything. `avenx atlas`, `avenx impact`, `avenx why`, `avenx inspect`, `avenx stats` and `avenx check` all use it, which is what keeps them from disagreeing with a build.

---

## 3. Runtime Data Flow (State Mutation → DOM)

There are two paths, chosen per component at build time. See
[How Rendering Works](/core-concepts/rendering) for the full account.

### Compiled path (a component with a render program)

1. **State Mutation** – A property is set (e.g., `state.count++`).
2. **Proxy Trap** – `ProxyHandlerFactory` (`lib/core/reactive/proxyHandler.js`) intercepts it and `trigger()` wakes the watchers registered for that target and key.
3. **Per‑binding wake** – Each woken watcher is one binding's effect. It marks itself dirty and queues its own job.
4. **Microtask Batching** – `scheduler.js` drains the queue in one flush, ordered by component uid so parents run before children.
5. **Write** – Each job re‑evaluates its expression through `DynamicEvaluator.evaluateIndexed` and writes to exactly one node (`lib/core/renderer/program/bindings.js`), or reconciles a DOM range (`blocks.js` / `blocks/`, for `<@if>`, `<@for>`, `<slot>`, `<@defer>`, and boundaries).
6. **Coalesced lifecycle** – `onUpdate`, `avenx:update` and injected‑child notification fire once per flush, not once per binding.

Nothing is serialised, parsed or diffed. `DomPatcher` is not involved.

### String path (a component that did not compile)

The string renderer is only linked into a bundle when at least one component in
the build fell back. `lib/core/renderer/stringRenderer.js` is the registry that
makes that possible, and `installStringRenderer.js` is the module the compiler
adds to the entry graph. Both are migration scaffolding: when the last
unmodelled construct lowers, the string renderer goes and they go with it.

1–4 as above, except that the whole component is one reactive unit, so any
dependency of any binding schedules one component‑level job.

5. **Re‑evaluate** – `TemplateRenderer` (`lib/core/renderer/renderTemplate.js`) interpolates the whole template into an HTML string.
6. **DOM Patch** – `DomPatcher` (`lib/core/renderer/domPatch.js`) parses that string and diffs the result against the live DOM, with `ListManager`, `DeferManager`, and `DeadlockManager` handling special cases.

---

## 4. "Where Do I Add X?" Decision Table

| I Want To Add...                        | Primary Target Files / Directories                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| :-------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **New template directive / tag**        | `lib/compiler/ir/nodes.js` (a node kind, or a refusal reason), `lib/compiler/ir/blocks.js` (read it) and the walk in `lib/compiler/ir/build.js` (dispatch to it), `lib/compiler/ir/lower.js` (emit it), `lib/compiler/templateEvents.js` (so Atlas sees it too) — a new construct must either lower to an op or be refused by name, never be silently ignored. If the string renderer also needs a markup rewrite, add a pass module under `lib/compiler/parser/directives/` and register it in that directory's `index.js` at the position its semantics require |
| **New template diagnostic**             | `lib/compiler/parser/validate.js`, plus the code in `lib/core/runtime/AvenxError.js` as for any other diagnostic                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **New render op**                       | `lib/compiler/render/program.js` (the vocabulary), `lib/compiler/ir/lower.js` (emit it), `lib/core/renderer/program/bindings.js` (apply it, for a leaf op) or `blocks/` (re-exported via `blocks.js`, for one that owns a DOM range), `TemplateInstance.js` (dispatch it)                                                                                                                                                                                                                                                                                         |
| **New component instance method / API** | `lib/core/runtime/component.js` and `lib/core/index.d.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **New CLI command or option flag**      | `bin/commands/<command>.js`, `bin/cli.js`, and `bin/commands/help.js`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **New diagnostic error / warning code** | `lib/core/runtime/AvenxError.js` (code + message template), `lib/core/diagnostics/catalogue.js` (so `avenx explain` answers), plus `docs/src/content/docs/troubleshooting/errors.md`                                                                                                                                                                                                                                                                                                                                                                              |
| **A relationship Atlas should record**  | `lib/compiler/atlas/resolve.js` (how the expression is read) and `lib/compiler/atlas/build.js` (what edge it becomes). Regenerate the golden model with `UPDATE_ATLAS_GOLDEN=1` and read the diff.                                                                                                                                                                                                                                                                                                                                                                |
| **New template generator boilerplate**  | `templates/` and `bin/commands/generate.js`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

---

## 5. Test Tiers & Local Development Workflow

### Test Suite Structure

Avenx‑JS uses a 4‑tier testing strategy:

| Tier            | Directory           | Environment                                              | Run Command                          |
| :-------------- | :------------------ | :------------------------------------------------------- | :----------------------------------- |
| **Unit**        | `test/unit/`        | Node.js + `happy-dom` (via the runner's `--import` hook) | `node test/run-tests.js unit`        |
| **Integration** | `test/integration/` | Node.js + `happy-dom`                                    | `node test/run-tests.js integration` |
| **System**      | `test/system/`      | Node.js + `happy-dom`                                    | `node test/run-tests.js system`      |
| **E2E**         | `test/e2e/`         | Playwright (real browsers)                               | `npm run test:e2e`                   |

To run a **single test file**, use:  
`node test/run-tests.js unit path/to/file.test.js` (or the corresponding tier).

Tests execute concurrently across a bounded worker pool by default. You can adjust the concurrency with `--concurrency <n>` (or `-c <n>`), or pass `--concurrency 1` (or `-c 1`) to run sequentially with live unbuffered stdio for debugging. Tests requiring exclusive resources can declare the `@avenx-serial` marker in the test file.

### Standard Development Commands

- `npm test` – Run all unit, integration, and system tests.
- `npm run test:coverage` – Generate code coverage reports.
- `npm run bench` – Run compiler and runtime benchmark suites (`benches/`).
- `node scripts/size-check.js --action build --repo . --out sizes.json` – Measure the scaffolded project's bundle (also run in CI).
- `npm run docs` – Generate JSDoc output to `dev-docs/`.
- `npm run lint` / `npm run format` – Lint and format the codebase.

To try your local changes against a scratch project:

1. `npm link` – Link the package globally.
2. In your test project: `npm link avenx-core` and test your changes.

There is no build step for the framework itself. The runtime is source, resolved
and linked into each application's own bundle, so a change to `lib/core/` takes
effect on the next `avenx build`.

---

## 6. House Rules for Contributors (CI‑Enforced)

1. **Zero Runtime Dependencies** – Code inside `lib/core/` must remain pure JavaScript without adding external npm dependencies.
2. **Stable Diagnostic Codes** – Errors must be registered through `AvenxErrorCodes` / `AvenxError` rather than throwing untracked raw `new Error`.
3. **Strict JSDoc** – Public APIs must be fully annotated with JSDoc to satisfy `eslint-plugin-jsdoc`.
4. **Atlas Never Guesses** – A relationship the analyser cannot follow is recorded as an `unresolved` entry with its reason and location. It is never dropped silently and never assumed. Any diagnostic that makes an absence claim must first check that record.

## Style processor collaborators

`StyleProcessor` retains its public methods, stylesheet state, scoping and emission. Focused helpers under `lib/compiler/style/` receive the data and callbacks they need.

- `style/sourceMap.js`: source registration, generated-line metadata, VLQ encoding and inline maps; map order and offsets are preserved.
- `style/preprocessors.js`: optional package resolution, preprocessing and per-build warning deduplication; dependency caches survive reset.
- `style/variables.js`: @def declaration substitution and unresolved-reference diagnostics.
- `style/atRules.js`: nested rule traversal, at-rule wrappers and source-line propagation.
- `style/selectors.js`: selector lists and `::deep` boundaries.
- `style/comments.js`: comment removal that preserves strings and URLs.
- `style/customProperties.js`: scoped custom property declarations and references.
- `style/keyframes.js`: keyframe collection and animation name and shorthand rewriting.
- `style/unitCache.js`: capture, slicing, conflict checks and replay of a unit's stylesheet contribution; reset remains with the owner of the collections.
- `style/directives.js`: `@css` attribute and `<@css />` tag resolution, target matching (`findStyleTarget`), removal edits, and `AVX_C24` / `AVX_W50` diagnostics.
- `style/classEmit.js`: scope hash generation (`getHash`), tag class merging (`mergeClassIntoTag`), and per-tag `class` attribute edits (`buildClassEdits`).
- `style/report.js`: `AVX_W49` / `AVX_W55` diagnostic construction and `filterScopedRules` filtering.

## Development server modules

`bin/commands/serve.js` assembles the server and retains listening, logging and CLI behavior. Focused modules under `bin/commands/serve/` own its collaborators.

- `inspector/`: HTML, CSS and a classic browser client, read once at startup; rendering keeps script-safe JSON escaping and the original response bytes. The client is covered by the existing JS lint/format globs, with browser-script parser settings; HTML/CSS are included in the format command.
- `overlay/`: build diagnostic selection and paths, plus the independent browser error panel. Its client remains usable without the application bundle and is linted as a classic script.
- `static.js`: path containment, denied paths, same-origin checks, private TLS file refusal, MIME types and file responses. HTML transformation is passed explicitly from server assembly; the path-security tests import this module directly.
- `watcher.js`: source, template, asset and root snapshots, rebuild scheduling and watcher cleanup. It broadcasts through `liveReload.js` and keeps the existing rebuild/status order.
- `liveReload.js` and `liveReload/client.js`: SSE framing, connection/replay/disconnection and broadcasts, plus the classic browser reload/CSS-swap client. Disconnects always update the current client list. The server and watcher share this module without depending on each other.

## Component collaborators

`AvenxComponent` retains the public instance surface and render orchestration. Modules under `lib/core/runtime/component/` receive explicit data and callbacks; they do not receive the component as an opaque context.

- `slots.js` owns outlet discovery, fallback preservation, grouping, projection and scoped slot DOM operations. It receives host elements and groups, plus evaluation/render/patch callbacks. Parent scope construction stays on the component.
- `refs.js` owns the lazy reference cache and dirty flag. `collect(hostElement)` excludes nested component interiors; `invalidate()` defers the next DOM query, and `clear()` releases references on teardown. The public `$refs` getter remains on the component.
- `updateRelevance.js` contains pure dependency analysis over explicit template/computed/render collections and a property-path resolver. The component supplies a snapshot and retains debug logging. Direct tests cover static/dynamic templates, graph cycles, nested keys, rendered computed values and unconditional updates.
- `formValidation.js` validates fields against the supplied reactive state, visits the host and its declared fields, and synchronizes literal select values. The component retains the public validation method and the timing of validation during rendering.
- `provideInject.js` walks ancestor hosts, normalizes inject declarations, initializes reactive `provide` proxies and `inject` getters, and propagates provided state updates (`initComponentInjection`, `initComponentProvide`, `updateProvidedState`).
- `errorReporting.js` selects suspense/error/deadlock boundaries (across both compiled render programs and string templates), renders scoped and whole-component fallbacks (`renderBoundaryFallback`, `renderScopedBoundaryFallback`), enforces deferred suspense holds (`applyDeferredSuspenseHolds`), deduplicates suspense promise settlement (`scheduleSuspenseUpdate`), resolves error parents (`resolveErrorParent`), and preserves hook propagation and diagnostics. Public hooks still receive the original failing instance through component-owned closures; lifecycle and rendering stay on the component.
- `scope.js` handles scope construction, scope value resolution, and template/program/handler evaluation against the evaluator.
- `mountLifecycle.js` manages mount target setup, lifecycle hook dispatching, component unmounting, and teardown sequencing.
- `construct.js` executes ordered instance construction steps (`resolveComponentOptions`, `mergeComponentMixins`, `createComponentState`, `initComponentMethods`, `initComponentResources`, `initDeclarativeWatchers`, and `installNonReactiveAssignmentGuard`) from explicit inputs and callbacks.
- `extend.js` builds programmatic subclasses for `AvenxComponent.extend()`, owning option merging, dual constructor signatures, and prototype property attachment.
- `renderProgram.js` handles compiled `TemplateInstance` creation (including `AVX_R08` skeleton-preparation fallback) and initial DOM fragment mounting.
- `emit.js` dispatches custom events (`emitEvent`) with default `bubbles` and `cancelable` flags while `$emit` delegates through `emit()` so subclass overrides continue to apply.
- `updateScheduling.js` owns prop syncing (`applyComponentProps`), update dispatch (`updateComponent`), reactive update scheduling (`scheduleComponentUpdate`), string-path rendering (`runComponentUpdate`), and compiled render-program orchestration (`renderProgramComponent`).

## Template IR builder modules

`lib/compiler/ir/build.js` retains `buildTemplateIR` and the walk over the parsed template, whose ordering is the contract: which tags are unwrapped, refused or dispatched, and in what order. It also re-exports `parseForHeader` and `splitInterpolations` for existing importers. The modules it calls take explicit arguments, and the block builders receive the walk's `buildChildren` and `getLoc` as callbacks.

- `ir/headers.js`: pure string parsers. Interpolation splitting (`hasInterpolation`, `splitInterpolations`), the `<@for>` header (`findTopLevelWord`, `splitListAndKey`, `parseForHeader`, `readForAttributes`), event names, directive values, and `assertHeaderNotTruncated`, which refuses an `<@if count > 3>` header cut at an unbracketed `>`. Direct tests live in `test/unit/irHeaders.test.js`.
- `ir/attributes.js`: an element's attribute map into markup attributes, bindings and events (`buildAttributes`), a child component's attribute map into props (`buildProps`), and `isComponentTag`. It owns `UNMODELLED_ATTRS` and `DIRECTIVE_BINDINGS`.
- `ir/blocks.js`: the control-flow and wrapper builders (`buildConditional`, `buildIteration`, `buildDefer`, `buildSuspense`, `buildErrorBoundary`, `buildVirtualList`) and the `<transition>` / `data-ax-transition` descriptors. It owns `UNMODELLED_TAGS`, the list of directive tags the IR refuses and the string renderer handles instead; moving a construct off that list means adding its builder here.

## Application collaborators

`AvenxApp` retains the public application surface, plugin installation, error and warning dispatch, router ownership, and navigation orchestration. Modules under `lib/core/runtime/app/` receive explicit data and callbacks; they do not receive the app instance.

- `registries.js` owns component, page, guard, directive, and bridge validation and registration, directive hook alias normalization (`bind` / `update` / `unbind`), and lazy page loader resolution (`isPageLoader`, `resolvePage`).
- `nestedMounting.js` owns DOM ancestor ownership lookup (`findNestedOwner`) and multi-pass nested component instantiation (`mountNestedComponents`) under standalone `app.mount()` roots.
- `pageMounting.js` owns keep-alive cache construction and invalidation (`createPageCache`, `clearKeepAliveCache`) and the discrete phases of `mountPage()` (target and layout resolution, same-class reuse, keep-alive reservation, outgoing deactivation and teardown, incoming page/layout mounting, and route transitions).

## Router collaborators

`AvenxRouter` retains its public surface (`navigate`, `back`, `forward`, `go`, `beforeEach`, `afterEach`, `matches`, `getRoutes`, `currentRoute`, `destroy`) and owns navigation ordering. `#handleRoute` runs the phases in order: resolve, route-level redirect, guards, guard verdict, lazy loading, then mount and present. Modules under `lib/core/runtime/router/` receive explicit data and callbacks; they do not receive the router as an opaque context.

- `router/guards.js` runs a guard list for a `to`/`from` pair and returns the verdict: `true`, `false`, a redirect string or a control object. It owns guard resolution (classes, functions, instances, names looked up through a supplied callback), short-circuiting, the `undefined` warning, error-as-denial and the `guardTimeout` rejection. It also builds the `GuardContext` and the query string of a `{ redirect }` result, and runs the after hooks. Acting on the verdict (restoring the previous hash, navigating, `guardTimeoutRedirect`) stays in the router.
- `router/presentation.js` applies what follows a landed route: the title with `titlePrefix` / `titleSuffix`, scroll restoration (`top`, `auto`, `manual`) against a position map the router owns, and announcements plus focus with the active page's container (`app.activePage.$element`), `main`, `body` fallback for `a11y.focusTarget`. It returns the next initial-load flag rather than writing it.
- `router/resolve.js` is pure. It turns a `RouteMatcher.matchRoute` result into the page, layout, inline loader, guard list (global, parent, route) and the `to` route, snapshots the current route as `from`, resolves `transition` and `keepAlive`, and normalizes a target hash under the router prefix for both `navigate()` and route-level redirects. Registering an inline loader and reading `transition` / `keepAlive` at mount time stay with the router, so their timing is unchanged.

## Expression parser modules

`lib/core/expression/parser.js` retains the public entry points (`parseExpression`, `parseExpressionProgram`) and re-exports `ExpressionParseError` and `tokenize`. Its lexical and syntactic halves live in focused sibling modules with a strictly acyclic dependency direction matching `lib/compiler/parser/js/`:

- `tokenizer.js`: pure leaf module (zero imports) owning `ExpressionParseError`, the operator and keyword tables (`BINARY_PRECEDENCE`, `PUNCTUATORS`, `ASSIGNMENT_OPERATORS`, `LITERAL_KEYWORDS`, `UNARY_OPERATORS`, `RESERVED_KEYWORDS`), `tokenize()`, and the escape and template-hole helpers (`escapeLength`, `unescapeChar`, `findHoleEnd`).
- `parse.js`: imports from `tokenizer.js` and owns the recursive-descent `Parser` class and AST construction for expressions, arrow callbacks, optional chains, and template literal parts.
- `parser.js`: imports from `tokenizer.js` and `parse.js` to expose `parseExpression()`, `parseExpressionProgram()`, `tokenize()`, and `ExpressionParseError` with a single error class identity.

## Block managers

`lib/core/renderer/program/blocks.js` retains the public control-flow export surface (`RangeBinding`, `IfBinding`, `ForBinding`, `SlotBinding`, `DeferBinding`, `SuspenseBinding`, `ErrorBoundaryBinding`, `DeadlockBinding`) as a thin re-export entry point. The focused managers under `lib/core/renderer/program/blocks/` have a strictly acyclic dependency graph and receive explicit anchors, block tables, locals, and callbacks rather than an opaque renderer context:

- `blocks/range.js`: shared range primitive (`BlockRange`, `RangeBinding`) and local-binding helpers (`mergeLocals`, `fragmentNodes`, `applyLocals`). Owns detached fragment preparation, enter/leave transition hooks, range insertion/movement, and teardown.
- `blocks/conditional.js`: `IfBinding` for `<@if>` / `<@else if>` / `<@else>` arm selection, preserving live DOM when the active arm index is unchanged.
- `blocks/iteration.js`: `ForBinding` and `normaliseList` for `<@for>` keyed list reconciliation, duplicate-key handling, in-place local updates, node movement, and `<@empty>` fallback management.
- `blocks/slot.js`: `SlotBinding` for `<slot>` fallback block mounting and teardown.
- `blocks/defer.js`: `DeferBinding` for `<@defer>` trigger arming (`timer`, `visible`, `interaction`/`hover`/`click`, `idle`, and reactive expression triggers), `<@placeholder>` lifecycle, and trigger cleanup.
- `blocks/boundary.js`: `BoundaryBinding`, `SuspenseBinding`, and `ErrorBoundaryBinding` for `<@suspense>` and `<@errorBoundary>` detached body preparation, fallback swapping, promise settlement retries, and error alias binding.
- `blocks/deadlock.js`: imports `BoundaryBinding` from `blocks/boundary.js` and owns `DeadlockBinding` for `<@deadlock>` element registration, subtree component unmounting, and `<@fallback>` rendering.

## Atlas builder

`lib/compiler/atlas/build.js` retains the public model-assembly entry points (`addComponentUnit`, `addBridgeUnit`, `addRenderEdges`, `resolveProvideInjectEdges`, `finishModel`, `analyzeExpression`, `relativePath`, `isOwnerKind`), adapts `AppModel` into explicit sink callbacks, and owns cross-unit provide/inject resolution. Its unit-level passes live in focused acyclic modules under `lib/compiler/atlas/` that receive explicit data and callbacks rather than `model` as an opaque context, upholding the **Atlas Never Guesses** invariant (every unresolvable reference is recorded with its `UnresolvedReason` and source location):

- `expressions.js`: pure expression analysis (`analyzeExpression`) returning `{ reads, writes, calls, edges, unresolved }` records, sink application (`applyExpressionAnalysis`), `targetId`, and atomic-action rewind effect scanning (`recordRewindEffects`).
- `bridges.js`: bridge member declaration, bridge-to-bridge `IMPORTS` edges, member-body analysis, `EMITS` edges, `SUBSCRIBES` recording (`recordSubscriptions`), and `findBridgeDescriptor` via `buildBridgeUnit`.
- `templates.js`: masked-source template walks (`collectTemplateRelationships`) for loops, bindings, two-way `data-ax-bind`, event handlers, and `data-slot-props`, plus component render-edge discovery (`collectRenderEdges`).
- `components.js`: component and page assembly (`buildComponentUnit`) coordinating member declarations, `provide`/`inject` nodes, bridge imports, computed/action/resource bodies, and template relationships.

## Module emitters

`lib/compiler/modules.js` retains `entryModule()` (and its local app/route attribution, registration, and guard-injection phases) and re-exports the remaining 13 module-emitter symbols so external callers keep a single import surface. Focused helpers under `lib/compiler/modules/` form a strictly acyclic graph:

- `modules/scan.js`: pure leaf module (imports only `path`) owning `pathSpecifier`, `collectImportStatements`, `findClosingParen`, `findClosingBrace`, and `splitTopLevelEntries` over a shared lexical scanner that skips strings, template literals (including nested `${...}` holes), comments, and regular-expression literals.
- `modules/runtime.js`: zero-import leaf module owning the virtual runtime-capability prelude emitters (`globalsModule`, `rewindConfigModule`, `devtoolsModule`, `interpreterModule`, `stringRendererModule`).
- `modules/units.js`: imports from `../codegen/expression.js` and `./scan.js` to emit unit and guard modules (`PAGE_CHUNK_RUNTIME_NAMES`, `componentModule`, `pageChunkModule`, `bridgeModule`, `builtinComponentModule`, `stringGuardOwners`).

## Expression code generator

`lib/compiler/codegen/expression.js` retains the public compile surface (`compileExpressionToSource`, `compileStatementsToSource`, `tryCompileExpression`, `tryCompileStatements`, `runtimeImportStatement`) and re-exports `ExpressionCodegenError`, `RUNTIME_BINDINGS`, `RUNTIME_IMPORT_NAMES` and `ALLOWED_GLOBALS`, so every caller keeps its import path. The work beneath it is split by a one-way dependency — entry points call the dispatcher, the dispatcher calls the emitters, the emitters consume the shared vocabulary — and nothing calls upward:

- `codegen/scope.js`: leaf module (zero imports) owning the vocabulary the emitters share: `ExpressionCodegenError`, the runtime primitive names (`RUNTIME_BINDINGS`, `RUNTIME_IMPORT_NAMES`), the action-body mode switch (`withAmbientMode`, `isAmbientMode`, `identifierBindings`), the arrow-parameter scope chain (`Bound`), the directly emitted operator sets (`DIRECT_BINARY`, `DIRECT_UNARY`), and the output helpers `quote`, `emitLiteral` and `describe`.
- `codegen/emit.js`: imports from `scope.js` and `core/expression/ops.js` and owns the node dispatcher `emit` together with the per-node emitters `emitArguments`, `emitMemberKey`, `emitChain`, `emitCall`, `emitAssignment` and `emitUpdate`. The dispatcher stays with the emitters because each recurses back into it. Every emitter is a pure function of a node, a `Bound` and the source. **This is the build-time half of the expression security boundary:** a restricted global (only `eval` and `Function` in an action body) and a statically written `constructor`, `prototype` or `__proto__` — as a read, a method call, an object-literal key, an assignment or an update target — are refused here. A computed key compiles to a guarded runtime primitive in `core/expression/ops.js`, which refuses the resolved string as `AVX_R15`. Review any change to this file against the guarantee in `core-concepts/template-expressions.md`; `test/unit/expressionRefusals.test.js` pins each refusal and its message, and `test/unit/expressionEmitters.test.js` pins the output of `emitChain`, `emitAssignment` and `emitUpdate`.
- `codegen/expression.js`: imports from `emit.js`, `scope.js` and the expression parser, and owns parsing, wrapping a parse error as an `ExpressionCodegenError`, framing the result as a `($s) => …` closure, and the import line a compiled module needs.
