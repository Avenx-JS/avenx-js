---
title: 'AvenxRouter & Guard API'
description: 'API documentation for routing hooks, guards, navigation, and page lifecycle management.'
---

Classes responsible for navigation controls and route access authorization.

## AvenxRouter

Created by calling `app.initRouter(routes, options)`.

### Configuration Options

The second argument to `initRouter` is an optional `options` object that controls router behavior:

| Option                 | Type                          | Default     | Description                                                                                                                                                                                                          |
| ---------------------- | ----------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `prefix`               | `string`                      | `''`        | A base path prepended to every route hash. Useful when the app is served from a subdirectory (e.g. `'/app'` turns `#/dashboard` into `#/app/dashboard`).                                                             |
| `guardTimeout`         | `number`                      | `5000`      | Maximum time, in milliseconds, a guard's `canActivate` is allowed to take (including async/promise-based guards) before the navigation is considered stalled and `AVX_R14` (`ROUTER_GUARD_TIMEOUT`) is triggered.    |
| `guardTimeoutRedirect` | `string`                      | `undefined` | A hash path to redirect to automatically if a guard times out, instead of leaving navigation stalled. If omitted, a timed-out guard simply denies the transition.                                                    |
| `titlePrefix`          | `string`                      | `''`        | A string prepended to every resolved route title. Use this to add application-wide branding, such as `MyCompany                                                                                                      | `.          |
| `titleSuffix`          | `string`                      | `''`        | A string appended to every resolved route title. Use this to add consistent branding, such as `                                                                                                                      | MyCompany`. |
| `transition`           | `string`                      | `'none'`    | Enables a named transition effect (e.g. `'fade'`, `'slide'`) applied to the page container when navigating between routes.                                                                                           |
| `scrollBehavior`       | `Function \| false`           | top, restore, fragment | `(to, from, saved) => target`, called after the new page has mounted to decide where to scroll. By default the router restores the position on Back, Forward and reload, scrolls to the element a fragment names, and otherwise to the top. `false` never scrolls. See [Scroll Position](/core-concepts/routing/#12-scroll-position). |
| `scrollElement`        | `string \| Element`           | the window  | The element this router scrolls. A prefixed router that shares the page with another one does not scroll by default unless this is set. |
| `scrollRestoration`    | `'top' \| 'auto' \| 'manual'` | `undefined` | An older, simpler setting, used only when `scrollBehavior` is not set. `'top'` scrolls to the top on every navigation, Back included, `'auto'` remembers one position per URL, and `'manual'` never scrolls. |
| `focus`                | `'page' \| 'none'`            | `'page'`    | Moves focus to the new page container after navigation, or leaves focus management to the application. Focus uses `preventScroll` so it does not undo scroll restoration.                                            |
| `announce`             | `boolean`                     | `true`      | Announces the resolved document title through a persistent polite live region after navigation.                                                                                                                      |

The `a11y` object provides fine-grained overrides for focus and announcements.
The top-level `focus` and `announce` options above are the concise controls:

| Option                      | Type      | Default     | Description                                                                                                                                                                                                                                                 |
| --------------------------- | --------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `a11y.focusOnNavigate`      | `boolean` | `true`      | Enables focus movement after navigation. The initial page load does not move focus.                                                                                                                                                                         |
| `a11y.announceRouteChanges` | `boolean` | `true`      | Announces the current `document.title` through a polite `role="status"` live region when the title is nonempty. The region is cleared before each announcement.                                                                                             |
| `a11y.focusTarget`          | `string`  | `undefined` | Selector searched within the new page for a focus target. If omitted, the page container is focused; an element marked `data-ax-page-heading` can nominate itself. A target without `tabindex` receives `tabindex="-1"` and is focused with `preventScroll: true`. |

```javascript
const app = new AvenxApp({ target: '#app' });
const router = app.initRouter(routes, {
  prefix: '/app',
  guardTimeout: 8000,
  guardTimeoutRedirect: '#/login',
  titlePrefix: 'MyCompany | ',
  titleSuffix: ' | Avenx',
  scrollRestoration: 'auto',
  transition: 'fade',
});

const brandingRouter = app.initRouter(
  {
    '/': { page: 'Home', title: 'Home' },
    '/profile/:id': {
      page: 'Profile',
      title: (params) => `Profile ${params.id}`,
    },
  },
  {
    titlePrefix: 'MyCompany | ',
    titleSuffix: ' | Avenx',
  },
);

// Results in:
// "MyCompany | Home | Avenx"
// "MyCompany | Profile 42 | Avenx"
```

### Properties

- ### `isNavigating`

  `boolean`, read-only and reactive. `true` from the start of a navigation until it has mounted its page, been refused by a guard or failed. See [Navigation in Progress](/core-concepts/routing/#navigation-in-progress).

- ### `pendingRoute`

  The route being navigated to while `isNavigating` is `true`, otherwise `null`. Read-only and reactive.

### Methods

- ### `navigate(hash)`

  Programs a programmatic navigation to the specified route hash. It updates the browser history and triggers the matching route lifecycle.

- ### `back()`

  Navigates backward one step in the browser / session history stack. Equivalent to `router.go(-1)` (and, under `BrowserNavigationDelegate`, `window.history.back()`).
  - **Returns:** `void`

- ### `forward()`

  Navigates forward one step in the history stack. Equivalent to `router.go(1)` (and, under `BrowserNavigationDelegate`, `window.history.forward()`).
  - **Returns:** `void`

- ### `go(delta)`

  Moves to a relative position in the history stack, `delta` steps away from the current entry.
  - **Arguments:** `delta: number` — negative values move backward, positive values move forward, `0` is a no-op.
  - **Returns:** `void`

  All three methods delegate to the router's underlying `NavigationDelegate` — see [Pluggable Navigation Delegates](#pluggable-navigation-delegates-navigationdelegate) below for how `back`/`forward`/`go` differ between `BrowserNavigationDelegate` and `MemoryNavigationDelegate`.

- ### `beforeEach(callback)`

  Registers a global guard callback or `AvenxGuard` instance/class that runs before every route transition.
  - **Arguments:** `callback: Function | typeof AvenxGuard | AvenxGuard`
  - **Returns:** `Function` (Unregister function)

- ### `beforeResolve(callback)`

  Registers a global hook that runs after every guard has allowed a navigation and before its page mounts. A returned promise delays the mount. See [`beforeResolve(callback)`](#beforeresolvecallback).
  - **Arguments:** `callback: (to, from) => void | Promise<void>`
  - **Returns:** `Function` (Unregister function)

- ### `afterEach(callback)`

  Registers a global hook callback executed after successful route navigation completes.
  - **Arguments:** `callback: Function`
  - **Returns:** `Function` (Unregister function)

- ### `destroy()`

  Tears down the active router instance. It cleans up all global event listeners (like `hashchange` or `popstate`), unmounts the active route component, and releases internal memory references to prevent leaks.

- ### `matches(hash)`

  **Signature:** `router.matches(hash: string): boolean`

  Evaluates `hash` against registered route definitions **without navigating**.
  Useful for validating external links, breadcrumbs, or nav UI state before
  calling `navigate` / `setHash`.

  **Matching rules**
  - Compares against explicitly registered route patterns in the router table.
  - Applies URI decoding (`decodeURIComponent`) so percent-encoded path
    segments still match the registered pattern.
  - Excludes wildcard / fallback routes (e.g. `'*'`), so a hash that only
    matches the catch-all returns `false`.

  **Returns:** `true` when an explicit route pattern matches; otherwise `false`.

  **Example**

```javascript
const router = app.initRouter({
  '/home': 'Home',
  '/users/:id': 'User',
  '*': 'NotFound',
});

router.matches('#/home'); // true
router.matches('#/users/42'); // true
router.matches('#/unknown'); // false (wildcard-only does not count)
router.matches('#/users/Jane%20Doe'); // true (decoded before match)
```

---

## Registering Route Guards

Guards can be registered either per route in the router configuration or globally across all routes.

### Route-Level Guards

Attach an array of guard classes or instances to individual route definitions in `initRouter`:

```javascript
import { AvenxApp } from 'avenx-core/runtime';
import AuthGuard from './guards/auth.guard.js';
import AdminGuard from './guards/admin.guard.js';

const app = new AvenxApp({ target: '#app' });

app.initRouter({
  '/': 'Home',
  '/login': 'Login',
  '/dashboard': {
    page: 'Dashboard',
    guards: [AuthGuard],
  },
  '/admin': {
    page: 'AdminSettings',
    guards: [AuthGuard, AdminGuard],
  },
});
```

When navigating to `#/admin`, the router executes `AuthGuard` first, followed by `AdminGuard`. If any guard returns `false` or a redirect target, subsequent guards in the chain are skipped and navigation halts or redirects immediately.

`app.registerGuard(name, guardClass)` indexes a guard class or function under `app.guards[name]` for runtime lookup or test harnesses. Route definitions in `app.initRouter(...)` take the guard class (or an object with a `canActivate` method) directly in `guards: [AuthGuard]` rather than its registered string name—passing a string in `guards` leaves the route unguarded and emits build warning `AVX_W76`.

### Global Navigation Guards

Use `router.beforeEach()` to register guards that execute before **every** route transition, including the entry route when the page is first loaded (for example, a direct deep link to `#/admin`). A global guard applies to the entry route only if it is registered synchronously after `initRouter()` returns. A guard registered later does not run for the entry route. Per-route guards (`guards: [...]`) always run for a deep link.

```javascript
const router = app.initRouter(routes);

// Register a global guard function or class
const unregister = router.beforeEach((to, from) => {
  if (to.hash.startsWith('#/admin') && !window.isAdmin) {
    return '#/unauthorized';
  }
  return true;
});

// Clean up when no longer needed
unregister();
```

### `beforeEach(callback)`

Registers a global navigation hook that runs before every navigation.

- **Arguments:**
  - `callback: (to, from) => boolean | string | Promise<boolean | string>`
- **Returns:** `() => void`

The returned function unregisters the hook. Call it when the hook is no longer needed (for example, during component teardown) to prevent listener leaks.

```javascript
const unregister = router.beforeEach((to, from) => {
  console.log(`Navigating from ${from.hash} to ${to.hash}`);
  return true;
});

// Later
unregister();
```

### `beforeResolve(callback)`

Registers a global navigation hook that runs after every guard has allowed a navigation and before its page mounts. This is the window in which the navigation is certain to happen but has not happened yet, so it is the place to preload the data the next page needs or to start a progress indicator. Work started in `beforeEach` is wasted when a guard denies or redirects; work started in `afterEach` is too late to prepare the page.

- **Arguments:**
  - `callback: (to, from) => void | Promise<void>`
- **Returns:** `() => void`

```javascript
const unregister = router.beforeResolve(async (to) => {
  progress.start();
  await preload(to.page);
});

router.afterEach(() => progress.done());

// Later
unregister();
```

- **Delaying the mount.** When the hook returns a promise, the router waits for it to settle before mounting the page. Multiple hooks run one after another, in registration order.
- **It cannot cancel.** `beforeResolve` runs after the decision has been made, so its return value is ignored. Use `beforeEach` or a route guard to deny or redirect a navigation.
- **Errors.** A hook that throws or rejects is logged as `AVX_R07` and the navigation continues, the same way a failing `afterEach` hook is handled. The remaining hooks still run.
- **Timeout.** A hook still pending after `guardTimeout` (5000 ms by default) is logged as `AVX_R14` and the page mounts without waiting for it any longer, so a hook that never settles cannot stall navigation.
- **Superseded navigations.** If a newer navigation starts while a hook is pending, the older navigation is dropped and its page is never mounted.

A `beforeResolve` hook does not run when a guard denies or redirects the navigation. For a redirect it runs once, for the navigation that is finally allowed.

### `afterEach(callback)`

Registers a global navigation hook that runs after every successful navigation.

- **Arguments:**
  - `callback: (to, from) => void`
- **Returns:** `() => void`

The returned function removes the registered hook.

```javascript
const unregister = router.afterEach((to, from) => {
  console.log(`Navigation completed: ${to.hash}`);
});

// Later
unregister();
```

---

## Unregistering Global Navigation Hooks

`beforeEach()`, `beforeResolve()` and `afterEach()` all return an unregister function (`() => void`).

When registering global hooks dynamically inside components or services, always call the returned unregister function during lifecycle teardown (e.g., inside `onUnmount()` or a class `destroy()` method) to prevent memory leaks and dangling callback references across page transitions.

### Execution Order

A navigation runs its hooks in this order:

| Step | What runs                                          | Can stop the navigation |
| ---- | -------------------------------------------------- | ----------------------- |
| 1    | `beforeEach` hooks                                 | Yes                     |
| 2    | Route guards (`guards: [...]`)                     | Yes                     |
| 3    | `beforeResolve` hooks                              | No                      |
| 4    | Lazy page and layout loading, then the page mounts | No                      |
| 5    | `afterEach` hooks                                  | No                      |

Multiple registered hooks of the same kind execute **sequentially in registration order**. If a `beforeEach` hook returns `false` or a redirect path string, execution halts immediately: the subsequent hooks and guards are skipped, and no `beforeResolve` or `afterEach` hook runs for that navigation.

```javascript
router.beforeEach(() => console.log('First'));
router.beforeEach(() => console.log('Second'));

// Output:
// First
// Second
```

### Lifecycle Teardown Examples

#### Component Lifecycle (`onUnmount`)

```javascript
import { onMount, onUnmount } from 'avenx';

export class FeatureComponent {
  onMount() {
    // Register hooks and store their unregister callbacks
    this.unregisterBefore = router.beforeEach((to, from) => {
      // Guard logic
      return true;
    });

    this.unregisterAfter = router.afterEach((to, from) => {
      // Post-navigation tracking logic
    });
  }

  onUnmount() {
    // Clean up callbacks on unmount
    if (this.unregisterBefore) this.unregisterBefore();
    if (this.unregisterAfter) this.unregisterAfter();
  }
}
```

#### Service / Class Lifecycle (`constructor` / `destroy`)

```javascript
export class NavigationLogger {
  constructor(router) {
    this.unregister = router.afterEach((to) => {
      console.log(`Navigated to: ${to.hash}`);
    });
  }

  destroy() {
    if (this.unregister) this.unregister();
  }
}
```

## The `AvenxGuard` Class

The `AvenxGuard` class allows you to intercept navigation requests before a route is fully loaded. Custom route guards should extend this base class.

```javascript
import { AvenxGuard } from 'avenx-core/runtime';

export default class CustomGuard extends AvenxGuard {
  canActivate(to, from) {
    return true;
  }
}
```

### `canActivate(to, from)`

This lifecycle method is executed prior to entering a route.

- **Parameters:**
  - `to`: The target route object being navigated to (contains `hash`, `page`, `params`, etc.).
  - `from`: The current route object being navigated away from.
- **Return Values:** The method can return a `boolean`, a `string` (redirect path), a control object, or a `Promise` resolving to any of these:
  - `true`: Allows the navigation to proceed.
  - `false`: Cancels the navigation.
  - `string`: Redirects the user to the specified hash path (e.g., `'#/login'`).

A redirect returned by a guard replaces the history entry of the refused URL, so pressing Back returns to the page the user came from instead of the refused URL.

A denied navigation (`false` or `{ cancel: true }`) returns to the history entry the user left instead of adding a new one. After a denied link, Back goes to the page before the current one. When the guard denies a Back or Forward, for example to keep unsaved changes, the router steps back to the page the user was on, and the entries before and after it stay in place.

:::caution
Redirect paths returned from `canActivate` must start with `#`. `AvenxRouter.navigate` only applies the configured `prefix` and namespace settings to hash paths — a path without the `#` prefix bypasses this resolution and can break navigation in apps served with a custom `prefix`.
:::

:::note
When the matched route hash includes query parameters, both `to.params.query` and `from.params.query` contain the parsed query object — using the type coercion rules described in [Query Parameters](/core-concepts/routing/#query-parameters). This lets a guard make decisions based on query values, for example:

```javascript
  canActivate(to, from) {
    if (to.hash.startsWith('#/dashboard') && to.params.query?.tab === 'admin' && !window.isAdmin) {
      return '#/dashboard';
    }
    return true;
  }
```

:::

### Guard Control Object

Instead of a boolean or string, `canActivate` can return a control object for finer-grained control:

| Property   | Type      | Description                                                                                             |
| ---------- | --------- | ------------------------------------------------------------------------------------------------------- |
| `cancel`   | `boolean` | Aborts the navigation and reverts the URL to the previous route.                                        |
| `silent`   | `boolean` | When `cancel` is true, suppresses the console warning normally logged on denial.                        |
| `redirect` | `string`  | Path to redirect to instead (must start with `#`).                                                      |
| `query`    | `object`  | Key/value pairs serialized into the redirect URL's search params.                                       |
| `state`    | `object`  | Also serialized into the search params (merged with `query`, which takes priority on conflicting keys). |

#### Example: silent cancellation

```javascript
canActivate() {
  return { cancel: true, silent: true };
}
```

#### Example: redirect with query parameters

```javascript
canActivate(to) {
  if (!isAuthenticated()) {
    return { redirect: '#/login', query: { next: to.hash } };
  }
  return true;
}
```

This produces a redirect to `#/login?next=%23%2Fdashboard`.

### The `GuardContext` Object

Every guard is constructed with a `GuardContext` for the navigation being decided. The router also passes it as the third argument to `canActivate`, and it is available on the guard itself as `this.$context`. It is the capabilities object for the navigation:

- `bridges`: the application's registered bridges, by name.
- `bridge(name)`: looks a bridge up by name, returning `undefined` when it is not registered.
- `app`: the application instance, when the router has one.
- `router`: the router performing this navigation.

It deliberately exposes no browser globals: a guard that needs one reads it through a bridge.

### Navigation Redirects & Async Activation

A route guard can return a hash path or a Promise resolving to a hash path to redirect the user to another route. This is essential for authentication, authorization, or onboarding flows.

#### Real-World AuthGuard Example

```javascript
// src/guards/auth.guard.js
import { AvenxGuard } from 'avenx-core/runtime';

export default class AuthGuard extends AvenxGuard {
  /**
   * Asynchronously inspects user auth token and redirects unauthorized users to login.
   */
  async canActivate(to, from) {
    const token = localStorage.getItem('authToken');

    if (!token) {
      // Redirect to login page with original target hash as query parameter
      return {
        redirect: '#/login',
        query: { redirectUrl: to.hash },
      };
    }

    try {
      // Validate session with remote authentication service
      const user = await fetch('/api/auth/verify', {
        headers: { Authorization: `Bearer ${token}` },
      }).then((res) => (res.ok ? res.json() : null));

      if (!user) {
        localStorage.removeItem('authToken');
        return '#/login';
      }

      return true;
    } catch {
      return '#/login';
    }
  }
}
```

When a guard returns a redirect path:

- The current navigation is cancelled.
- The router immediately starts a new navigation to the returned hash path.
- Route matching is performed again for the redirected destination.
- Any resolvers associated with the original route are **not executed** because that navigation never completes.
- Resolvers for the redirected route execute normally as part of the new navigation lifecycle.

The router waits for a promise returned by `canActivate` to resolve before acting on its value. When the resolved value is a string or redirect control object, the router stops the current guard chain and starts a new navigation to that hash. A guard's redirect counts towards the same redirect chain as a route-level `redirect`. If it leads back to a hash that is already in the chain, or the chain exceeds the maximum of 10 redirects, the router logs `Redirect loop detected` with the chain (for example `#/a → #/b → #/a`) or `Maximum redirect limit exceeded`, and returns to the route it was on, as it does after a denied navigation (a loop on the entry route has no route to return to, so it stays where it stopped). Still avoid redirecting to a route protected by the same guard unless that route can pass the guard: the router stops the loop, but the user does not reach the page they asked for.

## Guard Modules

A guard file is ordinary JavaScript: a default-exported class that extends `AvenxGuard`, with ordinary imports. The compiler does not rewrite it. Its imports are resolved through the same module graph as the rest of your application, so each import means what it says.

A guard can import:

- `AvenxGuard` from `avenx-core/runtime`. Any number of guards can import it.
- Bridges, with a relative import such as `import session from '../bridges/session.bridge.js'`.
- Plain helper modules, with a relative import such as `import { LOGIN } from '../utils/redirect.js'`.

Rules that apply to guards:

- Guard files end in `.guard.js` and live in `src/guards/` or `src/global/`.
- A guard is part of the bundle only when your application imports it, normally in `main.app.js` where it is listed on a route. A guard that nothing imports is not emitted.

Import the guard class and pass the class itself in the route's `guards` array—passing a string name (such as `guards: ['AuthGuard']`) triggers `AVX_W76` and leaves the route unguarded.

### Example: a guard that reads a bridge

Share the sign-in state in a bridge:

```js
// src/bridges/session.bridge.js
import { bridge } from 'avenx-core/runtime';

export default bridge({
  state: { signedIn: false },

  signIn() {
    this.signedIn = true;
  },

  signOut() {
    this.signedIn = false;
  },
});
```

Import it in the guard and decide from it:

```js
// src/guards/auth.guard.js
import { AvenxGuard } from 'avenx-core/runtime';
import session from '../bridges/session.bridge.js';

export default class AuthGuard extends AvenxGuard {
  canActivate() {
    return session.signedIn ? true : '#/login';
  }
}
```

Then list the guard on a route:

```js
// src/main.app.js
import { AvenxApp } from 'avenx-core/runtime';
import AuthGuard from './guards/auth.guard.js';

const app = new AvenxApp({ target: '#app' });

app.initRouter({
  '/': 'Home',
  '/login': 'Login',
  '/secret': { page: 'Secret', guards: [AuthGuard] },
});
```

Until `session.signIn()` runs, navigating to `#/secret` redirects to `#/login`. Keep `#/login` itself unguarded, as described above, so the redirect cannot loop.

A guard only controls navigation in the browser. Enforce authorization on your server as well.

### Guard Diagnostics

| Code      | Constant                        | When it appears                                                                                     |
| --------- | ------------------------------- | --------------------------------------------------------------------------------------------------- |
| `AVX_R06` | `ROUTER_GUARD_DENIED`           | A guard returned `false` or `{ cancel: true }`.                                                     |
| `AVX_R07` | `ROUTER_GUARD_ERROR`            | A guard, or a `beforeEach`, `beforeResolve` or `afterEach` hook, threw an error.                    |
| `AVX_R14` | `ROUTER_GUARD_TIMEOUT`          | `canActivate` exceeded `guardTimeout`, or a `beforeResolve` hook did (the page then mounts anyway). |
| `AVX_W27` | `ROUTER_GUARD_UNDEFINED_RETURN` | A guard returned `undefined`; navigation continues with a warning.                                  |

---

## Pluggable Navigation Delegates (`NavigationDelegate`)

Avenx-JS decouples `AvenxRouter` from browser DOM APIs (`window.location.hash`, `document.title`) by delegating location state management to pluggable **Navigation Delegates** (`lib/core/runtime/navigation/`).

This architecture enables running `AvenxRouter` in non-browser environments like Node.js, Server-Side Rendering (SSR), and headless unit test runners without requiring DOM global mocks.

### `NavigationDelegate` Abstract Base Contract

The base `NavigationDelegate` class defines the contract for all navigation adapters:

| Method Signature                                 | Return Type   | Description                                                                              |
| :----------------------------------------------- | :------------ | :--------------------------------------------------------------------------------------- |
| `getHash()`                                      | `string`      | Returns the current location hash string (e.g. `'#/home'`).                              |
| `setHash(hash: string)`                          | `void`        | Navigates/sets the current location hash string and notifies registered listeners.       |
| `back()`                                         | `void`        | Navigates backward one step in history.                                                  |
| `forward()`                                      | `void`        | Navigates forward one step in history.                                                   |
| `go(delta: number)`                              | `void`        | Moves to a history position `delta` steps relative to the current one.                   |
| `getHistoryIndex()`                              | `number \| null` | Returns the position of the current history entry, or `null` when unknown. The router uses the difference between two positions to undo a denied navigation with `go()`. The base class returns `null`, and the router then sets the previous hash again. |
| `onHashChange(callback: (hash: string) => void)` | `Function`    | Subscribes to location hash change events. Returns an unregister function.               |
| `onLinkClick(callback: (route: string) => void)` | `Function`    | Subscribes to link click events (e.g. `[data-ax-link]`). Returns an unregister function. |
| `setTitle(title: string)`                        | `void`        | Updates document or in-memory page title.                                                |
| `registerRouter(router: object)`                 | `void`        | Registers a router instance for active router tracking.                                  |
| `unregisterRouter(router: object)`               | `void`        | Unregisters a router instance.                                                           |
| `getActiveRouters()`                             | `Set<object>` | Returns the set of currently active router instances.                                    |
| `destroy()`                                      | `void`        | Cleans up event listeners and internal state.                                            |

### Built-in Delegates

Avenx-JS provides two built-in navigation delegates:

1. **`BrowserNavigationDelegate`**: The default delegate in browser environments. Binds directly to `window.location.hash`, `hashchange` events, document link clicks (`[data-ax-link]`), and `document.title`. Its `back()`, `forward()`, and `go(delta)` methods forward directly to `window.history.back()`, `window.history.forward()`, and `window.history.go(delta)`, so history traversal is driven by the real browser history stack. It stores the position of each history entry in `history.state` under the `__avenxHistoryIndex` key, alongside any object the application stored there, so that `getHistoryIndex()` can tell a Back or Forward from a new navigation. Next to it, `__avenxScrollPositions` keeps the [scroll positions](/core-concepts/routing/#what-is-stored).
2. **`MemoryNavigationDelegate`**: An in-memory delegate for Node.js, SSR, and headless test environments. Manages route location state, active subscriptions, and page titles purely in memory without DOM or window dependencies. It tracks its own `history` array and a `cursorIndex` pointer rather than delegating to `window.history`; `back()` and `forward()` are implemented as `go(-1)` / `go(1)`, and `go(delta)` moves `cursorIndex` by `delta` (clamped to the array bounds, a no-op past either end) and re-emits the resulting hash to subscribers. This gives predictable, synchronous back/forward simulation for unit and integration tests.

A custom delegate has two optional members for the router's [scroll policy](/core-concepts/routing/#12-scroll-position). `navigationType` says how the current entry was reached: `'new'`, `'replace'` or `'traverse'`. Together with `getHistoryIndex()` it lets the router restore positions on Back and Forward. `trackScroll(key, snapshot, ownsWindow)` is called on every navigation, so that the delegate can store what `snapshot()` returns and hand it back after a reload.

### Configuring Navigation Delegates

Pass a custom delegate or configuration mode to `app.initRouter(routes, options)`:

```javascript
import { AvenxApp, MemoryNavigationDelegate } from 'avenx-core/runtime';

const app = new AvenxApp({ target: '#app' });

// Method 1: Explicit MemoryNavigationDelegate instance
const delegate = new MemoryNavigationDelegate('#/dashboard');
const router = app.initRouter(routes, { navigationDelegate: delegate });

// Method 2: Mode configuration option (automatically instantiates MemoryNavigationDelegate)
const memoryRouter = app.initRouter(routes, {
  mode: 'memory',
  initialHash: '#/dashboard',
});
```

### The `createNavigationDelegate` Factory

`AvenxRouter` builds its delegate through the exported `createNavigationDelegate(options)` factory, which makes the same choice when you call it directly: it returns `options.delegate` when one is passed; a `MemoryNavigationDelegate` seeded with `options.initialHash` (default `'#/'`) when `options.mode` is `'memory'` or there is no `window` (Node.js, SSR, and headless tests); and a `BrowserNavigationDelegate` otherwise.

### `MemoryNavigationDelegate` API Reference

```typescript
class MemoryNavigationDelegate extends NavigationDelegate {
  /** Initial hash defaults to '#/' */
  constructor(initialHash?: string);

  /** Current hash string held in memory */
  currentHash: string;

  /** Ordered stack of hashes visited via setHash() */
  history: string[];

  /** Index of currentHash within history */
  cursorIndex: number;

  /** Active in-memory title */
  title: string;

  /** Returns currentHash */
  getHash(): string;

  /** Updates currentHash and invokes registered hash listeners */
  setHash(hash: string): void;

  /** Moves cursorIndex back one entry; equivalent to go(-1) */
  back(): void;

  /** Moves cursorIndex forward one entry; equivalent to go(1) */
  forward(): void;

  /** Moves cursorIndex by delta steps (no-op if out of bounds) */
  go(delta: number): void;

  /** Returns cursorIndex */
  getHistoryIndex(): number;

  /** How the current entry was reached; the router restores scroll only on 'traverse' */
  navigationType: 'new' | 'replace' | 'traverse';

  /** Registers a hash listener; returns unsubscribe function */
  onHashChange(callback: (hash: string) => void): Function;

  /** Registers a link click listener; returns unsubscribe function */
  onLinkClick(callback: (route: string) => void): Function;

  /** Sets in-memory title property */
  setTitle(title: string): void;

  /** Clears all listeners and active router references */
  destroy(): void;
}
```

---

## RouteMatcher Class

The `RouteMatcher` class is an environment-agnostic static utility class exported from `avenx-core/runtime`. It is used internally by `AvenxRouter` and `MemoryNavigationDelegate` to compile route patterns into regular expressions, normalize URL hashes with optional namespace prefixes, resolve wildcards, parse and type-coerce query parameters, and match URLs against route definitions.

You can also use `RouteMatcher` directly in your application to programmatically compile and test route patterns or parse parameters without instantiating a full router.

### Importing

```javascript
import { RouteMatcher } from 'avenx-core/runtime';
```

---

### Static Methods Reference

#### `compileRoute(routePattern)`

Compiles a route pattern string containing parameter tokens (`:paramName`) or wildcards (`*`) into a regular expression and tracks parameter names.

- **Signature:** `RouteMatcher.compileRoute(routePattern: string): { regex: RegExp, paramNames: string[] }`
- **Parameters:** `routePattern: string` — The route pattern string (e.g. `'/profile/:id'` or `'/files/*'`).
- **Returns:** `{ regex: RegExp, paramNames: string[] }`
  - `regex`: The compiled `RegExp` instance matching the route pattern.
  - `paramNames`: Array of parameter names extracted from `:param` or `*` tokens (wildcards are named `'wildcard'`).

```javascript
const { regex, paramNames } = RouteMatcher.compileRoute('/profile/:id');
console.log(paramNames); // ['id']
console.log(regex.test('/profile/42')); // true
```

#### `normalizeHash(hash, prefix)`

Normalizes a raw URL hash string and strips optional namespace prefixes.

- **Signature:** `RouteMatcher.normalizeHash(hash: string, prefix?: string): string | null`
- **Parameters:**
  - `hash: string` — Raw hash string (e.g. `'#/app/profile?tab=info'`).
  - `prefix?: string` — Optional namespace prefix string (e.g. `'/app'`).
- **Returns:** `string | null` — Normalized hash starting with `#/` (e.g. `'#/profile?tab=info'`), or `null` if the prefix does not match.

```javascript
// Strips namespace prefix '/app'
const normalized = RouteMatcher.normalizeHash('#/app/dashboard', '/app');
console.log(normalized); // '#/dashboard'

// Returns null if namespace prefix does not match
const mismatch = RouteMatcher.normalizeHash('#/other/dashboard', '/app');
console.log(mismatch); // null
```

#### `matches(routes, hash, options)`

Tests whether a URL hash matches any explicit, non-wildcard route in a collection of route definitions.

- **Signature:** `RouteMatcher.matches(routes: object, hash: string, options?: object): boolean`
- **Parameters:**
  - `routes: object` — Dictionary of route patterns mapped to route definitions.
  - `hash: string` — URL hash string to test.
  - `options?: object` — Optional configuration object (e.g. `{ prefix: '/app' }`).
- **Returns:** `boolean` — `true` if an explicit route pattern matches; `false` if no match exists or if only the top-level fallback (`'*'`) matches. A `*` among a parent route's children counts as an explicit route.

```javascript
const routes = {
  '/home': { page: 'Home' },
  '/user/:id': { page: 'User' },
  '*': { page: 'NotFound' },
};

RouteMatcher.matches(routes, '#/user/42'); // true
RouteMatcher.matches(routes, '#/unknown'); // false (wildcard only does not count)
```

#### `matchRoute(routes, hash, options, activeRouters, currentRouter)`

Matches a URL hash against route definitions, extracting path parameters and type-coerced query parameters. When several patterns match, the most specific one is returned (static segments over `:param` over `*`, ties in declaration order); see [How Routes Are Ranked](/core-concepts/routing/#how-routes-are-ranked). The top-level `'*'` is used only when nothing else matches and no other active router claims the hash.

- **Signature:** `RouteMatcher.matchRoute(routes: object, hash: string, options?: object, activeRouters?: Iterable, currentRouter?: object): object`
- **Parameters:**
  - `routes: object` — Dictionary of route patterns mapped to definitions.
  - `hash: string` — URL hash string to match.
  - `options?: object` — Router options object (e.g. `{ prefix: '/app' }`).
  - `activeRouters?: Iterable` — Optional collection of active router instances to verify fallback wildcard conflicts.
  - `currentRouter?: object` — Current router instance reference.
- **Returns:** `Object` containing:
  - `matchedRoute`: `{ pattern: string, definition: object }` or `null`.
  - `params`: Extracted path parameters and parsed `query` object dictionary.
  - `otherRouterMatches`: `boolean` flag indicating if another active router matched the route.
  - `normalizedHash`: The normalized hash string.

---

### Query Parameter Type Coercion

When `RouteMatcher.matchRoute()` encounters URL search params in the hash (e.g. `#/search?page=2&active=true&query=avenx`), it automatically type-coerces query parameter string values into JavaScript primitives:

- `"true"` → `true` (boolean)
- `"false"` → `false` (boolean)
- A number that reads back the same (`String(Number(value)) === value`, e.g. `"42"`, `"-1"`, `"1.5"`) → number
- Anything else remains a string, including `"01234"`, `"1.50"` and integers a JavaScript number cannot hold exactly (e.g. `"9007199254740993"`).
- A key that appears more than once → an array of its values, in URL order.

```javascript
const routes = {
  '/search': { page: 'SearchPage' },
};

const result = RouteMatcher.matchRoute(routes, '#/search?page=2&active=true&q=js&zip=01234&tag=a&tag=b');
console.log(result.params.query);
// { page: 2, active: true, q: 'js', zip: '01234', tag: ['a', 'b'] }
```

```

```
