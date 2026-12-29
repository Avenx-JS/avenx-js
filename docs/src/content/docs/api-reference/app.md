---
title: 'AvenxApp API'
description: 'API reference of AvenxApp class, the entry point for registering and mounting applications.'
---

The core coordinator class for your application. It holds mappings of components, pages, active bridges, and handles mounting elements onto the DOM.

## Constructor

```javascript avenx-build
const app = new AvenxApp({ target: '#app' });
```

| Param           | Type     | Description                                                                                                    |
| --------------- | -------- | -------------------------------------------------------------------------------------------------------------- |
| `config.target` | `string` | A valid DOM selector (e.g., `'#app'`) pointing to the root element. Throws exception `[AVX_R01]` if not found. |
| `config.enableProfiling` | `boolean` | Enables browser Performance Timeline marks and measures for component lifecycle work. Default: `false`. |
| `config.keepAliveLimit` | `number` | Maximum number of inactive keep-alive page instances stored in the internal LRU cache. Default: `5`. |
| `config.reducedMotion` | `'respect' \| 'ignore'` | How framework transitions respond to `prefers-reduced-motion: reduce`. `'respect'` applies their final state at once; `'ignore'` keeps them animating. Default: `'respect'`. See [Accessibility & Reduced Motion](/core-concepts/transitions/#accessibility--reduced-motion). |
| `config.logging` | `object` | Configuration applied to the shared runtime `logger` on startup. Accepts `level`, `silent`, `formatter`, `transports`, and `warnHandler`. |
| `config.errorHandler` | `function` | Global error handler callback: `(error: Error, instance: AvenxComponent, info: string) => void`. |
| `config.warnHandler` | `function` | Global warning handler callback: `(message: string, instance: AvenxComponent) => void`. |

### `errorHandler`

Pass a global `errorHandler` function in the `AvenxApp` configuration to capture uncaught runtime exceptions, lifecycle failures, and unhandled template errors across all components:

```javascript avenx-build
const app = new AvenxApp({
  target: '#app',
  errorHandler(error, instance, info) {
    console.error(`[Global Error] in ${instance?.constructor?.name || 'App'} during ${info}:`, error);

    // Send telemetry to external monitoring services (e.g. Sentry, LogRocket, Datadog)
    if (window.Sentry) {
      Sentry.captureException(error, {
        extra: { component: instance?.constructor?.name, lifecyclePhase: info },
      });
    }
  },
});
```

- **Callback Signature**: `(error: Error, instance: AvenxComponent, info: string) => void`
- **`error`**: The thrown `Error` or `AvenxError` instance.
- **`instance`**: The component instance where the exception originated (or `null` if thrown at application root).
- **`info`**: A string describing the execution context (e.g. `'onMount'`, `'onUpdate'`, `'eventHandler'`, `'render'`).

### `warnHandler`

Pass a global `warnHandler` function in the `AvenxApp` configuration (or `logging.warnHandler`) to intercept framework warning codes (e.g. `AVX_W01` to `AVX_W32`):

```javascript avenx-build
const app = new AvenxApp({
  target: '#app',
  warnHandler(message, instance) {
    console.warn(`[Avenx Warning] from ${instance?.constructor?.name || 'Core'}: ${message}`);
  },
});
```

- **Callback Signature**: `(message: string, instance: AvenxComponent) => void`
- **`message`**: The formatted warning message string containing the `[AVX_W*]` warning code.
- **`instance`**: The component instance associated with the warning.

### `enableProfiling`

Set `enableProfiling` to `true` in the `AvenxApp` constructor to record
`performance.mark`/`performance.measure` entries for component `mount`,
`patch`, `render`, and `onMount` work. The resulting measurements use the
`[Avenx] <Component> - <Phase>` name, so they can be inspected in the browser's
Performance panel.

```javascript avenx-build
const app = new AvenxApp({
  target: '#app',
  enableProfiling: true,
});
```

When profiling is enabled on an app, Avenx also sets
`window.__avenx_enable_profiling = true`. You can set that global flag yourself
before component work begins to enable the same profiling fallback for
components that do not have an app-level profiling option. The flag is only
read in browser environments and has no effect when the Performance Timeline
methods are unavailable.

### `logging`

Pass a `logging` object to configure the shared `logger` instance that `AvenxApp`, components, and your own application code use. This is separate from the `logging` option in `avenx.config.json`, which only affects the CLI's build-time output — see [Logging Options](/getting-started/configuration/#logging-options).

```javascript avenx-build
const app = new AvenxApp({
  target: '#app',
  logging: {
    level: 'debug',
    silent: false,
  },
});
```

If omitted, the shared logger keeps its default configuration (`level: 'info'`, `silent: false`).

### `keepAliveLimit`

The `keepAliveLimit` option controls the maximum number of inactive pages configured with `keepAlive: true` that can remain cached in memory.

AvenxApp maintains an internal Least Recently Used (LRU) cache for keep-alive page instances. When a user navigates away from a keep-alive page, its `onDeactivate()` lifecycle hook runs and the page instance is moved into the cache instead of being destroyed immediately.

If adding another inactive page would exceed `keepAliveLimit`, the least recently used cached page is evicted from memory and its `onUnmount()` lifecycle hook is called. When routes set a [keep-alive priority](/core-concepts/routing/#keep-alive-priority), the page evicted is the least recently used one of the lowest priority present, so a `keepAlive: { priority: 'high' }` page outlives `normal` and `low` pages. The cache never holds more than `keepAliveLimit` pages, whatever their priorities.

The default value is `5`.

```javascript avenx-build
const app = new AvenxApp({
  target: '#app',
  keepAliveLimit: 3,
});
```

For example, if four routes are configured with `keepAlive: true` and `keepAliveLimit` is set to `3`, only three inactive page instances are retained in memory. When the fourth page is cached, the least recently used cached page is evicted and its `onUnmount()` hook executes.

Applications with limited memory budgets may prefer a smaller value, while applications that benefit from preserving more inactive pages can increase the limit.

## Public Properties
### `activePage`
Returns the currently active mounted page component instance.

**Returns**

`AvenxComponent | null`

Returns the currently active mounted page component instance, or `null` if no page is currently mounted. Note that when using keep-alive caching, the `activePage` property will return the cached page instance when it is activated.

This read-only property is useful for debugging, diagnostics, and telemetry.

**Example**

```javascript
const currentPage = app.activePage;

if (currentPage) {
  console.log('Current page:', currentPage);
}
```

```javascript
const currentPage = app.activePage;

analytics.track('page-state', {
  active: currentPage !== null,
});
```


## Public Methods

### `register(name, compClass)`

Registers a component class so it can be resolved by component tag names in templates.

```javascript
app.register('Navbar', NavbarComponent);
```

### `unregister(name)`

Removes a component registration, the inverse of `register`. Returns `true` when a registration was removed and `false` when `name` was not registered, so a caller can be idempotent without checking first. A component instance that is already mounted keeps working — it holds its class directly; the registration governs only what *future* mounts resolve by name.

```javascript
app.unregister('Navbar'); // true if it was registered, false otherwise
```

### `registerPage(name, pageClass)`

Registers a page view class for routing.

```javascript
app.registerPage('Dashboard', DashboardPage);
```

`pageClass` may also be an async loader: a function returning a Promise that resolves to a page class or to a module whose `default` export is one. The loader is not called at registration; the router calls it the first time a route to the page is visited, then stores the resolved class in place of the loader.

```javascript
app.registerPage('Dashboard', () => import('./pages/dashboard.page.js'));
```

While the loader has not resolved yet, `app.isPageLoader(name)` returns `true`; after it has, it returns `false`. See [Lazy Pages and Async Loaders](/core-concepts/routing/#lazy-pages-and-async-loaders) for the loading and failure behaviour.

### `unregisterPage(name)`

Removes a page registration, the inverse of `registerPage`. Returns `true` when a registration was removed and `false` when `name` was not registered. A page that is currently displayed keeps working; the router resolves pages by name on each navigation, so after removal, navigating to a route that resolved to `name` is a miss and behaves like any other unknown page.

```javascript
app.unregisterPage('Dashboard');
```

### `unregisterGuard(name)`

Removes a route-guard registration (the inverse of `app.registerGuard(name, guardClass)`). Returns `true` when a registration was removed and `false` when `name` was not registered. A route that names the guard as a string resolves it on entry, so after removal that lookup misses.

```javascript
app.unregisterGuard('AuthGuard');
```

### `getRegisteredPages()`

Returns an array of string identifiers for all page components registered via `app.registerPage(name, pageClass)` from the internal `pages` Map.

**Returns**

`string[]`

Returns an array containing the names of all registered pages.

```javascript
const registeredPages = app.getRegisteredPages();
console.log('Registered pages:', registeredPages);
// Example output: ['Home', 'Dashboard', 'UserProfile']
```

### `initRouter(routes)`

Instantiates and starts the hash-based router. Accepts a route mapping configuration object.

```javascript
app.initRouter({
  '/': 'Home',
  '/profile/:id': { page: 'Profile', guards: [AuthGuard] },
});
```

### `directive(name, definition)`

Registers a custom directive with the application instance. Returns the `AvenxApp` instance for chaining.

```typescript
directive(name: string, definition: DirectiveDefinition | DirectiveFunction): AvenxApp
```

| Param | Type | Description |
| --- | --- | --- |
| `name` | `string` | The directive identifier name (e.g. `'focus'`). Applied in HTML templates as `data-ax-focus` (or with dot modifiers like `data-ax-focus.lazy`). |
| `definition` | `object \| function` | An object containing lifecycle hooks (`mounted`, `updated`, `unmounted`), or a shorthand function `(el, binding) => void` executed on both mount and update. |

#### Lifecycle Hooks Schema (`DirectiveDefinition`)

| Hook | Parameters | Description |
| --- | --- | --- |
| `mounted(el, binding)` | `(el: Element, binding: DirectiveBinding) => void` | Invoked when the bound element is inserted into the DOM. |
| `updated(el, binding)` | `(el: Element, binding: DirectiveBinding) => void` | Invoked when the directive expression value updates (`binding.value !== binding.oldValue`). |
| `unmounted(el, binding)` | `(el: Element, binding: DirectiveBinding) => void` | Invoked when the bound element is removed/unmounted from the DOM. |

#### Binding Object Schema (`DirectiveBinding`)

| Property | Type | Description |
| --- | --- | --- |
| `binding.value` | `any` | Evaluated result of the directive expression. |
| `binding.oldValue` | `any` | Previous evaluated result before the update. |
| `binding.expression` | `string` | Raw string expression passed in the template. |
| `binding.modifiers` | `object` | Key/value map of modifier flags (e.g. `data-ax-tooltip.top.lazy` -> `{ top: true, lazy: true }`). |

```javascript
// Object definition
app.directive('focus', {
  mounted(el) {
    el.focus();
  },
});

// Shorthand function definition (runs on mounted and updated)
app.directive('color', (el, binding) => {
  el.style.color = binding.value;
});
```

See [Custom Directives](/core-concepts/directives/) for complete guides, modifier handling, and real-world examples.

### `unregisterDirective(name)`

Removes a custom directive registration, the inverse of `directive`. Returns `true` when a registration was removed and `false` when `name` was not registered. Elements already bound keep the behaviour their directive installed; the registration governs only what future renders resolve for `data-ax-<name>`.

```javascript
app.unregisterDirective('focus');
```

### `validationRule(name, rule, options?)`

Registers a rule for `data-ax-validate`. Returns the `AvenxApp` instance for chaining. Register rules before mounting.

```typescript
validationRule(name: string, rule: ValidationRuleFunction, options?: { async?: boolean }): AvenxApp
```

| Param | Type | Description |
| --- | --- | --- |
| `name` | `string` | The name used in the attribute. Case is ignored. |
| `rule` | `(value, arg, { field, signal }) => boolean \| string \| Promise<boolean \| string>` | Returns `true` for a valid value, or the message to show. |
| `options.async` | `boolean` | Marks a plain function that returns a promise. `async` functions are recognised. |

Throws `AVX_R44` for an invalid name, a built-in rule's name, a rule that is not a function, or a second function under a name already registered.

```javascript
app.validationRule('startsWith', (value, arg) => value.startsWith(arg) || `Must start with ${arg}`);
```

See [Custom Validation Rules](/core-concepts/form-validation/#custom-validation-rules) and [Asynchronous Rules](/core-concepts/form-validation/#asynchronous-rules).

### `registerBridge(name, bridgeData)`


Indexes a bridge on the application under `name`, so devtools and `app.bridges` can enumerate it. `bridgeData` is either a [`bridge()`](/core-concepts/bridges) instance or a plain reactive object.

The compiler emits this call for every bridge an application imports, so a normal project never writes it by hand. Call it directly only to register a plain object as ad-hoc shared state:

```javascript
app.registerBridge('flags', { betaEnabled: false });
```

A `bridge()` instance is indexed exactly as it is — it is already reactive and already read-only for consumers, so it is never re-wrapped. Registering the same name twice throws `AVX_R10`.

### `unregisterBridge(name)`

Removes a bridge registration, the inverse of `registerBridge`. Returns `true` when a registration was removed and `false` when `name` was not registered. This un-indexes the name only: the bridge instance is not torn down, so modules that imported it keep their reference. Releasing the name lets it be registered again without `AVX_R10`.

```javascript
app.unregisterBridge('flags'); // the name is now free to register again
```

### `hasBridge(name)`

Returns `true` when a bridge is registered under `name`, and `false` for a name that was never registered or a `name` that is not a string. It only reads the registry: nothing is registered, and a `bridge()` instance's `setup()` does not run.

**Returns**

`boolean`

The compiler emits `registerBridge` for every bridge the application imports, right after `new AvenxApp(...)` (or where a `// @avenx-inject` comment sits), so `hasBridge` already returns `true` for those before your own code runs. It is meant for the ad-hoc case above, where a plugin or a feature-flag module registers a plain object and cannot know whether something else already claimed the name. Do not use it to guard a hand-written `registerBridge` call for an imported bridge; remove that call instead.

```javascript avenx-build
const app = new AvenxApp({ target: '#app' });

if (!app.hasBridge('flags')) {
  app.registerBridge('flags', { betaEnabled: false });
}
```

### `getRegisteredBridges()`

Returns the names of all registered bridges, including the ones the compiler registered, as a new array on each call. `app.bridges` holds the registered objects themselves; this returns only their names.

**Returns**

`string[]`

```javascript avenx-build
const app = new AvenxApp({ target: '#app' });
app.registerBridge('flags', { betaEnabled: false });

console.log('Registered bridges:', app.getRegisteredBridges());
// Example output: ['flags']
```

### `onError(callback)`

Registers an application-wide error handler callback. Handlers are stored in an execution list—calling `onError` multiple times **adds** each callback to the pipeline (it does not replace previous ones). Returns the `AvenxApp` instance for chaining.

When an uncaught component lifecycle or event execution error bubbles past local `onErrorCaptured` hooks, `AvenxApp` dispatches it through internal `_handleError(error, component, origin)`, which safely invokes every registered callback inside an isolated `try/catch` block.

```typescript
onError(callback: (error: Error, component?: AvenxComponent, origin?: string) => void): AvenxApp
```

| Param | Type | Description |
| --- | --- | --- |
| `error` | `Error \| AvenxError` | The caught error instance (includes `code`, `details`, and `stack`). |
| `component` | `AvenxComponent \| null` | The component instance where the exception originated, or `null`. |
| `origin` | `string` | Execution phase context (e.g. `'onMount'`, `'onUpdate'`, `'eventHandler:submitForm'`, `'render'`). |

```javascript
app.onError((error, component, origin) => {
  console.error(`[Global App Error] ${origin}:`, error);

  // Send diagnostic telemetry to Datadog / Sentry / LogRocket
  if (window.Sentry) {
    Sentry.captureException(error, {
      extra: {
        componentName: component?.constructor?.name,
        origin,
        errorCode: error.code,
      },
    });
  }
});
```

---

### `onWarn(callback)`

Registers an application-wide warning handler callback for intercepting framework warning messages and codes (`AVX_W01` to `AVX_W32`). Handlers are additive and return the `AvenxApp` instance for chaining.

```typescript
onWarn(callback: (warningMessage: string, component?: AvenxComponent, code?: string) => void): AvenxApp
```

| Param | Type | Description |
| --- | --- | --- |
| `warningMessage` | `string` | The formatted warning string (e.g. `"[AVX_W15] Inject key \"theme\" was not found..."`). |
| `component` | `AvenxComponent \| null` | The originating component instance associated with the warning context. |
| `code` | `string \| undefined` | The parsed warning code identifier (e.g. `'AVX_W15'`). |

```javascript
app.onWarn((msg, component, code) => {
  // 1. In production, forward warnings to central observability service
  if (process.env.NODE_ENV === 'production') {
    analytics.track('Framework Warning', { message: msg, code, component: component?.constructor?.name });
  }

  // 2. In automated tests, assert that specific deprecation or mismatch warnings do not occur
  if (code === 'AVX_W26') {
    throw new Error(`Reserved method collision warning detected: ${msg}`);
  }
});
```

---

### `mount(name, targetSelector)`

Mounts a registered component onto the specified DOM element, triggering the component lifecycle and bootstrapping the template rendering. If `targetSelector` is omitted, it falls back to the `config.target` selector provided in the constructor.

| Param              | Type     | Default                                        | Description                                                                                                    |
| ------------------ | -------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `name`             | `string` | —                                              | Name of the registered component to mount. Throws `[AVX_R03]` if the component is not registered.              |
| `targetSelector`   | `string` | `null` (falls back to `config.target`)         | A valid DOM selector (e.g., `'#app'`) pointing to the mount container. Falls back to the constructor's `target` if not provided. Throws `[AVX_R01]` if not found. |

```javascript
app.mount('MyRootComponent', '#app');
```

### `unmount()`

Tears down the mounted application, the inverse of [`mount()`](#mountname-targetselector) and [`mountPage()`](#mountpagename-params-options).

- Calls `destroy()` on every active component instance (including nested children, portals, reactive watchers, and `onUnmount` lifecycle hooks) and clears `activeComponents` and `activePage`.
- Detaches the active router by calling `router.destroy()` and resets `app.router` to `null` so window/hash/link listeners do not leak.
- Clears the keep-alive page cache (`clearKeepAliveCache()`), destroying any cached page instances.
- Leaves all component, page, guard, directive, and bridge registrations intact — bridges outlive components by design — so calling `app.mount()`, `app.mountPage()`, or `app.initRouter()` again works on the same app instance.
- Safe to call more than once or on an app that was never mounted.

Returns `undefined` when teardown is synchronous, or a `Promise<void>` if any component returns a Promise from `onBeforeLeave`.

```javascript
app.mount('MyRootComponent', '#app');
await app.unmount();
// Registrations and bridges survive — mount again cleanly:
app.mount('MyRootComponent', '#app');
```

### `mountPage(name, params, options)`

Mounts a registered page into the application's configured target container (the `config.target` selector from the constructor). Unlike [`mount()`](#mountname-targetselector), which mounts any registered component into an arbitrary selector, `mountPage` is the page-oriented entry point: it injects route-like parameters as page state, can wrap the page in a layout, and supports keep-alive caching and page transitions.

Calling `mountPage` with a compiled page name is enough for Atlas to treat that page as reachable, so [`AVX_W53`](/troubleshooting/errors/#compiler-codes-avx_c) does not fire for it. Prefer this when the app has a single root page and no router; prefer [`initRouter()`](#initrouterroutes) when navigation is hash-based. The router itself resolves each route by calling `mountPage` with the matched page name, params, and route options (`layout`, `transition`, `keepAlive`). A manual `mountPage` call while a router is active replaces whatever page the router last mounted; subsequent navigations call `mountPage` again.

| Param     | Type     | Default | Description |
| --------- | -------- | ------- | ----------- |
| `name`    | `string` | (required) | Name of the registered page to mount. Throws `[AVX_R02]` (`PAGE_NOT_FOUND`) if the page is not registered. |
| `params`  | `object` | `{}`    | Key/value map copied onto the page as both `page.params` and `page.state`, so template bindings such as `{{ id }}` and actions that read `this.state.id` see the values. Same shape as dynamic route parameters. |
| `options` | `object` | `{}`    | Mount options. Keys used by the runtime are listed below; unknown keys are ignored. |

#### `options` keys

| Key           | Type      | Description |
| ------------- | --------- | ----------- |
| `layout`      | `string \| AvenxComponent class`  | Registered page name or component class used as a layout wrapper. The layout mounts first; the target page mounts into its `<slot>` or `[data-ax-router-view]` outlet. An unknown page name or invalid class throws `PAGE_NOT_FOUND`. |
| `mode` | `'simultaneous' / 'out-in'` | With `out-in`, the incoming page mounts and runs `onMount` after the outgoing page leaves. Await `mountPage` before accessing the new DOM. An explicit mode overrides the router default. |
| `transition`  | `string`  | Transition name applied as leave/enter animations when replacing the current page. See [Page-Level Transitions](/core-concepts/transitions/#page-level-transitions). |
| `keepAlive`   | `boolean` | When `true`, navigating away caches the page instance and DOM (subject to [`keepAliveLimit`](#keepalivelimit)) instead of fully unmounting. Restored pages receive `onActivate(params)` rather than a fresh `onMount()`. |
| `keepAlivePriority` | `'low' \| 'normal' \| 'high'` | Eviction priority of the cached page when `keepAlive` is `true`. Default `'normal'`. The router sets it from a route's `keepAlive: { priority }`; see [Keep-alive priority](/core-concepts/routing/#keep-alive-priority). |
| `remountOnParams` | `boolean` | When `true`, a call for the page already on screen rebuilds it if a param other than `query` changed, instead of updating it in place. Ignored with `keepAlive`. See [`remountOnParams`](/core-concepts/routing/#rebuilding-the-page-instead-remountonparams). |

When a later `mountPage` call targets the **same** page class already on screen (for example changing `{ id: 1 }` to `{ id: 2 }` with no layout change), the runtime updates params and state **in place** on the existing instance. It does not unmount and remount, so `onMount` / `onUnmount` do not re-run; `onUpdate` does when params actually changed. See [In-Place Parameter Updates](/core-concepts/routing/#7-in-place-parameter-updates) and [Page Reuse During Navigation](/api-reference/page/#page-reuse-during-navigation).

```javascript
// Single root page, no router. Params become page state.
app.mountPage('Home', { id: 42 });
// Template can read {{ id }} -> 42

// Layout + transition (same options the router passes)
app.mountPage('Profile', { id: '42' }, {
  layout: 'AppShell',
  transition: 'fade',
  keepAlive: true,
});

// A component class can also be used directly.
app.mountPage('Profile', { id: '42' }, { layout: AppShell });
```

### `clearKeepAliveCache(pageName)`

Programmatically clears cached KeepAlive component instances from memory. Unmounts evicted page instances and destroys their cached DOM trees.

| Param | Type | Description |
| --- | --- | --- |
| `pageName` | `string` (optional) | Name of the page component to evict from cache. If omitted, clears all cached page instances. |

**Returns**

`boolean`

Returns `true` if cache entries were evicted, `false` otherwise.

```javascript
// Evict a specific cached page instance
const evicted = app.clearKeepAliveCache('UserProfilePage');

// Purge all cached keep-alive pages
app.clearKeepAliveCache();
```
