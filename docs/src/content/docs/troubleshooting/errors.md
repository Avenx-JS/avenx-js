---
title: 'Error Codes'
description: 'Troubleshooting reference for compile-time and runtime error codes in Avenx-JS.'
---

Avenx-JS uses structured error codes starting with `AVX_C` for compiler errors and `AVX_R` for runtime issues.

## The `AvenxError` Class

Every runtime error code in this guide (e.g. `AVX_R01`) is ultimately thrown as an instance of `AvenxError`, a custom error class exported from the framework's runtime module. It extends the native `Error` and pairs a structured `code` with a formatted, human-readable `message`. Understanding this class is useful if you're writing custom guards, components, or services and want to throw or catch framework-consistent errors yourself.

### Constructor

```
new AvenxError(code, ...args)
```

| Parameter | Type     | Description                                                                                          |
| --------- | -------- | ---------------------------------------------------------------------------------------------------- |
| `code`    | `string` | One of the `AvenxErrorCodes` identifiers (e.g. `'AVX_R01'`). Selects which message template is used. |
| `...args` | `any[]`  | Values substituted into the message template's `{0}`, `{1}`, etc. placeholders, in order.            |

### Public Properties & Metadata Schema

| Property | Type | Description |
| --- | --- | --- |
| `code` | `string` | The raw error code passed to the constructor (e.g. `'AVX_R01'`). |
| `message` | `string` | The fully formatted message, prefixed with the code, e.g. `[AVX_R01] Mount target selector "#app" was not found in the DOM.` |
| `name` | `string` | Always `'AvenxError'` (or `'CompilerError'` for build errors). |
| `details` | `object` | Diagnostic metadata object containing extra context (e.g. failed expression or props). |
| `componentName` | `string \| null` | Name of the component class or file where the exception originated. |
| `sourceLine` | `number \| null` | Line number in the component template or script where the error occurred. |

### JSON Serialization (`.toJSON()`)

Every `AvenxError` instance exposes a `.toJSON()` method that converts the error into a plain JavaScript object for structured JSON loggers (such as Datadog, Sentry, or Pino) or REST API error responses:

```js
import { AvenxError, AvenxErrorCodes } from 'avenx-js';

try {
  // Component logic or evaluation
} catch (err) {
  if (err instanceof AvenxError) {
    // Serialize error into a plain object
    const payload = err.toJSON();
    console.error('Structured Error Payload:', JSON.stringify(payload, null, 2));
    /*
    {
      "name": "AvenxError",
      "code": "AVX_R08",
      "message": "[AVX_R08] Failed to render interpolation expression \"state.user.name\" in component <UserProfile> at src/components/UserProfile.component.js:42:15. Error: Cannot read properties of undefined (reading 'name')",
      "componentName": "UserProfile",
      "fileName": "src/components/UserProfile.component.js",
      "line": 42,
      "column": 15,
      "sourceLine": 42,
      "details": ["state.user.name", "Error: Cannot read properties of undefined (reading 'name')"],
      "stack": "AvenxError: ..."
    }
    */
  }
}
```

### Importing

```js
import { AvenxError, AvenxErrorCodes } from 'avenx-js';
```

### Throwing an `AvenxError`

```js
import { AvenxError, AvenxErrorCodes } from 'avenx-js';

function mount(selector) {
  const target = document.querySelector(selector);
  if (!target) {
    throw new AvenxError(AvenxErrorCodes.MOUNT_TARGET_NOT_FOUND, selector);
  }
  // ...
}
```

### Catching and Inspecting an `AvenxError`

```js
import { AvenxError, AvenxErrorCodes } from 'avenx-js';

try {
  mount('#app');
} catch (err) {
  if (err instanceof AvenxError) {
    console.error(`Avenx error [${err.code}]:`, err.message);

    if (err.code === AvenxErrorCodes.MOUNT_TARGET_NOT_FOUND) {
      // Handle this specific failure mode
    }
  } else {
    throw err; // Not an Avenx-specific error, rethrow
  }
}
```

> **Tip:** Branch on `err.code`, not `err.message` — `code` is a stable identifier, while the formatted message text may change between versions.

### Non-throwing formatting with `formatMessage`

To get the same formatted error string without throwing (for example, to log a warning), use the exported `formatMessage` helper. It applies the same code-to-template lookup and placeholder substitution as the `AvenxError` constructor:

```js
import { formatMessage, AvenxErrorCodes } from 'avenx-js';

console.warn(formatMessage(AvenxErrorCodes.SANDBOX_VIOLATION, 'disallowed eval() call'));
// -> "[AVX_R15] Sandbox security violation: disallowed eval() call"
```

---

## Compiler Error Class Hierarchy

The Avenx compiler uses a hierarchy of specialized error classes defined in `lib/compiler/errors/`. All compiler error classes inherit from `CompilerError`, which itself extends `AvenxError` (the base framework error class). This specialized hierarchy allows build tools, Vite plugins, and custom CLI scripts to catch and inspect compilation issues with domain-specific diagnostic properties.

### Class Hierarchy Diagram

```text
AvenxError (Base framework runtime error)
 └── CompilerError (Base class for compiler diagnostics)
      ├── TemplateValidationError (Template syntax, parsing, and static validation)
      ├── StyleCompilerError (CSS preprocessors, styling, and scoping)
      └── BuildError (Build pipeline, directory, config, and bundle budgets)
```

### Class Overview

- **`CompilerError`**: Base error class for all compiler-related errors and warnings in Avenx-JS. It inherits from `AvenxError` to maintain compatibility with standard error handling across the framework.
- **`TemplateValidationError`**: Specialized error class for template syntax, HTML parsing, structural directives (such as `<@for>`), tag matching, and static validation warnings or errors (e.g., `AVX_W02`, `AVX_W03`, `AVX_W04`, `AVX_W05`, `AVX_W06`, `AVX_W28`, `AVX_W30`).
- **`StyleCompilerError`**: Specialized error class for CSS preprocessor processing, missing style dependencies, preprocessor failures, and CSS scoping errors (e.g., `AVX_W24`, `AVX_W31`).
- **`BuildError`**: Specialized error class for build pipeline, missing `src` or output `dist` directories, component class name collisions, invalid configuration files, and bundle budget errors (e.g., `AVX_C01`, `AVX_C02`, `AVX_C03`, `AVX_W01`, `AVX_W25`).

---

### Constructor Signatures & Location Options

#### `CompilerError`

```javascript
new CompilerError(code, ...args, locationOptions)
```

| Parameter | Type | Description |
| --- | --- | --- |
| `code` | `string` | The AvenxErrorCode identifier (e.g. `'AVX_C02'`, `'AVX_W28'`). |
| `...args` | `any[]` | Arguments formatted into the template message placeholders (`{0}`, `{1}`). |
| `locationOptions` | `object` *(optional)* | Location object containing `{ source, filename, line, column, index, length }`. |

If a location object is passed as the last argument, `CompilerError` automatically invokes `setLocation(locationOptions)` to compute line/column coordinates and generate a visual code frame snippet with carets (`^`).

#### `TemplateValidationError`

```javascript
new TemplateValidationError(code, ...args, locationOptions)
```

Specialized for template syntax, HTML parsing, structural directives, tag matching, and static validation warnings or errors (e.g., `AVX_W02`, `AVX_W03`, `AVX_W04`, `AVX_W05`, `AVX_W06`, `AVX_W28`, `AVX_W30`).

#### `StyleCompilerError`

```javascript
new StyleCompilerError(code, ...args, locationOptions)
```

Specialized for CSS preprocessor processing, missing style dependencies, preprocessor failures, and CSS scoping errors (e.g., `AVX_W24`, `AVX_W31`).

#### `BuildError`

```javascript
new BuildError(code, ...args, locationOptions)
```

Specialized for build pipeline failures, missing `src` or output `dist` directories, component class name collisions, invalid configuration files, and bundle budget errors (e.g., `AVX_C01`, `AVX_C02`, `AVX_C03`, `AVX_W01`, `AVX_W25`).

---

### Location Resolution & Code Frames (`setLocation`)

`CompilerError` provides the `.setLocation(loc)` method to attach location metadata and generate visual code frame snippets highlighting error positions with carets (`^`):

```javascript
const err = new TemplateValidationError(AvenxErrorCodes.COMPILER_MULTIPLE_STATE_TAGS);

err.setLocation({
  source: componentSource,
  index: secondStateTagIndex,
  filename: 'src/components/card.component.js'
});
```

#### Public Properties Reference

| Property | Type | Class Source | Description |
| --- | --- | --- | --- |
| `code` | `string` | `AvenxError` | The raw error code identifier (e.g. `'AVX_C03'`). |
| `name` | `string` | Subclass | Custom name identifier (`'CompilerError'`, `'TemplateValidationError'`, `'StyleCompilerError'`, `'BuildError'`). |
| `message` | `string` | `AvenxError` | Fully formatted error message, prefixed with `[code]` and appended with the visual code frame if available. |
| `line` | `number \| undefined` | `CompilerError` | 1-based line number in the source file where the error occurred. |
| `column` | `number \| undefined` | `CompilerError` | 1-based column offset in the source file where the error occurred. |
| `filename` | `string \| undefined` | `CompilerError` | File path of the source file being compiled. |
| `source` | `string \| undefined` | `CompilerError` | Raw template or component source string. |
| `frame` | `string \| undefined` | `CompilerError` | Formatted visual code frame snippet highlighting the error location with carets (`^`). |
| `cssFilePath` | `string \| null` | `StyleCompilerError` | File path of the stylesheet involved in preprocessor or styling failures. |
| `buildContext` | `object \| string \| null` | `BuildError` | Contextual object or string detailing build directory, config, or duplicate component files. |
| `details` | `object` | `AvenxError` | Diagnostic metadata object containing extra context (e.g., failed expression or props). |
| `stack` | `string` | `Error` | V8 call stack string. |

#### Static Helper Methods

- **`CompilerError.formatCodeFrame(source, line, column, options)`**: Generates a formatted code frame string with carets under `line:column`.
- **`CompilerError.getLineAndColumn(source, index)`**: Computes 1-based `{ line, column }` coordinates from a character offset `index`.

---

### Programmatic Catching & Build Pipeline Integration

Build tools, Vite plugins, or custom CLI scripts can catch and inspect compiler errors programmatically using `instanceof` checks to format rich diagnostics or error overlays.

#### Importing Compiler Error Classes

```javascript
import {
  CompilerError,
  TemplateValidationError,
  StyleCompilerError,
  BuildError,
} from 'avenx-js/compiler';
```

#### Example 1: Custom Build Runner & Pipeline Inspection

```javascript
import { AvenxCompiler } from 'avenx-js/compiler';
import {
  CompilerError,
  TemplateValidationError,
  StyleCompilerError,
  BuildError,
} from 'avenx-js/compiler';

try {
  const compiler = new AvenxCompiler({ rootDir: process.cwd() });
  compiler.build();
} catch (err) {
  if (err instanceof TemplateValidationError) {
    console.error(`[Template Validation Error] ${err.message}`);
    if (err.sourceLine) {
      console.error(`  --> Originating at template line: ${err.sourceLine}`);
    }
  } else if (err instanceof StyleCompilerError) {
    console.error(`[Style Compiler Error] ${err.message}`);
    if (err.cssFilePath) {
      console.error(`  --> File: ${err.cssFilePath}`);
    }
  } else if (err instanceof BuildError) {
    console.error(`[Build Pipeline Error] Code: ${err.code}`);
    if (err.buildContext) {
      console.error(`  Context:`, err.buildContext);
    }
  } else if (err instanceof CompilerError) {
    console.error(`[General Compiler Error] [${err.code}]: ${err.message}`);
  } else {
    throw err;
  }
}
```

#### Example 2: Vite Plugin Integration

```javascript
import {
  CompilerError,
  TemplateValidationError,
  StyleCompilerError,
} from 'avenx-js/compiler';

export function avenxVitePlugin() {
  return {
    name: 'vite-plugin-avenx',
    async transform(code, id) {
      if (!id.endsWith('.component.js')) return;

      try {
        return await compileComponent(code, id);
      } catch (err) {
        if (err instanceof TemplateValidationError) {
          // Format as Vite build error with code line location
          this.error({
            message: err.message,
            id: id,
            line: err.sourceLine || 1,
            column: 0,
          });
        } else if (err instanceof StyleCompilerError) {
          this.error({
            message: `CSS Compilation Error: ${err.message}`,
            id: err.cssFilePath || id,
          });
        } else if (err instanceof CompilerError) {
          this.error(`[${err.code}] ${err.message}`);
        } else {
          throw err;
        }
      }
    },
  };
}
```

---

## Global Error & Warning Interception (`errorHandler` & `warnHandler`)

For centralized error logging and telemetry integration (such as Sentry, LogRocket, or Datadog), Avenx-JS provides root-level application hooks to intercept all uncaught component errors and framework warnings.

### 1. Global Error Handler (`errorHandler` & `app.onError`)

The `errorHandler` callback captures uncaught errors thrown inside component lifecycle hooks (`onMount`, `onUpdate`, `onUnmount`), event listeners (`@click`), template expressions, and route transition guards.

You can configure it in the `AvenxApp` constructor options or via `app.onError(callback)`:

```javascript
import { AvenxApp } from 'avenx-core/runtime';

const app = new AvenxApp({
  target: '#app',

  // Global Error Callback
  errorHandler(error, instance, info) {
    console.error(`[Avenx Uncaught Error] in component <${instance?.constructor?.name}> during ${info}:`, error);

    // Telemetry Integration Example (Sentry / Datadog)
    if (window.Sentry) {
      Sentry.captureException(error, {
        tags: {
          component: instance?.constructor?.name || 'Unknown',
          lifecycleHook: info,
        },
      });
    }
  },
});

// Alternative method registration:
app.onError((error, instance, info) => {
  console.log('Additional telemetry listener for origin:', info);
});
```

#### Callback Signature

| Parameter | Type | Description |
| --- | --- | --- |
| `error` | `Error` \| `AvenxError` | The caught error instance containing `code`, `message`, and stack trace. |
| `instance` | `AvenxComponent` \| `null` | The component instance where the error occurred. |
| `info` | `string` | Origin context string (`'onMount'`, `'onUpdate'`, `'onUnmount'`, `'eventHandler'`, `'render'`). |

### 2. Global Warning Handler (`warnHandler`)

Framework warnings (codes `AVX_W01` to `AVX_W32`) warn developers about potential memory leaks, duplicate list keys, missing preprocessors, or unhandled default props.

Intercept framework warnings at runtime using `warnHandler`:

```javascript
const app = new AvenxApp({
  target: '#app',

  // Global Warning Callback
  warnHandler(message, instance) {
    console.warn(`[Avenx Warning] from <${instance?.constructor?.name || 'Core'}>: ${message}`);

    // Log warnings to monitoring dashboard
    if (window.LogRocket) {
      LogRocket.log(`[Warning] ${message}`);
    }
  },
});
```

#### Callback Signature

| Parameter | Type | Description |
| --- | --- | --- |
| `message` | `string` | The formatted warning string including warning code (e.g. `[AVX_W20] RENDER_LIST_DUPLICATE_KEY`). |
| `instance` | `AvenxComponent` \| `null` | The component instance emitting the warning. |

---

## Compiler Codes (`AVX_C*`)

| Code        | Default Message                                                                             | Cause & Resolution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[AVX_C01]` | Could not create dist directory at "{0}". | **Cause:** The compiler could not create the distribution output directory because of insufficient file-system permissions, a conflicting `dist` file, a restricted environment, or an invalid output path.<br />**Resolution:** Verify directory write permissions, remove any conflicting `dist` file, ensure CI/CD or Docker environments are writable, and check the configured output path. |                                                                                                        
| `[AVX_C02]`<span id="avx_c02" class="avx-code-anchor"></span> | "src" directory not found at "{path}". Run "avenx init" to scaffold a project. | **Identifier:** `COMPILER_SRC_DIR_MISSING`.<br />**Cause:** Running `avenx build` or `avenx watch` in a project directory where the `src/` folder is missing.<br />**Resolution:** Run `npx avenx init` to scaffold a valid project directory, or manually create the `src/` directory with the required application files. |                                                                                                                                                     
| `[AVX_C03]`<span id="avx_c03" class="avx-code-anchor"></span> | Duplicate component name(s) detected. These files compile to the same class name: {details} | **Cause:** Two or more component files (e.g. `card.component.js` in different directories) resolve to the same generated class name, since Avenx-JS derives a component's class name from its file name. This causes a naming collision when the components are bundled together.<br />**Resolution:** Rename one of the conflicting files, or move it to a location that produces a distinct class name — for example, renaming `card.component.js` to `profile-card.component.js`. The build halts and lists every conflicting file path so you can identify exactly which components need to be renamed. |
| `[AVX_C04]` | Node or component tagged with "static" contract contains dynamic expression or binding: {0} | **Cause:** A `static` subtree contains runtime-dependent content such as an interpolation, event handler, two-way binding, or slot.<br />**Resolution:** Remove the dynamic content or remove `static` from the containing node. See the [compiler contracts guide](/core-concepts/compiler-contracts/). |
| `[AVX_C05]` | Isolated component "{0}" violates isolation boundary by accessing external scope or bridge: {1} | **Cause:** An `isolated` component accesses `$bridges`, `this.$bridges`, `$parent`, or `this.$parent` instead of using explicit inputs.<br />**Resolution:** Pass the required value through props or local state. See the [compiler contracts guide](/core-concepts/compiler-contracts/). |
| `[AVX_C06]` | Invalid contract declaration "{0}" in {1}: {2} | **Cause:** The `<contract />` declaration contains an unknown contract name or malformed syntax.<br />**Resolution:** Use only `static`, `pure`, `deterministic`, and `isolated`, then fix the parser reason reported in `{2}`. See the [compiler contracts guide](/core-concepts/compiler-contracts/). |
| `[AVX_C07]`<span id="avx_c07" class="avx-code-anchor"></span> | Bridge import "{0}" in {1} could not be resolved to a bridge module. | **Cause:** A component, page or bridge imports a `*.bridge.js` module that does not exist — usually a typo or a moved file.<br />**Resolution:** Correct the path, or create the bridge. The message lists every bridge the project did discover. See the [Bridges guide](/core-concepts/bridges/). |
| `[AVX_C08]`<span id="avx_c08" class="avx-code-anchor"></span> | Duplicate bridge name(s) detected. | **Cause:** Two `*.bridge.js` files resolve to the same bridge name, which is derived from the file name. `src/bridges/auth.bridge.js` and `src/global/auth.bridge.js` both resolve to `auth`.<br />**Resolution:** Rename one of the files. The build lists every conflicting path. |
| `[AVX_C09]`<span id="avx_c09" class="avx-code-anchor"></span> | Bridge "{0}" imports "{1}", which the Avenx bundler cannot inline. | **Cause:** A bridge module imports something other than the Avenx runtime or another `*.bridge.js` module. Avenx bundles bridges without a general-purpose bundler, so it cannot inline arbitrary modules.<br />**Resolution:** Keep helpers inside the bridge file (code above `export default` is preserved), move shared logic into another bridge, or expose it on `globalThis` from `index.html`. |
| `[AVX_C10]`<span id="avx_c10" class="avx-code-anchor"></span> | Component "{0}" declares the "isolated" contract but imports the bridge "{1}". | **Cause:** An `isolated` component may not reach outside its own state, and importing a bridge does exactly that.<br />**Resolution:** Remove the import and pass the value in as a prop, or drop the `isolated` contract. |
| `[AVX_C11]`<span id="avx_c11" class="avx-code-anchor"></span> | Bridge import cycle: {0}. | **Cause:** Two or more bridge modules import each other. Bridges initialise in dependency order, so a cycle has no valid order and the bundle would fail at load.<br />**Resolution:** Move the shared state into a third bridge that both import, or pass the value in as an action argument instead of reaching across. |
| `[AVX_C12]`<span id="avx_c12" class="avx-code-anchor"></span> | "{0}" is not a bridge module. | **Cause:** A `*.bridge.js` file does not import the `bridge()` factory from the Avenx runtime and export the definition it returns. Class-based bridges were removed, so a class or plain-object default export no longer compiles.<br />**Resolution:** Convert the module to `export default bridge({ ... })` — see [Converting a class bridge](/core-concepts/bridges#converting-a-class-bridge) — or rename the file if it is not meant to be a bridge. |
| `[AVX_C13]`<span id="avx_c13" class="avx-code-anchor"></span> | Retired. | **Cause:** The prebuilt runtime an application bundled was missing from the installed package. There is no prebuilt runtime anymore: the runtime is source, resolved through `avenx-core/runtime` and linked into each application's own graph.<br />**Resolution:** None needed. A missing or damaged install surfaces as `AVX_C17` on the runtime specifier instead. |
| `[AVX_C14]`<span id="avx_c14" class="avx-code-anchor"></span> | The {0} hook failed: {1} | **Cause:** A `prebuild` or `postbuild` command configured under `hooks` in `avenx.config.json` exited non-zero. A hook is part of the build, so its failure fails the build.<br />**Resolution:** Run the hook command yourself to see its output. Remove it from `hooks` if it is not meant to gate the build. |
| `[AVX_C15]`<span id="avx_c15" class="avx-code-anchor"></span> | The compiler produced "{0}", and it is not valid JavaScript: {1}. | **Identifier:** `COMPILER_INVALID_OUTPUT`.<br />**Cause:** The final generated JavaScript fails the compiler's parse check (for example, a generated binding or statement is syntactically invalid). This is a compiler-output defect, not necessarily an error in the source template; the staged build is rejected and the previous output stays intact.<br />**Resolution:** Inspect the reported artifact, syntax error, line and excerpt; rebuild from a clean output directory, then report a reproducible case with the triggering source and build output if it persists. |
| `[AVX_C16]`<span id="avx_c16" class="avx-code-anchor"></span> | Two modules both compile to the bundle-scope name "{0}". | **Identifier:** `COMPILER_DUPLICATE_BUNDLE_BINDING`.<br />**Cause:** Two modules export mutable bindings under the same name, and those live bindings would collide when hoisted into the single bundle scope. The diagnostic identifies the conflicting modules.<br />**Resolution:** Rename one exported binding (or the defining module/class where appropriate) and update its imports so each bundle-scope name is unique; rebuild. |
| `[AVX_C17]`<span id="avx_c17" class="avx-code-anchor"></span> | Cannot resolve "{0}" imported by {1}. | **Cause:** An import names a module that does not exist, a package that is not installed, a subpath that an installed package does not provide, a Node built-in (which no browser can load), or an asset such as a stylesheet, which Avenx does not bundle. When the package is installed, the message says so and names its directory: either the package's `exports` field does not export the subpath (an unlisted subpath or a `null` entry, resolved with the same pattern rules as Node), or the file the subpath maps to does not exist. When the specifier matches an `alias` entry in `avenx.config.json`, the message says so and names the path the alias resolved to.<br />**Resolution:** Install the package, import a subpath the package exports, fix the path, or move the logic somewhere a browser can reach. For a stylesheet, use a matching `.component.css`, a `<@global>` block, or a `<link>` tag in `index.html`. |
| `[AVX_C18]`<span id="avx_c18" class="avx-code-anchor"></span> | An import names something a module does not export. | **Cause:** `import { formt } from './format.js'` where `format.js` exports `format`. In a browser this is a link-time error; the build catches it first.<br />**Resolution:** The message lists what the module does export, and suggests the near miss. |
| `[AVX_C19]`<span id="avx_c19" class="avx-code-anchor"></span> | Could not read the import and export declarations of {0}. | **Cause:** A module contains import or export syntax the bundler's module reader cannot describe.<br />**Resolution:** Simplify the declaration, or report it — the reader covers the ES module grammar and a gap in it is a bug. |
| `[AVX_C20]`<span id="avx_c20" class="avx-code-anchor"></span> | A module cycle carries a binding that cannot cross it. | **Cause:** Two modules import each other, and one imports a value rather than a function. Only function declarations are initialised before a module body runs, so reading anything else across a cycle is a temporal dead zone in a browser too.<br />**Resolution:** Break the cycle, or move the value behind a function. A cycle between two bridges is reported as `AVX_C11`. |
| `[AVX_C21]`<span id="avx_c21" class="avx-code-anchor"></span> | The expression "{0}" cannot be compiled: {1}. | **Identifier:** `COMPILER_EXPRESSION_REFUSED`.<br />**Cause:** A template expression or inline handler violates the sandbox rules, such as naming restricted browser globals or accessing `__proto__`, `constructor`, or `prototype`; or an `<action>` or `<resource>` body accesses `__proto__`, `constructor` or `prototype`, or calls `eval` or `Function`. Bodies may use browser APIs, but they run through the same sandbox. The compiler refuses to emit it instead of allowing an unsafe evaluation.<br />**Resolution:** In a template, keep to supported state, props and expressions, and move legitimate browser-API work into an `<action>` that exposes only the safe result. In an action or resource body, read the value another way (a component's name is `$logContext.componentName`), or move that code into a plain `.js` module and call it from the action. See [Template Expressions](/core-concepts/template-expressions/#action-and-resource-bodies). |
| `[AVX_C22]`<span id="avx_c22" class="avx-code-anchor"></span> | <{0}> uses <@{1}>, which only the compiled renderer implements, but this template cannot be compiled: {2}. | **Identifier:** `COMPILER_COMPILED_ONLY_CONSTRUCT`.<br />**Cause:** A template uses a compiled-renderer-only directive, but the template itself cannot be lowered to the compiled renderer. Falling back to the string renderer would display the unsupported directive as literal markup rather than applying its branch behavior, so the build stops.<br />**Resolution:** Fix the reported compilation refusal, move the conflicting construct into a separately compiled child component, or use `data-ax-show` where conditional visibility is sufficient. |
| `[AVX_C23]`<span id="avx_c23" class="avx-code-anchor"></span> | The build decided this application needs {0}, and the bundle it produced does not contain it. | **Identifier:** `COMPILER_MISSING_RUNTIME_CAPABILITY`.<br />**Cause:** The compiler requires a runtime capability (such as the string renderer for a fallback template), but validation of the generated bundle finds no evidence that the capability was linked. Duplicated runtime modules or a split renderer registry, sometimes caused by linked or workspace dependencies, can contribute. The staged build is rejected without replacing the previous output.<br />**Resolution:** Rebuild after cleaning `dist/` and check that `avenx-core` resolves to a single runtime copy. If the generated bundle still lacks the capability, report the build and source that reproduce it; this is a compiler defect. |
| `[AVX_C24]`<span id="avx_c24" class="avx-code-anchor"></span> | Invalid style directive in <{0}>: {1} | **Identifier:** `COMPILER_INVALID_STYLE_DIRECTIVE`.<br />**Cause:** An `@css` attribute has no block name after it (`<div @css>`) or is given a value (`@css="card"`); a `<@css />` tag names no block; or a `<@css> … </@css>` stylesheet block was written inside the template instead of the component stylesheet.<br />**Resolution:** Write `@css blockName` on the element, or `<@css blockName />`, and declare the block inside `<@css>` in the matching `.component.css` / `.page.css`. See [Styling](/core-concepts/styling/). |
| `[AVX_C25]`<span id="avx_c25" class="avx-code-anchor"></span> | The template front-end left {1} in <{0}> after rewriting it. | **Identifier:** `COMPILER_TEMPLATE_REWRITE_INCOMPLETE`.<br />**Cause:** After scoped styles and two-way bindings were applied, an `@css` attribute, a `<@css />` tag or a `data-ax-bind` attribute was still present. Emitting it would render a component that silently lost its styling or binding.<br />**Resolution:** This is a compiler defect, not a template mistake. Nothing was written; please report it with the template. |
| `[AVX_C26]`<span id="avx_c26" class="avx-code-anchor"></span> | Malformed template in <{0}>: {1} | **Identifier:** `COMPILER_MALFORMED_TEMPLATE`.<br />**Cause:** A tag is never closed with `>` (usually an attribute quote that never closes), a `<!--` comment has no `-->`, or an `<action>` / `<resource>` declaration has no closing tag. Everything after it would be read as part of that tag or comment. Or a [property binding](/core-concepts/templates/#17-property-bindings--custom-elements-prop) cannot work: it names a refused property such as `.innerHTML` or `.onclick`, has no expression, or binds the value of a control that `data-ax-bind` also binds.<br />**Resolution:** Close the tag, quote or comment at the location shown. For a property binding, use what the message suggests. |
| `[AVX_W49]`<span id="avx_w49" class="avx-code-anchor"></span> | Style block "{1}" used in <{0}> is not declared in its stylesheet. | **Identifier:** `COMPILER_UNKNOWN_STYLE_BLOCK`.<br />**Cause:** `@css name` or `<@css name />` names a block the component stylesheet does not declare — a typo, a missing stylesheet, or a block that lives in another component.<br />**Resolution:** Declare the block inside `<@css>` or correct the name. The element renders without the class. |
| `[AVX_W50]`<span id="avx_w50" class="avx-code-anchor"></span> | <@css {1} /> in <{0}> has no element to style. | **Identifier:** `COMPILER_STYLE_DIRECTIVE_NO_TARGET`.<br />**Cause:** A `<@css name />` tag follows text, an interpolation or a directive rather than an element, or is the first thing in the template.<br />**Resolution:** Place it as the first child of the element it styles or immediately after that element, or use the `@css name` attribute on the element. |
| `[AVX_C27]`<span id="avx_c27" class="avx-code-anchor"></span> | {0} expression(s) cannot be compiled, and a production build has no interpreter to run them. | **Identifier:** `COMPILER_EXPRESSION_NOT_EXECUTABLE`.<br />**Cause:** A template expression, computed value, directive, event handler or action body could not be compiled — for example a destructuring arrow parameter, a regular-expression literal, `delete`, invalid JavaScript in a handler, or `<@defer when="visible; interaction">`. A production bundle links no interpreter, so the expression would throw `AVX_R32` when evaluated.<br />**Resolution:** The message lists each expression with its component, file, line and reason. Rewrite it in the [expression language](/core-concepts/template-expressions/), or move the logic into an `<action>`. `avenx build --dev` still builds, reporting `AVX_W48`. |
| `[AVX_W47]`<span id="avx_w47" class="avx-code-anchor"></span> | {0} template(s) could not be compiled to a render program. | **Identifier:** `COMPILER_RENDER_NOT_COMPILED`.<br />**Cause:** The compiler could not lower the listed templates into an optimized render program. It keeps the **string renderer** in the build so those components still render correctly, but each update re-renders, reparses and diffs the entire template instead of updating only changed bindings. This increases work as the template grows.<br />**Resolution:** Inspect the listed templates for unsupported constructs and rewrite them into compilable syntax. You can silence the warning with `"warnings": { "AVX_W47": "off" }` in `avenx.config.json`, but that does **not** remove the fallback or its performance cost. |
| `[AVX_W48]`<span id="avx_w48" class="avx-code-anchor"></span> | {0} expression(s) could not be compiled. | **Identifier:** `COMPILER_EXPRESSION_NOT_COMPILED`.<br />**Cause:** The same expressions as `AVX_C27`, in a development build. The rest of the component renders; the expressions themselves fail with `AVX_R32` when evaluated.<br />**Resolution:** As for `AVX_C27`. |
| `[AVX_W51]`<span id="avx_w51" class="avx-code-anchor"></span> | State "{1}" in <{0}> looks like an object or array initialiser but contains {2}, so it stays a string. | **Identifier:** `COMPILER_STATE_NOT_LITERAL`.<br />**Cause:** A `<state>` value starting with `[` or `{` is a JavaScript expression but not a constant literal — it refers to a variable, calls a function, spreads, or uses a computed key. State initialisers are evaluated at build time.<br />**Resolution:** Use constants only, set the value in `onMount`, or declare a `<computed>`. See [Attribute Coercion & Types](/core-concepts/components/#attribute-coercion--types). |
| `[AVX_C28]`<span id="avx_c28" class="avx-code-anchor"></span> | <{0}> binds the inline event handler "{1}" to an interpolated value. | **Identifier:** `COMPILER_BOUND_EVENT_ATTRIBUTE`.<br />**Cause:** An `on*` attribute on an HTML element has an interpolated value (`onclick="{{ handler }}"`). Its value runs as JavaScript, so a state value would become code, and it does not run under a strict CSP.<br />**Resolution:** Use the event directive: `@click="handler"` or `@click="handler()"`. An `on*` attribute on a child component is a prop and is unaffected. See [Events](/core-concepts/events/). |
| `[AVX_C29]`<span id="avx_c29" class="avx-code-anchor"></span> | <{0}> writes a dynamic attribute binding whose {1} is an interpolation. | **Identifier:** `COMPILER_INTERPOLATED_DYNAMIC_ATTRIBUTE`.<br />**Cause:** A dynamic attribute binding was written as `:[key]="{{ value }}"` or `:[{{ key }}]="value"`. Both slots of `:[name]="value"` are expressions, so the braces become part of the expression: it resolves to nothing and the attribute is never set, in development and in production alike.<br />**Resolution:** Drop the braces: `:[key]="value"`, by hand or with `avenx check --fix`. To interpolate into an attribute whose name is fixed, write an ordinary attribute instead: `data-tone="{{ value }}"`. See [Dynamic attributes](/api-reference/utils/). |
| `[AVX_C30]` | Unhandled template AST node type "{0}"{1} in {2}. | **Identifier:** `COMPILER_UNHANDLED_AST_NODE`.<br />**Cause:** A compiler pass over the template AST reached a node type it has no branch for — normally because a change to the template parser introduced a node kind an existing pass was never taught to read.<br />**Resolution:** Add an explicit branch for the reported node type to the pass named in the message. This is an internal invariant rather than a mistake in your template: a node type with no branch would otherwise be mis-handled silently and emit output that looks valid, so the build stops instead. |
| `[AVX_C31]` | csp.strict is on, and {0} expression(s) could not be compiled to a function. | **Identifier:** `COMPILER_CSP_STRICT_EXPRESSION`.<br />**Cause:** The same expressions as `AVX_C27`, in a build with `"csp": { "strict": true }` — which refuses them in a development build too, because the fallback is the expression interpreter and interpreting a statement body needs the `Function` constructor.<br />**Resolution:** The message lists each expression with its component, file, line and reason. Rewrite it in the [expression language](/core-concepts/template-expressions/), or move the logic into an `<action>`. Dropping `csp.strict` goes back to `AVX_W48` in development. |
| `[AVX_C32]` | csp.strict is on, but {0} still contains {1} at line {2}. | **Identifier:** `COMPILER_CSP_STRICT_DYNAMIC_CODE`.<br />**Cause:** The emitted bundle contains `eval`, the `Function` constructor or a `with` statement, so it would need `script-src 'unsafe-eval'`. It can come from a hand-written module in the project, from a dependency the bundle links, or — if neither — from framework code, which is a bug.<br />**Resolution:** The message names the artifact, the line and the source text. Rewrite the construct, or keep the dependency out of the bundle. Nothing was written, so the previous `dist/` is intact. |
| `[AVX_C33]` | {0} uses import.meta, which an Avenx bundle cannot contain. | **Identifier:** `COMPILER_IMPORT_META`.<br />**Cause:** A module that reached the bundle uses `import.meta`, which only exists inside an ES module. The bundle is a classic script.<br />**Resolution:** Read environment variables as `process.env.AVX_PUBLIC_*` in the entry, components, pages, bridges or guards. If the message names a package, use a browser build of it or replace it. |
| `[AVX_W53]`<span id="avx_w53" class="avx-code-anchor"></span> | Nothing in the application can reach its compiled pages. | **Identifier:** `ATLAS_NO_REACHABLE_PAGE`.<br />**Cause:** No route in `app.initRouter()` refers to a compiled page and no `app.mountPage()` call mounts one. The pages are included in the bundle but never displayed, potentially leaving the app container empty.<br />**Resolution:** Add a route such as `app.initRouter({ "/": "Home" })` or call `app.mountPage("Home")` in `src/main.app.js` (use an actual page name). See [`mountPage`](/api-reference/app/#mountpagename-params-options) for parameters and options. Silence with `"warnings": { "AVX_W53": "off" }` in `avenx.config.json` only if the unreachable pages are intentional. |
| `[AVX_W54]`<span id="avx_w54" class="avx-code-anchor"></span> | Unterminated interpolation in template of {0}: {1} | **Identifier:** `COMPILER_UNTERMINATED_INTERPOLATION`.<br />**Cause:** A template opens an interpolation with `{{` but never closes it with `}}`. The unmatched expression is emitted as literal text, so visitors can see its braces and source instead of the intended value.<br />**Resolution:** Close the interpolation with `}}`, or escape the braces when they are intended as text. Silence with `"warnings": { "AVX_W54": "off" }` in `avenx.config.json` only when the literal output is intentional. |
| `[AVX_W55]`<span id="avx_w55" class="avx-code-anchor"></span> | Style block(s) {1} in {2} are declared but no element in <{0}> names them, so none of their rules are emitted. | **Identifier:** `COMPILER_UNUSED_STYLE_BLOCK`.<br />**Cause:** The stylesheet was written with CSS selectors (`.card { }`) rather than Avenx block names (`card { }`), the template styles its elements with `class` attributes instead of the `@css` directive, or a block was renamed in one file but not the other.<br />**Resolution:** Name the block on the element it styles (`<div @css card>`), rename it to a plain word (`@css` accepts only `[A-Za-z0-9_-]`), or delete it if it is unused. See [Scoped & Global CSS](/core-concepts/styling/). |
| `[AVX_W56]`<span id="avx_w56" class="avx-code-anchor"></span> | A template renders a component that the application never registers. | **Identifier:** `ATLAS_UNREGISTERED_COMPONENT`.<br />**Cause:** A page or component uses a component tag that was not registered with the app. Pages under `src/pages` are auto-registered by the compiler, but components are not. The runtime may also report `AVX_W13` when the page opens; the missing component renders as an empty element.<br />**Resolution:** Import the component and call `app.register("ComponentName", ComponentName)` in `src/main.app.js` (using its real path and name). Silence with `"warnings": { "AVX_W56": "off" }` in `avenx.config.json` only if the missing component is deliberate. |
| `[AVX_W62]`<span id="avx_w62" class="avx-code-anchor"></span> | Slot "{0}" is not declared by component "{1}". | **Identifier:** `COMPILER_UNDECLARED_SLOT`.<br />**Cause:** A caller addresses a slot with `slot="…"` that the component does not declare with `<slot>` / `<slot name="…">`. The content is discarded with no runtime message.<br />**Resolution:** Fix the spelling (the warning suggests the closest declared name when one is near), or update the caller to match the component's slots. Silence with `"warnings": { "AVX_W62": "off" }` in `avenx.config.json` only if the mismatch is intentional. |
| `[AVX_W82]` | <{0}> listens for "{1}" on <{2}>, which never emits it. | **Identifier:** `COMPILER_COMPONENT_UNKNOWN_EVENT`.<br />**Cause:** An `@event` listener on a component tag names an event the component never passes to `$emit`. The handler is registered but never runs.<br />**Resolution:** Fix the spelling (the warning shows up to five emitted names and suggests a close match when available), or remove the listener. Native DOM events such as `@click` are never reported. Silence with `"warnings": { "AVX_W82": "off" }` in `avenx.config.json` only if the listener is intentional. |
| `[AVX_W52]`<span id="avx_w52" class="avx-code-anchor"></span> | <{0}> uses the inline event handler "{1}". | **Identifier:** `COMPILER_INLINE_EVENT_ATTRIBUTE`.<br />**Cause:** An HTML element has a static inline handler (`onclick="doThing()"`). It bypasses the event system and does not run under a strict CSP.<br />**Resolution:** Prefer `@click="doThing()"`. Kept as a capability; silence with `"warnings": { "AVX_W52": "off" }`. |
| `[AVX_W63]` | "{0}" appears to be a JavaScript module rather than a template. A single-file component template was expected. | **Identifier:** `COMPILER_JS_MODULE_AS_TEMPLATE`.<br />**Cause:** A `.component.js` file contains a JavaScript module (export, import, class, etc.) instead of component markup.<br />**Resolution:** Use `.component.js` only for single-file component templates, or rename ordinary JavaScript files to `.js`. |
| `[AVX_W65]` | <img> element is missing an alt attribute (in component <{0}>). | **Identifier:** `COMPILER_A11Y_IMAGE_ALT`.<br />**Cause:** An `<img>` tag is missing an `alt` attribute.<br />**Resolution:** Provide an `alt` attribute describing the image, or `alt=""` if the image is decorative. Silence with `"warnings": { "AVX_W65": "off" }` in `avenx.config.json`. |
| `[AVX_W66]` | Interactive handler on non-interactive element <{0}> without role or keyboard access. | **Identifier:** `COMPILER_A11Y_INTERACTIVE_ROLE`.<br />**Cause:** A non-interactive element (`<div>`, `<span>`) defines `@click` without an accessible `role` and keyboard access.<br />**Resolution:** Use a native `<button>`, or add `role="button"` and a keyboard event handler (`@keydown`). Silence with `"warnings": { "AVX_W66": "off" }` in `avenx.config.json`. |
| `[AVX_W67]` | <a> element is missing an href attribute (in component <{0}>). | **Identifier:** `COMPILER_A11Y_ANCHOR_HREF`.<br />**Cause:** An `<a>` tag has no `href` attribute and is used as a button.<br />**Resolution:** Provide an `href` attribute, or use a `<button>` element if triggering an in-page action. Silence with `"warnings": { "AVX_W67": "off" }` in `avenx.config.json`. |
| `[AVX_W68]` | Form control <{0}> has no associated <label>, aria-label, or aria-labelledby. | **Identifier:** `COMPILER_A11Y_FORM_LABEL`.<br />**Cause:** An `<input>`, `<select>`, or `<textarea>` lacks an accessible label.<br />**Resolution:** Associate a `<label for="...">`, wrap the control in `<label>`, or provide an `aria-label` or `aria-labelledby` attribute. Silence with `"warnings": { "AVX_W68": "off" }` in `avenx.config.json`. |
| `[AVX_W69]` | <button> has no accessible name (in component <{0}>). | **Identifier:** `COMPILER_A11Y_BUTTON_NAME`.<br />**Cause:** A `<button>` element contains no text content and has no `aria-label` or `aria-labelledby`.<br />**Resolution:** Provide visible text inside `<button>` or add an `aria-label` or `aria-labelledby` attribute. Silence with `"warnings": { "AVX_W69": "off" }` in `avenx.config.json`. |
| `[AVX_W70]` | Positive tabindex "{0}" disrupts document navigation order. | **Identifier:** `COMPILER_A11Y_POSITIVE_TABINDEX`.<br />**Cause:** An element specifies `tabindex > 0`, disrupting the natural keyboard tab navigation sequence.<br />**Resolution:** Use `tabindex="0"` for natural tab order or `tabindex="-1"` for programmatic focus. Silence with `"warnings": { "AVX_W70": "off" }` in `avenx.config.json`. |
| `[AVX_W71]` | Bare identifier "{0}" in {1} at line {2}.{3} | **Identifier:** `COMPILER_BARE_DOLLAR_MEMBER`.<br />**Cause:** A bare identifier starting with `$` was referenced in an `<action>` body or template expression that is not an injected helper (`$route`, `$router`, `$emit`, `$watch`, `$watchEffect`, `$nextTick`, `$refs`, `$element`, `$slots`, `$app`).<br />**Resolution:** Access component instance members via `this.<member>` (e.g. `this.$destroy()`). Verify the spelling of injected helpers. Silence with `"warnings": { "AVX_W71": "off" }` in `avenx.config.json`. |
| `[AVX_W72]` | Unknown ARIA role "{0}" on element <{1}> (in component <{2}>). | **Identifier:** `COMPILER_A11Y_ARIA_UNKNOWN_ROLE`.<br />**Cause:** An element specifies an unknown or invalid WAI-ARIA role attribute, or uses an abstract role.<br />**Resolution:** Use a valid non-abstract WAI-ARIA role (such as `role="button"`, `role="dialog"`, `role="status"`). Silence with `"warnings": { "AVX_W72": "off" }` in `avenx.config.json`. |
| `[AVX_W73]` | Unknown ARIA attribute "{0}" on element <{1}> (in component <{2}>). | **Identifier:** `COMPILER_A11Y_ARIA_UNKNOWN_ATTRIBUTE`.<br />**Cause:** An element specifies an unknown or misspelled `aria-*` attribute name.<br />**Resolution:** Check spelling against the WAI-ARIA 1.2 specification. Silence with `"warnings": { "AVX_W73": "off" }` in `avenx.config.json`. |
| `[AVX_W74]` | Invalid value "{0}" for ARIA attribute "{1}" on element <{2}> (in component <{3}>). | **Identifier:** `COMPILER_A11Y_ARIA_INVALID_VALUE`.<br />**Cause:** An `aria-*` attribute receives a value that does not match its expected type (boolean, token, integer, number).<br />**Resolution:** Provide a valid value matching the ARIA specification type requirements (e.g. `aria-hidden="true"` or `"false"`). Silence with `"warnings": { "AVX_W74": "off" }` in `avenx.config.json`. |
| `[AVX_W75]` | Focusable element <{0}> has aria-hidden="true" (in component <{1}>). | **Identifier:** `COMPILER_A11Y_ARIA_HIDDEN_FOCUSABLE`.<br />**Cause:** An interactive or focusable element (`<button>`, `<input>`, `<a>` with `href`, or element with non-negative `tabindex`) specifies `aria-hidden="true"`.<br />**Resolution:** Remove `aria-hidden="true"` from focusable elements or use `tabindex="-1"`. Silence with `"warnings": { "AVX_W75": "off" }` in `avenx.config.json`. |
| `[AVX_W84]` | Element <{0}> uses the autofocus attribute (in component <{1}>). | **Identifier:** `COMPILER_A11Y_AUTOFOCUS`.<br />**Cause:** An element specifies the `autofocus` attribute, moving keyboard and screen-reader focus on load before the user has oriented. Elements inside `<@portal trap-focus>` are exempt because `autofocus` selects initial modal focus.<br />**Resolution:** Remove `autofocus` and manage focus explicitly in `onMount` or an action. Use `<@portal trap-focus>` for modal dialogs, or silence with `"warnings": { "AVX_W84": "off" }` in `avenx.config.json` when intentional. |
| `[AVX_W85]` | Element <{0}> uses the accesskey attribute (in component <{1}>). | **Identifier:** `COMPILER_A11Y_ACCESSKEY`.<br />**Cause:** An element specifies the `accesskey` attribute, whose shortcuts vary across browsers and often collide with assistive-technology or browser shortcuts.<br />**Resolution:** Remove `accesskey` and prefer visible controls or an explicit `@keydown` handler. Silence with `"warnings": { "AVX_W85": "off" }` in `avenx.config.json` if intentional. |
| `[AVX_W89]` | {0}="{1}" on <{2}> in component <{3}> refers to id "{4}", which no element in this project's templates or index.html declares ({5}). | **Identifier:** `COMPILER_A11Y_IDREF_MISSING`.<br />**Cause:** An idref attribute (`for`, `aria-labelledby`, `aria-describedby`, `aria-controls`, `aria-owns`, `aria-details`, `aria-errormessage`, `aria-flowto` or `aria-activedescendant`) names an id that no template in the project and no `index.html` declares. Each token of a list is checked.<br />**Resolution:** Correct the reference or add the id to the element it names. Silence with `"warnings": { "AVX_W89": "off" }` (rule name `idref-target`) in `avenx.config.json` when the id is rendered outside Avenx. |
| `[AVX_W95]` | {0} has no accessible name (in component <{1}>). | **Identifier:** `COMPILER_A11Y_CHART_NAME`.<br />**Cause:** A chart from `@avenx/charts` has no non-empty `title`, `aria-label` or `aria-labelledby`, so a screen reader announces only the kind of chart.<br />**Resolution:** Add a `title` saying what the chart shows. Silence with `"warnings": { "AVX_W95": "off" }` (rule name `chart-name`) in `avenx.config.json` if intentional. |
| `[AVX_W88]` | Invalid <@defer> option in component "{0}": {1} The option is ignored. | **Identifier:** `COMPILER_DEFER_OPTION_INVALID`.<br />**Cause:** A `root-margin` is not one to four lengths in `px` or `%`, a `threshold` is not a number from 0 to 1, or either option is written on a `<@defer>` whose `when` trigger is not `visible`.<br />**Resolution:** Use a valid value such as `root-margin="200px"` or `threshold="0.25"`, and use the options only with `when="visible"`. Silence with `"warnings": { "AVX_W88": "off" }` in `avenx.config.json` if intentional. See the [<@defer> guide](/core-concepts/defer/). |
| `[AVX_W96]`<span id="avx_w96" class="avx-code-anchor"></span> | Translation key "{0}" is missing from locale "{1}" ({2}), used at {3}. | **Identifier:** `COMPILER_MISSING_TRANSLATION` |
| `[AVX_W97]`<span id="avx_w97" class="avx-code-anchor"></span> | Translation key "{0}" in locale "{1}" ({2}) has no literal template reference. | **Identifier:** `COMPILER_UNUSED_TRANSLATION` |
| `[AVX_W98]`<span id="avx_w98" class="avx-code-anchor"></span> | Translation key "{0}" in locale "{1}" ({2}) uses {3}, but locale "{4}" uses {5}. | **Identifier:** `COMPILER_TRANSLATION_PLACEHOLDERS` |
| `[AVX_W99]`<span id="avx_w99" class="avx-code-anchor"></span> | Dynamic translation key at {0} cannot be checked statically. | **Identifier:** `COMPILER_DYNAMIC_TRANSLATION` |
| `[AVX_W100]`<span id="avx_w100" class="avx-code-anchor"></span> | Cannot check locale "{0}" ({1}): {2} | **Identifier:** `COMPILER_TRANSLATION_RESOURCE` |
| `[AVX_W102]`<span id="avx_w102" class="avx-code-anchor"></span> | Translation key "{0}" in locale "{1}" ({2}) lacks the required plural forms {3}. | **Identifier:** `COMPILER_MISSING_PLURAL_FORMS` |
| `[AVX_W103]`<span id="avx_w103" class="avx-code-anchor"></span> | Translation key "{0}" in locale "{1}" ({2}) has unused plural forms {3}. | **Identifier:** `COMPILER_UNUSED_PLURAL_FORMS` |
| `[AVX_W104]`<span id="avx_w104" class="avx-code-anchor"></span> | Translation key "{0}" in locale "{1}" ({2}) is {3}. In locale "{4}" it is {5}. | **Identifier:** `COMPILER_TRANSLATION_KIND` |
| `[AVX_W105]`<span id="avx_w105" class="avx-code-anchor"></span> | Cannot check plural forms for locale "{0}" ({1}). Intl.PluralRules has no matching language data. | **Identifier:** `COMPILER_PLURAL_LOCALE` |
| `[AVX_W109]`<span id="avx_w109" class="avx-code-anchor"></span> | "{0}" on <{1}> in <{3}> is bound to {2}. An attribute is text, so the element receives a string and not the value. | **Identifier:** `COMPILER_OBJECT_ATTRIBUTE`.<br />**Cause:** `:rows="state.rows"` on a custom element sets an attribute, and the bound value is an object, an array or a function.<br />**Resolution:** Bind the property: `.rows="state.rows"`. See [AVX_W109](#avx_w109--compiler_object_attribute). |
| `[AVX_W108]`<span id="avx_w108" class="avx-code-anchor"></span> | Component "{0}" is registered at {1} and never used. | **Identifier:** `ATLAS_UNUSED_COMPONENT`.<br />**Cause:** `main.app.js` registers a component that no template, route or script in use refers to.<br />**Resolution:** Render it, delete its registration, or list it under [`publicComponents`](/getting-started/configuration/#components-registered-on-purpose-publiccomponents). |
| `[AVX_W94]`<span id="avx_w94" class="avx-code-anchor"></span> | Bundle size budget: {0} | **Identifier:** `COMPILER_BUNDLE_BUDGET`.<br />**Cause:** A size limit under `budgets` in `avenx.config.json` is exceeded or nearly used up, or a key under `budgets.pages` names no page.<br />**Resolution:** Reduce the contributors the message lists, turn on `codeSplitting`, or raise the limit. An exceeded budget fails a production build unless `warnings` sets `AVX_W94`. |
| `[AVX_W101]`<span id="avx_w101" class="avx-code-anchor"></span> | The key on <{0}> is of type {1} and is ignored, so <{0}> is not rebuilt when it changes. Use a string or a number, such as an id. | **Identifier:** `COMPONENT_KEY_NOT_PRIMITIVE`.<br />**Cause:** The `key` on a component tag evaluates to an object, an array or a function.<br />**Resolution:** Use a string or a number that identifies the data, such as `:key="user.id"`. |
| `[AVX_W92]`<span id="avx_w92" class="avx-code-anchor"></span> | Scoped selector ".{1}" in style block "{2}" of {0} cannot match any element in its template ({3}, line {4}). | **Identifier:** `COMPILER_UNMATCHED_NESTED_CLASS`.<br />**Cause:** A scoped selector in a used `<@css>` block matches no element in the component template: the class or element was removed or renamed, the selector is misspelled, or a simple nested class was written on a child or sibling rather than the element carrying `@css`. Pseudo-classes, pseudo-elements, media queries and compound selectors are matched on their base selector.<br />**Resolution:** Add the class or element to the template, correct the selector, or delete the rule. The check runs after preprocessing for Sass, Less and PostCSS. This is a reading of the static template, not a proof: selectors inside `:deep()`/`::v-deep`/`:global()`, `<@global>` blocks, unreadable dynamic classes, components with script, actions or imports, component tags, slots, events, structural directives, entity-encoded class values, malformed markup, `@keyframes`, custom properties and root elements are not reported. Silence the warning with `"warnings": { "AVX_W92": "off" }` in `avenx.config.json` when a class is added outside the component. |
| `[AVX_R36]` | Child components are still being mounted after {0} passes. | **Identifier:** `COMPONENT_NESTING_LIMIT`.<br />**Cause:** Mounting a child renders its template, which can introduce mount points of its own, so a page reconciles children in repeated passes until a pass mounts nothing new. Each pass reaches one level deeper. Reaching the limit means the tree nests components more than 50 deep, or a component renders its own tag. Anything below that depth is missing from the page rather than wrong.<br />**Resolution:** Look first for a component whose template renders itself, directly or through a cycle; that is almost always the cause. Otherwise flatten the tree. See [Nesting Components](/core-concepts/components#nesting-components). |
| `[AVX_R35]`<span id="avx_r35" class="avx-code-anchor"></span> | Refused to set the inline event-handler attribute "{0}". | **Identifier:** `SECURITY_BLOCKED_EVENT_ATTRIBUTE`.<br />**Cause:** At run time a dynamic attribute name (`:[expr]`) resolved to an `on*` handler, whose value would run as JavaScript.<br />**Resolution:** Use `@event="handler"` rather than assembling an `on*` name. A bound `on*` written literally is refused earlier, at build time (`AVX_C28`). |
| `[AVX_W35]` | Failed to parse <@deadlock> tag in component "{0}": {1} | **Cause:** Malformed attributes, an unclosed tag, or an invalid `maxDepth` on a `<@deadlock>` block. The compiler skips the boundary entirely, so it silently does not exist at runtime.<br />**Resolution:** Format `<@deadlock>` with valid attributes (`name`, `maxDepth`, `action`) and ensure nested `<@fallback as="...">` is properly closed. See the [<@deadlock> guide](/core-concepts/deadlock/). |
| `[AVX_W36]`<span id="avx_w36" class="avx-code-anchor"></span> | A bridge event listener threw while handling an event. | **Identifier:** `BRIDGE_LISTENER_ERROR`.<br />**Cause:** A handler registered with a bridge event listener throws when the bridge emits the event. The event dispatch catches and reports the listener error rather than allowing the exception to go unnoticed.<br />**Resolution:** Inspect the reported listener error and stack, correct the handler or handle expected failures inside it, and check the event payload passed by the emitting bridge. |
| `[AVX_W37]`<span id="avx_w37" class="avx-code-anchor"></span> | Bridge "{0}" has no member "{1}". | **Cause:** A template or action reads a property the bridge does not declare — usually a typo. At runtime this would silently read `undefined`.<br />**Resolution:** Use one of the declared members. The warning lists them and suggests the closest match. |
| `[AVX_W38]`<span id="avx_w38" class="avx-code-anchor"></span> | Bridge "{0}" never emits the event "{1}". | **Cause:** Code subscribes with `on()` to an event name that no `emit()` call in the bridge produces, so the handler would never run.<br />**Resolution:** Subscribe to an emitted event, or emit the one you meant. The warning lists the emitted events and suggests the closest match. |
| `[AVX_W39]`<span id="avx_w39" class="avx-code-anchor"></span> | Failed to render list in component <{0}>. Expression "{1}" evaluates to a non-iterable value. | **Identifier:** `RENDER_LIST_INVALID_SOURCE`.<br />**Cause:** The source expression of a list directive evaluates to a value that cannot be iterated, such as a plain object or number, instead of a collection. The list cannot render its items.<br />**Resolution:** Return an array or another supported iterable from the expression; initialize list state to an empty array and guard values that may be missing or of the wrong type. |
| `[AVX_W40]`<span id="avx_w40" class="avx-code-anchor"></span> | "{0}" is read nowhere in the application. | **Cause:** [Atlas](/core-concepts/atlas/) found no template binding, computed, action, resource or guard that reads this state key. Either it is dead, or the read it was meant to have is missing.<br />**Resolution:** Run `avenx impact <owner>.<key>` to see the relationships Atlas did find, then delete the declaration or add the missing read. Not reported when unresolved analysis in reach could be hiding a read. |
| `[AVX_W41]`<span id="avx_w41" class="avx-code-anchor"></span> | "{0}" is never invoked. | **Cause:** [Atlas](/core-concepts/atlas/) found no template handler, action, computed, resource or guard that calls this action.<br />**Resolution:** Run `avenx why <owner>.<action>` to confirm, then wire up the call site or delete the action. Lifecycle actions the runtime invokes by name (`onMount` and the rest) are exempt, as are the members of a bridge nothing imports. |
| `[AVX_W45]`<span id="avx_w45" class="avx-code-anchor"></span> | Refused a "{0}" attribute whose URL uses an executable scheme: "{1}". | **Identifier:** `SECURITY_BLOCKED_URL`.<br />**Cause:** A URL-valued attribute resolves to an unsafe scheme (for example, `javascript:`). Escaping interpolation does not make an executable URL safe. The runtime substitutes `about:blank` rather than applying that URL; in markup sanitized for `data-ax-html`, the attribute is removed.<br />**Resolution:** Validate user-supplied URLs before they reach the attribute and allow only appropriate safe schemes (such as `https:` or relative URLs). Do not try to bypass the runtime URL check. |
| `[AVX_W46]` | Component "<{0}>" does not resolve to a registered component, built-in, or HTML/SVG element. | **Cause:** A PascalCase template tag is misspelled or names a component that was never created or imported (e.g. `<UserCrad />` for `<UserCard />`).<br />**Resolution:** Fix the spelling (the warning suggests the closest name), create the component, or use a lowercase HTML element. Custom elements with a dash are never flagged. See [AVX_W46](#avx_w46--unresolved_component_reference). |
| `[AVX_R19]`<span id="avx_r19" class="avx-code-anchor"></span> | bridge() expects a definition object, received {0}. | **Cause:** `bridge()` was called with no argument, or with something that is not a plain object.<br />**Resolution:** Pass a definition object, e.g. `bridge({ state: { count: 0 } })`. |
| `[AVX_R20]`<span id="avx_r20" class="avx-code-anchor"></span> | Bridge definition declares "{0}", which is reserved by the Bridge API. | **Cause:** The definition declares `on`, `emit`, `$dispose` or `$name`, or a getter/action collides with a state key.<br />**Resolution:** Rename the member. |
| `[AVX_R21]`<span id="avx_r21" class="avx-code-anchor"></span> | Bridge definition declares "{0}" as a top-level value. | **Cause:** Data was placed at the top level of the definition instead of inside `state`.<br />**Resolution:** Move it into the `state` object. Only actions, getters, `state` and `setup` belong at the top level. |
| `[AVX_R22]`<span id="avx_r22" class="avx-code-anchor"></span> | Cannot assign to "{0}.{1}" from outside the bridge. | **Cause:** A component assigned to bridge state. State is read-only for consumers so every mutation has one traceable origin.<br />**Resolution:** Add an action to the bridge and call it instead. |
| `[AVX_R23]`<span id="avx_r23" class="avx-code-anchor"></span> | Invalid bridge event {0}. | **Cause:** `on()` or `emit()` was called with an empty/non-string event name, or `on()` without a listener function.<br />**Resolution:** Pass a non-empty event name string and, for `on()`, a handler function. |
| `[AVX_R24]`<span id="avx_r24" class="avx-code-anchor"></span> | Bridge "{0}" failed during setup(): {1} | **Cause:** A bridge's `setup()` hook threw while initialising, for example because an external connection could not be opened.<br />**Resolution:** Fix the underlying error shown in `{1}`, or guard the setup so a failure is recorded in state instead of thrown. |

<span id="avx_c04" class="avx-code-anchor"></span>

### AVX_C04 — COMPILER_CONTRACT_STATIC_VIOLATION

**Message:** `Node or component tagged with "static" contract contains dynamic expression or binding: {0}`

A `static` subtree must not depend on runtime values. Interpolations, event handlers, two-way bindings, and slots make the output dynamic.

**Incorrect**

```html
<div static>
  <span>{{ props.title }}</span>
  <button @click="save">Save</button>
</div>
```

**Correct**

```html
<div static>
  <span>Account settings</span>
</div>
```

Remove the dynamic content or remove `static` from the containing node. See the [compiler contracts guide](/core-concepts/compiler-contracts/).

<span id="avx_c05" class="avx-code-anchor"></span>

### AVX_C05 — COMPILER_CONTRACT_ISOLATED_VIOLATION

**Message:** `Isolated component "{0}" violates isolation boundary by accessing external scope or bridge: {1}`

An `isolated` component may use explicit props and local state, but not `$bridges`, `this.$bridges`, `$parent`, or `this.$parent`.

**Incorrect**

```html
<contract isolated />
<template><p>{{ $bridges.userStore.name }}</p></template>
```

**Correct**

```html
<contract isolated />
<template><p>{{ props.userName }}</p></template>
```

Pass the required value through props or local state. See the [compiler contracts guide](/core-concepts/compiler-contracts/).

<span id="avx_c06" class="avx-code-anchor"></span>

### AVX_C06 — COMPILER_CONTRACT_INVALID_DECLARATION

**Message:** `Invalid contract declaration "{0}" in {1}: {2}`

This diagnostic identifies an unknown contract name or malformed `<contract />` declaration. The `{1}` placeholder identifies the source location, while `{2}` preserves the parser's specific reason.

**Incorrect**

```html
<contract statc />
```

**Correct**

```html
<contract static pure deterministic isolated />
```

Use only `static`, `pure`, `deterministic`, and `isolated`, and fix the exact parser reason reported in the message. See the [compiler contracts guide](/core-concepts/compiler-contracts/).

<span id="avx_w32" class="avx-code-anchor"></span>

### AVX_W32 — COMPILER_CONTRACT_PURE_VIOLATION

**Message:** `Pure contract violation in component "{0}": expression or action contains potential side-effect: {1}`

A `pure` block must not change anything: no state writes, no calls to impure functions, no other side effects.

**Incorrect**

```html
<div pure>{{ count++ }}</div>
```

**Correct**

```html
<div pure>{{ count + 1 }}</div>
```

Move the side effect into an action outside the pure block, or drop the `pure` contract. See the [compiler contracts guide](/core-concepts/compiler-contracts/).

<span id="avx_w33" class="avx-code-anchor"></span>

### AVX_W33 — COMPILER_CONTRACT_DETERMINISTIC_VIOLATION

**Message:** `Deterministic contract violation in component "{0}": contains non-deterministic expression or call: {1}`

A `deterministic` block must produce the same semantic output for the same inputs. Time, randomness, and environment-dependent APIs violate that contract.

**Incorrect**

```html
<div deterministic>{{ Math.random() }}</div>
```

**Correct**

```html
<div deterministic>{{ props.seededValue }}</div>
```

Compute or inject the changing value outside the deterministic block, then pass it as an explicit input. See the [compiler contracts guide](/core-concepts/compiler-contracts/).

<span id="avx_w34" class="avx-code-anchor"></span>

### AVX_W34 — COMPILER_CONTRACT_REDUNDANT

**Message:** `Contract "{0}" is redundant in "{1}" because parent scope already enforces "{2}".`

The validator reports a child declaration when a stricter parent already enforces it. For example, a `pure` child under a `static` parent is redundant. `avenx check --fix` removes the redundant attribute.

**Incorrect**

```html
<div static>
  <span pure>Account settings</span>
</div>
```

**Correct**

```html
<div static>
  <span>Account settings</span>
</div>
```

Remove the child declaration unless it communicates a genuinely different boundary. See the [compiler contracts guide](/core-concepts/compiler-contracts/).

<span id="avx_w35" class="avx-code-anchor"></span>

### AVX_W35 — COMPILER_DEADLOCK_PARSE_FAILED

**Warning Message**

```text
[AVX_W35] Failed to parse <@deadlock> tag in component "{0}": {1}
```

This is the message template registered in `lib/core/runtime/AvenxError.js` for `COMPILER_DEADLOCK_PARSE_FAILED`. Placeholder `{0}` is the component file the tag was found in, and `{1}` is the specific parser reason.

**Cause:** This warning is emitted during template compilation when the component parser (`ComponentParser.js`, `processDeadlock()`) encounters a malformed `<@deadlock>` reactive boundary tag.

**Parser Syntax Expectations:**
A `<@deadlock>` block accepts the following configuration attributes and nested structure:
- `name`: String identifier for the boundary. Defaults to `"anonymous"` when omitted.
- `maxDepth`: Recursion-threshold hint (e.g. `maxDepth="50"`). It is compiled to `data-ax-deadlock-depth` for compatibility but is not read by the scheduler at runtime.
- `action`: Recovery strategy hint (e.g. `"fallback"`, `"abort"`, `"throw"`). It is compiled to `data-ax-deadlock-action` but is not read at runtime today.
- `<@fallback as="err">...</@fallback>`: Optional nested fallback slot, rendered when the boundary is tripped via `$tripDeadlockBoundary()`.

**Compiler Fallback Behavior:**
When the tag cannot be parsed (for example an unclosed tag or malformed attributes), **the compiler skips the `<@deadlock>` block entirely**. As a result, the protective boundary silently does not exist at runtime, and any circular update loop inside the subtree bubbles directly to the global scheduler (surfacing later as [`AVX_R18`](#avx_r18--reactivity_loop_detected) instead of a local fallback).

**Resolution:** To resolve this warning:

1. Ensure the `<@deadlock>` block has valid, quoted attribute values.
2. Verify that nested `<@fallback>` tags are properly closed with `</@fallback>` and declare a valid `as="..."` identifier.
3. Confirm the boundary itself is closed with `</@deadlock>`.
4. Check for syntax typos in tag names.
5. See the [<@deadlock> guide](/core-concepts/deadlock/) for full syntax specifications.

**Incorrect**

```html
<!-- ❌ Invalid non-numeric maxDepth, missing closing fallback tag, and malformed boundary -->
<@deadlock name="userSync" maxDepth="invalid-limit" action="fallback">
  <UserProfile/>
  <@fallback as="err">
    <p>Failed to sync user profile: {{ err.message }}</p>
  <!-- Missing </@fallback> and </@deadlock> -->
```

**Correct**

```html
<!-- ✅ Properly configured deadlock boundary with fallback slot -->
<@deadlock name="userSync" maxDepth="25" action="fallback">
  <UserProfile/>
  <@fallback as="err">
    <p>Failed to sync user profile: {{ err.message }}</p>
  </@fallback>
</@deadlock>
```

<span id="avx_c01" class="avx-code-anchor"></span>

### AVX_C01 — COMPILER_DIST_CREATION_FAILED

**Error Message**

```text
[AVX_C01] Could not create dist directory at "{0}".
```

**Diagnostic Output Format (CLI)**

```text
❌ [AVX_C01] Could not create dist directory at "/path/to/project/dist".
```

**Cause:** This error is emitted during the compiler initialization phase (`AvenxCompiler.init()`) when the build pipeline attempts to create the distribution output directory (`dist/` by default or custom path) via recursive directory creation, but the filesystem operation fails.

This typically happens for a few common reasons:

- **Insufficient File System Permissions**: The user or process executing `avenx build` or `avenx watch` lacks write permissions in the project root directory or the specified distribution path.
- **File Name Conflict**: A regular non-directory file named `dist` (or matching the configured output directory name) already exists in the project root, blocking directory creation.
- **Restricted CI/CD or Docker Environments**: Running the build inside a read-only filesystem, an unprivileged Docker container, or a CI worker without directory write access.
- **Invalid Output Path in Configuration**: The `avenx.config.json` configuration specifies an invalid, inaccessible, or restricted custom directory path.

**Resolution:** To resolve this error:

1. **Verify and Grant Directory Permissions**: Ensure the active user account has write permissions to the project directory:
   ```bash
   # Grant write permissions to the current user (macOS/Linux)
   chmod -R u+w .
   ```
   If files were previously created with root privileges (e.g., via `sudo`), restore ownership:
   ```bash
   sudo chown -R $(whoami) .
   ```
2. **Remove Conflicting Files**: Check if a regular file named `dist` exists in the workspace. If present, delete or rename it:
   ```bash
   rm dist
   ```
3. **Configure CI/CD Pipelines and Dockerfiles**: In automated environments, verify that the working directory is writable and pre-create the output directory if necessary:
   ```dockerfile
   # Dockerfile best practice
   WORKDIR /app
   RUN mkdir -p dist && chown -R node:node /app
   USER node
   ```
4. **Inspect Build Configuration**: Verify that `avenx.config.json` does not point output files to restricted system paths.

**Incorrect**

Attempting to build when the project directory is read-only or a conflicting file blocks directory creation:

```bash
# ❌ Conflicting file named 'dist' blocks mkdir
touch dist
npx avenx build
# Emits: ❌ [AVX_C01] Could not create dist directory at ".../dist".
```

```dockerfile
# ❌ Container running as unprivileged user without write access to /app
FROM node:20-alpine
WORKDIR /app
COPY . .
USER node
# Fails with AVX_C01 if /app is owned by root
RUN npx avenx build
```

**Correct**

Ensuring proper directory permissions and ownership in build pipelines:

```bash
# ✅ Ensure workspace is writable and output directory is clear
rm -f dist
npx avenx build
```

```dockerfile
# ✅ Proper ownership setup in Docker build
FROM node:20-alpine
WORKDIR /app
COPY --chown=node:node . .
USER node
RUN npx avenx build
```

**Defensive Coding Example**

Pre-validating directory write permissions in custom automated build scripts:

```javascript
import fs from 'fs';
import path from 'path';
import { AvenxCompiler } from 'avenx-core';

const distPath = path.resolve(process.cwd(), 'dist');

try {
  if (!fs.existsSync(distPath)) {
    fs.mkdirSync(distPath, { recursive: true });
  }
  // Verify write access
  fs.accessSync(distPath, fs.constants.W_OK);
  
  const compiler = new AvenxCompiler({ rootDir: process.cwd() });
  compiler.build();
} catch (err) {
  console.error(`[Build Setup Error] Cannot initialize dist directory at "${distPath}":`, err.message);
  process.exit(1);
}
```

## Compiler Warnings

Unlike the error codes above, which halt compilation, Avenx-JS also emits **warnings** during the build step. Warnings do not stop the build, but they flag potential mistakes in your templates that are worth fixing.

### COMPILER_PREPROCESSOR_MISSING Warning
The `[AVX_W24]` warning occurs when a CSS preprocessor is configured but the required preprocessor package is not installed.

### Undeclared Variable or Method Warning

```text
[Avenx Validation Warning] Undeclared variable or method "x" referenced in template.
```

**Cause:** During compilation, the `validateTemplate` function (in `ComponentParser.js`) scans every template for identifiers used in interpolations (`{{ }}`), bindings (`data-ax-bind`), loops (`<@for>`), and event handlers, then cross-checks each one against everything declared in the component's `state`, `computed`, `actions`, and `bridges`. If a variable or method is referenced in the template but isn't declared in any of these sources, Avenx-JS emits this warning at compile time.

This typically happens for a few common reasons:

- A typo in the variable or method name (e.g. `{{ state.usernmae }}` instead of `{{ state.username }}`).
- Forgetting to declare a new property in `state` or `computed` before referencing it in the template.
- Referencing a method in an event handler (e.g. `onclick="handleSubmit"`) that was never added to `actions`.
- Referencing a bridge that wasn't registered.

**Resolution:** To resolve this warning:

1. Double-check the spelling of the identifier in your template against its declaration in the component script.
2. Make sure the variable or method is actually declared under `state`, `computed`, `actions`, or `bridges` — not just used implicitly.
3. If the identifier is intentionally dynamic (e.g. supplied only at runtime through a bridge that isn't statically known to the parser), you can safely ignore the warning, though most cases indicate a genuine bug.

This validation exists purely to help catch mistakes early — it will not prevent your app from compiling or running, but an undeclared reference will typically resolve to `undefined` at runtime, so it's best to address the warning rather than ignore it.

<span id="avx_w01" class="avx-code-anchor"></span>

### AVX_W01 — COMPILER_BUNDLE_SIZE_EXCEEDED

**Warning Message**

```text
WARNING: {0} exceeds {1} KB ({2} KB)
```

**Cause:** This warning is emitted during the bundling phase when a compiled JavaScript chunk or CSS asset exceeds the configured bundle size budget. Only assets a browser downloads on a page load are weighed: source maps, the trace sidecar (`bundle.trace.json`) and the Atlas (`bundle.atlas.json`) are build artifacts and are excluded. Development builds (`avenx serve`, `avenx watch`, `avenx build --dev`) are not weighed at all, because their bundle carries the expression interpreter. Avenx-JS compares the final output size of generated assets against the thresholds defined in `avenx.config.json`. Exceeding these limits does not stop the build, but it indicates that the generated bundle may negatively affect application performance, particularly initial page load times.

This typically happens for a few common reasons:

- Large third-party dependencies are included in the application bundle.
- Unused code or assets are bundled unnecessarily.
- Large images, fonts, or stylesheets are imported directly into the application.
- Bundle size limits are configured too aggressively for the project's requirements.

**Resolution:** To resolve this warning:

1. Review the generated bundle and identify unusually large JavaScript or CSS assets.
2. Split large features into smaller modules and load them only when needed.
3. Remove unused dependencies and assets from the project.
4. Raise `bundleSizeWarningKb` if the application's expected size legitimately exceeds the default limit.

**Configure the Bundle Size Limit**

```json
{
  "bundleSizeWarningKb": 750
}
```

The value is the size in KB above which Avenx-JS emits `AVX_W01`. It applies to every JavaScript and CSS asset, and defaults to 600.

**Optimization Tips**

- Use lazy-loading for large pages or feature modules.
- Remove unused dependencies and imports.
- Optimize images and other static assets before bundling.
- Split large components into smaller, reusable modules.
- Avoid including development-only libraries in production builds.

**Incorrect**

```javascript
import ChartLibrary from "very-large-chart-library";
import "./large-theme.css";
```

Bundling large dependencies and styles without considering their impact can easily cause bundle size budgets to be exceeded.

**Correct**

```javascript
async function loadCharts() {
  const { default: ChartLibrary } = await import("very-large-chart-library");
}
```

Loading large features only when they are required helps reduce the application's initial bundle size.

**Defensive Example**

```json
{
  "bundleSizeWarningKb": 750
}
```

Adjust the bundle size limit only when larger assets are expected. Increasing the limits should complement optimization efforts, not replace them.

<span id="avx_w02" class="avx-code-anchor"></span>

### AVX_W02 — COMPILER_EMPTY_TEMPLATE

**Warning Message**

```text
Component "{0}" has an empty template.
```

**Cause:** This warning is emitted during compilation when a `.component.js` or `.page.js` file contains no HTML template markup or contains only whitespace. Every component in Avenx-JS is expected to define a visual structure. When the component parser extracts the component's HTML template and finds it empty, the compiler emits **AVX_W02**.

This typically happens for a few common reasons:

- A newly scaffolded `.component.js` file has not had HTML markup added to it yet.
- The HTML template portion of a component file was accidentally deleted during refactoring.
- A placeholder component file contains only `<state>` or `<action>` tags without any HTML element markup.

**Resolution:** To resolve this warning:

1. Add valid HTML markup to the component file.
2. If the component is a placeholder or no longer used, remove the component file or add a minimal element (e.g. `<div></div>`).

**Incorrect**

```html
<!-- Empty component file containing only state and action tags -->
<state count="0" />

<action name="increment">
  count++;
</action>

<!-- Missing HTML element markup! Emits AVX_W02 -->
```

**Correct**

```html
<state count="0" />

<action name="increment">
  count++;
</action>

<div>
  <p>Count: {{ count }}</p>
  <button @click="increment()">Increment</button>
</div>
```

<span id="avx_w03" class="avx-code-anchor"></span>

### AVX_W03 — COMPILER_UNDECLARED_REFERENCE


**Warning Message**

```text
Undeclared variable or method "{0}" referenced in template of {1}.
```

**Cause:** This warning is emitted during template validation when the compiler encounters a variable, method, or binding that cannot be resolved from the component's declared members. During compilation, `validateTemplate` checks template interpolations, bindings, directives, and event handlers against the component's `state`, `computed`, `actions`, and `bridges`. If a referenced identifier cannot be resolved statically, Avenx-JS emits this warning.

This typically happens for a few common reasons:

- A typo in a variable or method name.
- Referencing a property that was never declared in `state`.
- Calling an action that was never added to `actions`.
- Using a computed property that does not exist.
- Referencing a bridge that has not been registered.

**Resolution:** To resolve this warning:

1. Verify the spelling of the referenced identifier.
2. Ensure the property exists in `state`, `computed`, `actions`, or `bridges`.
3. Check that renamed variables have been updated throughout the template.
4. If the reference is intentionally resolved only at runtime (for example, through dynamic properties that cannot be statically analysed), the warning can usually be ignored after confirming the behaviour is expected.

**Incorrect**

```html
<state username="John" />

<p>{{ usernmae }}</p>

<button @click="saveProfile()">Save</button>
```

```javascript
<action name="submit">
  console.log("Saving...");
</action>
```

The template references `usernmae` instead of `username`, and calls `saveProfile()` even though only `submit` is declared.

**Correct**

```html
<state username="John" />

<p>{{ username }}</p>

<button @click="submit()">Save</button>
```

```javascript
<action name="submit">
  console.log("Saving...");
</action>
```

The template references only declared state and actions, allowing the compiler to resolve every identifier successfully.

**Defensive Example**

```html
<p>{{ DynamicBridge.currentUser?.name }}</p>
```

If a value is supplied dynamically at runtime and cannot always be determined during static analysis, the compiler may emit this warning even though the application behaves correctly. Verify the behaviour before deciding to ignore the warning.

<span id="avx_w04" class="avx-code-anchor"></span>

### AVX_W04 — COMPILER_UNMATCHED_FOR_TAG

**Warning Message**

```text
Unmatched <@for> tags in template.
```

**Cause:** This warning is emitted during template compilation when the parser detects that a `<@for>` loop block is not properly matched with its corresponding closing tag. During static validation, Avenx-JS verifies that every loop block has a valid opening tag, closing tag, and correctly nested structure. If the parser encounters an incomplete or improperly nested loop, it emits this warning.

This typically happens for a few common reasons:

- A `<@for>` block is missing its closing `</@for>` tag.
- Loop blocks are nested incorrectly.
- A closing tag appears without a matching opening tag.
- Template edits accidentally break the structure of a loop block.

**Resolution:** To resolve this warning:

1. Ensure every `<@for>` opening tag has a matching `</@for>` closing tag.
2. Verify that nested loop blocks are opened and closed in the correct order.
3. Check the template for misplaced or missing tags after editing.
4. Use consistent indentation to make loop boundaries easier to identify.

**Incorrect**

```html
<@for item="user" in="users">
  <div>{{ user.name }}</div>
```

Since the `<@for>` block is never closed, the compiler cannot determine the end of the loop and emits **AVX_W04**.

**Correct**

```html
<@for item="user" in="users">
  <div>{{ user.name }}</div>
</@for>
```

The loop block is properly opened and closed, allowing the compiler to parse the template successfully.

**Defensive Example**

```html
<@for item="group" in="groups">
  <h2>{{ group.name }}</h2>

  <@for item="user" in="group.users">
    <p>{{ user.name }}</p>
  </@for>

</@for>
```

When nesting loop blocks, always close the innermost loop before closing the outer loop. Proper nesting helps the compiler validate the template structure correctly.

<span id="avx_w05" class="avx-code-anchor"></span>

### AVX_W05 — COMPILER_TRANSITION_PARSE_FAILED

**Warning Message**
Failed to parse transition tags: {0}

**Cause:** This warning is emitted at compile time when Avenx-JS extracts and parses transition wrapper attributes (used to animate elements entering/leaving the DOM) but the parser fails to read the class configuration or duration parameters correctly. This typically happens when the transition attribute's value doesn't match the format the compiler expects — for example, an invalid duration value, malformed class name syntax, or a missing required parameter.

**Expected Format**

A transition block is typically declared with an attribute such as `data-ax-transition`, taking a configuration string with named class and duration parameters:

```html
<div data-ax-transition="name: fade; duration: 300">
  Content
</div>
```

- `name` — a string identifying the transition, used to derive the CSS class names applied during enter/leave (e.g. `fade-enter`, `fade-leave`).
- `duration` — a numeric value in milliseconds specifying how long the transition classes remain applied before being removed.

This typically fails for a few common reasons:

- The `duration` value is not a valid number (e.g. `duration: 300ms` instead of `duration: 300`).
- The configuration string is missing a required `;` separator between parameters.
- The `name` value contains characters that can't be safely used to construct CSS class names (spaces, quotes, or special characters).
- A parameter key is misspelled (e.g. `duraton` instead of `duration`).

**Resolution:** To resolve this warning:

1. Ensure `duration` is specified as a plain number representing milliseconds, without units.
2. Separate multiple parameters with a semicolon (`;`), matching the `key: value; key: value` format.
3. Keep `name` limited to characters valid in CSS class names (letters, numbers, hyphens, underscores).
4. Double-check parameter key spelling against the supported keys (`name`, `duration`).

**Incorrect**

```html
<div data-ax-transition="name: fade, duration: 300ms">
  Content
</div>
```

This fails because a comma is used instead of a semicolon between parameters, and `duration` includes the `ms` unit instead of a plain number.

**Correct**

```html
<div data-ax-transition="name: fade; duration: 300">
  Content
</div>
```

This produces `fade-enter`/`fade-leave` classes applied for 300 milliseconds during the respective transition phase.

**Specifying Transition Classes and Durations**

You can also override the generated class names directly instead of relying on the `name`-derived defaults:

```html
<div data-ax-transition="enterClass: slide-in; leaveClass: slide-out; duration: 250">
  Content
</div>
```

- `enterClass` — the CSS class applied while the element is entering.
- `leaveClass` — the CSS class applied while the element is leaving.
- `duration` — shared duration in milliseconds for both phases, unless overridden separately with `enterDuration`/`leaveDuration`.

Ensuring these parameters follow the expected `key: value` pairs, separated by semicolons, with numeric-only duration values, allows the compiler to parse the transition block successfully.

<span id="avx_c30" class="avx-code-anchor"></span>

### AVX_C30 — COMPILER_UNHANDLED_AST_NODE


**Error Message**
Unhandled template AST node type "{0}"{1} in {2}.

**Cause:** Each compiler pass that walks a component's template AST handles every node type the parser produces — today `element`, `text` and `comment` — with an explicit branch. This error is raised when a pass reaches a node whose type it has no branch for. In practice that means the template parser gained a node kind and a pass downstream of it was never updated to read it.

**Impact:** The build stops. That is deliberate, and it is why the check exists: a pass that silently ignores a node type it does not recognise produces output that is structurally valid and quietly wrong — the very failure mode that let unhandled `<slot>` tags through in an earlier release. Note that `optimizeStaticSubtrees` normally degrades to the unoptimized template when its analysis fails (see `AVX_W06`); an unhandled node type is deliberately exempt from that fallback, because swallowing it would reintroduce the silence.

**Resolution:** This diagnostic is aimed at contributors to Avenx-JS rather than at application authors:

1. Add a branch for the reported node type to the pass named in the message.
2. Check the sibling passes over the same AST — a new node kind usually needs teaching to more than one of them.
3. If you reached this by handing a hand-built node to a compiler pass, give the node a `type` the parser actually produces.

If you see this while building an ordinary application, it is a bug in Avenx-JS. Please report it with the node type and location from the message.

<span id="avx_c31" class="avx-code-anchor"></span>

### AVX_C31 — COMPILER_CSP_STRICT_EXPRESSION


**Error Message**
csp.strict is on, and {0} expression(s) could not be compiled to a function.

**Cause:** The project has `"csp": { "strict": true }` in `avenx.config.json`, or the build was run with `--csp-strict`, and the code generator could not turn an expression into a JavaScript function. The expressions themselves are the same ones that produce `AVX_W48` in an ordinary development build and `AVX_C27` in a production one: syntax outside the [expression language](/core-concepts/template-expressions/), or a handler or action body that is not valid JavaScript.

**Impact:** The build stops and nothing is written, in a development build as well as a production one. That is the point of the option rather than a side effect of it. An expression the generator could not compile is evaluated at run time by the expression interpreter, and interpreting a *statement* body means handing it to the `Function` constructor — which is exactly what `script-src 'self'` forbids. A CSP-strict build that accepted the expression and warned would be promising a policy it had already given up on, so it refuses instead.

**Resolution:**

1. Read the list in the message. Each entry names the component, the file, the line and why that expression could not be compiled.
2. Rewrite it in the supported expression language, or move the logic into an `<action>`, whose body is compiled by the action compiler and is ordinary JavaScript apart from the sandbox's property restrictions (see [Template expressions](/core-concepts/template-expressions/#action-and-resource-bodies)).
3. If you need to keep building while you work on it, remove `csp.strict` (or drop `--csp-strict`) and a development build will report `AVX_W48` and carry on. Note that such a build does need `'unsafe-eval'`.

<span id="avx_c32" class="avx-code-anchor"></span>

### AVX_C32 — COMPILER_CSP_STRICT_DYNAMIC_CODE


**Error Message**
csp.strict is on, but {0} still contains {1} at line {2}.

**Cause:** With `csp.strict` on, the build parses the JavaScript it has just produced and looks for the constructs that require `script-src 'unsafe-eval'`: a call to `eval`, the `Function` constructor (as `new Function(...)` or as `Function(...)`), and a `with` statement. One of them is in the output. It comes from one of three places:

- a module in your own project that calls one of them;
- a dependency the bundle links that does;
- framework code that was reachable from the entry graph, which is a defect in Avenx-JS.

The check is deliberately performed on the emitted file rather than inferred from what the compiler chose to link, because the file your browser downloads is what a security review reads. It is also an AST scan rather than a text search: the strings `new Function(` and `eval` both appear in comments and diagnostic messages the runtime carries, and a build that failed on its own documentation would be a build everyone learned to switch the check off on.

**Impact:** The build stops and nothing is written, so the previous `dist/` is left intact.

**Resolution:**

1. The message names the artifact, the line and the source text. Find it in the reported line of the emitted bundle, and work back to the module it came from.
2. If it is your own code, rewrite it without `eval`, the `Function` constructor or `with`.
3. If it is a dependency, keep it out of the bundle or replace it. A library that compiles templates or expressions at run time cannot be used in a CSP-strict application.
4. If it is framework code, please report it with the message: a CSP-strict build is meant to be able to make this promise.

<span id="avx_c33" class="avx-code-anchor"></span>

### AVX_C33 — COMPILER_IMPORT_META


**Error Message**
{0} uses import.meta, which an Avenx bundle cannot contain.

**Cause:** `import.meta` only exists inside an ES module. An Avenx bundle is one classic script, loaded with a plain `<script src>`, so a module that uses it cannot be bundled. The most common source is `import.meta.env`, the spelling Vite uses for environment variables.

The check runs on the modules that reach the bundle. `import.meta` in a string, a template's text, a regular expression or a comment is not a use of it, and a module tree shaking dropped does not count.

**Impact:** The build stops and nothing is written, so the previous `dist/` is left intact. `avenx check` does not link the bundle, so this is reported by `avenx build`.

**Resolution:**

1. For environment variables, replace `import.meta.env.AVX_PUBLIC_API_URL` with `process.env.AVX_PUBLIC_API_URL`. The build inlines `process.env.AVX_PUBLIC_*` in the entry, components, pages, bridges and guards, and warns with `AVX_W60` when one is unset. It does not inline it in other imported modules, such as a helper under `src/utils/`, where the reference reaches the browser and throws a `ReferenceError`. Read the variable in one of the inlined files and pass the value to the helper.
2. For `import.meta.url`, use `document.baseURI` for the page's own address.
3. If the message names a package, the use is inside that dependency rather than your code. Use a browser build of the package, or replace it.

<span id="avx_w06" class="avx-code-anchor"></span>

### AVX_W06 — COMPILER_STATIC_SUBTREE_OPTIMIZATION_FAILED


**Warning Message**
Failed to optimize static subtrees: {0}

**Cause:** As part of its build-time optimizations, the Avenx-JS compiler analyzes each component's element tree to identify **static subtrees** — sections of markup that contain no dynamic bindings, interpolations, or directives, and therefore never change after the initial render. Marking these subtrees as static lets the runtime skip re-evaluating and re-diffing them on every update, improving render performance. This warning is emitted when the compiler attempts this analysis but fails, typically because it encounters a malformed tree node or a parser error while walking the template.

This typically happens for a few common reasons:

- Unclosed or mismatched HTML tags within a section the compiler is trying to statically analyze.
- Templates that mix static and dynamic content in ways that produce an inconsistent or invalid node structure (e.g. a directive attribute left incomplete or malformed).
- Deeply nested or unusually structured markup that the tree walker cannot resolve cleanly during the optimization pass.
- Custom or non-standard elements/attributes that the compiler's static analyzer doesn't recognize and cannot safely classify as static or dynamic.

**Impact:** This is a build-time optimization warning, not a runtime error — it does not stop compilation or break your app's functionality. However, when a subtree fails static optimization, the runtime is forced to treat it as dynamic and re-evaluate it on every update, which can measurably impact rendering performance in larger or frequently-updating components.

**Resolution:** To resolve this warning:

1. Verify that all HTML tags in the affected template are properly closed and correctly nested.
2. Check that directive attributes (`data-ax-*`) and interpolations (`{{ }}`) are complete and well-formed — an incomplete directive can confuse the tree walker.
3. Simplify unusually deep or complex nesting where possible, particularly in sections you intend to be purely static.
4. If you're using custom elements, ensure they follow standard HTML structure so the compiler can correctly classify their contents.

**Incorrect**

```html
<div class="card">
  <p>Static header text</p>
  <span>Unclosed span
  <p>More static text</p>
</div>
```

The unclosed `<span>` produces a malformed node structure, so the compiler cannot reliably determine which parts of this subtree are static.

**Correct**

```html
<div class="card">
  <p>Static header text</p>
  <span>Properly closed span</span>
  <p>More static text</p>
</div>
```

With well-formed markup, the compiler can confidently identify this entire subtree as static (since it contains no bindings or directives) and optimize it accordingly.

**Subtree Evaluation Requirements**

For a subtree to qualify as static and be successfully optimized, it must:

- Contain no interpolations (`{{ }}`), directive bindings (`data-ax-*`), or event handlers.
- Be well-formed HTML with properly closed and nested tags.
- Not contain `<@for>` or other structural directives that produce dynamic output.

Subtrees that meet these requirements are hoisted out of the render function and reused across updates without re-evaluation, improving performance for components with large amounts of unchanging markup.

<span id="avx_w26" class="avx-code-anchor"></span>

### AVX_W26 — COMPONENT_METHOD_RESERVED_KEY_COLLISION

**Warning Message**

```text
Method name "{0}" in component "{1}" collides with a reserved instance method (mount, unmount, update, destroy or scheduleUpdate).
```

**Cause:** This warning is emitted during component compilation or runtime instantiation when a component declares an action or method whose name is a reserved `AvenxComponent` instance method — `mount`, `unmount`, `update`, `destroy` or `scheduleUpdate`. These control mounting, unmounting, DOM patching and update scheduling; an action of the same name shadows one, leading to broken patching or recursion.

**Lifecycle hooks are not reserved.** Declaring `<action name="onMount">` (or `onUnmount`, `onUpdate`, …) is the documented, supported way to define a hook — the framework looks it up and runs it at the right moment. These names do **not** trigger this warning. See [Lifecycle Hooks](/core-concepts/lifecycle-hooks/).

**Reserved instance methods (these warn):**

| Reserved Keys | Description |
| --- | --- |
| `mount`, `unmount`, `update`, `destroy`, `scheduleUpdate` | Framework internal methods controlling component mounting, unmounting, DOM diffing/patching, and update scheduling. |

**Resolution:** Rename the colliding action or method (e.g. `update` → `updateUserProfile`, `destroy` → `handleDelete`). To run code on a lifecycle event, declare an `<action>` with the hook's name — that is expected and does not warn.

**Incorrect**

Defining custom actions with names matching reserved keys:

```html
<state user="Guest" />

<!-- ❌ Collides with internal AvenxComponent.prototype.update -->
<action name="update">
  console.log("Updating user...");
</action>

<!-- ❌ Collides with internal AvenxComponent.prototype.destroy -->
<action name="destroy">
  console.log("Destroying component...");
</action>

<div>
  <p>User: {{ user }}</p>
  <button @click="update()">Update</button>
</div>
```

**Correct**

Renaming custom actions to distinct, non-reserved names:

```html
<state user="Guest" />

<!-- ✅ Renamed to clear, non-colliding action names -->
<action name="updateUser">
  console.log("Updating user...");
</action>

<action name="handleDelete">
  console.log("Deleting item...");
</action>

<div>
  <p>User: {{ user }}</p>
  <button @click="updateUser()">Update</button>
</div>
```

<span id="avx_w28" class="avx-code-anchor"></span>

### AVX_W28 — COMPILER_MULTIPLE_STATE_TAGS

**Warning Message**

```text
Multiple <state> tags found in component source. Only the first <state> declaration is reactive; subsequent tags are ignored.
```

**Cause:** This warning is emitted during compilation when a `.component.js` or `.page.js` file contains more than one `<state />` tag declaration. Avenx-JS component templates support a single top-level state block where initial state properties are defined.

**Compiler Fallback Behavior:**

When multiple `<state />` tags are declared:
1. The compiler evaluates and parses **only the first** `<state />` tag found in the component source file.
2. All subsequent `<state />` tags are skipped and ignored during reactive state proxy creation. Any properties declared in secondary `<state />` tags will not be initialized on the component's reactive `state` object.

**Resolution:** To resolve this warning:

Consolidate all initial state properties into a single `<state />` tag at the top of your component file.

**Incorrect**

Declaring multiple `<state />` tags in a single component file:

```html
<!-- ❌ First <state> declaration (parsed) -->
<state count="0" title="Counter" />

<!-- ❌ Second <state> declaration (ignored; emits AVX_W28) -->
<state isLoading="false" username="Guest" />

<action name="increment">
  state.count++;
</action>

<div>
  <h1>{{ title }}</h1>
  <p>Count: {{ count }}</p>
  <!-- username and isLoading are NOT initialized on state! -->
</div>
```

**Correct**

Consolidating all initial state properties into a single `<state />` tag:

```html
<!-- ✅ All initial state properties consolidated into a single <state /> declaration -->
<state count="0" title="Counter" isLoading="false" username="Guest" />

<action name="increment">
  state.count++;
</action>

<div>
  <h1>{{ title }}</h1>
  <p>Count: {{ count }} (User: {{ username }})</p>
</div>
```

<span id="avx_w31" class="avx-code-anchor"></span>

### AVX_W31 — COMPILER_PREPROCESSOR_FAILED

**Warning Message**

```text
Error compiling {0}: {1}
```

**Cause:** This warning is emitted during component compilation when the configured CSS preprocessor (e.g. Sass, SCSS, Less, PostCSS) encounters a syntax error or execution failure while processing stylesheet content in `.component.css` or `.page.css` files.

When `StyleProcessor` catches a compilation error from the underlying preprocessor engine, it emits **AVX_W31** containing the preprocessor type (e.g. `scss`) and the detailed parser error message (e.g. `Undefined variable: "$theme-bg"` or `expected "}"`). The compiler then gracefully falls back to passing raw CSS content through the build pipeline.

**Common Causes:**

1. **Preprocessor Syntax Errors:** Referencing undefined SCSS/Sass variables (`$primary`), calling un-imported mixins (`@include flex-center`), unclosed block braces (`{`), or invalid nesting syntax.
2. **Indented Sass Format Violations:** Mixing tabs and spaces or improper indentation levels when `style.preprocessor` is set to `"sass"`.
3. **Missing Imports or Files:** Attempting to `@import` or `@use` an external SCSS/Less stylesheet file that does not exist or has an incorrect file path.
4. **PostCSS Plugin Pipeline Failures:** Malformed PostCSS directives or failing PostCSS plugin transformations.
5. **Custom Preprocessor Hook Failures:** A custom preprocessor function throws an unhandled exception or returns `undefined`/`null` instead of a compiled string.

**Resolution Steps:**

1. **Inspect Preprocessor Output:** Review the detailed error message in `[AVX_W31]` to locate the failing file path, line number, and character position reported by the preprocessor.
2. **Fix Syntax Errors:** Correct typos in variable names, add missing `@import`/`@use` statements, or ensure all braces `{}` and quotes `""` are properly balanced.
3. **Verify Preprocessor Package:** Ensure the required preprocessor npm package (`sass`, `less`, `postcss`) is installed in `devDependencies` and matches the `style.preprocessor` option configured in `avenx.config.json`.

**Incorrect**

Invalid SCSS syntax (referencing an undefined variable `$theme-color` and missing a closing brace):

```css
<@css>
  card {
    /* ❌ Undefined SCSS variable and missing closing brace; emits AVX_W31 */
    background: $theme-color;
    padding: 1.5rem;
</@css>
```

Invalid Sass indented format (mixing invalid indentation):

```css
<@css>
  button
    color: red
  /* ❌ Indentation syntax mismatch in Sass mode */
    background-color: blue
</@css>
```

**Correct**

Valid SCSS stylesheet with defined variables and properly balanced braces:

```css
<@css>
  $theme-color: #646cff;

  card {
    /* ✅ Properly defined variable and balanced closing brace */
    background: $theme-color;
    padding: 1.5rem;
  }
</@css>
```

The block is named `card`, not `.card`: an Avenx style block is a name an
element attaches with `@css card`, not a CSS selector. A block named `.card`
cannot be attached at all and is reported as `AVX_W55`.

<span id="avx_w07" class="avx-code-anchor"></span>

### AVX_W07 — PAGE_ALREADY_REGISTERED

**Warning Message**

```text
Page "{0}" is already registered and will be overwritten.
```

**Cause:** This warning is emitted when a page is registered more than once using the same registration name. During application initialization, Avenx-JS stores registered pages in its page registry. If another page is later registered with an existing name, the previous entry is overwritten and this warning is emitted.

This typically happens for a few common reasons:

- The same page is registered multiple times.
- Two different page components use the same registration name.
- Duplicate imports or repeated initialization logic register the same page more than once.
- Copying and modifying route configuration without updating the registration name.

**Resolution:** To resolve this warning:

1. Ensure each page is registered only once during application startup.
2. Use unique registration names for every page.
3. Check for duplicate imports or repeated initialization code.
4. Keep page registration centralized to avoid accidental overwrites.

**Incorrect**

```javascript
import HomePage from "./pages/home.page.js";
import DashboardPage from "./pages/dashboard.page.js";

const app = new AvenxApp({ target: "#app" });

app.registerPage("Home", HomePage);
app.registerPage("Home", DashboardPage);
```

Both registrations use the name `"Home"`, so the second registration overwrites the first and Avenx-JS emits **AVX_W07**.

**Correct**

```javascript
import HomePage from "./pages/home.page.js";
import DashboardPage from "./pages/dashboard.page.js";

const app = new AvenxApp({ target: "#app" });

app.registerPage("Home", HomePage);
app.registerPage("Dashboard", DashboardPage);
```

Using unique registration names ensures each page can be resolved correctly by the router.

**Defensive Example**

```javascript
const app = new AvenxApp({ target: "#app" });

app.registerPage("Home", HomePage);
app.registerPage("Profile", ProfilePage);
app.registerPage("Settings", SettingsPage);
```

Register all pages once during application initialization and assign each page a unique registration name to avoid accidental collisions.

<span id="avx_w08" class="avx-code-anchor"></span>

### AVX_W08 — ROUTE_PATH_MISSING_LEADING_SLASH

**Warning Message**

```text
Route path "{0}" lacks a leading slash. This may prevent hash paths from resolving properly.
```

**Cause:** This warning is emitted during router initialization when a route is configured with a path that does not begin with a leading `/`. Avenx-JS expects all route paths to use an absolute, slash-prefixed format so they can be matched correctly during hash-based navigation. If a path is defined without the leading slash, the router may fail to resolve the route as expected.

This typically happens for a few common reasons:

- The leading `/` was accidentally omitted when defining a route.
- A route path was copied or renamed without preserving the correct format.
- Route configurations were generated dynamically without normalizing the path.

**Resolution:** To resolve this warning:

1. Ensure every route path begins with a leading `/`.
2. Review route definitions for typos or inconsistent path formatting.
3. Normalize dynamically generated paths before registering them with the router.
4. Keep route definitions consistent throughout the application.

**Incorrect**

```javascript
const routes = [
  {
    path: "dashboard",
    component: DashboardPage,
  },
];
```

Since the route path does not begin with `/`, Avenx-JS emits **AVX_W08** and the route may not match incoming hash navigation correctly.

**Correct**

```javascript
const routes = [
  {
    path: "/dashboard",
    component: DashboardPage,
  },
];
```

Using a leading slash ensures the router can correctly match and resolve the route.

**Defensive Example**

```javascript
const normalizePath = (path) =>
  path.startsWith("/") ? path : `/${path}`;

const routes = [
  {
    path: normalizePath("dashboard"),
    component: DashboardPage,
  },
];
```

Normalizing route paths before registration helps prevent configuration mistakes and ensures all routes follow the expected format.

<span id="avx_w09" class="avx-code-anchor"></span>

### AVX_W09 — ROUTE_PARAM_DECODE_FAILED

**Warning Message**

```text
Failed to decode route parameter "{0}": {1}
```

**Cause:** This warning is emitted at runtime when the router matches a URL hash containing dynamic path parameters or query arguments, but `decodeURIComponent` fails to decode one of the percent-encoded values due to a malformed or invalid percent sequence (such as `#/profile/%invalid` or `#/search?query=%E0%A4%A`).

**Fallback Behavior:** When URI decoding fails, Avenx-JS catches the `URIError`, logs warning **AVX_W09**, and falls back to passing the raw, undecoded parameter string directly to the component props / route `params` object. This prevents routing navigation from crashing with an unhandled exception.

This typically happens for a few common reasons:

- A link or user input contains an unescaped `%` character followed by invalid hexadecimal digits.
- A URL parameter string was manually constructed without using `encodeURIComponent()`.
- An external redirect or truncated URL link passed malformed percent-encoded sequences into the hash path.

**Resolution:** To resolve this warning:

1. Ensure all dynamically generated URL path parameters and query strings are encoded using `encodeURIComponent()` before appending them to navigation hashes.
2. Validate user-entered search queries or input before interpolating them into URL hashes.
3. Handle potential raw undecoded string fallbacks defensively inside route components if malformed external links are expected.

**Incorrect**

```javascript
// Manually concatenating parameter strings without encoding
const category = "books & magazines % special";
// Creates malformed hash with unescaped '%' -> '#/category/books%20&%20magazines%20%20special'
window.location.hash = `#/category/${category}`;
```

The malformed percent sequence triggers a `URIError` inside `decodeURIComponent`, causing Avenx-JS to emit **AVX_W09** and pass the raw undecoded string into `params.category`.

**Correct**

```javascript
// Correctly encoding dynamic route parameters
const category = "books & magazines % special";
const safeCategory = encodeURIComponent(category);
// Produces valid percent-encoded hash: '#/category/books%20%26%20magazines%20%25%20special'
window.location.hash = `#/category/${safeCategory}`;
```

<span id="avx_w10" class="avx-code-anchor"></span>

### AVX_W10 — ROUTE_NOT_FOUND


**Warning Message**

```text
No route defined for hash: {0}
```

**Cause:** This warning is emitted when the router detects a hash-based navigation request that does not match any registered route in the application's routing table. Since no matching page can be resolved, Avenx-JS cannot complete the navigation and emits this warning.

This typically happens for a few common reasons:

- Navigating to a URL hash that has no corresponding route.
- A typo in the route path or hash.
- The route was removed or renamed but existing links still reference it.
- A fallback or wildcard route has not been configured.

**Resolution:** To resolve this warning:

1. Verify that the requested hash matches a registered route.
2. Update any broken links or navigation code that references outdated route paths.
3. Define a fallback or wildcard route to handle unknown URLs gracefully.
4. Redirect unmatched routes to a dedicated 404 page instead of leaving the application in an undefined state.

**Incorrect**

```javascript
const router = new AvenxRouter();

router.add('/home', HomePage);

// User navigates to:
// #/profile
```

Since `/profile` is not registered, the router emits **AVX_W10** because no matching route exists.

**Correct**

```javascript
const router = new AvenxRouter();

router.add('/home', HomePage);
router.add('/profile', ProfilePage);
```

Registering every navigable route ensures hash navigation can resolve successfully.

**Defensive Example**

```javascript
const router = new AvenxRouter();

router.add('/home', HomePage);
router.add('/profile', ProfilePage);

router.add('*', NotFoundPage);
```

Using a wildcard (fallback) route allows unknown hashes to be redirected to a dedicated 404 page instead of producing an unresolved navigation.

<span id="avx_w11" class="avx-code-anchor"></span>

### AVX_W11 — ROUTE_TITLE_EVALUATION_FAILED

**Warning Message**

```text
Duplicate route name "{0}". Route names should be unique.
```

**Cause:** This warning is emitted during router setup when multiple route definitions in the router configuration share the exact same `name` property. Route names serve as unique string keys for named route navigation (e.g., `router.push({ name: 'user-profile' })`) and path resolution. When two or more routes use identical names, the router cannot determine which route to resolve and emits **AVX_W11**.

This typically happens for a few common reasons:

- Copying and pasting a route configuration block without updating the `name` property.
- Assigning generic names (such as `'details'` or `'index'`) across multiple nested or feature route modules.
- Registering duplicate routes dynamically during application initialization.

**Resolution:** To resolve this warning:

1. Ensure every route in your router configuration has a unique `name` string identifier.
2. Follow a consistent naming convention (e.g. prefixing route names with feature areas like `'user-profile'` and `'company-profile'`).
3. Audit route definitions to remove duplicate entries or conflicting names.

**Incorrect**

```javascript
const routes = [
  {
    path: '/users/:id',
    name: 'profile', // Duplicate route name!
    component: UserProfilePage,
  },
  {
    path: '/company/profile',
    name: 'profile', // Conflict triggers AVX_W11
    component: CompanyProfilePage,
  },
];
```

**Correct**

```javascript
const routes = [
  {
    path: '/users/:id',
    name: 'user-profile', // Unique route name
    component: UserProfilePage,
  },
  {
    path: '/company/profile',
    name: 'company-profile', // Unique route name
    component: CompanyProfilePage,
  },
];
```

**Route Title Evaluation Warning (`title()` Error)**

If `AVX_W11` is triggered during dynamic page title evaluation when a route's `title()` callback throws an exception:

```javascript
// Ensure title() safely accesses route parameters or fallback titles
export default {
  path: '/users/:id',
  name: 'user-profile',
  title: (route) => route.params?.id ? `User ${route.params.id}` : 'User Profile',
};
```


<span id="avx_w12" class="avx-code-anchor"></span>

### AVX_W12 — PAGE_PROP_EVALUATION_FAILED

**Warning Message**
Failed to evaluate prop expression: {0}. Error: {1}

**Cause:** This warning is emitted during the mounting lifecycle of a routed page when a property mapped to that route — via a route parameter, query mapping, or resolver — fails to resolve or throws an exception during evaluation. Since page props are typically evaluated before the page component fully mounts, an error here can prevent the page from receiving the data it expects.

This typically happens for a few common reasons:

- A resolver function tied to the route throws an exception (e.g. it depends on data that hasn't loaded, or accesses a property on `null`/`undefined`).
- A prop expression references a route parameter or query value that doesn't exist for the current navigation.
- An asynchronous resolver rejects instead of resolving, and the rejection isn't handled.
- A typo or syntax error in the prop mapping expression itself.

**Resolution:** To resolve this warning:

1. Ensure resolver functions handle missing or `undefined` route parameters gracefully, with a sensible fallback value instead of throwing.
2. Wrap resolver logic in a `try...catch` (or handle promise rejections) so failures produce a controlled fallback rather than an unhandled error.
3. Double-check that prop expressions reference route parameters and query keys that actually exist for every route the page can be reached from.
4. If a prop depends on asynchronous data (e.g. an API call), provide a default/loading value so the page can mount safely while data resolves.

**Incorrect**

```javascript
const pageProps = {
  userId: (route) => route.params.user.id
};
```

```html
<!-- Route: /profile (no "user" param defined) -->
```

Since `route.params.user` is `undefined` for this route, accessing `.id` throws, and the prop expression fails to evaluate.

**Correct**

```javascript
const pageProps = {
  userId: (route) => route.params.userId || null
};
```

```html
<!-- Route: /profile/:userId -->
```

**Defensive Example**

```javascript
const pageProps = {
  userId: (route) => {
    try {
      return route.params.userId ?? null;
    } catch (err) {
      console.warn('Failed to resolve userId prop:', err);
      return null;
    }
  }
};
```

Wrapping the resolver and falling back to a safe default ensures the page can still mount even if the expected route data is missing, rather than failing the prop evaluation entirely.

<span id="avx_w13" class="avx-code-anchor"></span>

### AVX_W13 — PAGE_COMPONENT_NOT_REGISTERED

**Warning Message**

```
Component "{0}" not found in registry.
```

**Cause:** This warning is emitted when the router attempts to mount a page whose registered component cannot be found in the application's page registry. Before a page can be mounted, it must first be imported and registered with the `AvenxApp` instance. If the router resolves a page name that has never been registered, Avenx-JS cannot create the page and emits this warning.

This typically happens for a few common reasons:

- The page component was never imported.
- The page was imported but not registered using `app.registerPage()`.
- The registration name does not match the name used when mounting or routing.
- The page registration occurs after routing has already started.

**Resolution:** To resolve this warning:

1. Ensure the page component is imported into your application's entry file.
2. Register the page with `app.registerPage()` before any routing or page mounting occurs.
3. Verify that the registration name exactly matches the name referenced by your routes or `app.mountPage()`.
4. Keep all page registrations together during application initialization so the router has access to every page before navigation begins.

**Incorrect**

```javascript
import { AvenxApp } from 'avenx-core/runtime';
import Home from './pages/home.page.js';

const app = new AvenxApp({ target: '#app' });

app.mountPage('Home');
```

Since the page was never registered, Avenx-JS cannot locate the component in the page registry.

**Correct**

```javascript
import { AvenxApp } from 'avenx-core/runtime';
import Home from './pages/home.page.js';

const app = new AvenxApp({ target: '#app' });

app.registerPage('Home', Home);
app.mountPage('Home');
```

Registering the page before mounting ensures the router can resolve the requested component successfully.

**Defensive Example**

```javascript
import { AvenxApp } from 'avenx-core/runtime';

import Home from './pages/home.page.js';
import Profile from './pages/profile.page.js';

const app = new AvenxApp({ target: '#app' });

app.registerPage('Home', Home);
app.registerPage('Profile', Profile);

app.mountPage('Home');
```

Registering all pages during application startup helps ensure every routed page is available before navigation begins.

<span id="avx_w14" class="avx-code-anchor"></span>

### AVX_W14 — COMPONENT_RESTORE_SLOT_CONTENT_FAILED

**Warning Message**

`Failed to restore default slot content. Error: {0}`

**Cause**

This warning occurs when Avenx-JS cannot restore the original default content of a component slot after dynamically transcluded content has been removed.

A component **slot** is a placeholder in a component's template where content supplied by the parent can be rendered. When no transcluded content is provided, the component can use its own default slot content. Avenx-JS keeps track of this default content so it can restore it when dynamically inserted content is unmounted.

The restore operation can fail when the DOM inside the slot has been changed outside the control of Avenx-JS. For example, manually adding, removing, replacing, or moving DOM elements inside a managed slot can leave the DOM structure different from what the renderer expects.

**Impact**

When this restore operation fails, the slot may be left empty or in an inconsistent state instead of falling back to the component's intended default content. This can result in missing or incorrectly rendered UI.

**Resolution**

To resolve this warning:

1. Avoid directly modifying DOM elements inside Avenx-JS-managed slot regions.
2. Use Avenx-JS component and rendering APIs to update slot content.
3. Check custom DOM manipulation code, third-party libraries, or browser extensions that may modify elements inside the slot.
4. Avoid rapidly mounting and unmounting the same component or changing its slot content repeatedly within the same render cycle.
5. If the warning persists without external DOM manipulation, check for other components or event handlers that may be modifying the same DOM nodes.

**Incorrect**

```javascript
// Directly modifying DOM inside an Avenx-JS-managed slot
const slotContainer = document.querySelector('.my-component .slot-content');
slotContainer.innerHTML = '<p>Injected externally</p>';
```

Direct DOM manipulation can make the renderer's internal reference to the default slot content inconsistent with the live DOM, preventing Avenx-JS from restoring it correctly.

**Correct**

```html
<MyComponent>
  <p>Custom transcluded content</p>
</MyComponent>
```

Pass content through the component's slot mechanism so Avenx-JS can manage the content and restore the default slot content correctly when needed.

**Defensive Example**

```html
<MyComponent></MyComponent>
<div id="third-party-widget-container"></div>
```

Keep DOM managed by third-party libraries in a separate container outside the Avenx-JS-managed slot region. This prevents external DOM changes from interfering with slot restoration.


<span id="avx_w15" class="avx-code-anchor"></span>

### AVX_W15 — COMPONENT_INJECT_KEY_NOT_FOUND

**Warning Message**

```text
[AVX_W15] Injected key "{0}" not found in any ancestor component.
```

**Cause:** This warning is emitted at runtime when a child component attempts to access an injected property defined via its `inject` option (or `inject: ['key']` / `inject: { localName: 'provideKey' }`), but no ancestor component in the DOM component hierarchy exposes a matching key via the `provide` option.

When an injected property is accessed, Avenx-JS performs a bottom-up traversal of the DOM component tree searching for a parent component that provides that key. If the traversal reaches the root component without finding a matching provider, Avenx-JS logs warning **`AVX_W15` (`COMPONENT_INJECT_KEY_NOT_FOUND`)** and evaluates the injected property to `undefined`.

The [Provide / Inject](/core-concepts/provide-inject) API allows parent components to act as dependency providers for their entire subtree without prop-drilling values through intermediate components.

This typically happens for a few common reasons:

- Forgetting to declare `provide` in a root page or parent component.
- Typos in the key name between `provide` and `inject` (e.g. `provide: { appTheme: 'dark' }` but `inject: ['theme']`).
- Attempting to inject a key from a sibling or child component instead of an ancestor in the parent chain.
- Instantiating a component standalone during isolated unit testing without mounting it inside a provider container or sandbox.

**Resolution:** To resolve this warning:

1. Ensure an ancestor component in the component hierarchy declares the requested key using `provide` (as an object or factory function `provide() { return { ... }; }`).
2. Double-check key spelling to ensure exact string matching between `provide` and `inject`.
3. Verify the component hierarchy — `provide` keys are only searchable up the direct parent component hierarchy (sibling components cannot inject from each other).
4. Provide a defensive default fallback value in the injecting component when keys are optional.

**Incorrect**

```javascript
// ChildComponent.component.js
// ❌ Warning AVX_W15: No ancestor component in the tree calls provide for 'theme'
export default {
  inject: ['theme'],
  template: `<p>Theme: {{ theme }}</p>`,
};
```

*Since no parent component provides the `'theme'` key, accessing `theme` triggers **AVX_W15** and resolves to `undefined`.*

**Correct**

```javascript
// AppLayout.component.js (Parent / Ancestor Component)
export default {
  provide: {
    theme: 'dark',
  },
  template: `<main><ChildComponent /></main>`,
};
```

```javascript
// ChildComponent.component.js (Descendant Component)
export default {
  inject: ['theme'],
  template: `<p>Theme: {{ theme }}</p>`,
};
```

*The parent component declares `theme: 'dark'` in its `provide` block, allowing all child components in its subtree to inject `theme` without warnings.*

**Defensive Example with Fallback Default**

When an injected key is optional or may be rendered outside of a provider boundary (such as in isolated component tests), specify a safe fallback default value:

```javascript
// ChildComponent.component.js
export default {
  inject: { currentTheme: 'theme' },
  computed: {
    safeTheme() {
      // Fall back to 'light' if no ancestor provides 'theme' (returns undefined and logs AVX_W15)
      return this.currentTheme || 'light';
    },
  },
  template: `<div class="card" data-theme="{{ safeTheme }}">Content</div>`,
};
```

Using a computed property or nullish coalescing as a fallback ensures your component behaves gracefully even when no matching provider exists in the ancestor tree.

---

<span id="avx_w16" class="avx-code-anchor"></span>

### AVX_W16 — SECURITY_SANITIZED_TAG

**Warning Message**
Sanitized tag "<{0}>" when stripping content.

**Cause:** This warning is emitted when Avenx-JS's HTML sanitizer detects a forbidden or potentially dangerous tag inside dynamic content being rendered (for example, through `data-ax-html`) and strips it before injecting the content into the DOM. This is a security safeguard against cross-site scripting (XSS) attacks, since dynamic HTML from user input, API responses, or other untrusted sources could otherwise execute arbitrary scripts or embed malicious content.

By default, Avenx-JS forbids the following tags when sanitizing dynamic HTML:

- `<script>`
- `<object>`
- `<embed>`
- `<iframe>`
- `<link>`
- `<style>`
- `<form>`

Any of these tags found in dynamic content are stripped out, and this warning is logged so developers are aware the sanitizer intervened.

**Why these tags are flagged:** Each of these tags can be used to execute or load unauthorized code or content:

- `<script>` can run arbitrary JavaScript.
- `<object>`, `<embed>`, and `<iframe>` can load external content or plugins outside the app's control.
- `<link>` and `<style>` can be used for CSS-based attacks or to exfiltrate data via crafted stylesheets.
- `<form>` can be used to construct unauthorized submissions, including phishing-style attacks.

**Resolution:** This warning does not indicate a bug to "fix" in the traditional sense — it means the sanitizer is working as intended. However, if you're seeing it unexpectedly:

1. Confirm the dynamic content actually needs to include the flagged tag. In most cases it doesn't, and the warning can be safely ignored.
2. If you legitimately need to render rich content (e.g. embedding a video), use a dedicated, purpose-built component instead of raw HTML injection — this keeps the source of the embed under your control rather than passing through arbitrary untrusted markup.
3. Never bypass or disable the sanitizer to "fix" this warning. If you find yourself needing to allow a forbidden tag, treat that as a sign the approach needs to change, not the sanitizer.

**Example**

```javascript
const state = {
  userBio: '<p>Hello!</p><script>alert("xss")</script>',
};
```

```html
<div data-ax-html="state.userBio"></div>
```

When rendered, the sanitizer strips the `<script>` tag and logs:
```text
[Avenx Validation Warning] Sanitized tag "<script>" when stripping content.
```

The safe portion of the markup (`<p>Hello!</p>`) still renders normally.

**Safe Alternative**

```javascript
const computed = {
  safeBio() {
    return sanitizeUserContent(state.userBio); // pre-sanitized on the server, or use a trusted markdown renderer
  },
};
```

```html
<div data-ax-html="computed.safeBio"></div>
```

Sanitizing or escaping dynamic content at the source — before it ever reaches `data-ax-html` — avoids relying on the framework's sanitizer as a last line of defense.

<span id="avx_w17" class="avx-code-anchor"></span>

### AVX_W17 — SECURITY_SANITIZED_ATTRIBUTE

```text
[Avenx Validation Warning] Sanitized attribute "{0}" when stripping content.
```

**Cause:** This warning is emitted when Avenx's HTML sanitizer detects an unsafe HTML attribute or URI while processing templates or raw values. To protect applications from Cross-Site Scripting (XSS) attacks, the sanitizer removes dangerous inline event handler attributes (such as `onclick`, `onload`, and `onerror`) and unsafe URI protocols (such as `javascript:`) before rendering.

**Impact:** Unsafe attributes and protocol URIs can allow arbitrary JavaScript execution in the browser, creating Cross-Site Scripting (XSS) vulnerabilities. Sanitizing these values helps prevent malicious code from being executed.

**Resolution:** To resolve this warning:

1. Remove inline event handler attributes such as `onclick`, `onload`, and `onerror`.
2. Avoid using `javascript:` or other unsafe URI protocols in attributes such as `href` or `src`.
3. Attach event handlers using the framework's supported event binding mechanism or standard JavaScript event listeners.
4. Sanitize any user-provided HTML before rendering it.

**Incorrect**

```html
<img src="image.png" onerror="alert('XSS')" />

<a href="javascript:alert('Hello')">Click me</a>
```

**Correct**

```js
button.addEventListener('click', handleClick);
```

```html
<a href="/dashboard">Dashboard</a>
```

> **Note:** This warning indicates that Avenx removed one or more unsafe attributes during sanitization. Although the application can continue running, the affected attribute will not be rendered. Review the source HTML and replace unsafe attributes with secure alternatives.

<span id="avx_w18" class="avx-code-anchor"></span>

### AVX_W18 — RENDER_LIST_EVALUATION_FAILED

**Warning Message**

```
Failed to evaluate list expression: {0}. Error: {1}
```

**Cause:** This warning is emitted at runtime when Avenx-JS attempts to evaluate a dynamic list expression used in `<@for>` (or its lowered `<template data-ax-for>` form), but the expression throws an exception or does not resolve to a valid iterable. This commonly occurs when the referenced variable is `undefined`, `null`, not an array or iterable, or when the expression itself contains an error.

**Resolution:** To resolve this warning:

1. Ensure the list variable is declared before it is used in the template.
2. Verify that the evaluated value is an array or another iterable object.
3. Check for typographical errors in variable or property names.
4. Initialize dynamic lists with an empty array when data may not yet be available.
5. If the list depends on asynchronous data, ensure the data has loaded before rendering.

**Incorrect**

```javascript
const state = {};
```

```html
<@for user in state.users>
  {{ user.name }}
</@for>
```

Since `state.users` is `undefined`, the renderer cannot evaluate the list expression.

**Correct**

```javascript
const state = {
  users: [],
};
```

```html
<@for user in state.users>
  {{ user.name }}
</@for>
```

**Internal lowered form (`<template data-ax-for>`)**

> **Note:** `<template data-ax-for="..." data-ax-as="...">` is an internal compiler lowering target, not a supported public authoring syntax. Write `<@for user in state.users>` in component templates.

```html
<template data-ax-for="state.users" data-ax-as="user">
  <p>{{ user.name }}</p>
</template>
```

**Defensive Example**

```javascript
const users = Array.isArray(state.users) ? state.users : [];

```

<span id="avx_w19" class="avx-code-anchor"></span>

### AVX_W19 — RENDER_KEY_EVALUATION_FAILED

**Warning Message**

```text
Failed to evaluate list key expression: {0}. Error: {1}
```

**Cause:** This warning is emitted at runtime when Avenx-JS attempts to evaluate the expression provided to `data-ax-key`, but the expression throws an exception. This commonly happens when the expression references an undefined property, calls a method that throws, or contains an invalid expression.

**Impact:** The list continues to render, but Avenx-JS falls back to using the item's index as the key for the affected item. While rendering can continue, using index-based keys may reduce the effectiveness of keyed DOM updates if the list is reordered or modified.

**Resolution:** To resolve this warning:

1. Ensure the expression used in `data-ax-key` references properties that exist for every item.
2. Check for typographical errors in property or method names.
3. Avoid calling methods that can throw exceptions while computing the key.
4. Prefer stable, unique values such as database IDs or UUIDs.

**Incorrect**

```javascript
const state = {
  users: [
    { id: 1, name: 'Alice' },
    { id: 2, name: 'Bob' }
  ]
};
```

```html
<@for user in state.users key="user.profile.id">
  <li>{{ user.name }}</li>
</@for>
```

Since the `profile` property does not exist on every user object, evaluating the key expression throws and this warning is emitted.

**Correct**

```html
<@for user in state.users key="user.id">
  <li>{{ user.name }}</li>
</@for>
```

Each item provides a stable, unique key that can be evaluated successfully.

**Defensive Example**

```html
<@for user in state.users key="user?.id ?? index">
  <li>{{ user.name }}</li>
</@for>
```

Using a fallback expression ensures every item can produce a valid key, even when some objects are missing the preferred identifier.

**Note:** When a key expression cannot be evaluated, Avenx-JS logs this warning and falls back to using the item's index as the key so rendering can continue.

<span id="avx_w20" class="avx-code-anchor"></span>

### AVX_W20 — RENDER_LIST_DUPLICATE_KEY

**Warning Message**

```text
[AVX_W20] Duplicate key "{0}" detected in list expression "{1}". Appending index suffix to prevent node reuse conflict.
```

**Cause:** This warning is emitted at runtime by the `ListManager` reconciliation engine when two or more items rendered within a `<@for>` loop block evaluate to identical key values. Avenx-JS relies on unique keys to track, reorder, patch, and reuse DOM elements efficiently across reactive state updates. When key collisions occur, the reconciler cannot unambiguously match existing DOM nodes to updated list items.

**Impact:** Duplicate keys degrade rendering performance and can introduce UI bugs:

- **Performance Overhead:** To prevent execution crashes, Avenx-JS applies a fallback index-suffixing algorithm (`key_0`, `key_1`). This bypasses optimal DOM element recycling, causing unnecessary DOM element creation and destruction cycles on list updates.
- **State Mismatches & Visual Glitches:** Re-using DOM elements with duplicate keys can lead to component state leakage, loss of form input focus, CSS animation glitches, or stale content remaining in rendered list items.

**Resolution:** To resolve this warning:

1. Use a property that is guaranteed to be unique across all list items (such as a database `id`, UUID, or unique slug).
2. Avoid using non-unique attributes like `item.category`, `item.type`, or static strings as key expressions.
3. If list items lack a native unique identifier, construct a composite key (e.g. `item.category + '-' + index`) or combine item properties with the loop index.
4. Ensure source data in `state` does not contain duplicate entries with identical IDs.

**Incorrect**

```html
<state items="[
  { id: 1, category: 'books', title: 'JavaScript Guide' },
  { id: 2, category: 'books', title: 'CSS Mastery' }
]" />

<!-- ❌ Non-unique key: Multiple items share the category 'books' -->
<@for item in state.items key="item.category">
  <div>{{ item.title }}</div>
</@for>
```

*Because multiple items evaluate to `category: 'books'`, `ListManager` detects duplicate keys and emits **AVX_W20**.*

**Correct**

```html
<state items="[
  { id: 1, category: 'books', title: 'JavaScript Guide' },
  { id: 2, category: 'books', title: 'CSS Mastery' }
]" />

<!-- ✅ Unique key: Every item has a distinct id -->
<@for item in state.items key="item.id">
  <div>{{ item.title }}</div>
</@for>
```

**Defensive Example**

When list items lack unique ID properties, construct a composite key or combine properties with the loop index:

```html
<!-- ✅ Composite key using item property and index -->
<@for item in state.items key="item.category + '-' + index">
  <div>{{ item.title }}</div>
</@for>
```

> **Note:** Although Avenx-JS gracefully recovers from duplicate keys by appending index suffixes (e.g. `key_0`, `key_1`), resolving this warning ensures optimal DOM reconciliation performance and prevents UI bugs.

<span id="avx_w21" class="avx-code-anchor"></span>

### AVX_W21 — DIRECTIVE_HTML_EVALUATION_FAILED

**Warning Message**

```text
Failed to evaluate data-ax-html: {0} in component <{2}>{3}. Error: {1}
```

**Cause:** This warning is emitted at runtime when Avenx-JS attempts to evaluate the expression bound to a `data-ax-html="..."` directive, but the expression throws an exception during evaluation. Since `data-ax-html` injects raw HTML directly into the element's `innerHTML`, any error in the underlying expression — such as referencing an uninitialized variable, calling an undefined method, or a malformed expression — prevents the directive from resolving to a valid HTML string.

This typically happens for a few common reasons:

- The bound expression references a state variable or property that is `undefined` or `null` at the time of evaluation.
- A method called within the expression throws internally (e.g. a formatting or sanitization helper failing on unexpected input).
- Asynchronous data the expression depends on has not finished loading.
- A typo or syntax error exists in the expression itself.

> [!WARNING]
> **Security Guidelines for Raw HTML Bindings (`data-ax-html`):**
> `data-ax-html` renders unescaped raw HTML using `innerHTML`. Inserting untrusted user input directly via `data-ax-html` creates severe Cross-Site Scripting (XSS) vulnerabilities.
> 1. **Use Interpolation by Default**: Use standard template interpolations (`{{ content }}`) whenever possible. Avenx-JS automatically escapes HTML in interpolations to protect against XSS.
> 2. **Sanitize Untrusted HTML**: If you must render dynamic HTML from an API or user input, sanitize the content using a trusted HTML sanitizer (such as DOMPurify) before binding it to `data-ax-html`.
> 3. **Avoid Dynamic Code Execution**: Never construct executable scripts or event handlers within HTML strings bound to `data-ax-html`.

**Resolution:** To resolve this warning:

1. Ensure all state variables referenced in `data-ax-html` are declared in `<state />`.
2. Guard against `undefined`/`null` values with defensive checks or fallback strings.
3. Handle asynchronous data by providing safe initial default values (e.g. `description=""`).
4. Encapsulate complex HTML generation logic within `<computed />` properties to keep template expressions clean and testable.

**Incorrect**

```html
<!-- State initialized without 'description' property -->
<state />

<div data-ax-html="description.toUpperCase()"></div>
```

Since `description` is `undefined`, calling `.toUpperCase()` throws a `TypeError`, triggering **AVX_W21**.

**Correct**

```html
<state description="" />

<div data-ax-html="description"></div>
```

**Defensive Example with Computed Property**

```html
<state rawContent="null" />

<computed name="safeContent" value="typeof rawContent === 'string' ? rawContent : ''" />

<div data-ax-html="safeContent"></div>
```

Deriving the HTML content through a guarded `<computed>` property ensures `data-ax-html` always receives a valid string and prevents evaluation failures.


<span id="avx_w22" class="avx-code-anchor"></span>

### AVX_W22 — DIRECTIVE_SHOW_EVALUATION_FAILED

**Warning Message**

```text
Failed to evaluate data-ax-show: {0} in component <{2}>{3}. Error: {1}
```

**Cause:** This warning is emitted at runtime when Avenx-JS attempts to evaluate the condition expression bound to a `data-ax-show="..."` directive, but the evaluation throws a runtime exception. Since `data-ax-show` dynamically toggles an element's visibility based on the truthiness of the evaluated expression, an evaluation error — such as accessing properties on an uninitialized or `undefined` state property — prevents the renderer from determining whether the element should be shown or hidden.

This typically happens for a few common reasons:

- The bound expression accesses a property on an `undefined` or `null` state object (e.g. `state.user.isActive` when `state.user` is uninitialized or pending an async fetch).
- An uninitialised state variable is referenced directly before component state setup completes.
- A method referenced in the expression is missing from `actions` or `computed`.
- A syntax error or typo exists within the directive expression string.

**Resolution:** To resolve this warning:

1. **Initialize State Properties**: Ensure state variables referenced in `data-ax-show` are defined in initial component state (e.g. `user: null` or `user: {}`).
2. **Use Defensive Guarding / Optional Chaining**: Guard property access on potentially undefined state values (e.g. `state.user && state.user.isActive` or `state.user?.isActive`).
3. **Handle Async Data State**: Default state properties to safe initial fallback values (e.g., `false`) so `data-ax-show` evaluates safely while waiting for API responses.
4. **Use Computed Properties for Complex Expressions**: Encapsulate conditional state evaluation in a `computed` property with internal error handling or fallback logic.

**Incorrect**

```html
<!-- State initialised without 'user' property -->
<state />

<div data-ax-show="user.isActive">Welcome back!</div>
```

Since `user` is `undefined`, accessing `.isActive` throws a `TypeError`, triggering **AVX_W22**.

**Correct**

```html
<state user="null" />

<div data-ax-show="user && user.isActive">Welcome back!</div>
```

**Defensive Example**

```html
<state user="null" />

<computed name="isUserActive" value="Boolean(user && user.isActive)" />

<div data-ax-show="isUserActive">Welcome back!</div>
```

Deriving the condition through a guarded `<computed>` property ensures `data-ax-show` always receives a safe boolean and prevents evaluation failures.


<span id="avx_w23" class="avx-code-anchor"></span>

### AVX_W23 — DIRECTIVE_CLASS_EVALUATION_FAILED

**Warning Message**

```text
Failed to evaluate data-ax-class: {0} in component <{2}>{3}. Error: {1}
```

**Cause:** This warning is emitted at runtime when Avenx-JS attempts to evaluate the expression bound to a `data-ax-class="..."` directive, but the expression throws an exception. Since `data-ax-class` adds and removes classes based on the evaluated value, any error during evaluation prevents the renderer from applying the intended dynamic classes for that update.

This typically happens for a few common reasons:

- The bound expression accesses a nested property on a value that is `null` or `undefined` (e.g. `user.role` before `user` has loaded).
- A class map references an action or computed value that has not been declared.
- Asynchronous data used to choose classes has not resolved yet.
- A typo or syntax error prevents the expression from evaluating.

**Resolution:** To resolve this warning:

1. Initialize any state used by `data-ax-class` before the component renders.
2. Guard nested property access with optional chaining or explicit checks.
3. Return either a string of class names or an object whose keys are class names and whose values are booleans.
4. Move complex class decisions into a `<computed>` property so the template stays small and the logic is easier to test.

**Incorrect**

```html
<state />

<button data-ax-class="{ admin: user.role === 'admin' }">
  Save
</button>
```

Since `user` is `undefined`, accessing `.role` throws, and the dynamic class expression fails to evaluate.

**Correct**

```html
<state user="null" />

<button data-ax-class="{ admin: user && user.role === 'admin' }">
  Save
</button>
```

**Defensive Example**

```html
<state user="null" isSaving="false" />

<computed name="buttonClasses" value="{ admin: user?.role === 'admin', loading: isSaving === true }" />

<button data-ax-class="buttonClasses">Save</button>
```


Deriving class maps through guarded `<computed>` properties ensures `data-ax-class` receives a safe value and prevents evaluation failures when optional state is missing.


<span id="avx_w27" class="avx-code-anchor"></span>

### AVX_W27 — ROUTER_GUARD_UNDEFINED_RETURN

**Warning Message**

```text
Navigation guard for route "{0}" returned undefined. Guards should explicitly return true, false, a redirect string, or a control object. Defaulting to allow.
```

**Cause:** This warning is emitted at runtime when a route guard's `canActivate(to, from)` method resolves to `undefined` instead of returning an explicit decision. By design, route guards must explicitly dictate navigation behavior by returning:
- `true`: Allow navigation
- `false`: Abort navigation
- `string`: Redirect to another route (e.g., `'#/login'`)
- `object`: Guard control object (e.g., `{ cancel: true }` or `{ redirect: '#/login' }`)

When a guard returns `undefined`, Avenx-JS logs **AVX_W27** and defaults to allowing the transition. This usually indicates a logic bug such as a missing `return` statement or an unhandled code branch in an `if/else` block within the guard.

This typically happens for a few common reasons:

- Forgetting an explicit `return` statement at the end of `canActivate()`.
- An `if` condition branch performs a check but fails to return `true` on the fallback/else branch.
- An `async` guard resolves an asynchronous operation without explicitly returning a boolean or redirect string.

**Resolution:** To resolve this warning:

1. Ensure every execution path inside `canActivate()` explicitly returns a `boolean`, `string`, or control object.
2. Add a default fallback `return true;` (or `return false;`) at the end of the `canActivate()` method.
3. Review `if/else` conditional logic inside custom route guards to guarantee all branches return an explicit value.

**Incorrect**

```javascript
import { AvenxGuard } from 'avenx-core/runtime';

export default class AuthGuard extends AvenxGuard {
  canActivate(to, from) {
    if (!localStorage.getItem('authToken')) {
      return '#/login';
    }
    // Missing explicit return true on authorized path!
    // Implicitly returns undefined, triggering AVX_W27
  }
}
```

**Correct**

```javascript
import { AvenxGuard } from 'avenx-core/runtime';

export default class AuthGuard extends AvenxGuard {
  canActivate(to, from) {
    if (!localStorage.getItem('authToken')) {
      return '#/login';
    }

    // Explicit return for allowed navigation
    return true;
  }
}
```

**Async Example**

```javascript
import { AvenxGuard } from 'avenx-core/runtime';

export default class AsyncRoleGuard extends AvenxGuard {
  async canActivate(to, from) {
    try {
      const user = await fetchCurrentUser();
      if (!user || user.role !== 'admin') {
        return '#/unauthorized';
      }
      return true;
    } catch {
      return false; // Explicit return on error
    }
  }
}
```

<span id="avx_w24" class="avx-code-anchor"></span>

### AVX_W24 — COMPILER_PREPROCESSOR_MISSING


**Warning Message**

```text
WARNING: Configured preprocessor "{0}" needs the "{1}" package, which is not installed. Run "npm install -D {1}". Falling back to raw CSS.
```

**Cause:** This warning is emitted during compilation when a style preprocessor package (such as `sass`, `less`, or `postcss`) is configured in `avenx.config.json` but is not installed in the project's `node_modules`. Avenx-JS attempts to load the specified preprocessor to compile stylesheets (`.scss`, `.sass`, `.less`, or PostCSS files), but if the required package is missing, the compiler gracefully falls back to processing the raw CSS content without transformation.

This typically happens for a few common reasons:

- The preprocessor package was never installed (e.g. `npm install sass` was not run).
- The package was removed from `node_modules` (e.g. after running `npm prune`).
- A lock file mismatch caused the preprocessor to not be installed during `npm install`.
- The preprocessor is listed in `avenx.config.json` but the project only needs vanilla CSS.

**Resolution:** To resolve this warning:

1. Install the required preprocessor package using your package manager (e.g. `npm install -D sass` for Sass/SCSS, `npm install -D less` for Less, or `npm install -D postcss` for PostCSS).
2. Verify the `preprocessor` value in your `avenx.config.json` matches the installed package.
3. If you do not need a preprocessor, remove the `preprocessor` field from the configuration or set it to `none`.
4. After installing, re-run the build to confirm the warning no longer appears.

**Incorrect**

```json
{
  "style": {
    "preprocessor": "scss"
  }
}
```

If the `sass` package is not installed, Avenx-JS emits **AVX_W24** and falls back to raw CSS while naming both the configured `scss` value and the required `sass` package.

**Correct**

```bash
npm install -D sass
```

Installing the preprocessor package resolves the missing module issue.

**Defensive Example**

If your project does not use a preprocessor, omit the field entirely or set it explicitly:

```json
{
  "compiler": {
    "preprocessor": "none"
  }
}
```

This avoids the warning and ensures stylesheets are processed as vanilla CSS.

<span id="avx_w25" class="avx-code-anchor"></span>

### AVX_W25 — COMPILER_INVALID_CONFIG

**Warning Message**

```text
[AVX_W25] Failed to parse avenx.config.json at "{0}": {1}
```

**Cause:** This warning is emitted during project build or compilation when Avenx-JS attempts to load and parse `avenx.config.json` at the root of your project, but the configuration file contains unknown top-level keys, invalid property types, or malformed options. It is also triggered if the file contains invalid JSON syntax (such as missing quotes or trailing commas). When configuration loading or validation fails, Avenx-JS catches the error, logs warning **AVX_W25**, and gracefully falls back to default compiler settings.

This typically happens for a few common reasons:

- Unknown top-level configuration options or typos in key names (e.g., `"src_directory"` instead of `"srcDir"`).
- Invalid property data types (e.g., specifying a string `"3000"` for `server.port` instead of a number `3000`, or a non-boolean for `server.liveReload`).
- Syntax errors in `avenx.config.json` such as trailing commas, single quotes instead of double quotes, or missing closing braces.
- Unrecognized properties inside nested configuration blocks like `server`, `style`, `debug`, `logging`, or `hooks`.

**Resolution:** To resolve this warning:

1. Validate the syntax of `avenx.config.json` using a JSON validator or IDE formatting tool.
2. Ensure standard double quotes (`"`) are used around all keys and string values.
3. Remove any trailing commas after the last key-value pair in JSON objects or arrays.
4. Verify that every key matches a supported option. The warning names the unknown key and lists the supported options for its level, and the full set is documented in [Configuration](/getting-started/configuration).
5. Ensure all property values match their expected data types (e.g., `server.port` must be a number between `0` and `65535`).

**Incorrect**

```json
{
  "src_directory": "src",
  "server": {
    "port": "3000"
  }
}
```

*In this example, `"src_directory"` is an unknown configuration key (typo for `"srcDir"`), and `"port"` is given as a string instead of a number, triggering **AVX_W25**.*

**Correct**

```json
{
  "srcDir": "src",
  "distDir": "dist",
  "server": {
    "port": 3000,
    "host": "localhost",
    "liveReload": true
  },
  "style": {
    "preprocessor": "none"
  }
}
```

<span id="avx_w29" class="avx-code-anchor"></span>

### AVX_W29 — COMPILER_CIRCULAR_DEPENDENCY


**Warning Message**

```text
WARNING: Circular dependency detected in component imports: {0}
```

**Cause:** This warning is emitted when the compiler detects a circular dependency in the component import graph. A circular dependency occurs when following component imports eventually leads back to a component that has already appeared in the current dependency chain. This can happen through direct imports (Component A imports Component B, and Component B imports Component A) or through longer dependency chains involving multiple components.

**Resolution:** To resolve this warning:

1. Remove unnecessary component imports that create dependency cycles.
2. Extract shared functionality into a separate component, utility, or shared module that both components can depend on instead of importing each other.
3. Restructure component relationships so imports form an acyclic dependency graph.

**Incorrect**

Direct circular dependency:

```javascript
// comp-a.component.js
import CompB from './comp-b.component.js';
```

```javascript
// comp-b.component.js
import CompA from './comp-a.component.js';
```

Indirect circular dependency:

```text
CompX
 ↓
CompY
 ↓
CompZ
 ↓
CompX
```

**Correct**

```text
Parent
 ↓
Child
```

A one-way dependency does not create a circular import and will compile without this warning.

**Defensive Example**

When two components need the same functionality, move the shared logic into a separate module or utility instead of importing the components into each other. This keeps the dependency graph acyclic and avoids compiler warnings.

<span id="avx_w30" class="avx-code-anchor"></span>

### AVX_W30 — COMPILER_DUPLICATE_ID_ATTRIBUTE

**Warning Message**

```text
Duplicate static id attribute "{0}" detected in template of {1}. {2}
```

`{2}` names both places for a repeated id, or explains the loop case.

**Cause:** Two elements in one template declare the same static `id`, or an
element inside a `<@for>` body declares one. HTML requires `id` values to be
unique in a document. A duplicate breaks the references that the accessibility
checks protect: a `<label for>`, `aria-labelledby`, `aria-describedby` or
`aria-controls` that names the id still resolves, so `AVX_W89` stays quiet, but
it reaches only the first element. Every label then focuses the first input,
and a screen reader announces every field with the first field's label.

- **Repeated id.** The warning is reported at the second element and names
  the line of each declaration.
- **Static id in a `<@for>` body.** It appears once in the source and once per
  row in the document, so it is reported even when it is written once. The id
  has to depend on the row. An id in the loop's `<@empty>` branch renders at
  most once and is not reported.

What counts as a static id:

- `id="title"`, and a bound constant string such as `:id="'title'"`.
- Not an interpolated or bound id, such as `id="row-{{ n }}"`,
  `` :id="`input-${field.name}`" `` or `:id="fieldId"`. The compiler cannot
  know their values, and writing the id this way is the fix.

The arms of one `<@if>` / `<@elseif>` / `<@else>` chain never render together,
so the same id in two arms of one chain is not reported. Two separate chains,
or an arm and an element outside the chain, can render together and are
reported.

The check runs per template. Two components that each declare `id="title"`
collide when both are mounted on one page, but they may never appear together,
so ids are not compared across components or with `index.html`.

**Resolution:**

1. Give each element its own `id`.
2. Inside `<@for>`, build the id from the row, for example from the loop key,
   and bind the references that name it the same way.
3. Use `class` or `data-*` attributes when the element does not need an id.

This is a warning. To fail the build on it, set
`"warnings": { "AVX_W30": "error" }` in `avenx.config.json`; `"off"` silences
it.

**Incorrect**

Duplicate IDs:

```html
<div id="user-card"></div>
<section id="user-card"></section>
```

A static id inside a loop. Every label points at the first input:

```html
<@for field in fields key="field.name">
  <label for="input">{{ field.label }}</label>
  <input id="input" />
</@for>
```

**Correct**

Use unique IDs:

```html
<div id="profile-card"></div>
<section id="settings-card"></section>
```

Make the id and its references depend on the row:

```html
<@for field in fields key="field.name">
  <label :for="`input-${field.name}`">{{ field.label }}</label>
  <input :id="`input-${field.name}`" />
</@for>
```

The same id in mutually exclusive arms is fine:

```html
<@if (loading)>
  <p id="status">Loading…</p>
<@else>
  <p id="status">Ready</p>
</@if>
```

Use `class` or `data-*` attributes for repeated elements:

```html
<@for(item in items)>
    <div class="user-card" data-user-id="{{ item.id }}">
        {{ item.name }}
    </div>
</@for>
```

<span id="avx_w42" class="avx-code-anchor"></span>

### AVX_W42 — TRANSACTION_UNBOUNDED

**Warning Message**

```text
{0} is atomic, but its write set could not be resolved completely ({1}):
{2}
```

**Cause:** An action declared [`atomic`](/core-concepts/rewind) reaches state in a way the compiler could not follow — through a computed key (`item[field]`), an identifier that resolves to nothing, a spread — or it writes state inside a `.then()` continuation, which runs after the transaction has already closed and is therefore never journaled.

**Resolution:**

1. For the first group, nothing is broken: the journal watches the reactive proxies rather than this analysis, so the rewind is complete. What is incomplete is the report — AVX_W44 and AVX_W43 cannot be trusted for that action.
2. For a write inside a continuation, the rewind genuinely will not see it. Move optimistic writes ahead of the promise the action returns.
3. Run `avenx why <owner>.<action>` to see which relationships Atlas did resolve.
4. Silence it for one project with `"warnings": { "AVX_W42": "off" }`.

**Incorrect**

```javascript
save: atomic(function (id) {
  return api.load(id).then((row) => {
    this.row = row; // runs after the transaction closed — never journaled
  });
}),
```

**Correct**

```javascript
save: atomic(function (id, row) {
  this.row = row; // inside the transaction
  return api.save(id, row);
}),
```

<span id="avx_w43" class="avx-code-anchor"></span>

### AVX_W43 — TRANSACTION_IRREVERSIBLE

**Warning Message**

```text
{0} is atomic, but {1} effect(s) cannot be rewound:
{2}
```

**Cause:** An action declared `atomic` emits a bridge event, writes to `localStorage` or `sessionStorage`, touches the DOM directly, starts a timer, or fires a request whose result it neither returns nor awaits. A rewind restores state; it cannot un-notify a listener or un-write a key.

**Resolution:**

1. Move the effect after the transaction, where it runs only once the writes have committed.
2. Return the promise whose rejection should trigger the rewind, so it becomes the transaction outcome rather than a loose effect.
3. Accept it — state is still restored, and the listed effects are what a rewind will leave behind.
4. Silence it with `"warnings": { "AVX_W43": "off" }`.

**Incorrect**

```javascript
save: atomic(function (stamp) {
  this.lastSaved = stamp;
  localStorage.setItem('lastSaved', String(stamp)); // survives a rewind
  this.emit('saved', stamp);                        // listeners already ran
}),
```

**Correct**

```javascript
save: atomic(function (stamp) {
  this.lastSaved = stamp;
  return api.save(stamp);
}),
```

with the emit moved to the caller, after the transaction has committed.

<span id="avx_w44" class="avx-code-anchor"></span>

### AVX_W44 — TRANSACTION_OVERLAP

**Warning Message**

```text
{0} and {1} are both atomic and both write {2} ({3}).
```

**Cause:** Two atomic actions write the same state. If both can be in flight at once — the double-clicked like button — the first one's rewind will find a value the second one wrote.

**Resolution:**

1. Often nothing is wrong: the default `safe` conflict policy refuses to discard the newer value and reports [AVX_R29](#avx_r29--transaction_rewind_failed) instead.
2. Guard the second invocation while the first is in flight, e.g. with a busy flag the template disables the control on.
3. Set `onConflict="force"` when the transaction really is the authority on that value.
4. Silence it with `"warnings": { "AVX_W44": "off" }`.

The warning does not fire when either write set is unbounded (AVX_W42), or for a caller and its callee — a nested transaction joins the enclosing frame and cannot conflict with it.

<span id="avx_w46" class="avx-code-anchor"></span>

### AVX_W46 — UNRESOLVED_COMPONENT_REFERENCE

**Warning Message**

```text
Component "<{0}>" referenced in template of {1} does not resolve to a registered component, a built-in tag, or a known HTML/SVG element.
```

**Cause:** A PascalCase tag in a template names something that is not a registered component, not a framework built-in (`<slot>`, `<resource>`, `<@for>`, `<@if>`, `<@suspense>`, `<@errorBoundary>`, `<@deadlock>`, `<@defer>`, …), and not a known HTML/SVG element. The usual reason is a misspelled name (`<UserCrad />` for `<UserCard />`) or a component that was never created or imported. Without this check the mistake escapes the build and surfaces only at runtime as [AVX_R03](#avx_r03--component_not_found), or inside a page as [AVX_W13](#avx_w13--page_component_not_registered) — with no file, no line and no suggestion.

**Resolution:**

1. Fix the spelling. The warning names the file, the line, the offending tag, and the closest registered component when one is within the suggestion threshold.
2. Create the component file (e.g. `UserCard.component.js`) so the name resolves.
3. Use a lowercase HTML element, or a dash-containing custom element (e.g. `my-widget`) — custom elements are never flagged.
4. If the component is registered at runtime through `app.register()`, which the compiler cannot see, silence the code with `"warnings": { "AVX_W46": "off" }` in `avenx.config.json`.

This is a warning rather than an error precisely because a component may be registered at runtime. `avenx check` reports it (including in `--json` output), so a rename that misses one call site no longer passes CI silently.

<span id="avx_w57" class="avx-code-anchor"></span>

### AVX_W57 — NON_REACTIVE_PROPERTY_ASSIGNMENT

**Warning Message**

```text
Direct assignment to "this.{0}" on component <{1}> is non-reactive and will not trigger DOM updates. Declare "{0}" in <state> instead.
```

**Cause:** A property was assigned directly to a component instance (`this.<property> = value`) outside the constructor without being declared in `<state>`. Directly assigned instance properties are plain JavaScript properties: they are not wrapped in Avenx's reactive Proxy, so mutations to them bypass change detection and will not trigger DOM updates.

**Resolution:** Declare the property inside the component's `<state>` tag with an initial value. If the property is intended to be a non-reactive local instance field, initialize it within the constructor (`this.prop = value`).

**Incorrect**

Assigning an undeclared property in an action or method:

```html
<state count="0" />

<action name="increment">
  // ❌ "total" is not declared in <state>; assigning it directly is non-reactive
  this.total = this.count + 1;
</action>

<div>{{ count }}</div>
```

**Correct**

Declaring the property in `<state>` so it is reactive:

```html
<state count="0" total="0" />

<action name="increment">
  // ✅ "total" is declared in <state>; mutating it triggers reactive updates
  this.state.total = this.state.count + 1;
</action>

<div>{{ count }} (Total: {{ total }})</div>
```

<span id="avx_w58" class="avx-code-anchor"></span>

### AVX_W58 — UNRESOLVED_DEF_REFERENCE

**Warning Message**

```text
[AVX_W58] Unresolved @def variable "{0}" in stylesheet "{1}".
```

**Cause:** An `@def` variable reference in a stylesheet could not be resolved and was left as literal text in the emitted CSS. This typically happens when:
- A typo occurred when referencing an `@def` variable name (e.g. `@brnad` instead of `@brand`).
- The `@def` variable was not declared in the component stylesheet or in a global scope (`<@global>`).
- A self-referential or circular `@def` declaration could not be resolved during compilation.

**Resolution:**
1. Check the spelling of the `@def` variable reference in the stylesheet.
2. Ensure the corresponding `@def` variable is declared inside a `<@global>` block or local component stylesheet.
3. Fix any circular or self-referential `@def` variable declarations.
4. If intentional, silence with `"warnings": { "AVX_W58": "off" }` in `avenx.config.json`.

**Incorrect**

```css
/* src/components/button/button.component.css */
@def primary #0af;

.button {
  background: @primry; /* ❌ Typo in variable name; emits AVX_W58 */
}
```

**Correct**

```css
/* src/components/button/button.component.css */
@def primary #0af;

.button {
  background: @primary; /* ✅ Resolved @def variable */
}
```

<span id="avx_w59" class="avx-code-anchor"></span>

### AVX_W59 — DUPLICATE_ROUTE_PATTERN

**Warning Message**

```text
[AVX_W59] Duplicate route pattern "{0}" declared in initRouter(). The later definition targeting page "{1}" shadows "{2}".

Cause: This warning is emitted during compilation/Atlas analysis when app.initRouter() declares the exact same route pattern path (e.g. '/user/:id' or '/dup') more than once in its route configuration object.

Because JavaScript object literals use last-wins semantics for duplicate keys, the later route target overwrites earlier declarations at runtime. When Atlas encounters a duplicate pattern, it adopts the same last-wins resolution order to stay in agreement with the emitted bundle, and emits AVX_W59 to highlight the shadowed route definition.

Resolution: To resolve this warning:

1. Review the route table object passed to app.initRouter().

2. Remove or rename the duplicated route pattern path so each route key is unique.

3. Verify that each route pattern points to its intended target page class.

Incorrect

app.initRouter({
  '/': 'Home',
  '/user/:id': 'User',
  '/user/:id': 'Home', // ❌ Duplicate pattern '/user/:id'; shadows 'User' and emits AVX_W59
});

Correct

app.initRouter({
  '/': 'Home',
  '/user/:id': 'User',
  '/user/home': 'Home', // ✅ Unique route paths
});
```

<span id="avx_w78" class="avx-code-anchor"></span>

### AVX_W78 — ATLAS_NO_ENTRY_POINT

The application entry file has no `mount()`, `mountPage()` or `initRouter()` startup.
The warning lists the compiled components and pages. Registering a component
alone does not put it on screen: call `app.mount('Solo')` for a registered
component, `app.mountPage('Home')` for a page, or configure `app.initRouter()`.

Comments and string examples do not count as startup calls. Unknown helper
modules, computed calls and exported applications suppress this absence claim;
the compiler cannot prove what those paths mount. When this warning applies,
AVX_W53 is suppressed to avoid reporting the same missing startup twice.

For an intentionally unmounted library bundle, set
`"warnings": { "AVX_W78": "off" }` in `avenx.config.json`. Set it to `"error"`
to fail builds that have no startup.

<span id="avx_w76" class="avx-code-anchor"></span>

### AVX_W76 — COMPILER_GUARD_AS_STRING

**Warning Message**

```text
[AVX_W76] Guard "{0}" on route "{1}" is given as a string, not a guard class or object. The route is not guarded.

Cause: A guards entry in app.initRouter() is a quoted string (e.g. guards: ['AuthGuard']) instead of the imported guard class or an object with a canActivate method. There is no registry that resolves a guard by name, so a string guard cannot run — and the route it was meant to protect is left unguarded. Atlas therefore records no GUARDED_BY edge for it, and the router denies any navigation that would have run it.

Resolution: To resolve this warning:

1. Import the guard class and pass the class itself, not its name as a string.

2. Or pass an object with a canActivate method.

3. Verify with `avenx atlas` that the route now shows a GUARDED_BY edge.

Incorrect

app.initRouter({
  '/secret': { page: 'Secret', guards: ['AuthGuard'] }, // ❌ String guard; the route is not guarded and emits AVX_W76
 });

Correct

import AuthGuard from './guards/auth.guard.js';

app.initRouter({
  '/secret': { page: 'Secret', guards: [AuthGuard] }, // ✅ Guard class; the route is guarded
 });
```

<span id="avx_w60" class="avx-code-anchor"></span>

### AVX_W60 — UNDEFINED_PUBLIC_ENV

**Warning Message**

```text
process.env.{0} in {1} has no value, so the build inlined undefined in its place.{2}
The variable is set neither in the environment nor in .env. Fix the name, or set it before building -- a variable missing from the CI environment ships as undefined. Run `avenx env` to list every AVX_PUBLIC_* value this build can see. Silence this class with "warnings": { "AVX_W60": "off" } in avenx.config.json.
```

**Cause:** The compiler inlines every `process.env.AVX_PUBLIC_*` reference with its value at build time. When the variable is set neither in the environment nor in the project's `.env`, the reference is replaced with the literal `undefined`. Nothing fails at build time: the application receives `undefined` where it expected a value, and the failure surfaces later as a request to `undefined/users` or a blank value in the UI.

This typically happens because:

- The variable name is misspelled (`process.env.AVX_PUBLIC_API_URLL` instead of `process.env.AVX_PUBLIC_API_URL`). When a practical variable is set, the warning suggests it.
- The variable is in a local `.env` but missing from the CI or deployment environment the build ran in.

The warning is reported once per variable per file.

**Resolution:**

1. Run `avenx env` to list every `AVX_PUBLIC_*` value the build can see.
2. Correct the reference, or add the variable to `.env` or the build environment.
3. If `undefined` is intended, silence the class with `"warnings": { "AVX_W60": "off" }` in `avenx.config.json`, or set it to `"error"` to fail the build instead.

**Incorrect**

```js
// .env: AVX_PUBLIC_API_URL=https://api.example.com
const base = process.env.AVX_PUBLIC_API_URLL; // ❌ inlined as undefined; emits AVX_W60
```

**Correct**

```js
// .env: AVX_PUBLIC_API_URL=https://api.example.com
const base = process.env.AVX_PUBLIC_API_URL; // ✅ inlined as "https://api.example.com"
```

<span id="avx_w61" class="avx-code-anchor"></span>

### AVX_W61 — UNKNOWN_EVENT_MODIFIER

An event attribute contains a modifier the framework does not recognise. The
handler still runs, but the unknown modifier has no effect. For example,
`@click.prevnt="save()"` does not prevent the browser's default action.

Correct the modifier to `@click.prevent="save()"`, or remove the unknown name.
The warning suggests a nearby supported name when possible. Each modifier in a
chain is checked independently, so `@touchstart.passive.capture` is accepted.

Run `avenx explain AVX_W61` for details. To suppress this warning intentionally,
set `"warnings": { "AVX_W61": "off" }` in `avenx.config.json`.

<span id="avx_w63" class="avx-code-anchor"></span>

### AVX_W63 — COMPILER_JS_MODULE_AS_TEMPLATE

**Warning Message**

```text
"{0}" appears to be a JavaScript module rather than a template. A single-file component template was expected.
```

**Cause:** A file named `.component.js` contains a JavaScript module instead of single-file component template markup. In Avenx-JS, `.component.js` files are compiled as single-file components where top-level content is parsed as template markup. When a standard JavaScript module (such as a helper module or class-based component) is saved under a `.component.js` filename, the compiler reads the JavaScript code as raw template text and renders it verbatim into the DOM.

Common reasons this happens:
- Renaming or mis-saving an ordinary JavaScript helper (e.g. `helpers.js` saved as `helpers.component.js`).
- Migrating a class-based component into a project that uses single-file components.
- Following an example for class-based components and inadvertently giving it a `.component.js` filename.

**Resolution:**
1. If the file is a utility or helper module, rename it to end in `.js` (e.g., `helpers.js`).
2. If the file is intended to be a single-file component, replace the JavaScript module code with component markup (HTML elements and Avenx declaration tags like `<state>`, `<computed>`, `<action>`).
3. If using class-based components, save them as `.js` files and register them manually with `app.register()`.

**Incorrect**

```javascript
// src/components/math.component.js
export const add = (a, b) => a + b;
export function multiply(a, b) {
  return a * b;
}
```

**Correct**

```html
<!-- src/components/calculator.component.js -->
<state a="0" b="0" />

<div>
  <p>Result: {{ a + b }}</p>
</div>
```

<span id="avx_w64" class="avx-code-anchor"></span>

### AVX_W64 — ATLAS_COMPUTED_CIRCULAR_DEPENDENCY

**Warning Message**

```text
[AVX_W64] Circular dependency in computed "{0}": {1} ({2}).
```

**Cause:** A computed property reads itself directly or through a cycle of other computeds. A computed that depends on itself evaluates to `NaN` at runtime and is reported then as `AVX_R04`. Atlas detects this dependency cycle at compile time. Common causes include:
- A `<computed>` expression names its own declaration on the right-hand side (self-loop).
- Two or more computeds form a mutual cycle (e.g. `a` reads `b`, and `b` reads `a`).

**Resolution:**
1. Rewrite the computed expression so it does not reference its own key.
2. Break mutual cycles by deriving one computed from `state` or from an upstream, non-circular computed property.
3. Run `avenx why <owner>.<computed>` to inspect the dependency edges Atlas recorded.
4. Silence it for a project with `"warnings": { "AVX_W64": "off" }` in `avenx.config.json`.

**Incorrect**

```html
<!-- src/pages/home.page.js -->
<state count="1" />
<!-- ❌ Self-referential: selfref reads itself -->
<computed name="selfref" value="selfref + 1" />
```

**Correct**

```html
<!-- src/pages/home.page.js -->
<state count="1" />
<!-- ✅ Derives unidirectionally from state.count -->
<computed name="nextCount" value="count + 1" />
```

<span id="avx_w65" class="avx-code-anchor"></span>

### AVX_W65 — COMPILER_A11Y_IMAGE_ALT

**Warning Message**

```text
<img> element is missing an alt attribute (in component <{0}>).
```

**Cause:** An `<img>` element is missing an `alt` attribute. Screen readers require alternative text to describe images to visually impaired users.

**Resolution:** Provide a meaningful `alt` attribute describing the image, or an empty `alt=""` attribute if the image is purely decorative.

**Incorrect**

```html
<img src="/logo.png">
```

**Correct**

```html
<!-- Meaningful image -->
<img src="/logo.png" alt="Company Logo">

<!-- Decorative image -->
<img src="/divider.png" alt="">
```

<span id="avx_w66" class="avx-code-anchor"></span>

### AVX_W66 — COMPILER_A11Y_INTERACTIVE_ROLE

**Warning Message**

```text
Interactive handler on non-interactive element <{0}> without role or keyboard access.
```

**Cause:** An interactive handler (`@click`) is attached to a non-interactive element (`<div>` or `<span>`) without an explicit ARIA `role` and without keyboard event handling. Users navigating with a keyboard or assistive technology cannot interact with it.

**Resolution:** Use a semantic `<button>` or `<a>` element instead. If a `<div>` or `<span>` must be used, add `role="button"`, `tabindex="0"`, and a keyboard handler (`@keydown`).

**Incorrect**

```html
<div @click="toggleMenu()">Menu</div>
```

**Correct**

```html
<button @click="toggleMenu()">Menu</button>

<!-- Or with explicit role and keyboard handler -->
<div role="button" tabindex="0" @click="toggleMenu()" @keydown="onKey($event)">Menu</div>
```

<span id="avx_w67" class="avx-code-anchor"></span>

### AVX_W67 — COMPILER_A11Y_ANCHOR_HREF

**Warning Message**

```text
<a> element is missing an href attribute (in component <{0}>).
```

**Cause:** An `<a>` element has no `href` attribute and is used as a click target. Links without `href` are not keyboard-focusable and are not announced as links by screen readers.

**Resolution:** If the element navigates to a URL or route, add an `href` attribute. If it performs an in-page action, replace it with a `<button>` element.

**Incorrect**

```html
<a @click="openModal()">Open</a>
```

**Correct**

```html
<button type="button" @click="openModal()">Open</button>

<!-- Or navigation link -->
<a href="/profile">Profile</a>
```

<span id="avx_w68" class="avx-code-anchor"></span>

### AVX_W68 — COMPILER_A11Y_FORM_LABEL

**Warning Message**

```text
Form control <{0}> has no associated <label>, aria-label, or aria-labelledby.
```

**Cause:** A form input control (`<input>`, `<select>`, `<textarea>`) lacks an accessible label. Screen reader users cannot identify the purpose of the control.

**Resolution:** Associate a `<label>` with a matching `for` attribute and control `id`, wrap the control in a `<label>`, or provide an `aria-label` or `aria-labelledby` attribute. Note that `<input type="hidden">`, `<input type="submit">`, `<input type="button">`, and `<input type="reset">` do not require a separate label.

**Incorrect**

```html
<input type="text" name="username">
```

**Correct**

```html
<label for="username">Username</label>
<input id="username" type="text" name="username">

<!-- Or wrapping label -->
<label>
  Username
  <input type="text" name="username">
</label>

<!-- Or aria-label -->
<input type="text" name="username" aria-label="Username">
```

<span id="avx_w69" class="avx-code-anchor"></span>

### AVX_W69 — COMPILER_A11Y_BUTTON_NAME

**Warning Message**

```text
<button> has no accessible name (in component <{0}>).
```

**Cause:** A `<button>` element contains no text content and has no `aria-label` or `aria-labelledby` attribute. Assistive technologies cannot determine what clicking the button will do.

**Resolution:** Add descriptive text inside the button or provide an `aria-label` or `aria-labelledby` attribute.

**Incorrect**

```html
<button class="icon-trash"></button>
```

**Correct**

```html
<button class="icon-trash" aria-label="Delete item"></button>

<!-- Or with text -->
<button class="icon-trash">Delete</button>
```

<span id="avx_w70" class="avx-code-anchor"></span>

### AVX_W70 — COMPILER_A11Y_POSITIVE_TABINDEX

**Warning Message**

```text
Positive tabindex "{0}" disrupts document navigation order.
```

**Cause:** An element specifies a positive `tabindex` value (`tabindex > 0`). This overrides the natural DOM tab order and makes keyboard navigation confusing and unpredictable.

**Resolution:** Remove the positive `tabindex` and adjust the DOM element order instead. Use `tabindex="0"` to make naturally non-interactive elements focusable in DOM order, or `tabindex="-1"` for programmatic focus.

**Incorrect**

```html
<input type="text" tabindex="5">
```

**Correct**

```html
<input type="text">
<div tabindex="0">Focusable custom element</div>
```

<span id="avx_w71" class="avx-code-anchor"></span>

### AVX_W71 — COMPILER_BARE_DOLLAR_MEMBER

**Warning Message**

```text
Bare identifier "{0}" in {1} at line {2}.{3}
```

**Cause:** A bare identifier starting with `$` was referenced in an `<action>` body or template expression, but is not one of the 10 injected helpers (`$route`, `$router`, `$emit`, `$watch`, `$watchEffect`, `$nextTick`, `$refs`, `$element`, `$slots`, `$app`). This commonly occurs when invoking component lifecycle/diagnostic methods (such as `$destroy`, `$isMounted`, or `$inspect`) without `this.`, or when mistyping an injected helper name.

**Resolution:** Access component instance methods and getters through `this.` (e.g. `this.$destroy()`). Check the spelling of injected helpers. Silence with `"warnings": { "AVX_W71": "off" }` in `avenx.config.json` if intentional.

**Incorrect**

```html
<action name="cleanup">
  $destroy();
</action>

<div>
  <p data-ax-show="$isMounted">Active</p>
</div>
```

**Correct**

```html
<action name="cleanup">
  this.$destroy();
</action>

<div>
  <p data-ax-show="this.$isMounted">Active</p>
</div>
```

<span id="avx_w72" class="avx-code-anchor"></span>

### AVX_W72 — COMPILER_A11Y_ARIA_UNKNOWN_ROLE

**Warning Message**

```text
Unknown ARIA role "{0}" on element <{1}> (in component <{2}>). Specify a valid non-abstract WAI-ARIA role.
```

**Cause:** An element has a `role` attribute with a value that is not recognized in the WAI-ARIA 1.2 specification, or specifies an abstract role (such as `command`, `widget`, or `roletype`) which is prohibited in authoring markup.

**Resolution:** Specify a valid, non-abstract WAI-ARIA role (e.g. `role="button"`, `role="dialog"`, `role="status"`). Check for common spelling typos; the compiler will suggest the closest matching standard role. Silence with `"warnings": { "AVX_W72": "off" }` in `avenx.config.json` if intentional.

**Incorrect**

```html
<div role="btn">Click me</div>
<div role="roletype">Widget container</div>
```

**Correct**

```html
<div role="button">Click me</div>
<div role="group">Widget container</div>
```

<span id="avx_w73" class="avx-code-anchor"></span>

### AVX_W73 — COMPILER_A11Y_ARIA_UNKNOWN_ATTRIBUTE

**Warning Message**

```text
Unknown ARIA attribute "{0}" on element <{1}> (in component <{2}>). Specify a valid WAI-ARIA attribute.
```

**Cause:** An element has an attribute starting with `aria-` that is not defined in the WAI-ARIA specification, typically caused by a typo (such as `aria-labeledby` instead of `aria-labelledby`).

**Resolution:** Correct the spelling of the `aria-*` attribute against the WAI-ARIA 1.2 specification. The compiler diagnostic provides a suggestion for close matches. Silence with `"warnings": { "AVX_W73": "off" }` in `avenx.config.json` if intentional.

**Incorrect**

```html
<input type="text" aria-labeledby="label-id">
<button aria-rolee="button">Save</button>
```

**Correct**

```html
<input type="text" aria-labelledby="label-id">
<button aria-label="Save">Save</button>
```

<span id="avx_w74" class="avx-code-anchor"></span>

### AVX_W74 — COMPILER_A11Y_ARIA_INVALID_VALUE

**Warning Message**

```text
Invalid value "{0}" for ARIA attribute "{1}" on element <{2}> (in component <{3}>). Expected {4}.
```

**Cause:** An `aria-*` attribute was assigned a value that violates the data type required by the WAI-ARIA specification (e.g. setting a boolean attribute to `"yes"` or `"0"` instead of `"true"` or `"false"`, or providing an unrecognized token).

**Resolution:** Supply a valid value matching the expected attribute type (e.g. `"true"`, `"false"`, or a permitted token). Silence with `"warnings": { "AVX_W74": "off" }` in `avenx.config.json` if intentional.

**Incorrect**

```html
<div aria-hidden="yes">Hidden content</div>
<div aria-live="fast">Urgent notice</div>
```

**Correct**

```html
<div aria-hidden="true">Hidden content</div>
<div aria-live="assertive">Urgent notice</div>
```

<span id="avx_w83" class="avx-code-anchor"></span>

### AVX_W83 — COMPILER_A11Y_IFRAME_NAME

**Cause:** An `<iframe>` has no non-empty `title`, `aria-label` or
`aria-labelledby`, so screen reader users cannot identify its contents.
Empty or whitespace-only static names do not satisfy the check. Interpolated
and bound names are accepted without evaluating their runtime values.

**Resolution:** Prefer `title="Map of the venue"`, describing the frame's
contents. An `aria-label` or `aria-labelledby` is also accepted. Configure
`"warnings": { "AVX_W83": "off" }` to silence this warning, or `"error"` to
reject it. The named rule is `iframe-name`, in the `accessibility` category.

Frames with static `aria-hidden="true"` are exempt from this name check;
`AVX_W75` still reports them when keyboard-focusable. The rule covers only
`<iframe>`; `<object>` and `<embed>` are outside its scope.

**Incorrect**

```html
<iframe src="/map" title=""></iframe>
```

**Correct**

```html
<iframe src="/map" title="Map of the venue"></iframe>
```

<span id="avx_w75" class="avx-code-anchor"></span>

### AVX_W75 — COMPILER_A11Y_ARIA_HIDDEN_FOCUSABLE

**Warning Message**

```text
Focusable element <{0}> has aria-hidden="true" (in component <{1}>). Remove aria-hidden="true" or use tabindex="-1".
```

**Cause:** An element that is naturally focusable (such as `a[href]`, `button`, `input`, `select`, `textarea`, `summary`, `iframe`) or has a non-negative `tabindex` specifies `aria-hidden="true"`. Hiding interactive elements from assistive technologies while leaving them keyboard-focusable creates inaccessible dead-ends for screen reader users.

**Resolution:** Remove `aria-hidden="true"` from focusable elements. If the element must remain hidden from both screen readers and keyboard navigation, remove it from the tab sequence with `tabindex="-1"` or disable it. Silence with `"warnings": { "AVX_W75": "off" }` in `avenx.config.json` if intentional.

**Incorrect**

```html
<button aria-hidden="true">Action</button>
<a href="/dashboard" aria-hidden="true">Dashboard</a>
<div tabindex="0" aria-hidden="true">Custom focusable</div>
```

**Correct**

```html
<!-- Visible and accessible -->
<button>Action</button>

<!-- Or completely removed from tab sequence -->
<button tabindex="-1" aria-hidden="true">Action</button>
<div tabindex="-1" aria-hidden="true">Custom non-focusable</div>
```

<span id="avx_w84" class="avx-code-anchor"></span>

### AVX_W84 — COMPILER_A11Y_AUTOFOCUS

**Warning Message**

```text
Element {0} uses the autofocus attribute (in component <{1}>). Moving focus on load can disorient screen-reader and keyboard users; manage focus explicitly in onMount or an action instead, or silence with "warnings": { "AVX_W84": "off" } in avenx.config.json when intentional.
```

**Cause:** An element specifies the `autofocus` attribute, which jumps keyboard and screen-reader focus on load before the user has oriented on the page. Elements inside `<@portal trap-focus>` are exempt because `autofocus` explicitly chooses initial modal focus.

**Resolution:** Remove `autofocus` and move focus explicitly in `onMount` or an action when the context calls for it. Use `<@portal trap-focus>` for modal dialogs, or silence with `"warnings": { "AVX_W84": "off" }` in `avenx.config.json` when intentional.

**Incorrect**

```html
<input type="text" aria-label="Search" autofocus />
```

**Correct**

```html
<input type="text" aria-label="Search" />
```

<span id="avx_w85" class="avx-code-anchor"></span>

### AVX_W85 — COMPILER_A11Y_ACCESSKEY

**Warning Message**

```text
Element {0} uses the accesskey attribute (in component <{1}>). Browser and assistive-technology shortcuts vary and often collide with accesskey; prefer visible controls or an explicit @keydown handler instead, or silence with "warnings": { "AVX_W85": "off" } in avenx.config.json.
```

**Cause:** An element specifies the `accesskey` attribute. Its modifier keys differ across browsers and operating systems and frequently collide with built-in browser or screen-reader shortcuts.

**Resolution:** Remove `accesskey` and rely on visible controls or an explicit `@keydown` handler. Silence with `"warnings": { "AVX_W85": "off" }` in `avenx.config.json` if intentional.

**Incorrect**

```html
<button accesskey="k">Search</button>
```

**Correct**

```html
<button @click="openSearch()">Search</button>
```

<span id="avx_w89" class="avx-code-anchor"></span>

### AVX_W89 — COMPILER_A11Y_IDREF_MISSING

**Warning Message**

```text
{0}="{1}" on <{2}> in component <{3}> refers to id "{4}", which no element in this project's templates or index.html declares ({5}).
Check the spelling against the id it is meant to name. An id rendered outside Avenx templates, for example by a script or a third-party widget, cannot be seen by this check. Silence this class with "warnings": { "AVX_W89": "off" } in avenx.config.json.
```

**Cause:** An attribute whose value names another element by its id points at
an id that does not exist. A typo here fails silently: clicking a label whose
`for` dangles does nothing, a broken `aria-describedby` loses the hint or error
text of a field, and an element with a broken `aria-labelledby` has no
accessible name even though it passes `AVX_W68`, because the attribute is
present.

The attributes checked are `for` (on `<label>` and `<output>`),
`aria-labelledby`, `aria-describedby`, `aria-controls`, `aria-owns`,
`aria-details`, `aria-errormessage`, `aria-flowto` and
`aria-activedescendant`. A list value is split on whitespace and each id is
checked on its own. Custom components are not checked, since an attribute on
them is a prop.

An id counts when any template in the project or `index.html` declares it,
since an idref can name an element another component renders. Where it sits in
the template does not matter: an id in another `<@if>` branch counts, and so
does one inside a `<@for>` body, which `AVX_W30` already reports. The compiler
cannot see ids rendered outside Avenx templates and `index.html`, for example
by a script or a third-party widget.

Values the compiler cannot read are not checked:

- an interpolated or bound reference, such as `aria-describedby="{{ helpId }}"`;
- any reference in a template that has an id with no static text, such as
  `id="{{ fieldId }}"` or `:id="fieldId"`;
- a reference an interpolated id can produce: `id="row-{{ n }}"` satisfies
  `aria-labelledby="row-3"` in any template.

**Resolution:** Correct the reference to the id of the element it is meant to
name, or add that id to the element. If the id is rendered outside Avenx,
silence the warning with `"warnings": { "AVX_W89": "off" }` in
`avenx.config.json`. The named rule is `idref-target`, in the `accessibility`
category.

**Incorrect**

```html avenx-build expect=AVX_W89
<span id="email-label">Email</span>
<input type="email" aria-labelledby="emial-label" />
```

**Correct**

```html avenx-build
<span id="email-label">Email</span>
<input type="email" aria-labelledby="email-label" />
```

<span id="avx_w95" class="avx-code-anchor"></span>

### AVX_W95 — COMPILER_A11Y_CHART_NAME

**Warning Message**

```text
{0} has no accessible name (in component <{1}>). Add a title saying what the chart shows, or an aria-label or aria-labelledby. Silence with "warnings": { "AVX_W95": "off" } in avenx.config.json.
```

**Cause:** A chart from [`@avenx/charts`](/guides/charts/#accessibility) has no
non-empty `title`, `aria-label` or `aria-labelledby`. A screen reader then
announces only "Line chart", "Bar chart" or "Area chart".

The check covers `<ChartLine>`, `<ChartBar>`, `<ChartArea>` and the `<chart.line>`
shorthand. A component of your own with one of these names is not checked. Bound
and interpolated names are accepted without evaluating them, and a chart with a
dynamic attribute name (`:[name]`) is not reported.

**Resolution:** Add a `title` that says what the chart shows. Configure
`"warnings": { "AVX_W95": "off" }` to silence this warning, or `"error"` to reject
it. The named rule is `chart-name`, in the `accessibility` category.

**Incorrect**

```html avenx-build kind=page name=unnamed-chart expect=AVX_W46,AVX_W95
<state sales="[{ month: 'Jan', value: 120 }]" />
<ChartLine :data="sales" x="month" y="value" />
```

**Correct**

```html avenx-build kind=page name=named-chart expect=AVX_W46
<state sales="[{ month: 'Jan', value: 120 }]" />
<ChartLine :data="sales" x="month" y="value" title="Sales by month" />
```

<span id="avx_w90" class="avx-code-anchor"></span>

### AVX_W90 — COMPILER_UNKNOWN_VALIDATION_RULE

A static `data-ax-validate` attribute uses a rule the framework does not
recognise. Unknown rules are ignored at runtime. For example, replace
`data-ax-validate="requird"` with `data-ax-validate="required"`. The compiler
suggests a supported name when possible and skips interpolated values.

Rules registered with `app.validationRule('name', …)` in the source directory are
recognised. Declare a rule registered elsewhere, such as in an installed plugin,
with [`validationRules`](/core-concepts/form-validation/#where-the-compiler-looks-for-rules)
in `avenx.config.json`.

Run `avenx explain AVX_W90` for details. To suppress this warning intentionally,
set `"warnings": { "AVX_W90": "off" }` in `avenx.config.json`.

```html avenx-build expect=AVX_W90
<input type="email" aria-label="Email" data-ax-validate="requird|email" />
```

### AVX_W96 — COMPILER_MISSING_TRANSLATION

A literal template key has no translation. A missing default translation fails the check or build by default. A template changed without the corresponding edit to a locale file, or a dotted path is misspelled.

Add the key to the named file or correct the template. Set AVX_W96 to "error" to require all locales. See [Checking translation keys](/guides/i18n/#checking-translation-keys).

### AVX_W97 — COMPILER_UNUSED_TRANSLATION

A locale defines a key that no template references literally. The last reference was deleted, or only an action, script or dynamic key uses the message.

Check non-template and dynamic uses before deleting the key. Turn off AVX_W97 if those are common. See [Checking translation keys](/guides/i18n/#checking-translation-keys).

### AVX_W98 — COMPILER_TRANSLATION_PLACEHOLDERS

The placeholder names in two translations of a key differ. A translator changed a parameter name or omitted a substitution.

Use the same names inside braces in every locale. Their order and repetitions may differ. See [Checking translation keys](/guides/i18n/#checking-translation-keys).

### AVX_W99 — COMPILER_DYNAMIC_TRANSLATION

At least one template computes a translation key at runtime. A translation call receives a variable or a computed expression instead of a string literal.

Use literal keys where possible and test dynamic choices at runtime. This notice appears once per check or build. See [Checking translation keys](/guides/i18n/#checking-translation-keys).

### AVX_W100 — COMPILER_TRANSLATION_RESOURCE

A configured translation resource could not be read as a JSON object. This fails the check or build by default. The locale path does not exist or its file does not contain a JSON object.

Check i18n.locales relative to the project root and supply a local JSON file even for a lazy locale. See [Checking translation keys](/guides/i18n/#checking-translation-keys).

### AVX_W102 — COMPILER_MISSING_PLURAL_FORMS

A plural message lacks one or more cardinal categories. Missing forms in the default locale fail the check or build by default. A translation copied from another language may have fewer forms than this language needs.

Add the listed forms to the message. Set AVX_W102 to "error" to require them in every locale. See [Checking translation keys](/guides/i18n/#checking-translation-keys).

### AVX_W103 — COMPILER_UNUSED_PLURAL_FORMS

A plural message defines a category its language never selects. A translation tool may have copied categories from the source language.

Remove the listed forms after checking the locale. Keep an explicit zero if the message needs separate wording for a count of zero. See [Checking translation keys](/guides/i18n/#checking-translation-keys).

### AVX_W104 — COMPILER_TRANSLATION_KIND

One locale uses a plural message where another uses a plain string. A translation was flattened into a string or a plural conversion was incomplete.

Use the same message shape in both files. A language with only one category can use a plural message containing just other. See [Checking translation keys](/guides/i18n/#checking-translation-keys).

### AVX_W105 — COMPILER_PLURAL_LOCALE

The build cannot determine the required plural forms for this locale. The locale tag is invalid or this Node.js installation lacks plural data for its language.

Check the locale tag and run the build with ICU data for that language. See [Checking translation keys](/guides/i18n/#checking-translation-keys).

### AVX_W109 — COMPILER_OBJECT_ATTRIBUTE

**Warning Message**

```text
":rows" on <data-grid> in <Home> is bound to an array. An attribute is text, so the element receives a string and not the value. Bind the property instead: .rows="state.rows"
```

**Cause:** `:name` sets an attribute. On a custom element (a tag with a hyphen), an object or an array arrives as text such as `"[object Object]"`.

```html avenx-build kind=page name=object-attribute expect=AVX_W109
<state rows="[{ id: 1 }]" />
<main>
  <h1>Grid</h1>
  <data-grid :rows="state.rows"></data-grid>
</main>
```

**Resolution:** Bind the property with a dot. See [Property Bindings & Custom Elements](/core-concepts/templates/#17-property-bindings--custom-elements-prop).

```html avenx-build kind=page name=object-property
<state rows="[{ id: 1 }]" />
<main>
  <h1>Grid</h1>
  <data-grid .rows="state.rows"></data-grid>
</main>
```

If the element reads JSON from the attribute, write `:rows="JSON.stringify(state.rows)"`.

The warning only appears when the type is certain: a literal, a function, a state key declared with an object or an array, or an expression made of these. A prop, a loop variable, a call or a key that starts as `null` is not reported. `class`, `style`, `key`, `data-*` and `aria-*` are left out. Silence it with `"warnings": { "AVX_W109": "off" }` in `avenx.config.json`.
### AVX_W108 — ATLAS_UNUSED_COMPONENT

`main.app.js` registers a component and nothing in the application uses it, so it is
compiled, shipped and maintained for nothing. The warning points at the `app.register()`
call:

```text
[AVX_W108] Component "PromoBanner" is registered at src/main.app.js:9 and never used. Unused along with it: PromoIcon.
```

**Resolution:** render the component, or delete its `app.register()` call and its import.
`avenx destroy component promo-banner` does that and deletes its files too. If it is
registered on purpose, list it under
[`publicComponents`](/getting-started/configuration/#components-registered-on-purpose-publiccomponents).
`"warnings": { "AVX_W108": "off" }` turns the check off. `avenx check --fix` does not
remove registrations.

**What counts as a use.** The compiler reads the source directory, the files it imports
from elsewhere in the project, and `index.html`. A component is used when one of these
mentions it:

- a page or component, with a tag, with the name as a whole quoted string
  (`<state view="PromoBanner" />`), or by importing its file. Plain text and HTML comments
  do not count. Every page counts, routed or not.
- any other script, such as `main.app.js`, a guard, a bridge or a helper, with the name
  anywhere outside a comment. That covers `app.mount('PromoBanner')`, a route's `page` or
  `layout`, and options passed to a plugin.

This errs on the side of silence: an unused `Card` is not reported while a script has a
variable of that name.

**Test files are not references.** A component that only `*.test.js` or `*.spec.js` files,
or files in a `__tests__` folder, mention is reported, because the application does not use it.

**Unused components that use each other.** A component that only unused components render is
not reported on its own. The warning names the one at the top and lists the rest after
"Unused along with it". Components that only render each other have no top, so the first
one registered is reported and the message names the others.

**Dynamic components.** `<Component :is="{{ view }}" />` can render any registered
component, so while a page or a used component contains one, no component is reported. The
same goes for `app.mount(name)` with a computed name, for a `data-avenx-comp` attribute
that is not a plain name, and for code that reads `app.components` or
`app.getRegisteredComponents()`. An expression that spells out every name it can have, such
as `wide ? 'Card' : 'List'`, uses only those. A dynamic component inside an unused
component does not hide that component.

**Which registrations are checked.** Calls in `main.app.js` with a literal name and an
imported class: `app.register('PromoBanner', PromoBanner)`. Components registered in a loop,
under a computed name, by a plugin, or by another module are never reported.

**Where it is reported.** By `avenx check`, in every output format and with `--watch`.
`avenx check <paths>` reads the whole project for uses, and reports only when `main.app.js`
is among the paths. `avenx build`, `avenx serve` and `avenx watch` do not report it, even
with the severity set to `"error"`: a new component is registered before it is placed, and
the build is correct either way. Run `avenx check` in CI to enforce it. A bundler plugin
such as `@avenx/vite` compiles one file at a time and does not run it.

### AVX_W94 — COMPILER_BUNDLE_BUDGET

A size limit under [`budgets`](/getting-started/configuration#size-budgets-budgets)
in `avenx.config.json` needs attention. The message says which of these it is:

- **is exceeded**: the files the budget covers are larger than the limit. A
  production build fails and leaves `distDir` as it was. The message gives the
  raw and gzipped size, the overage and the largest contributors.
- **is at N%**: the files are within the limit but past `budgets.warnAtPercent`.
- **names no page**: a key under `budgets.pages` is misspelled, or its page was
  renamed or deleted, so that budget is not checked.

```text
[AVX_W94] Bundle size budget: budgets.pages.dashboard is exceeded: 540.10 KB raw, 123.18 KB gzipped, 5.10 KB over the 535.00 KB limit.
  Largest contributors (raw):
     530.51 KB  avenx-core runtime
       5.57 KB  pages/dashboard.page.js
```

**Resolution:** reduce the contributors, set `"codeSplitting": true` so that a
page is not charged for the code of the other pages, or raise the limit if the
size is expected. To see what grew, compare with a saved baseline:
`avenx stats --compare`.

To report an exceeded budget without failing the build, set
`"warnings": { "AVX_W94": "warn" }`; `"off"` stops checking, and `"error"` also
fails on the early warning and on an unknown page. Development builds and watch
sessions never fail on a budget.

### AVX_W101 — COMPONENT_KEY_NOT_PRIMITIVE

**Warning Message**

```text
The key on <{0}> is of type {1} and is ignored, so <{0}> is not rebuilt when it changes. Use a string or a number, such as an id.
```

**Cause:** The `key` on a component tag evaluates to an object, an array or a function. An expression that builds one gives a new value each time, which would rebuild the component on every update, so the key is ignored and the component is updated in place. The warning appears once per component.

**Resolution:** Use a string or a number that identifies the data, such as `:key="user.id"` instead of `:key="user"`. Join several values into one string. See [Resetting a Component with `key`](/core-concepts/components/#resetting-a-component-with-key).

<span id="avx_w91" class="avx-code-anchor"></span>

### AVX_W91 — COMPILER_FOR_TRANSITION_REQUIRES_KEY

A `<@for>` loop declares `transition="..."` without a stable `key="..."`
attribute (or with `key="index"`). Without a stable key, row identity cannot be
tracked across inserts, removals, and reorders, so `transition` is ignored and
the loop renders without list animations.

Run `avenx explain AVX_W91` for details. To silence this warning intentionally,
set `"warnings": { "AVX_W91": "off" }` in `avenx.config.json`.

```html avenx-build expect=AVX_W91
<state items="[{ id: 1, label: 'One' }]" />
<ul>
  <@for item in items transition="slide">
    <li>{{ item.label }}</li>
  </@for>
</ul>
```

## Runtime Codes (`AVX_R*`)


| Code        | Default Message                                                                         | Cause & Resolution                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `[AVX_R01]` | Mount target selector "{selector}" was not found in the DOM.                            | **Cause:** Missing container tag in `index.html`.<br />**Resolution:** Verify your index file has a matching tag like `<div id="app"></div>`.                                                                                                                                                                                                                                                                                                                                                                                |
| `[AVX_R02]` | Page "{name}" is not registered.                                                        | **Cause:** Mapping route patterns to non-existent or un-compiled pages.<br />**Resolution:** Check spelling and verify page JS exists inside `src/pages/`.                                                                                                                                                                                                                                                                                                                                                                   |
| `[AVX_R03]` | Component "{name}" is not registered.                                                   | **Cause:** Declaring a custom component tag (e.g. `<MyButton />`) without registering it.<br />**Resolution:** Import and register it inside `src/main.app.js`.                                                                                                                                                                                                                                                                                                                                                              |
| `[AVX_R04]` | Circular dependency detected in computed property "{name}".                             | **Cause:** Computed getters reference themselves directly or indirectly.<br />**Resolution:** Refactor computed expressions so they do not reference their own keys.                                                                                                                                                                                                                                                                                                                                                         |
| `[AVX_R05]` | Failed to evaluate computed property "{name}".                                          | **Cause:** Unhandled exceptions inside custom getter scripts.<br />**Resolution:** Review expression syntax and ensure referenced states are defined.                                                                                                                                                                                                                                                                                                                                                                        |
| `[AVX_R06]` | Navigation guard denied transition.                                                     | **Cause:** A guard returned false (Expected behavior for access controls).                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `[AVX_R07]` | Navigation guard threw an error.                                                        | **Cause:** Route guard evaluations failed.<br />**Resolution:** Wrap asynchronous fetches in try/catch blocks.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `[AVX_R08]`<span id="avx_r08" class="avx-code-anchor"></span> | Failed to render interpolation expression "{expr}" in component <{component}>{location}. | **Cause:** Accessing properties on undefined or null properties.<br />**Resolution:** Guard properties in template: `{{ state.user ? state.user.name : '' }}`. |
| `[AVX_R09]` | Event handler execution failed.                                                         | **Cause:** Unhandled exceptions in event listener actions.<br />**Resolution:** Verify method declarations match event expressions.                                                                                                                                                                                                                                                                                                                                                                                          |
| `[AVX_R10]`<span id="avx_r10" class="avx-code-anchor"></span> | Bridge "{0}" is already registered. Available bridges: {1}. Suggestion: {2} | **Cause:** The compiler emits `app.registerBridge()` for every bridge an application imports, so a hand-written `app.registerBridge(name, bridge)` call for an imported bridge registers it a second time; it also fires when two different bridges are registered under the same name.<br />**Resolution:** Remove the hand-written `app.registerBridge()` call for an imported bridge (see [`registerBridge(name, bridgeData)`](/api-reference/app/#registerbridgename-bridgedata)). For ad-hoc shared objects, assign a unique name or guard with `if (!app.hasBridge(name))` (see [`hasBridge(name)`](/api-reference/app/#hasbridgename)) before calling `app.registerBridge()`. |
| `[AVX_R11]`<span id="avx_r11" class="avx-code-anchor"></span> | STATE_MUTATION_IN_UPDATE: Synchronous state mutation detected during component update.  | **Cause:** Modifying reactive state synchronously inside a template expression, computed property, or `onUpdate` hook causes the runtime to re-trigger the same update cycle, resulting in an infinite update/render loop.<br />**Resolution:** Never mutate state directly inside templates or computed getters. If a side-effect state change is required after an update, defer it asynchronously (e.g. `setTimeout(() => { this.state.value = newValue; }, 0)`) or derive the value through a computed property instead. |
| `[AVX_R12]`<span id="avx_r12" class="avx-code-anchor"></span> | Error in component "{name}" during lifecycle hook "{hook}": {error}                     | **Cause:** An unhandled error was thrown inside a component lifecycle hook (`onMount`, `onUpdate`, or `onUnmount`).<br />**Resolution:** Wrap lifecycle hook logic in a `try...catch` block, inspect the hook implementation for bugs, and ensure asynchronous operations properly handle rejected promises.                                                                                                                                                                                                                 |
| `[AVX_R13]`<span id="avx_r13" class="avx-code-anchor"></span> | DOM parsing failed due to malformed HTML. Parser error: {error}. HTML context: "{html}" | **Cause:** DOM parsing failed due to malformed HTML in component templates or dynamically rendered content (e.g., unclosed tags or mismatched elements).<br />**Resolution:** Verify your template HTML is well-formed. Ensure all elements are properly nested and all tags are closed.                                                                                                                                                                                                                                     |
| `[AVX_R14]`<span id="avx_r14" class="avx-code-anchor"></span> | ROUTER_GUARD_TIMEOUT: A route guard exceeded the configured timeout duration.           | **Cause:** One or more sequential route guards returned promises that failed to resolve within the configured timeout period, causing navigation transitions to stall.<br />**Resolution:** Inspect route guard logic for unresolved or hanging promises. Optimize long-running asynchronous operations, ensure all promises properly resolve or reject, or adjust the `guardTimeout` configuration if longer execution times are expected.                                                                                  |
| `[AVX_R15]`<span id="avx_r15" class="avx-code-anchor"></span> | SANDBOX_VIOLATION: A sandbox security violation occurred.                               | **Cause:** Template or runtime expressions attempted to access restricted properties such as `__proto__`, `constructor`, or `prototype`, or unauthorized global variables. This restriction prevents prototype pollution, template injection, and unauthorized global scope access.<br />**Resolution:** Restrict expressions to authorized variables only. Avoid accessing or modifying prototype-related properties and unauthorized globals. If necessary, wrap values securely before exposing them to expressions.      |
| `[AVX_R16]`<span id="avx_r16" class="avx-code-anchor"></span> | Cannot reassign component state directly.                                               | **Cause:** Assigning a new object to `this.state`, such as `this.state = { count: 1 }`, replaces the reactive Proxy and breaks change detection.<br />**Resolution:** Mutate properties on the existing state object instead, such as `this.state.count = 1`, or update several properties with `Object.assign(this.state, { count: 1 })`.                                                                                                                                                                                   |
| `[AVX_R17]`<span id="avx_r17" class="avx-code-anchor"></span> | Plugin "{0}" failed while installing: {1}                                           | **Cause:** A plugin's `install()` method threw an error or returned a rejected promise. The original error is available as `cause`.<br />**Resolution:** Fix the named plugin's installation error. Give object plugins a `name` property so Avenx can identify them.                                                                                                                                                                                   |
| `[AVX_R18]` | Circular reactive update chain detected{0}. Update chain aborted to prevent infinite loop:\n{1} | **Cause:** The scheduler exceeded `maxFlushCount` recursive flush passes (default `25`), or a synchronous watcher cascade re-entered itself, forming a circular reactive update chain (A → B → A).<br />**Resolution:** Break the circular dependency shown in the causation chain (`{1}`), raise the threshold with `setSchedulerMaxFlushCount()`, or subscribe with `onSchedulerDeadlock()` and trip a `<@deadlock>` boundary. See the [<@deadlock> guide](/core-concepts/deadlock/). |
| `[AVX_R30]`<span id="avx_r30" class="avx-code-anchor"></span> | Invalid component name "{0}". Component names must be non-empty strings. | **Identifier:** `COMPONENT_INVALID_NAME`.<br />**Cause:** Registration receives a missing, non-string or whitespace-only component name. The diagnostic code is defined in `AvenxErrorCodes`; currently `app.register()` and `app.registerPage()` reject this input with an ordinary `Error` rather than attaching `AVX_R30`.<br />**Resolution:** Pass a non-empty string name when registering a component or page, for example `app.register("Card", Card)`; verify the argument before registration. |
| `[AVX_R31]`<span id="avx_r31" class="avx-code-anchor"></span> | Invalid component class for "{0}". Expected a constructor extending AvenxComponent, received "{1}". | **Identifier:** `COMPONENT_INVALID_CLASS`.<br />**Cause:** Component or page registration receives a plain object, an unrelated class, or another value that is not an `AvenxComponent` constructor. The diagnostic code is defined, but `app.register()` and `app.registerPage()` currently throw an ordinary `Error` for this condition.<br />**Resolution:** Import the intended constructor and make sure it extends `AvenxComponent`; pass the class itself to `app.register()` instead of an instance or object. |
| `[AVX_R32]`<span id="avx_r32" class="avx-code-anchor"></span> | The expression "{0}" is outside the supported template expression language: {1} | **Identifier:** `EXPRESSION_UNSUPPORTED`.<br />**Cause:** The expression uses a statement, a function declaration, `await`, destructuring or another construct that is not an expression. Avenx evaluates template expressions itself rather than through the JavaScript engine, which is what lets them run under a strict Content-Security-Policy. The compiler reports the same expressions as `AVX_W48` (development) or `AVX_C27` (production) before they reach the browser.<br />**Resolution:** Move that logic into an action and call the action from the template. |
| `[AVX_R33]`<span id="avx_r33" class="avx-code-anchor"></span> | <{0}> failed to render and nothing handled the error, so it is showing nothing. | **Identifier:** `COMPONENT_RENDER_ABORTED`.<br />**Cause:** A component fails during rendering and neither a component/ancestor error capture hook nor an application error handler claims the failure. The component stays mounted but empty; failures already reported by a more specific diagnostic are not re-reported under this code.<br />**Resolution:** Inspect the recorded origin and cause, fix the failing render expression or hook, or handle the error with `onErrorCaptured`, an `<@errorBoundary>`, or `app.onError()`. |
| `[AVX_R34]`<span id="avx_r34" class="avx-code-anchor"></span> | <{0}> needs {1}, and this bundle does not contain it. | **Identifier:** `RENDERER_UNAVAILABLE`.<br />**Cause:** A component requires the string renderer after a compilation fallback, but the running bundle has no usable renderer registered. The compiler normally links it when reporting `AVX_W47`; mismatched build artifacts or duplicate runtime copies can split its registry.<br />**Resolution:** Rebuild from a clean `dist/`, confirm the build reports `AVX_W47` if a fallback is needed, and ensure only one runtime copy is bundled. If a fresh bundle still fails, report it as a compiler/runtime defect. |
| `[AVX_R41]` | Only the user can fill the file input bound to "{0}". Assign [] or null to clear it. | **Identifier:** `FILE_INPUT_REFUSED`.<br />**Cause:** State bound to a file input was set to something other than `[]`, `null` or the current selection.<br />**Resolution:** Assign `[]` or `null` to clear the input, and keep an edited file list in a separate state key. |
| `[AVX_R43]` | Route "{0}" sets remountOnParams, but its page is kept alive. Remove one, or set keepAlive: false on the route. | **Identifier:** `ROUTE_REMOUNT_KEEP_ALIVE`.<br />**Cause:** A route sets `remountOnParams` while `keepAlive` applies to it, from the route or from the router options.<br />**Resolution:** Remove one of the two, or set `keepAlive: false` on the route. |
| `[AVX_R44]` | Cannot register validation rule "{0}": {1}. | **Identifier:** `VALIDATION_RULE_INVALID`.<br />**Cause:** `app.validationRule()` received an invalid name, the name of a built-in rule, something other than a function, or a second rule under a registered name.<br />**Resolution:** Give each rule a name of its own and register it once. |
| `[AVX_R45]` | Validation rule "{0}" gave no verdict for field "{1}": {2} | **Identifier:** `VALIDATION_RULE_FAILED`.<br />**Cause:** A registered rule threw, rejected, or returned something other than `true`, `false` or a message.<br />**Resolution:** Show the field's `error` and offer a retry; return a verdict on every path of the rule. |
| `[AVX_R38]` | A nested component ({0}) was skipped because the component whose template it is written in is not mounted, so it does not render. | **Identifier:** `PAGE_MOUNT_POINT_OWNER_UNMOUNTED`.<br />**Cause:** The owning component is not mounted, so the nested component has no scope to resolve its props in. The owning component is reported separately. |
| `[AVX_R37]` | <{0}> cannot render in this environment: {1}, and the string renderer it falls back to is not in this bundle. | **Identifier:** `COMPILED_TEMPLATE_ENVIRONMENT_UNSUPPORTED`.<br />**Cause:** The environment has no usable DOM — for example a test runner in its default `node` environment — so a compiled template's skeleton cannot be prepared, and the string renderer the component falls back to is not in the bundle.<br />**Resolution:** Run in a browser, or configure a DOM environment in the test runner: install `happy-dom` or `jsdom` and set `test: { environment: 'happy-dom' }` in the Vitest config. The bundle is not mislinked; do not rebuild for this code. |

<span id="avx_w88" class="avx-code-anchor"></span>

### AVX_W88 — COMPILER_DEFER_OPTION_INVALID

**Warning Message**

```text
Invalid <@defer> option in component "{0}": {1} The option is ignored. Silence with "warnings": { "AVX_W88": "off" } in avenx.config.json if intentional.
```

**Cause:** A `root-margin` or `threshold` attribute on `<@defer>` has an invalid value, or is used with a `when` trigger other than `visible`. The compiler drops the option, so the block uses the default observer settings.

**Resolution:** Give `root-margin` one to four lengths in `px` or `%` (for example `"200px"` or `"200px 0"`), and `threshold` a number from `0` to `1`. Use both only with `when="visible"`. See the [<@defer> guide](/core-concepts/defer/).

<span id="avx_r01" class="avx-code-anchor"></span>

### AVX_R01 — COMPONENT_MOUNT_FAILURE

**Error Message**

```text
[AVX_R01] Mount target selector "{0}" was not found in the DOM.
```

**Cause:** This error is thrown at runtime when `AvenxApp` attempts to mount the application or a component into the DOM, but the target container element specified by the selector cannot be resolved (`document.querySelector(target)` returns `null`).

This typically happens for a few common reasons:

- **Missing Container Element**: The `index.html` file does not contain an element matching the configured `target` selector (e.g. `<div id="app"></div>`).
- **Script Execution Timing**: The application bootstrap script is executed before the DOM is fully loaded (e.g., placed in the `<head>` without a `defer` or `type="module"` attribute, or executed before the `DOMContentLoaded` event).
- **Selector Typo or Syntax Error**: The selector string contains a typo or missing prefix (e.g., passing `'app'` instead of `'#app'`, or mismatching an ID and a class name).
- **Invalid Custom Mount Target**: Calling `app.mount(componentName, targetSelector)` with an explicit target selector that does not match any element in the active document.

**Resolution:** To resolve this error:

1. Ensure your HTML file (e.g. `index.html`) contains a container element matching the target selector specified in your app configuration:
   ```html
   <div id="app"></div>
   ```
2. Verify that the JavaScript bootstrap file is loaded after the DOM is ready by adding `type="module"` or `defer` to the `<script>` tag:
   ```html
   <script type="module" src="./src/main.app.js"></script>
   ```
3. Check the selector syntax passed to `new AvenxApp({ target })` or `app.mount(name, target)`. Use `'#app'` for elements with `id="app"` and `'.app-root'` for elements with `class="app-root"`.

**Incorrect**

Missing ID prefix or executing script before the DOM element is parsed:

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <!-- ❌ Script runs before <body> is parsed, and target selector lacks '#' prefix -->
  <script src="./src/main.app.js"></script>
</head>
<body>
  <div id="app"></div>
</body>
</html>
```

```javascript
// ❌ Invalid selector missing ID hash symbol
const app = new AvenxApp({
  target: 'app'
});
```

**Correct**

Using `type="module"` and a valid CSS selector matching the DOM element:

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Avenx Application</title>
</head>
<body>
  <!-- ✅ Matching container element -->
  <div id="app"></div>

  <!-- ✅ Deferred module script executes when DOM is available -->
  <script type="module" src="./src/main.app.js"></script>
</body>
</html>
```

```javascript
// ✅ Valid ID selector matching <div id="app"></div>
const app = new AvenxApp({
  target: '#app'
});
```

**Defensive Coding Example**

Ensuring DOM readiness before initializing the application:

```javascript
function bootstrap() {
  const targetSelector = '#app';
  if (!document.querySelector(targetSelector)) {
    console.error(`Mount container "${targetSelector}" not found. App initialization aborted.`);
    return;
  }

  const app = new AvenxApp({ target: targetSelector });
  app.registerPage('Home', HomePage);
  app.initRouter({ '/': 'Home' });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
```

<span id="avx_r02" class="avx-code-anchor"></span>

### AVX_R02 — PAGE_NOT_FOUND

**Error Message**

```text
[AVX_R02] Page "{0}" is not registered. Ensure page class is named correctly.
```

**Cause:** This error is thrown at runtime during routing or manual page mounting when `app.mountPage(name)` is called with a page name that does not exist in the application's page registry (`app.pages.get(name)` returns `undefined`).

This typically happens for a few common reasons:

- **Unregistered Route Target**: A route in `app.initRouter(routes)` maps a URL path to a page name that was never registered via `app.registerPage(name, PageClass)`.
- **Unregistered Layout**: A route definition specifies a `layout` (e.g. `{ page: 'Profile', layout: 'AdminLayout' }`) but the layout class was not registered with `app.registerPage('AdminLayout', AdminLayoutPage)`.
- **Name Mismatch or Typo**: The string identifier used in the route map (e.g. `'/dashboard': 'Dashboard'`) does not exactly match the name passed to `app.registerPage('dashboard', DashboardPage)` (case sensitivity mismatch).
- **Missing Import**: The page class file was created but not imported into the application bootstrap file (`src/main.app.js`).

**Resolution:** To resolve this error:

1. Import and register every page component with `app.registerPage('PageName', PageClass)` before calling `app.initRouter()`.
2. Verify that the page name strings in the router configuration match the registered page names exactly, including casing.
3. If using layouts for nested routing, ensure both the page component and the layout component are registered with `app.registerPage()`.
4. Inspect the list of registered pages during development using `app.getRegisteredPages()`.

**Incorrect**

Defining a route without registering the corresponding page class:

```javascript
import { AvenxApp } from 'avenx-core/runtime';
import HomePage from './pages/home.page.js';
// ❌ DashboardPage is not imported or registered

const app = new AvenxApp({ target: '#app' });

app.registerPage('Home', HomePage);

// ❌ Navigating to '#/dashboard' throws AVX_R02: Page "Dashboard" is not registered.
app.initRouter({
  '/': 'Home',
  '/dashboard': 'Dashboard'
});
```

**Correct**

Registering all routed pages and layouts before initializing the router:

```javascript
import { AvenxApp } from 'avenx-core/runtime';
import HomePage from './pages/home.page.js';
import DashboardPage from './pages/dashboard.page.js';
import AdminLayout from './layouts/admin.page.js';

const app = new AvenxApp({ target: '#app' });

// ✅ Register all pages and layouts
app.registerPage('Home', HomePage);
app.registerPage('Dashboard', DashboardPage);
app.registerPage('AdminLayout', AdminLayout);

// ✅ All mapped page identifiers are registered
app.initRouter({
  '/': 'Home',
  '/dashboard': { page: 'Dashboard', layout: 'AdminLayout' }
});
```

**Defensive Coding Example**

Validating registered pages before router initialization:

```javascript
const app = new AvenxApp({ target: '#app' });

app.registerPage('Home', HomePage);
app.registerPage('Dashboard', DashboardPage);

const routes = {
  '/': 'Home',
  '/dashboard': 'Dashboard',
  '/settings': 'Settings'
};

// Check for missing registrations before starting router
const registeredPages = new Set(app.getRegisteredPages());
for (const [path, def] of Object.entries(routes)) {
  const pageName = typeof def === 'string' ? def : def.page;
  if (!registeredPages.has(pageName)) {
    console.warn(`[Config Warning] Route "${path}" targets unregistered page "${pageName}".`);
  }
}

app.initRouter(routes);
```

<span id="avx_r03" class="avx-code-anchor"></span>

### AVX_R03 — COMPONENT_NOT_FOUND

**Error Message**

```text
[AVX_R03] Component "{0}" is not registered. Registered components: {1}
```

**Cause:** This error is thrown at runtime when `app.mount(name, targetSelector)` is invoked or when the runtime attempts to instantiate a component by name, but the requested component class cannot be found in the component registry (`app.components.get(name)` returns `undefined`).

This typically happens for a few common reasons:

- **Unregistered Custom Component**: Attempting to mount a component with `app.mount('MyComponent')` without first registering it with `app.register('MyComponent', MyComponentClass)`.
- **Typo in Component Name**: A spelling or casing mismatch between the component name passed to `app.mount()` and the name registered with `app.register()`.
- **Missing Component Import**: Forgetting to import the compiled component class into the main application file.

**Resolution:** To resolve this error:

1. Import the component class and register it on the application instance using `app.register('ComponentName', ComponentClass)`.
2. Check the `Registered components: {1}` list provided in the error message to identify whether the component was registered under a different name or omitted entirely.
3. Ensure component registration takes place before calling `app.mount()`.

**Incorrect**

Attempting to mount a component without registering it:

```javascript
import { AvenxApp } from 'avenx-core/runtime';
// ❌ UserCard component is not imported or registered

const app = new AvenxApp({ target: '#app' });

// ❌ Throws AVX_R03: Component "UserCard" is not registered. Registered components: VirtualList
app.mount('UserCard', '#card-slot');
```

**Correct**

Registering the component before mounting:

```javascript
import { AvenxApp } from 'avenx-core/runtime';
import UserCardComponent from './components/user-card.component.js';

const app = new AvenxApp({ target: '#app' });

// ✅ Register component class
app.register('UserCard', UserCardComponent);

// ✅ Mount registered component
app.mount('UserCard', '#card-slot');
```

**Defensive Coding Example**

Centralizing component registration and checking availability:

```javascript
import { AvenxApp } from 'avenx-core/runtime';
import HeaderComponent from './components/header.component.js';
import FooterComponent from './components/footer.component.js';
import UserCardComponent from './components/user-card.component.js';

const app = new AvenxApp({ target: '#app' });

const componentRegistry = {
  Header: HeaderComponent,
  Footer: FooterComponent,
  UserCard: UserCardComponent,
};

// Register all components systematically
for (const [name, compClass] of Object.entries(componentRegistry)) {
  app.register(name, compClass);
}

// Safe mount helper
function safeMount(componentName, selector) {
  if (!app.components.has(componentName)) {
    console.error(`Cannot mount unregistered component "${componentName}".`);
    return;
  }
  app.mount(componentName, selector);
}

safeMount('Header', '#header');
```

<span id="avx_r04" class="avx-code-anchor"></span>

### AVX_R04 — COMPUTED_CIRCULAR_DEPENDENCY

**Error Message**

```text
[AVX_R04] Circular dependency detected in computed property "{0}".
```

**Cause:** This error is thrown at runtime when a computed property evaluation creates a circular dependency chain. In Avenx-JS, computed properties automatically track their reactive dependencies during getter execution. If Computed Property A reads Computed Property B, and Computed Property B directly or indirectly references Computed Property A (or if a computed getter references its own name), the framework detects an infinite recursion loop, halts evaluation, and throws **AVX_R04**.

This typically happens for a few common reasons:

- **Direct Self-Reference**: A computed property expression references its own property name (e.g. `<computed name="total" value="total + 10" />`).
- **Mutual Circular Dependency**: Two computed properties depend on each other (e.g. `computedA` reads `computedB`, while `computedB` reads `computedA`).
- **Indirect Cycle**: A multi-step computed chain loops back to an earlier property (`A -> B -> C -> A`).

**Resolution:** To resolve this error:

1. Inspect computed property getters to ensure expressions only depend on raw `state` properties or upstream computed properties.
2. Refactor computed property definitions so data flows unidirectionally (Acyclic Dependency Graph).
3. If two values depend on each other, combine the calculation into a single computed property or handle the state update inside an `<action>` callback instead of a computed property.

**Incorrect**

Self-referencing computed property:

```html
<state firstName="Alice" lastName="Smith" />

<!-- ❌ Self-referencing: fullName reads fullName -->
<computed name="fullName" value="fullName + ' (' + firstName + ')'" />
```

Mutual circular dependency:

```html
<state count="5" />

<!-- ❌ Circular chain: double depends on triple, triple depends on double -->
<computed name="double" value="triple / 1.5" />
<computed name="triple" value="double * 1.5" />
```

**Correct**

Unidirectional computed dependency:

```html
<state firstName="Alice" lastName="Smith" />

<!-- ✅ Single-direction data flow: derives from raw state -->
<computed name="fullName" value="firstName + ' ' + lastName" />
<computed name="displayName" value="fullName + ' (User)'" />
```

```html
<state count="5" />

<!-- ✅ Both computed properties derive unidirectionally from state.count -->
<computed name="double" value="count * 2" />
<computed name="triple" value="count * 3" />
```

<span id="avx_r05" class="avx-code-anchor"></span>

### AVX_R05 — COMPUTED_EVALUATION_FAILED

**Error Message**

```text
[AVX_R05] Failed to evaluate computed property "{0}". Expression: "{1}". Error: {2}
```

**Cause:** This error is thrown at runtime when an unhandled JavaScript exception or type error occurs during the evaluation of a `<computed>` property's getter function. When `ComputedRegistry` evaluates the computed expression, any runtime error (such as reading a property of `null` or `undefined`, calling a non-existent function, or executing an invalid math operation) is caught, wrapped in **AVX_R05**, and thrown with details identifying the computed property name, expression string, and root cause error message.

This typically happens for a few common reasons:

- **Uninitialized or Null State Reference**: Accessing nested object properties (e.g. `user.profile.name`) when `user` or `profile` is `null` or `undefined` (such as before an async API fetch completes).
- **Type Mismatch or Invalid Method Calls**: Calling array or string methods on non-array or non-string values (e.g. `items.filter(...)` when `items` is initialized to `null`).
- **Referencing Undefined State Variables**: Referencing a state variable in a computed expression that was not declared in the component's `<state>` block or instance state.

**Resolution:** To resolve this error:

1. **Use Optional Chaining (`?.`)**: Protect nested property accesses against `null` or `undefined` values during initial component renders.
2. **Provide Fallback Values**: Use logical OR (`||`) or nullish coalescing (`??`) operators to ensure computed getters always return a valid safe default.
3. **Initialize Reactive State**: Ensure all reactive state variables referenced by computed properties are explicitly declared in the `<state>` tag with appropriate initial types (e.g. `items="[]"`, `user="null"`).

**Incorrect**

Accessing nested properties on an uninitialized state object:

```html
<state user="null" />

<!-- ❌ Throws AVX_R05: Cannot read properties of null (reading 'firstName') -->
<computed name="userFullName" value="user.firstName + ' ' + user.lastName" />
```

Calling array methods on an uninitialized state property:

```html
<state searchResults="null" />

<!-- ❌ Throws AVX_R05: searchResults.filter is not a function -->
<computed name="activeResults" value="searchResults.filter(item => item.active)" />
```

**Correct**

Using optional chaining and fallback defaults:

```html
<state user="null" />

<!-- ✅ Safe evaluation: returns fallback 'Guest' when user is null -->
<computed name="userFullName" value="user ? (user.firstName + ' ' + user.lastName) : 'Guest'" />
```

Initializing state with empty collections:

```html
<state searchResults="[]" />

<!-- ✅ Safe evaluation: empty array permits array methods without throwing -->
<computed name="activeResults" value="searchResults ? searchResults.filter(item => item.active) : []" />
```

**Defensive Coding Example**

```html
<state profile="null" />

<computed 
  name="avatarUrl" 
  value="profile?.avatar ?? '/images/default-avatar.png'" 
/>
```

<span id="avx_r06" class="avx-code-anchor"></span>

### AVX_R06 — ROUTER_GUARD_DENIED

**Warning Message**

```text
[AVX_R06] Navigation guard denied transition to route "{0}".
```

**Cause:** This warning is emitted at runtime when a route navigation guard explicitly denies a route transition. In Avenx-JS, navigation guards (`AvenxGuard` classes with a `canActivate(to, from)` method, inline guard functions, or `router.beforeEach()` hooks) control access to protected routes. When a guard returns `false` or returns a control object `{ cancel: true }`, the router halts the navigation sequence, leaves or restores the previous route, and logs **AVX_R06**.

This typically happens for a few common reasons:

- **Authentication / Authorization Failure**: An unauthenticated user attempts to navigate to a protected page (e.g. `#/admin`), and the authentication guard returns `false`.
- **Falsy Return Value**: A guard function inadvertently returns `null`, `0`, or `false` instead of returning `true` when access is intended to be permitted.
- **Explicit Cancellation**: A guard returns `{ cancel: true }` without specifying `silent: true`.

**Resolution:** To resolve or properly handle this warning:

1. **Verify Guard Logic**: Ensure `canActivate(to, from)` returns `true` when all criteria are met.
2. **Use Redirects Instead of Hard Denial**: To provide a seamless user experience, return a redirect path string (e.g. `'/login'`) or a redirect descriptor `{ redirect: '/login', query: { from: to.hash } }` rather than simply returning `false`.
3. **Use Silent Cancellation**: If the navigation cancellation is intentional and expected (e.g. an unsaved changes confirmation dialog where the user chooses to stay), return `{ cancel: true, silent: true }` to cancel the navigation without emitting **AVX_R06**.

**Incorrect**

Returning `false` on unauthorized access without redirecting the user:

```javascript
import { AvenxGuard } from 'avenx-core/runtime';

export class AuthGuard extends AvenxGuard {
  canActivate(to, from) {
    const isLoggedIn = Boolean(localStorage.getItem('authToken'));
    if (!isLoggedIn) {
      // ❌ Returns false: stops transition and logs AVX_R06 warning, but leaves user on a dead-end
      return false;
    }
    return true;
  }
}
```

**Correct**

Returning a redirect path or control object to guide the user:

```javascript
import { AvenxGuard } from 'avenx-core/runtime';

export class AuthGuard extends AvenxGuard {
  canActivate(to, from) {
    const isLoggedIn = Boolean(localStorage.getItem('authToken'));
    if (!isLoggedIn) {
      // ✅ Redirects unauthenticated users to the login route with return target
      return {
        redirect: '/login',
        query: { redirect: to.hash }
      };
    }
    return true;
  }
}
```

**Defensive Coding Example**

Implementing silent cancellation and granular navigation control:

```javascript
import { AvenxGuard } from 'avenx-core/runtime';

export class UnsavedChangesGuard extends AvenxGuard {
  canActivate(to, from) {
    const formIsDirty = window.__formIsDirty;

    if (formIsDirty) {
      const confirmLeave = window.confirm('You have unsaved changes. Leave this page anyway?');
      if (!confirmLeave) {
        // ✅ Cancels navigation cleanly without emitting console warnings
        return { cancel: true, silent: true };
      }
    }

    return true;
  }
}
```

<span id="avx_r07" class="avx-code-anchor"></span>

### AVX_R07 — ROUTER_GUARD_ERROR

**Error Message**

```text
[AVX_R07] Navigation guard threw an error during evaluation for route "{0}": {1}
```

**Cause:** This error is emitted at runtime when an unhandled JavaScript exception is thrown or an unhandled Promise rejection occurs during the execution of a navigation guard (`canActivate()`), a global guard (`router.beforeEach()`), or a route after-hook (`router.afterHooks`). When an exception occurs inside a guard, Avenx-JS catches the error, logs **AVX_R07** to prevent an uncaught runtime crash, and automatically aborts the route transition to protect the application from entering an unstable state.

This typically happens for a few common reasons:

- **Unhandled API / Network Errors**: An asynchronous guard fetches user permissions from a backend endpoint without wrapping the call in a `try...catch` block.
- **Null or Undefined Property Access**: Accessing properties on uninitialized state or missing objects inside `canActivate(to, from)` (e.g. `authBridge.user.role` when `user` is `null`).
- **Synchronous Exceptions**: Throwing an explicit `Error` or invoking non-existent utility functions within the guard logic.

**Resolution:** To resolve this error:

1. **Wrap Asynchronous Logic in `try...catch`**: Always catch network errors, failed authentication tokens, or rejected promises inside async guards.
2. **Defensive Property Access**: Use optional chaining (`?.`) and nullish coalescing (`??`) when inspecting user profiles, permissions, or route parameters.
3. **Return Fallback Actions**: When an error is caught, return a fallback redirect (e.g. `return '/error'` or `return '/login'`) rather than letting the exception bubble up.

**Incorrect**

Unprotected property access and unhandled API fetch inside a guard:

```javascript
import { AvenxGuard } from 'avenx-core/runtime';

export class AdminGuard extends AvenxGuard {
  async canActivate(to, from) {
    // ❌ If the API call fails or user is null, unhandled exception emits AVX_R07
    const response = await fetch('/api/user/me');
    const data = await response.json();

    // ❌ TypeError if data.permissions is undefined
    return data.permissions.includes('admin');
  }
}
```

**Correct**

Guarding against exceptions with `try...catch` and safe navigation fallbacks:

```javascript
import { AvenxGuard } from 'avenx-core/runtime';

export class AdminGuard extends AvenxGuard {
  async canActivate(to, from) {
    try {
      const response = await fetch('/api/user/me');
      if (!response.ok) {
        return { redirect: '/login' };
      }

      const data = await response.json();
      const hasAdminRole = data?.permissions?.includes('admin') ?? false;

      if (!hasAdminRole) {
        return { redirect: '/unauthorized' };
      }

      return true;
    } catch (err) {
      console.error('Guard evaluation failed:', err);
      // ✅ Return fallback redirect rather than throwing
      return { redirect: '/error' };
    }
  }
}
```

**Defensive Coding Example**

Global navigation guard with timeout protection and exception handling:

```javascript
import { AvenxApp } from 'avenx-core/runtime';

const app = new AvenxApp({ target: '#app' });

const router = app.initRouter({
  '/': 'Home',
  '/dashboard': { page: 'Dashboard', guards: [AdminGuard] }
});

router.beforeEach(async (to, from) => {
  try {
    // Perform global telemetry or auth checks safely
    if (to.hash.startsWith('#/protected')) {
      const sessionValid = await checkSessionTimeout();
      if (!sessionValid) {
        return { redirect: '/login' };
      }
    }
    return true;
  } catch (error) {
    console.error('Global guard error:', error);
    return { redirect: '/login' };
  }
});
```

<span id="avx_r09" class="avx-code-anchor"></span>

### AVX_R09 — EVENT_HANDLER_ERROR

**Error Message**

```text
[AVX_R09] Event handler execution failed for statement "{0}". Error: {1}
[Context] Element: <{TAG}>, Event: '{type}'
```

**Cause:** This error is raised at runtime by `EventExecutor` (`lib/core/events/eventExecutor.js`) when an inline event handler expression (e.g. `@click="handleSubmit"`, `@input="onQueryChange(event)"`) throws an unhandled JavaScript exception during execution.

To streamline debugging in complex component hierarchies, `EventExecutor` captures diagnostic metadata from the triggering DOM event, wraps the underlying error in an internal `AvenxEventExecutionError`, and outputs:
- **`Statement`**: The exact handler expression or action method string defined in the template.
- **`Error`**: The root cause exception message and stack trace.
- **`Context`**: The triggering element's tag name (e.g. `<BUTTON>`, `<FORM>`) and the event type (e.g. `'click'`, `'submit'`).
- **`Component Context`**: The originating component instance and source location if diagnostic logging is enabled.

This typically happens for a few common reasons:

- **Undefined Method or Property Reference**: Calling a method or accessing a property that does not exist on the component instance or active state.
- **Runtime Exceptions in Action Methods**: An unhandled exception occurs inside a component method invoked by an event (e.g. accessing properties of `null` or `undefined`).
- **Invalid Event Argument Passing**: Passing invalid arguments in inline expressions (e.g. `@click="deleteItem(item.id)"` where `item` is `null`).

**Resolution:** To resolve this error:

1. Inspect the context metadata (`Element: <TAG>`, `Event: 'type'`) and statement string in the console output to pinpoint the failing template binding.
2. Ensure the method referenced in `@eventName="methodName"` is declared in the component's `actions` or instance methods.
3. Protect against uninitialized state values inside action methods using optional chaining (`?.`) and safe default values.
4. Wrap asynchronous operations (such as form submission network requests) inside `try...catch` blocks.

**Incorrect**

Accessing nested properties of null state inside an event callback:

```html
<state user="null" />

<action name="saveUser">
  // ❌ Throws TypeError: Cannot read properties of null (reading 'name')
  console.log("Saving user:", user.name.toUpperCase());
</action>

<!-- ❌ Emits AVX_R09 with Context: Element: <BUTTON>, Event: 'click' -->
<button @click="saveUser()">Save User</button>
```

**Correct**

Safely validating state before performing operations:

```html
<state user="null" />

<action name="saveUser">
  if (!user || !user.name) {
    console.warn("Cannot save: User data is not loaded yet.");
    return;
  }
  console.log("Saving user:", user.name.toUpperCase());
</action>

<!-- ✅ Safe event handler execution -->
<button @click="saveUser()">Save User</button>
```

**Defensive Coding Example**

Handling asynchronous operations and capturing user feedback in action handlers:

```html
<state isLoading="false" errorMessage="null" />

<action name="handleFormSubmit" args="event">
  event.preventDefault();

  try {
    isLoading = true;
    errorMessage = null;

    const formData = new FormData(event.target);
    const payload = Object.fromEntries(formData.entries());

    if (!payload.email) {
      throw new Error("Email address is required.");
    }

    await submitFormData(payload);
  } catch (err) {
    errorMessage = err.message || "Failed to submit form. Please try again.";
    console.error("[Form Error]", err);
  } finally {
    isLoading = false;
  }
</action>

<form @submit="handleFormSubmit(event)">
  <input name="email" type="email" placeholder="Enter your email" required />
  <button type="submit" :disabled="isLoading">Submit</button>
  <p class="error" data-ax-show="Boolean(errorMessage)">{{ errorMessage }}</p>
</form>
```

<span id="avx_r18" class="avx-code-anchor"></span>

### AVX_R18 — REACTIVITY_LOOP_DETECTED

**Error Message**

```text
[AVX_R18] Circular reactive update chain detected{0}. Update chain aborted to prevent infinite loop:
{1}
```

The message template comes directly from the runtime registry. Placeholder `{0}` is an optional boundary/context suffix (for example, `" (synchronous watcher cycle)"`), and `{1}` is the formatted causation chain followed by the reason the chain was aborted.

**Diagnostic Output Example (Browser Console)**

```text
[Avenx Error] [AVX_R18] Circular reactive update chain detected. Update chain aborted to prevent infinite loop:
  Counter -> Stats -> Counter

Execution aborted to prevent browser freeze.
```

**Cause:** This error is logged at runtime by the reactivity scheduler (`lib/core/reactive/scheduler.js`) — with additional synchronous-cascade guards in `lib/core/reactive/watcher.js` — when a circular reactive update chain (A → B → A) is detected before the browser main thread freezes. The related `<@deadlock>` boundary machinery lives in `lib/core/renderer/deadlockManager.js`.

This is triggered when:
- The global reactive update scheduler exceeds its configured maximum recursive flush passes (`maxFlushCount`, default `25`), or a single job runs more than `min(10, maxFlushCount)` times within one flush session.
- A synchronous watcher cascade exceeds its fixed depth ceiling, or a synchronous watcher re-enters itself.

> **Note:** The `<@deadlock>` boundary attribute `maxDepth` is compiled to a `data-ax-deadlock-depth` attribute for compatibility but is **not** read by the scheduler at runtime. The active global threshold is `maxFlushCount`, set with `setSchedulerMaxFlushCount()`. See the [<@deadlock> guide](/core-concepts/deadlock/) for the current attribute behavior.

**Reading the Causation Chain:**
The `{1}` portion of the message contains an execution-history trace such as `Counter -> Stats -> Counter`. Each hop is the name (or id) of a job in the scheduler's execution history — typically a component update, a `$watch` handler, or a bridge listener — and the repeated name at both ends marks the link that closed the cycle. The chain is a best-effort summary of recent execution history, not a guaranteed dependency graph, so map each hop back to the watcher, bridge action, or computed property with that name.

**Common Root Causes:**
- **Cross-Bridge Ping-Pong:** Two components or bridges modifying each other's state synchronously within reactive watchers or bridge listeners.
- **Self-Mutating Watchers:** A `$watch` handler directly mutating the reactive source property it is listening to.
- **Computed Property Side Effects:** A computed property containing a hidden write side-effect to a reactive state source.

**Resolution & Recovery:** To resolve this error:

1. **Inspect Causation Trace:** Map each hop back to the originating watcher, bridge action, or computed property and remove synchronous mutations.
2. **Break Synchronous Update Chains:** Defer secondary mutations using `queueMicrotask()` or `setTimeout()`, or derive calculated values via pure `<computed>` properties instead of watchers.
3. **Configure `<@deadlock>` Boundaries:** Wrap fragile or dynamic component subtrees with `<@deadlock action="fallback">` to catch update deadlocks locally and render fallback UI.
4. **Tune Scheduler Limits:** For legitimate deep recursive graphs, adjust the global threshold via `setSchedulerMaxFlushCount(n)` (default `25`), or subscribe to recovery events using `onSchedulerDeadlock()`. Both are exported from `avenx-core/runtime`.
5. **Enable Verbose Debugging:** Set `debug.debugReactivity = true` in `avenx.config.json` to log granular dependency-tracking traces in the console.
6. See the [<@deadlock> guide](/core-concepts/deadlock/) for boundary details and best practices.

**Incorrect**

```javascript
// Component causing immediate circular cycle A -> A
export default {
  watch: {
    count(newVal) {
      // ❌ Mutating the watched property synchronously inside its own watcher
      this.state.count = newVal + 1;
    }
  }
};
```

**Correct**

```javascript
// ✅ Using a computed property instead of self-mutating watcher
export default {
  computed: {
    displayCount() {
      return this.state.count + 1;
    }
  }
};
```

**Defensive Example with `<@deadlock>` and Global Hooks**

```html
<!-- ✅ Scoped boundary catches cycle and renders fallback instead of halting application -->
<@deadlock name="realtimeMetrics" maxDepth="50" action="fallback">
  <RealtimeMetricsChart/>
  <@fallback as="error">
    <div class="metrics-error">
      <p>Metrics loop intercepted: {{ error.message }}</p>
    </div>
  </@fallback>
</@deadlock>
```

```javascript
import { onSchedulerDeadlock, setSchedulerMaxFlushCount } from 'avenx-core/runtime';

// Raise the global recursive-flush threshold above the default of 25.
setSchedulerMaxFlushCount(40);

// The handler receives a single event object.
const unsubscribe = onSchedulerDeadlock((event) => {
  console.error(`[Deadlock Telemetry] Cycle detected: ${event.cyclePath}`, {
    triggeringJobId: event.triggeringJobId,
    executionHistory: event.executionHistory,
  });
});

// A scheduler cycle renders a boundary's fallback only when you trip it explicitly:
onSchedulerDeadlock((event) => {
  metricsPanel.$tripDeadlockBoundary('realtimeMetrics', {
    message: `Reactive cycle detected: ${event.cyclePath}`,
  });
});
```

---

<span id="avx_r25" class="avx-code-anchor"></span>

### AVX_R25: TraceUnreadable

**Error Message:**  
`AVX_R25: TraceUnreadable - A trace file could not be read by this version of Avenx.`

**Cause:**
- The trace was produced by a newer `avenx-core` than the one reading it.
- The file is not a trace, or was truncated while being written.

**Resolution:**
- Upgrade `avenx-core` to a version that understands this trace format version.
- Re-record the session with `avenx serve --trace`.

**Incorrect Code / Scenario:**  
Attempting to read a trace recorded with a newer version using an older CLI.

**Correct Code / Scenario:**  
Update Avenx and re-run the trace.

**Cross-link:** See [Avenx Trace](/core-concepts/trace/) for details on recording and replaying traces.

---

<span id="avx_r26" class="avx-code-anchor"></span>

### AVX_R26: TraceNotDeterministic

**Error Message:**  
`AVX_R26: TraceNotDeterministic - A best-effort trace was replayed without explicitly accepting that it may not reproduce.`

**Cause:**
- The recording detected something replay cannot reproduce: an unattributed state write, a polling resource, a value that could not be serialized, or a redacted input.
- The recording buffer filled up and dropped its oldest nodes.

**Resolution:**
- Run `avenx trace view <id>` to see which reasons were recorded.
- Remove the source of non-determinism — move timer-driven state changes into an action, or drop `pollInterval` — and record again.
- Pass `{ allowBestEffort: true }` to `replay()` to run it anyway; the result reports what diverged instead of claiming a pass.

**Incorrect Code / Scenario:**  
Replaying a trace with timers or external requests that produce different results each run.

**Correct Code / Scenario:**  
Ensure all state changes happen inside actions that are deterministic and recorded, and use `allowBestEffort` if you intend to accept possible divergence.

**Cross-link:** See [Avenx Trace](/core-concepts/trace/) for deterministic replay guidelines.

---

<span id="avx_r27" class="avx-code-anchor"></span>

### AVX_R27: TraceReplayDiverged

**Error Message:**  
`AVX_R27: TraceReplayDiverged - Replaying a trace produced different state or DOM changes than the recording.`

**Cause:**
- Application code changed since the trace was recorded — which is exactly what a regression test is for.
- Something outside the sandbox boundary took part in the original run: a bridge reading `Date.now()`, a timer, or a request made outside a `<resource>`.
- The recorded event target could not be found in the replayed DOM.

**Resolution:**
- Read the divergence report: it names the step and the first recorded and replayed operation that differ.
- If the change was intended, re-record the trace and re-export the test.
- If it was not, the divergence is the bug the trace was meant to catch.

**Incorrect Code / Scenario:**  
Changing the behavior of an action after recording a trace, then replaying expecting it to pass.

**Correct Code / Scenario:**  
After intentional changes, re-record the trace; otherwise, fix the bug that caused the divergence.

**Cross-link:** See [Avenx Trace](/core-concepts/trace/) for regression testing with traces.

---

<span id="avx_r28" class="avx-code-anchor"></span>

### AVX_R28: TraceReplayFailed

**Error Message:**  
`AVX_R28: TraceReplayFailed - A replay could not be set up.`

**Cause:**
- `replay()` was called without a `mount()` option.

**Resolution:**
- Pass a `mount()` function that constructs and mounts the application, and returns the context your assertions need.

**Incorrect Code / Scenario:**  
Calling `replay(trace)` with no mount function.

**Correct Code / Scenario:**  
Call `replay(trace, { mount: () => { /* mount app and return context */ } })`.

**Cross-link:** See [Avenx Trace](/core-concepts/trace/) for the replay API.

---

<span id="avx_r29" class="avx-code-anchor"></span>

### AVX_R29 — TRANSACTION_REWIND_FAILED

**Error Message**

```text
Rewind of the atomic action "{0}" left {1} path(s) unrestored:
{2}
The "{3}" conflict policy refuses to overwrite a value the transaction did not write. Everything else it journaled was restored.
```

**Cause:** A rewind could not restore every path it journaled. Usually because another transaction, or ordinary code, wrote the same path after this transaction did — the `safe` policy will not overwrite a value it did not write. Less often: a collection grew past `rewind.maxSnapshotItems`, so no savepoint was kept, or a setter threw while the value was being put back.

**Resolution:**

1. Read the report: it names each path, the value the transaction wrote, and the value found instead.
2. Check the build output for [AVX_W44](#avx_w44--transaction_overlap) — an overlap between two atomic actions is the usual cause, and it is reported before you ship.
3. Raise `rewind.maxSnapshotItems` in `avenx.config.json` if a large collection was the reason.
4. Set `onConflict="force"` on the action if this transaction should win regardless.

**Example**

```text
[AVX_R29] Rewind of the atomic action "PostCard.like" left 1 path(s) unrestored:
  post.likes — wrote 5, found 6
```

See the [Avenx Rewind guide](/core-concepts/rewind) for the full model.

<span id="avx_c34" class="avx-code-anchor"></span>

### AVX_C34 — COMPILER_INVALID_DEFER_TRIGGERS

A `<@defer when="...">` list contains an expression, an empty entry or a repeated
subscription. Use unique subscription triggers separated by semicolons:
`idle`, `visible`, `hover`, `click`, `interaction`, `timer(n)` or `n ms`.
Equivalent duration spellings such as `timer(100)` and `100 ms` are duplicates.

Keep a reactive condition as the only value, for example `when="rows.length"`.
The diagnostic includes the block's complete `when` value and the offending
entry. See [Multiple Triggers](/core-concepts/defer/#multiple-triggers).
`avenx check --fix` removes empty and repeated entries.

<span id="avx_c35" class="avx-code-anchor"></span>

### AVX_C35 — COMPILER_DECLARATION_MISSING_ATTRIBUTE

A `<state>` or `<computed>` tag has a body, a `<computed>` has no `name` or
`value` attribute, or an `<action>` or `<resource>` has no `name` attribute (or
an empty one). `<state>` and `<computed>` read their values from attributes
only, so a body is never read. A body is refused even on a tag that also has its
attributes, so its text cannot be silently ignored. An `<action>` is called, and
a `<resource>` is read, only by its `name`, so without one the whole block,
including a resource's fetch, would be dropped.

Write a computed as `<computed name="doubled" value="a * 2" />`, and write state
as attributes, for example `<state a="2" />`. Give an action the name the
template calls, `<action name="clearStorage">localStorage.clear();</action>` for
`@click="clearStorage()"`, and a resource the name the template reads,
`<resource name="users">…</resource>` for `{{ users }}`. The diagnostic names
the tag, the component and the problem, and points at the tag's line.

An `<action name="save"></action>` with an empty body is a different mistake and
is not refused here.

This is a breaking change for components that already contained a body on these
tags. Such a component used to build, and now fails. Delete the body, or move its
code into a `value` attribute. The same holds for a nameless `<action>` or
`<resource>`: it used to build with its body silently dropped, and now fails
until it is given a name.

<span id="avx_c36" class="avx-code-anchor"></span>

### AVX_C36 — COMPILER_INVALID_BIND_TARGET

`data-ax-bind` needs a control that can send edits back to state. Use an
`<input>`, `<textarea>` or `<select>`. For inline text, put
`contenteditable="true"` or `contenteditable="plaintext-only"` on the bound
element itself. A bare `contenteditable` or an empty value also enables editing.
The element must be able to contain text.

For read-only output, replace the binding with an interpolation such as
`<p>{{ title }}</p>`. Older builds silently ignored the binding on a
non-editable element.

<span id="avx_c37" class="avx-code-anchor"></span>

### AVX_C37 — COMPILER_CONFLICTING_EVENT_MODIFIERS

An event binding combines mutually exclusive modifiers: either `.outside` with
`.self`, or `.window` with `.document`.

- `.outside` listens on `document` for targets outside the element and its
  portalled descendants, while `.self` only fires when the target is the element
  itself — the two conditions cannot both hold.
- `.window` attaches the listener to `window` and `.document` attaches it to
  `document` — a single binding can only target one of them.

Use `.outside` on the panel or dialog element (or `.self` on a wrapping backdrop
element), and pick either `.window` or `.document` for global listeners.

<span id="avx_c38" class="avx-code-anchor"></span>

### AVX_C38 — COMPILER_INVALID_SWITCH_BRANCH

A `<@switch>` block has an invalid branch structure: `<@default>` is not the
last branch, more than one `<@default>` is present, `<@switch>` has no subject
expression, or a `<@case>` has no match expression.

Place at most one `<@default>` branch last inside `<@switch>`, and give every
`<@switch>` a subject expression and every `<@case>` at least one expression.

<span id="avx_c39" class="avx-code-anchor"></span>

### AVX_C39 — COMPILER_ORPHAN_SWITCH_BRANCH

A `<@case>` or `<@default>` tag appears outside any `<@switch>` block.

Move the branch directly inside a `<@switch subject>...</@switch>` block.

<span id="avx_c40" class="avx-code-anchor"></span>

### AVX_C40 — COMPILER_INVALID_EVENT_TIMING

A `.debounce` or `.throttle` event modifier has no usable delay, or a binding has
more than one of them. The runtime would otherwise ignore the modifier and run the
handler on every event.

```html avenx-build expect=AVX_C40
<state saves="0" />
<button @click.debounce="saves = saves + 1">Save</button>
```

These are refused as well: `.debounce(-1)`, `.debounce(1.5)`, `.debounce(300ms)`,
`.debounce( 300 )` with spaces, and `.debounce(300).throttle(100)` on one binding.

Write one literal delay in whole milliseconds, from 1 to 2147483647, directly after
the modifier. For a delay that changes at run time, use a
[watcher](/core-concepts/reactivity/) with its `debounce` or `throttle` option.

<span id="avx_c41" class="avx-code-anchor"></span>

### AVX_C41 — COMPILER_INVALID_BIND_MODIFIER

A modifier on `data-ax-bind` does not exist, or has no meaning on the control it is
written on. Ignoring it would leave state with a value you asked not to get.

```html avenx-build expect=AVX_C41
<state size="1" />
<select aria-label="Size" data-ax-bind.number="size">
  <option value="1">Small</option>
  <option value="2">Large</option>
</select>
```

- The modifiers are `.number`, `.trim` and `.lazy`. Event modifiers such as
  `.prevent` or `.debounce(300)` belong on an `@event` listener beside the binding.
- `.number` works where the user types the number. It is refused on selects,
  checkboxes, radio buttons, file, color, email, url and date or time inputs, and on
  `contenteditable` elements. Convert the bound string in a `<computed>` value or an
  action instead.
- `.lazy` is refused on a `contenteditable` element, because it fires no `change`.

See [Modifiers](/core-concepts/templates/#modifiers-number-trim-and-lazy) for what
each control supports.

<span id="avx_r39" class="avx-code-anchor"></span>

### AVX_R39 — ROUTER_UNAVAILABLE

The router capability was not linked, but the application called `initRouter()`
or accessed a component's `$router` / `$route` without an active router.

`avenx build` detects routing in pages, guards and application modules and links
it automatically. Development builds always install it. With an external
bundler, or an API name constructed dynamically, import the installer before
using routing:

```js
import 'avenx-core/runtime/router';
import { AvenxApp } from 'avenx-core/runtime';
```

Installing the capability makes `app.initRouter()` available; the application
still needs to initialize its route table before navigating.

<span id="avx_r40" class="avx-code-anchor"></span>

### AVX_R40 — PORTAL_TARGET_NOT_FOUND

A `<@portal>` block's `to` or `:to` selector matched no element in `document` when the portal activated, so its content could not be mounted.

**Causes:**
- A selector such as `to="#overlays"` was omitted from `index.html` or not mounted yet.
- A dynamic `:to` expression evaluated to an empty string or invalid CSS selector.

**Fix:** Add the target container to `index.html` (or ensure it renders before the portal activates), or use `to="body"`.

<span id="avx_r41" class="avx-code-anchor"></span>

### AVX_R41 — FILE_INPUT_REFUSED

**Warning Message**

```text
Only the user can fill the file input bound to "{0}". Assign [] or null to clear it.
```

**Cause:** State bound to an `<input type="file">` with `data-ax-bind` was set to something other than `[]`, `null` or the files the user selected. A string, a single `File`, a filtered copy of the array and an array changed in place all cause it. Browsers only let a page clear a file input. The warning appears once per assignment.

**Resolution:** Assign `[]` or `null` to clear the input. To edit a list of files, copy each selection into a separate state key and change that one. See [File inputs](/core-concepts/templates/#file-inputs).

<span id="avx_r42" class="avx-code-anchor"></span>

### AVX_R42: VIRTUAL_LIST_INVALID_PROPS

**Warning Message**

```text
Invalid <VirtualList> configuration: {0}
```

**Cause:** A `<VirtualList>` received an `orientation` value other than `"vertical"` or `"horizontal"`, or received both `item-height` (`itemHeight`) and `item-width` (`itemWidth`). The component does not throw; it warns once per distinct problem, falls back to `"vertical"` for an unknown orientation, and ignores the size prop that does not match the active orientation.

**Resolution:** Set `orientation` to `"vertical"` (the default) or `"horizontal"`. Pass only `item-height` for vertical lists or only `item-width` for horizontal lists.

<span id="avx_r43" class="avx-code-anchor"></span>

### AVX_R43 — ROUTE_REMOUNT_KEEP_ALIVE

**Error Message**

```text
Route "{0}" sets remountOnParams, but its page is kept alive. Remove one, or set keepAlive: false on the route.
```

**Cause:** A route sets `remountOnParams`, which discards the page when a path parameter changes, while `keepAlive` applies to it, which keeps the page. `keepAlive` may be set on the route or for every route in the router options. The error is thrown when the router is created.

**Resolution:** Remove one of the two. If `keepAlive` comes from the router options, set `keepAlive: false` on this route. See [In-Place Parameter Updates](/core-concepts/routing/#7-in-place-parameter-updates).

<span id="avx_r44" class="avx-code-anchor"></span>

### AVX_R44 — VALIDATION_RULE_INVALID

**Error Message**

```text
Cannot register validation rule "{0}": {1}.
```

**Cause:** `app.validationRule(name, rule)` cannot register the rule. The message gives the reason: the name is empty or contains a space, `|`, `:` or a brace; it belongs to a built-in rule; the rule is not a function; or another function is registered under the name. Case is ignored, so `unique` and `Unique` are one name.

**Resolution:** Choose a name of its own for each rule and register it once, before mounting. See [Custom Validation Rules](/core-concepts/form-validation/#custom-validation-rules).

<span id="avx_r45" class="avx-code-anchor"></span>

### AVX_R45 — VALIDATION_RULE_FAILED

**Warning Message**

```text
Validation rule "{0}" gave no verdict for field "{1}": {2}
```

**Cause:** A rule registered with `app.validationRule()` threw, its promise rejected (a failed request, for example), or it returned something other than `true`, `false` or a message. The value is neither valid nor invalid: the field's `error` holds the reason, `errors` stays empty, and the form is not submittable.

**Resolution:** Show the `error` and offer a retry with `this.$validate()`. If the message says `received undefined`, a path of the rule has no `return`. See [When a request fails](/core-concepts/form-validation/#when-a-request-fails).

<span id="avx_r38" class="avx-code-anchor"></span>

### AVX_R38 — PAGE_MOUNT_POINT_OWNER_UNMOUNTED

**Warning Message**

```text
A nested component ({0}) was skipped because the component whose template it is written in is not mounted, so it does not render.
```

**Cause:** A component is written inside another component's template, and that owning component is not mounted, so the nested component has no scope to resolve its props in. The owning component is reported separately, so this warning points at the chain rather than the cause.

**Resolution:** Fix why the owning component did not mount, such as a missing registration or a dynamic component expression that did not resolve. The nested component mounts once its owner does.

<span id="avx_r36" class="avx-code-anchor"></span>

### AVX_R36 — COMPONENT_NESTING_LIMIT

**Error Message**

```text
[AVX_R36] Child components are still being mounted after {0} passes, so mounting stopped and anything deeper is not on the page.
```

**Cause:** Mounting a child renders its template, which can introduce mount points of its own, so a page reconciles children in repeated passes until a pass mounts nothing new. Each pass reaches one level deeper, and the page stops after 50 passes. Reaching the limit means one of two things:

- **A component renders itself**, directly or through a cycle (`<TreeNode>` rendering `<TreeNode>` with no base case, or `A` rendering `B` rendering `A`). This is almost always the cause.
- **The tree genuinely nests components more than 50 levels deep.**

The page does not throw. It logs this error and keeps everything it mounted, so the levels above the limit render normally and anything below it is missing from the page.

**Resolution:**

1. Look for a component whose template renders its own tag, directly or through another component, and give the recursion a base case (for example, render children only when the node has any).
2. Otherwise flatten the tree, or render the deeper levels from a page instead of from nested components.

See [Nesting Components](/core-concepts/components#nesting-components) for how child mounting works.

<span id="avx_r37" class="avx-code-anchor"></span>

### AVX_R37 — COMPILED_TEMPLATE_ENVIRONMENT_UNSUPPORTED

**Error Message**

```text
[AVX_R37] <Tile> cannot render in this environment: there is no usable DOM in this environment (no document, or document.createElement is unavailable), so its skeleton could not be parsed at all, and the string renderer it falls back to is not in this bundle.
```

**Cause:** A compiled component prepares its template's skeleton against the DOM. In an environment with no usable DOM — the common case is a test runner in its default `node` environment (Vitest's default), or a minimal DOM mock whose parser reshapes the skeleton past the compiler's markers — the skeleton cannot be prepared, so the component falls back to the string renderer. When the bundle does not contain that renderer (the normal case when every template compiled, so nothing linked it), this error is what the fallback raises. The bundle is not mislinked: the same bundle renders where a usable DOM exists, which is what distinguishes this code from AVX_R34.

**Resolution:**

1. Run the component in a browser, or give the test runner a DOM environment. For Vitest, install `happy-dom` or `jsdom` and set `test: { environment: 'happy-dom' }` in the Vitest config.
2. If a DOM mock is in use, replace it with a complete DOM implementation (happy-dom, jsdom, or a real browser) whose parser preserves the compiled skeleton.
3. Do not rebuild from a clean `dist/` for this code, and do not file it as a compiler defect — nothing about the build is wrong.

<span id="avx_w77" class="avx-code-anchor"></span>

### AVX_W77 — COMPILER_RECONCILIATION_MARKER

**Cause:** A template explicitly writes `data-ax-static`, `data-ax-key`, or
`data-ax-skip`. These attributes are compiler and renderer bookkeeping, not a
supported way to control template updates. The warning names the attribute and
the element that carries it, including bare attributes and `="true"` forms.

**Resolution:** Remove `data-ax-static` and `data-ax-skip`; the compiler
identifies static subtrees and the renderer manages skipping. For list identity,
write a `key` expression on `<@for>` instead of `data-ax-key`.

The check runs on authored markup before compiler-generated markers are added,
so normal static subtree optimization and keyed lists do not warn. This warning
does not change rendering. To silence intentional usage, set
`"warnings": { "AVX_W77": "off" }` in `avenx.config.json`; use `"error"` to reject it.

<span id="avx_w82" class="avx-code-anchor"></span>

### AVX_W82 — COMPILER_COMPONENT_UNKNOWN_EVENT

**Cause:** A template listens on a component tag for an event that the component never emits:

```html avenx-build kind=component name=child
<!-- child.component.js -->
<action name="fire">
  this.$emit('saved', { ok: true });
</action>

<div><button @click="fire()">save</button></div>
```

```html avenx-build=component-events kind=page name=home expect=AVX_W82
<!-- home.page.js -->
<action name="onSaved">console.log("Saved");</action>

<div>
  <Child @saved="onSaved()" />
  <Child @save="onSaved()" />  <!-- AVX_W82: Child never emits "save" -->
</div>
```

Avenx has no event declaration: a component emits whatever names it passes to `$emit('…')`, and a caller subscribes with `@name` on the component tag. A misspelled or renamed event therefore compiles and registers a handler that never runs. The warning names the caller, the event, the component, and the file and line. It shows up to five of the component’s own emitted names, followed by a count if there are more. If the component emits none of its own, the warning says so. A close match is suggested even if it is outside the displayed list.

**When it stays quiet:** an emitted event bubbles out of the component's root element, so a listener on the component tag hears more than the component's own `$emit` calls. The check accounts for that and reports nothing when it cannot be sure:

- **Native DOM events** (`@click`, `@input`, `@keydown`, `@submit`, …) are never reported. They bubble up from the component's markup to the listener on its tag.
- **Nested components.** An event emitted by a component the child renders, at any depth, or by a component passed into it as slot content, counts as emitted by the child.
- **Emits it cannot read.** A component whose event names are not all literal, such as `this.$emit(name)`, or that calls `dispatchEvent`, is exempt. Atlas records the reason as a `dynamic-emit` entry in `unresolved`. The same applies when the component renders a tag Atlas cannot resolve.
- **Unknown and unregistered components.** A tag that names no component is reported as `AVX_W46`, and a component the application never registers (which renders nothing) as `AVX_W56`. Neither is reported again here.

**Resolution:** Fix the spelling to match the name the component passes to `$emit`, or remove the listener if the component no longer emits that event. To silence this warning, set `"warnings": { "AVX_W82": "off" }` in `avenx.config.json`; use `"error"` to fail the build instead.

<span id="avx_w87" class="avx-code-anchor"></span>

### AVX_W87 — COMPILER_MISPLACED_FOR_ATTRIBUTE

**Cause:** A template writes `data-ax-for` on an ordinary element (such as `<li>` or `<div>`) instead of `<template>`. Because the runtime only processes `data-ax-for` on `<template>` elements generated by compiler lowering, the attribute is ignored on other elements and list variables evaluate as `undefined`.

**Resolution:** Replace the element attribute with `<@for item in items>...</@for>`, which is the supported public loop syntax. To silence this warning, set `"warnings": { "AVX_W87": "off" }` in `avenx.config.json`; use `"error"` to reject it.

<span id="avx_w79" class="avx-code-anchor"></span>

### AVX_W79 — COMPILER_UNKNOWN_DEFER_TRIGGER

**Cause:** A `<@defer>` block specifies a `when="..."` trigger that is neither a
known subscription (`idle`, `visible`, `hover`, `click`, `interaction`,
`timer(ms)`, `<n>ms`, `media(query)`) nor a valid expression referencing declared
component state. At runtime, unrecognised triggers fall back to `idle`.

**Resolution:** Replace the `when` value with one of the accepted triggers
(`idle`, `visible`, `hover`, `click`, `interaction`, `timer(ms)`, `<n>ms`,
`media(query)`) or a valid expression. To silence this warning, set
`"warnings": { "AVX_W79": "off" }` in `avenx.config.json`.

<span id="avx_w80" class="avx-code-anchor"></span>

### AVX_W80 — NON_PUBLIC_ENV_REFERENCE

**Warning Message**

```text
process.env.{0} in {1} is not prefixed with AVX_PUBLIC_, so the build does not inline it and it will throw a ReferenceError in the browser.
Only AVX_PUBLIC_* variables are inlined into client bundles; non-public values are never inlined. Rename it to AVX_PUBLIC_{0} if it is safe for the browser, read it at build time, or guard with `typeof process !== "undefined"`. Silence this class with "warnings": { "AVX_W80": "off" } in avenx.config.json.
```

**Cause:** The compiler only inlines `process.env.AVX_PUBLIC_*` references into client-side bundles. Any `process.env.X` or `process.env['X']` reference without the `AVX_PUBLIC_` prefix is left as-is in the compiled output, where `process` is undefined in the browser and throws a `ReferenceError` at runtime.

**Resolution:**

1. If the value is safe to expose in client-side code, rename it to `AVX_PUBLIC_<NAME>` and update the reference to `process.env.AVX_PUBLIC_<NAME>`.
2. If the value is sensitive or server-only, read it at build time (for example in `avenx.config.js` or a build script) instead of inside client code.
3. If the code runs in both Node and the browser, guard the access with `typeof process !== 'undefined'`.
4. To silence this warning, set `"warnings": { "AVX_W80": "off" }` in `avenx.config.json`, or `"error"` to fail the build instead.

**Incorrect**

```js
const token = process.env.SECRET_TOKEN; // ❌ not inlined; emits AVX_W80 and throws in the browser
```

**Correct**

```js
const apiUrl = process.env.AVX_PUBLIC_API_URL; // ✅ inlined at build time
const nodeEnv = typeof process !== 'undefined' ? process.env.NODE_ENV : 'production'; // ✅ guarded
```

<span id="avx_w81" class="avx-code-anchor"></span>

### AVX_W81 — COMPILER_PORTAL_TARGET_MISSING

A static `<@portal to="...">` selector matches no element in `index.html` or any compiled template in the build.

**Cause:** When `index.html` is present on disk and a portal uses a static selector such as `to="#overlays"`, the compiler verifies whether a matching element exists anywhere in `index.html` or the project's templates.

**Resolution:**
1. Add the container element (for example `<div id="overlays"></div>`) to `index.html` or a rendered template.
2. Use `:to="..."` when the target is created dynamically at runtime, or use `to="body"`.
3. To silence this warning, set `"warnings": { "AVX_W81": "off" }` in `avenx.config.json`.

<span id="avx_w86" class="avx-code-anchor"></span>

<span id="avx_w93" class="avx-code-anchor"></span>

### AVX_W93 — COMPILER_DUPLICATE_SWITCH_CASE

A `<@switch>` block lists the same `<@case>` value more than once (including
across comma-separated cases or matching single/double-quoted string literals).
Because `<@switch>` renders only the first matching branch with no fall-through,
the later duplicate branch is unreachable.

Remove the duplicate value or merge shared markup into a single `<@case a, b>`.
Run `avenx explain AVX_W93` for details. To silence this warning intentionally,
set `"warnings": { "AVX_W93": "off" }` in `avenx.config.json`.

### AVX_W86 — COMPILER_SUSPENSE_INVALID_ATTRIBUTE

A `<@suspense>` boundary declared a `delay` or `min-duration` attribute whose value is negative, empty, or non-numeric.

**Cause:** `delay` and `min-duration` accept non-negative numbers of milliseconds (for example `delay="100"` or `min-duration="400"`). The compiler ignores the invalid attribute (defaulting to `0`) and emits this warning with the source file and line.

**Resolution:**

1. Pass a non-negative number in milliseconds such as `delay="100"` or `min-duration="400"`. `avenx check --fix` removes the unit from a value such as `"100ms"`.
2. To silence this warning, set `"warnings": { "AVX_W86": "off" }` in `avenx.config.json`.
