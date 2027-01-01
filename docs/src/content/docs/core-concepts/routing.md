---
title: 'Pages & Routing'
description: 'Set up client-side routing, nested pages, dynamic parameters, and guards.'
---

Avenx-JS features a built-in router designed for single-page applications. It handles hash-based navigation (e.g. `#/dashboard`), dynamic parameters, and guards.

## 1. Page Components (`.page.js`)

Pages are top-level components located inside `src/pages/`. They extend `AvenxPage` instead of `AvenxComponent`, enabling them to host child components dynamically.

## 2. Configuring the Router

Define routes in your `src/main.app.js` file by mapping path patterns to page names:

```javascript avenx-build
import { AvenxApp } from 'avenx-core/runtime';
const app = new AvenxApp({ target: '#app' });
// The compiler registers src/pages/home.page.js and profile.page.js.
// Initialize router
app.initRouter({
  '/': 'Home',
  '/profile/:id': 'Profile',
  '*': 'Home', // Fallback route
});
```

Route keys are normalized by stripping any leading `#` (and treating `''` as `'/'`), so `'#/foo'` and `'/foo'` — or `'#/'`, `'/'`, and `''` — refer to the same route. Always write the canonical `'/'`-prefixed pattern in `initRouter()`. A single trailing slash on a non-root URL or route pattern is ignored when matching (for example, `#/about/` matches `/about`, `#/users/7/` matches `/users/:id`, and `#/about/?tab=team` keeps its query parameters), while `#/` remains the root route and `#//` is not collapsed into `#/`. Wildcard routes such as `/files/*` match after that single trailing slash is stripped.

### Keep-Alive Page Caching

Routes can enable page caching by setting the `keepAlive` option. Instead of destroying the page when navigating away, Avenx stores the page instance in an internal Least Recently Used (LRU) cache.

When the user returns to the same route, the cached page instance is restored instead of creating a new one. This preserves the page's DOM state, component state, and any user input that has not been cleared.

```javascript
app.initRouter({
  '/profile/:id': {
    page: 'Profile',
    keepAlive: true,
  },
});
```

When a cached page is restored, the `onActivate(params)` lifecycle hook is called with the latest route parameters. When navigating away from a cached page, `onDeactivate()` is called instead of `onUnmount()`.

This behavior is useful for pages that should preserve their state between navigations, such as dashboards, forms, or long lists. The scroll position belongs to the history entry rather than to the cached page: Back returns to it, while a new link to the same page starts at the top (see [Scroll Position](#12-scroll-position)).

### `keepAliveLimit`

The maximum number of inactive keep-alive page instances is controlled by the `keepAliveLimit` option passed to the `AvenxApp` constructor.

When navigating away from a page configured with `keepAlive: true`:

1. `onDeactivate()` runs and the page instance is moved into the internal LRU cache.
2. If caching another inactive page would exceed `keepAliveLimit`, the least recently used cached page is evicted.
3. The evicted page's `onUnmount()` lifecycle hook runs.

```javascript
const app = new AvenxApp({
  target: '#app',
  keepAliveLimit: 3,
});
```

With this configuration, navigating among four or more keep-alive pages retains only the three most recently used inactive page instances in memory. Older cached pages are automatically removed as needed.

### Keep-alive priority

All keep-alive pages share one cache and one `keepAliveLimit`. By default they are equal, so an expensive page (a dashboard with charts, a scroll position and unsaved filters) can be evicted by a few cheap pages the user visited more recently. A route can say how much its cached page is worth keeping with an object in place of `true`:

```javascript
app.initRouter({
  '/dashboard': { page: 'Dashboard', keepAlive: { priority: 'high' } },
  '/settings': { page: 'Settings', keepAlive: true },
  '/help': { page: 'Help', keepAlive: { priority: 'low' } },
});
```

| `priority` | Meaning                                                        |
| ---------- | -------------------------------------------------------------- |
| `'low'`    | Evicted before any `normal` or `high` page.                    |
| `'normal'` | The default. `keepAlive: true` means `{ priority: 'normal' }`. |
| `'high'`   | Evicted only when no `normal` or `low` page is left to evict.  |

When the cache is full, the page evicted is the **least recently used page of the lowest priority present**. So:

- The cache never holds more than `keepAliveLimit` pages, whatever their priorities. A `high` page is still evicted once every cached page is `high`.
- When every cached page has the same priority, which is the case for any application that uses only `keepAlive: true`, eviction is plain least-recently-used order, exactly as before.
- The page being navigated to is never evicted on the way in.
- An evicted page runs `onUnmount()`, and a restored page runs `onActivate(params)` with the current route parameters, whatever its priority.

Any other `priority` value logs a warning and is treated as `'normal'`. A priority can also be set for every route at once with the router option `keepAlive: { priority: '…' }`, which a route's own `keepAlive` overrides.

`@avenx/persistence` uses the same three names for [stored state when storage is full](/guides/persistence#when-storage-is-full).

A per-route limit, such as capping how many instances of a parameterised route like `/user/:id` stay cached, was considered alongside priority. It solves a different problem and is not part of this option.

### Programmatic Page Cache Invalidation

In addition to automatic LRU eviction via `keepAliveLimit`, developers can manually purge cached page instances from memory using `clearKeepAliveCache(pageName?: string)`.

This is useful when page instances hold stale data or user-specific state that must be cleared (e.g. after a user logs out or updates profile data).

Calling `this.clearKeepAliveCache('UserProfilePage')` (or `app.clearKeepAliveCache('UserProfilePage')`) evicts the specified cached page instance from memory and triggers its `onUnmount()` hook. Calling `this.clearKeepAliveCache()` without arguments purges all cached page instances.

```html avenx-build name=logout-button
<!-- src/components/logout-button.component.js -->
<!-- Inside a Component Action (e.g. Logout / Refresh Button) -->
<action name="handleLogout">
  // Evict specific cached page instance
  this.clearKeepAliveCache('UserProfilePage');

  // Or purge all cached keep-alive pages
  this.clearKeepAliveCache();

  // Navigate to login
  this.$router.navigate('/login');
</action>

<button class="logout" @click="handleLogout">Log out</button>
```

### Route Metadata

Attach arbitrary metadata to any route definition with the `meta` object:

```javascript avenx-build
import { AvenxApp } from 'avenx-core/runtime';

const app = new AvenxApp({ target: '#app' });

app.initRouter({
  '/': 'Home',
  '/second': { page: 'Second', meta: { title: 'Second page', requiresAuth: true } },
});
```

`AvenxRouter` does not interpret `meta` itself — it passes the object through unchanged as `$route.meta` (defaulting to `{}` when a route omits `meta`). `$route.meta` is reactive like the rest of `$route`, so components and templates update when the active route changes, and route guards receive it on `to.meta` and `from.meta` in `canActivate(to, from)`. Typical uses include page titles, breadcrumbs, layout flags, and authentication requirements.

### Redirects

Use `redirect` on a route definition to forward a path to another route without rendering a page for the source path:

```javascript avenx-build
import { AvenxApp } from 'avenx-core/runtime';

const app = new AvenxApp({ target: '#app' });

app.initRouter({
  '/': 'Home',
  '/second': { page: 'Second', meta: { title: 'Second page', requiresAuth: true } },
  '/old': { redirect: '/second' },
});
```

Navigating to `#/old` updates `location.hash` to `#/second` (replacing the current history entry) and renders `Second`. `redirect` can also be a function `(params) => targetHash` that computes the target from matched route parameters.

- **Order relative to guards:** Route-level `redirect` runs **before** any route guards (`beforeEach` or `guards`), `afterEach` hooks, or page mounting on the source route. Guards run on the target route after the redirect resolves.
- **Loop and chain protection:** `AvenxRouter` tracks the redirect chain for each navigation. It aborts with an error if a target appears twice in the chain (redirect loop) or if the chain exceeds the maximum of **10** redirects (`MAX_REDIRECT`). Redirects returned by [route guards](#10-route-guards) count towards the same chain, so a loop between two guards, or between a guard and a route-level `redirect`, is stopped too; when a guard took part, the router then returns to the route it was on.

For conditional redirects based on runtime state, return a redirect path from a [route guard](#10-route-guards) instead.

### Lazy Pages and Async Loaders

A route can name a function that loads its page instead of a registered page name. The page is fetched the first time the route is visited, not when the app starts.

The router accepts two shapes:

```javascript
import { AvenxApp } from 'avenx-core/runtime';

const app = new AvenxApp({ target: '#app' });

app.initRouter({
  '/': 'Home',
  // 1. A bare function as the route definition
  '/reports': () => import('./pages/reports.page.js'),
  // 2. A `loader` on the route definition object
  '/settings': { page: 'Settings', loader: () => import('./pages/settings.page.js') },
});
```

A loader returns a Promise that resolves to either:

- a page class (a class extending `AvenxPage` / `AvenxComponent`), or
- a module whose `default` export is one (which is what `import()` gives you for a page module).

Anything else is rejected with `Page "<name>" must be a class extending AvenxComponent.` and handled like a failed load (see below).

Once a loader has resolved, its class replaces the loader in the app's page registry, so later visits mount it without calling the loader again. Give the route a `page` name, as `/settings` does above, so that caching applies to it: a bare function route has no name of its own, so the router registers it under a generated name on each navigation and calls the loader every time.

You can also register a loader directly and route to it by name with `app.registerPage` (see [`registerPage`](/api-reference/app/#registerpagename-pageclass)):

```javascript
app.registerPage('Reports', () => import('./pages/reports.page.js'));
app.initRouter({ '/reports': 'Reports' });
```

#### While the page loads

- Route guards run first. A guard that denies the navigation stops it before the loader is called.
- The current page stays mounted until the new page has loaded.
- A loading placeholder (`<div class="avenx-router-loading" data-ax-loading="true">`) is appended to the app target. By default it reads `Loading...` and appears only if the load takes longer than 50 ms. Set `loading` on the route, or as a router option, to supply your own content (an HTML string, a DOM node, or a function returning either); an explicit `loading` is shown immediately. The `loadingDelay` router option (milliseconds) overrides the delay in both cases. The placeholder is removed when the load settles.
- If the user navigates elsewhere before the load finishes, the newer navigation wins; the late result is not mounted.

```javascript
app.initRouter(
  {
    '/': 'Home',
    '/reports': {
      page: 'Reports',
      loader: () => import('./pages/reports.page.js'),
      loading: '<p>Loading reports…</p>',
    },
  },
  { loadingDelay: 100 },
);
```

#### When the loader rejects

If the loader's Promise rejects (for example, the chunk could not be fetched) or resolves to something that is not a page:

- the navigation is abandoned: the previous page stays mounted and the URL hash is set back to the previous route;
- the error is logged with `console.error` (no diagnostic code is raised);
- if the router was created with the `guardTimeoutRedirect` option, the router navigates there instead of restoring the previous hash.

The loader stays registered, so the next visit to the route tries it again.

#### With `avenx build --code-splitting`

With code splitting enabled (`avenx build --code-splitting`, `--split`, or `"codeSplitting": true` in `avenx.config.json`), the compiler emits every page under `src/pages/` as its own ES module chunk in `dist/pages/` and registers it with a loader for you, for example:

```javascript
app.registerPage('Reports', () => import('./pages/reports.page.js'));
```

Routes that name a page with a string (`'/reports': 'Reports'`) therefore become lazy without writing a loader yourself, and the loading and failure behaviour above applies to them. Write an explicit loader only for a page the compiler does not register.

## 3. Dynamic Route Parameters

Route segments starting with `:` are dynamic variables. The values parsed from the URL are automatically added to the Page component's `state` object and can be read inside templates or actions:

```html
<!-- src/pages/profile.page.js -->
<!-- state.id will contain the value from /profile/:id -->
<div class="profile">
  <h1>Viewing Profile ID: {{ id }}</h1>
</div>
```

### Query Parameters

The portion of a route hash after `?` is automatically parsed into an object and made available as `state.query`. This works alongside dynamic parameters (`:id`) and can be read the same way,in templates or actions:

```html
<!-- src/pages/dashboard.page.js -->
<!-- #/dashboard?tab=analytics&user=123 ->state.query.tab==='analytics' -->
<div class="dashboard">
  <h1>Current tab: {{ query.tab }}</h1>
</div>
```

Query parameters are also available inside component actions using `this.state.query`:

```javascript
//src/pages/dashboard.page.js
onMount() {
  const tab = this.state.query.tab;
  this.loadTabData(tab);
}
```

#### Type Coercion

While dynamic route parameters are always strings, query parameter values on the other hand are coerced based on their content:

| Raw value                                                        | Parsed as            |
| ---------------------------------------------------------------- | -------------------- |
| `"true"`                                                         | Boolean `true`       |
| `"false"`                                                        | Boolean `false`      |
| A number that reads back the same (e.g. `"16"`, `"-1"`, `"1.5"`) | `Number` (e.g. `16`) |
| Anything else (e.g. `"01234"`, `"1.50"`, `"9007199254740993"`)   | `String`             |

A value becomes a number only when `String(Number(value))` gives the same text back, so nothing in the URL is lost. A postcode such as `01234`, an order number such as `0042` and an ID that a JavaScript number cannot hold exactly stay strings. The rule is per value, so `?id=42` still gives the number `42`: read a parameter with `String(query.id)` when the page needs it as text.

A key that appears more than once maps to an array of its values, in URL order. A key that appears once is never wrapped in an array.

```javascript
//#/settings?darkMode=true&fontSize=16&theme=blue&zip=01234&tag=a&tag=b
state.query = {
  darkMode: true, //boolean
  fontSize: 16, //number
  theme: 'blue', //string
  zip: '01234', //string, the leading zero is kept
  tag: ['a', 'b'], //repeated key
};
```

:::note
If the route hash has no `?` segment,`state.query` is undefined rather than an empty object. Hence, check for its existence before accessing nested properties.
:::

### Wildcard Path Matchers

A `*` inside a route pattern acts as a catch-all wildcard, matching any subpath at that position — including nested segments separated by `/`. This is distinct from a route whose _entire_ pattern is `*`, which is a router-wide fallback (see [Configuring the Router](#2-configuring-the-router)); a pattern like `/docs/*` still only matches paths that start with `/docs/`:

```javascript
app.initRouter({
  '/docs/*': 'Docs',
});
```

The matched subpath is exposed as `state.wildcard`, just like a `:param` value:

```html
<!-- src/pages/docs.page.js -->
<!-- /docs/intro                -> state.wildcard === 'intro' -->
<!-- /docs/concepts/reactivity  -> state.wildcard === 'concepts/reactivity' -->
<div class="docs">
  <h1>Viewing: {{ wildcard }}</h1>
</div>
```

### How Routes Are Ranked

When more than one pattern matches a URL, the most specific one wins, wherever it is declared. Patterns are compared segment by segment, from the left:

1. A static segment (`new`) ranks above a `:param` segment (`:id`).
2. A `:param` segment ranks above a `*` wildcard.
3. The first segment that differs decides. A pattern that ends where the other continues with a `*` ranks higher, so `/docs` wins over `/docs/*` for `#/docs`.
4. Patterns that rank the same (for example `/users/:id` and `/users/:name`) keep declaration order: the one declared first wins.

```javascript
app.initRouter({
  '/users/:id': 'UserDetail',
  '/users/new': 'NewUser', // #/users/new opens NewUser, not UserDetail with id 'new'
  '/:section/edit': 'SectionEdit', // #/users/edit opens UserDetail: `users` outranks `:section`
  '/*': 'CatchAll', // only when nothing more specific matches
  '*': 'NotFound', // router-wide fallback, see below
});
```

Nested routes take part in the same ranking with their full path (the parent's pattern joined with the child's). The router-wide `*` is not ranked: it is used only when no pattern matches and no other router on the page claims the hash (see [Multi-Router Setup](#8-multi-router-setup--namespaces)).

## 4. Accessing Active Route Data

Components can access information about the currently active route using the reactive `$route` getter provided by `AvenxComponent`.

The `$route` object exposes the following properties:

| Property        | Description                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `$route.hash`   | Returns the current route hash.                                                                                          |
| `$route.path`   | Returns the matched route path without the leading `#`.                                                                  |
| `$route.fragment` | What follows a second `#` in the URL, without that `#`, or `''` (see [Fragments](#fragments)).                          |
| `$route.page`   | Returns the active page associated with the current route.                                                               |
| `$route.params` | Contains the dynamic route parameters extracted from the current URL.                                                    |
| `$route.query`  | Contains the parsed query string parameters (see [Query Parameters](#query-parameters)).                                 |
| `$route.meta`   | Contains the `meta` object from the active route definition, or `{}` if omitted (see [Route Metadata](#route-metadata)). |

### Example

The following example shows how to access a route parameter inside a component:

```javascript
import { AvenxComponent } from 'avenx-core/runtime';

export default class UserProfile extends AvenxComponent {
  onMount() {
    console.log(this.$route.params.id);
  }
}
```

If the current route is:

```text
#/profile/42
```

Then:

```javascript
this.$route.params.id; // "42"
```

### Navigation in Progress

Between a click on a link and the new page there may be a guard waiting for a permission check or a lazy page downloading its chunk. `$router.isNavigating` is `true` for that whole time, and `$router.pendingRoute` is the route being navigated to. Both are reactive, so a component outside the routed page can show a progress bar. This one names the page from the route's [`meta`](#route-metadata):

```html avenx-build
<!-- src/components/navigation-progress.component.js -->
<@if $router.isNavigating>
  <div class="navigation-progress" role="status">Loading {{ $router.pendingRoute.meta.title || 'page' }}…</div>
</@if>
```

`isNavigating` turns `false`, and `pendingRoute` becomes `null`, when the navigation settles, however it settles:

- The page has mounted. This happens just before the `afterEach` hooks run.
- A guard refused the navigation.
- The navigation failed, for example because a lazy page did not load or a guard timed out.

A redirect chain is one navigation: the flag stays `true` until its last route settles, while `pendingRoute` follows each step. When a newer navigation supersedes one still in progress, the flag stays `true` and belongs to the newer one.

`pendingRoute` has the properties of `$route` listed above. Its `page` is `null` while a route-level [redirect](#redirects) is being resolved. Each router has its own state, so in a [multi-router setup](#8-multi-router-setup--namespaces) a component reads the state of its own application's router.

The flag is not delayed, so a navigation that takes 20 ms sets it for 20 ms. To keep a fast navigation from flashing the indicator, delay its appearance in CSS, as [`<@suspense delay>`](/core-concepts/resources/) does for a pending resource. An indicator removed before the delay ends is never seen:

```css
.navigation-progress {
  animation: navigation-progress-in 0s 150ms both;
}

@keyframes navigation-progress-in {
  from {
    visibility: hidden;
  }
}
```

## 5. Declarative Navigation (`data-ax-link`)

Use `<a href="#/about">About</a>` for a standard link. The browser follows the hash in `href` directly. This button uses `data-ax-link` to navigate to the home route (`/`).

```html avenx-build
<button type="button" data-ax-link="/">Home</button>
```

The default browser delegate catches clicks on any element with `data-ax-link`, including clicks on its children and on elements added after mount. It prevents the default click action and passes the attribute value to `router.navigate()`. Both `/about` and `#/about` target the `/about` route.

Some clicks are left to the browser. On a link with an `href`, a click with Ctrl, Cmd, Shift or Alt held, and any click on a link with `download` or a `target` other than `_self`, behaves as it does on any other link: Ctrl+click opens the `href` in a new tab, and the current page stays where it was. The browser follows `href`, not `data-ax-link`, so give the `href` the full hash, prefix included. A click with a button other than the primary one is left alone too, and so is a click that an earlier handler has already prevented, such as `@click.prevent` on a button inside a clickable card. A `<button data-ax-link>` has no browser default, so it navigates on a modified click as well.

With a single browser router configured with `prefix: '/widget'`, both About targets produce `#/widget/about`. Leave the prefix out of `data-ax-link` because the router adds it. A plain `href` needs the full hash, such as `#/widget/about`. When several browser routers share a page, they all receive delegated clicks. Use a plain hash link with the full destination or call `this.$router.navigate('/about')` from a component action to select a router explicitly.

The `MemoryNavigationDelegate` has no DOM click listener. Call `router.navigate('/')` to exercise the Home transition in memory-mode tests.

## 6. Programmatic History Navigation

In addition to `router.navigate(hash)`, `AvenxRouter` exposes methods for traversing the browser / session history stack programmatically: `back()`, `forward()`, and `go(delta)`. These are available on the router instance and, inside components, via `this.$router`.

| Method             | Description                                                                                                      | Equivalent to                               |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `router.back()`    | Navigates backward one step in the history stack.                                                                | `router.go(-1)` / `window.history.back()`   |
| `router.forward()` | Navigates forward one step in the history stack.                                                                 | `router.go(1)` / `window.history.forward()` |
| `router.go(delta)` | Moves to a relative history position given by the integer `delta` (negative to go back, positive to go forward). | `window.history.go(delta)`                  |

### Back Buttons

```html avenx-build
<!-- src/components/nav-bar.component.js -->
<button @click="goBack">← Back</button>

<action name="goBack"> this.$router.back(); </action>
```

### Multi-Step Wizards

`go(delta)` is useful for jumping more than one step at a time — for example, skipping back over several wizard steps that each pushed their own history entry:

```html avenx-build
<!-- src/components/checkout-wizard.component.js -->
<button @click="backToPayment">← Back to Payment</button>

<action name="backToPayment">
  // From a step two screens ahead of Payment, jump back two steps at once
  this.$router.go(-2);
</action>
```

### Cancel Handlers

A "Cancel" action in a form or modal commonly needs to return the user to wherever they came from, without hard-coding the previous hash:

```html avenx-build
<!-- src/pages/edit-profile.page.js -->
<button @click="cancelEdit">Cancel</button>

<action name="cancelEdit"> this.$router.back(); </action>
```

:::note
`back()`, `forward()`, and `go(delta)` move the history cursor but that doesn't guarantee a route change — if there's nowhere to go, the call is a no-op. Route guards (`canActivate`) still run against the resulting route once the history position (and therefore the hash) actually changes.
:::

### Delegate Behavior & Testability

History traversal is delegated to whichever `NavigationDelegate` the router is configured with (see [Pluggable Navigation Delegates](/api-reference/router-guard/#pluggable-navigation-delegates-navigationdelegate) in the API reference):

- **`BrowserNavigationDelegate`** forwards `back()`, `forward()`, and `go(delta)` directly to `window.history`, so the browser's own back/forward buttons and programmatic calls behave identically.
- **`MemoryNavigationDelegate`** maintains its own in-memory history array and cursor index instead of relying on `window.history`. Calling `go(delta)` moves that cursor and re-emits the resulting hash to subscribers, which makes backward/forward transitions deterministic and easy to assert in unit and integration tests, without a DOM or `jsdom` history mock.

```javascript
import { MemoryNavigationDelegate } from 'avenx-core/runtime';

const delegate = new MemoryNavigationDelegate('#/step-1');
delegate.setHash('#/step-2');
delegate.setHash('#/step-3');

delegate.back();
delegate.getHash(); // '#/step-2'

delegate.go(-1);
delegate.getHash(); // '#/step-1'

delegate.forward();
delegate.getHash(); // '#/step-2'
```

## 7. In-Place Parameter Updates

:::caution
When navigating between routes that resolve to the **same page component class** (for example, from `#/profile/1` to `#/profile/2`), Avenx does **not** unmount and remount the page. It updates the route parameters and state on the existing page instance in place instead. This means `onMount()` and `onUnmount()` do **not** re-run during this kind of navigation — only `onUpdate()` fires.
:::
If a page relies solely on `onMount()` to fetch data based on a route parameter, that data becomes stale after navigating to a matching route with a different parameter, since `onMount()` only runs once, when the page is first mounted.
To react correctly to parameter changes, compare the incoming value against the previously seen value inside `onUpdate()`, and only re-fetch when it has actually changed:

```javascript
// src/pages/profile.page.js
onMount() {
  this._lastId = this.state.id;
  this.fetchProfile(this.state.id);
}
onUpdate() {
  if (this.state.id !== this._lastId) {
    this._lastId = this.state.id;
    this.fetchProfile(this.state.id);
  }
}
```

:::note
Guard the comparison against the previous value. `onUpdate()` runs after **every** page update, not just parameter changes, so without the check you would re-fetch on every unrelated state change too.
:::
See [Page Reuse During Navigation](/api-reference/page/#page-reuse-during-navigation) in the `AvenxPage` API reference for more detail on when a page instance is reused versus recreated.

### Rebuilding the page instead (`remountOnParams`)

If a page should start again for every parameter value, set `remountOnParams` on its route:

```javascript
app.initRouter({
  '/profile/:id': { page: 'Profile', remountOnParams: true },
});
```

From `#/profile/1` to `#/profile/2`, the old page now runs `onUnmount()`, and a new one with fresh state runs `onBeforeMount()` and `onMount()`. The same happens on Back and Forward. Guards, the route's `transition` and `mode`, and scrolling work as they do between two different pages.

- Only path parameters count. A change to the query string or the fragment updates the page in place.
- A layout stays mounted; only the page inside it is rebuilt. Set the option on the route of the page itself: on a parent route it has no effect.
- It cannot be combined with `keepAlive`, which asks to keep the instance. `initRouter()` throws [`AVX_R43`](/troubleshooting/errors/#avx_r43--route_remount_keep_alive) for such a route, also when `keepAlive` comes from the router options. Set `keepAlive: false` on the route in that case.

To rebuild one component rather than the page, give it a [`key`](/core-concepts/components/#resetting-a-component-with-key), such as `<ProfileForm :key="id" />`.

## 8. Multi-Router Setup & Namespaces

Avenx-JS supports running **multiple independent `AvenxRouter` instances at the same time** on the same page — for example, a host application and one or more embedded micro-frontends, each with their own routes, pages, and navigation lifecycle.

### Isolating routers with `prefix`

Each router created via `app.initRouter(routes, options)` can be given a `prefix` in its options. A router only ever handles hashes that start with its own prefix — any hash that doesn't match is ignored completely by that router, including its wildcard route.
Route patterns are written **relative to the prefix**, not including it:

```javascript
// Host app — no prefix, owns the root of the hash space
const hostApp = new AvenxApp({ target: '#app' });
hostApp.registerPage('Home', Home);
hostApp.initRouter({
  '/': 'Home',
  '*': 'Home',
});
// Embedded widget — everything under #/widget/... belongs to this router
const widgetApp = new AvenxApp({ target: '#widget' });
widgetApp.registerPage('WidgetHome', WidgetHome);
widgetApp.initRouter(
  {
    '/home': 'WidgetHome', // matches #/widget/home
    '*': 'WidgetHome',
  },
  { prefix: '/widget' },
);
```

Navigating with `router.navigate(hash)` on a prefixed router automatically prepends its `prefix`, so calling `navigate('#/home')` on `widgetApp`'s router produces `#/widget/home`. Redirects work the same way: write the target of a route's `redirect`, or of a redirect a guard returns, without the prefix.

### Coordinating wildcard fallbacks with `window.__avenx_routers`

Every `AvenxRouter` registers itself in a global `window.__avenx_routers` set when it's created, and removes itself when `destroy()` is called. Routers use this registry to avoid stepping on each other's wildcard (`*`) fallback routes.
When a router can't match the current hash against any of its own named routes, it does **not** immediately fall back to its `*` route. Instead, it first checks every _other_ router registered in `window.__avenx_routers` to see whether one of them owns that hash (respecting each router's own `prefix`). Only if **no other router claims the hash** does the local wildcard fire.
This means, in the example above, if `hostApp`'s router doesn't have a matching route for `#/widget/home`, it won't incorrectly trigger its own `*` fallback — it detects that `widgetApp`'s router owns that hash and steps aside.
:::note
Only named routes count when checking whether another router "owns" a hash — a router's top-level `*` fallback is never considered a match by other routers, so two routers with `*` fallbacks never block each other. A pattern that contains a `*`, such as `/docs/*`, is a named route, and so is a `*` among a parent route's children (it matches like `/<parent>/*`).
:::
:::caution
Because routers coordinate through a shared global registry, always call `router.destroy()` when tearing down a router instance (for example, when unmounting a micro-frontend). A router left in `window.__avenx_routers` after it's no longer in use keeps its `hashchange` listener attached and continues to be consulted by other routers' fallback checks.
:::

## 9. Page Titles

When a route is resolved, the router can automatically update `document.title`. Add a `title` property to any route definition — either a static string or a dynamic function that receives the parsed route parameters:

```javascript
app.initRouter({
  '/': { page: 'Home', title: 'Home' },
  '/profile/:id': { page: 'Profile', title: (params) => `Profile ${params.id}` },
  '*': { page: 'NotFound', title: 'Page Not Found' },
});
```

### Title Prefix & Suffix

To avoid repeating your app name in every route, pass `titlePrefix` or `titleSuffix` in the router options. They are prepended / appended to every resolved title automatically:

```javascript
app.initRouter(
  {
    '/': { page: 'Home', title: 'Home' },
    '/about': { page: 'About', title: 'About Us' },
  },
  { titleSuffix: ' — MyApp' },
);
// Results in "Home — MyApp", "About Us — MyApp"
```

:::note
Routes that do not declare a `title` property leave `document.title` unchanged. This lets you opt individual routes out of automatic title management.
:::

### Accessibility on navigation

After a successful navigation, the router announces the current `document.title`
through a visually hidden, polite `role="status"` region. It clears the region
before each announcement so that navigating between routes with the same title
can announce it again. Give routes meaningful titles for useful announcements.

On later navigations, the router moves focus to the new page container and adds
`tabindex="-1"`, keeping it out of the normal Tab order. Tab then continues
through the new page's content. To nominate a different element, mark it with
`data-ax-page-heading`:

```html avenx-build
<h1 data-ax-page-heading>Profile</h1>
```

The router adds `tabindex="-1"` when the target has no `tabindex` and focuses
it with `preventScroll: true`, so it does not disturb the router's
[scroll position](#12-scroll-position). The
initial page load does not move focus. A same-route navigation does not move
focus or announce. Set `focus: 'none'` when the application manages focus, or
`announce: false` to disable the live-region announcement:

Use the router's `a11y` options to choose another target or disable either
behavior:

```javascript
app.initRouter(routes, {
  focus: 'page', // 'page' (default) | 'none'
  announce: true,
  a11y: { focusTarget: '[data-main-heading]' },
});
```

If the custom selector finds nothing in the new page, the router falls back to
the page container. See the
[router API reference](/api-reference/router-guard) for option defaults.

## 10. Route Guards

Guards decide whether a transition to a page is allowed. Create a guard using the CLI:

```bash
npx avenx g guard auth
```

Implement the `canActivate(to, from)` method. Return a boolean, a redirect string, or a Promise:

```javascript
// src/guards/auth.guard.js
import { AvenxGuard } from 'avenx-core/runtime';
export default class AuthGuard extends AvenxGuard {
  canActivate(to, from) {
    // Return true to allow, false to block, or hash path to redirect
    if (to.hash === '#/dashboard' && !window.isLoggedIn) {
      return '#/login';
    }
    return true;
  }
}
```

:::caution
Redirect paths returned from `canActivate` must start with `#`. `AvenxRouter.navigate` only applies the configured `prefix` and namespace settings to hash paths — a path without the `#` prefix bypasses this resolution and can break navigation in apps served with a custom `prefix`.
:::warning
Redirect paths must start with a `#` prefix to ensure router prefix and namespace settings are respected. For unconditional route aliases that do not depend on guard logic, see [Redirects](#redirects).
:::
Map guards to routes in your application router initialization:

```javascript
app.initRouter({
  '/': 'Home',
  '/dashboard': { page: 'Dashboard', guards: [AuthGuard] },
});
```

---

## 11. Nested Routes & Layout Components

`AvenxRouter` supports nested routes to arbitrary depth with persistent layouts at every level (`children: [...]`, `layout: Component`). Child views share surrounding UI — such as navigation headers, sidebars, breadcrumbs, and footers — and unchanged layouts stay mounted during sibling transitions. Each layout can be a component class, as shown below, or the name of a registered page.

### Route Configuration Schema

To configure nested routes, define a parent route object containing a `layout` component reference and a `children` array of child route definitions:

```javascript
import AppLayout from './layouts/app-layout.component.js';

app.initRouter({
  '/': { page: 'Home', title: 'Home' },

  // Parent route with layout and nested children
  '/admin': {
    layout: AppLayout,
    children: [
      { path: '/dashboard', page: 'AdminDashboard', title: 'Admin Dashboard' },
      { path: '/users', page: 'AdminUsers', title: 'User Management' },
      { path: '/settings', page: 'AdminSettings', title: 'System Settings' },
    ],
  },

  '*': { page: 'NotFound', title: 'Page Not Found' },
});
```

### Layout Component Structure

A Layout component acts as a shell that wraps nested child page components. During child route navigation, the Layout component remains mounted, preserving its internal reactive state, animations, and DOM tree:

```html
<!-- src/layouts/app-layout.component.js; .component.js files compile anywhere under src/ -->
<state activeTab="'dashboard'" />

<action name="navigateTab"> const [tabPath] = args; this.state.activeTab = tabPath; </action>

<div class="admin-layout">
  <!-- Persistent Sidebar Navigation -->
  <aside class="sidebar">
    <nav>
      <a href="#/admin/dashboard" @click="navigateTab('dashboard')">Dashboard</a>
      <a href="#/admin/users" @click="navigateTab('users')">Users</a>
      <a href="#/admin/settings" @click="navigateTab('settings')">Settings</a>
    </nav>
  </aside>

  <!-- Child View Mount Target -->
  <main class="content-view">
    <slot></slot>
  </main>
</div>
```

---

### Key Behavior & Features

#### 1. Layout Persistence During Transitions

When navigating between child routes sharing the same parent `layout` (for example, moving from `#/admin/dashboard` to `#/admin/users`), `AvenxRouter` keeps the `AppLayout` instance intact. Only the child page component mounted inside the `<slot>` is swapped out. This eliminates layout flicker, preserves sidebar scroll positions, and prevents re-triggering API calls in `AppLayout.onMount()`.

#### 2. Parameter Inheritance

Child routes automatically inherit dynamic path parameters defined on parent route paths.

```javascript
app.initRouter({
  '/org/:orgId': {
    layout: OrgLayout,
    children: [{ path: '/members/:memberId', page: 'MemberDetail' }],
  },
});
```

When navigating to `#/org/acme-corp/members/42`:

- Parent parameter `:orgId` = `'acme-corp'`
- Child parameter `:memberId` = `'42'`
- Both parameters are merged and passed into `MemberDetail` page component props and `$route.params` (`{ orgId: 'acme-corp', memberId: '42' }`).

#### 3. Matching Children and the Child Fallback

Children are ranked with every other route by their full path (see [How Routes Are Ranked](#how-routes-are-ranked)), so a static child such as `new` wins over a `:id` sibling whichever is declared first.

A child whose path is `*` is that parent's fallback: it matches any path under the parent that no more specific route matches, and it mounts inside the parent's layout. The router-wide `*` is used only for paths that no route, including a child fallback, matches.

```javascript
app.initRouter({
  '/admin': {
    layout: AppLayout,
    children: [
      { path: '/users', page: 'AdminUsers' },
      { path: '*', page: 'AdminNotFound' }, // #/admin/anything-else, inside AppLayout
    ],
  },
  '*': { page: 'NotFound' }, // #/elsewhere
});
```

#### 4. Multi-Level Nesting (Three-Level Example)

Routes can nest beyond one level. Each layout renders its direct child inside its own `<slot>` (or `[data-ax-router-view]` outlet), and relative child paths resolve against their parent. Navigating between siblings reuses every unchanged layout above the deepest changed segment, preserving its DOM, reactive state, and scroll position.

```javascript
import SettingsLayout from './layouts/settings-layout.component.js';
import BillingLayout from './layouts/billing-layout.component.js';

app.initRouter({
  '/settings': {
    layout: SettingsLayout,
    meta: { requiresAuth: true, section: 'settings' },
    guards: [authGuard],
    children: [
      { path: 'profile', page: 'ProfilePage' },
      {
        path: 'billing',
        layout: BillingLayout,
        meta: { section: 'billing' },
        guards: [billingGuard],
        children: [
          { path: 'invoices', page: 'InvoicesPage', keepAlive: { priority: 'high' } },
          { path: 'methods', page: 'MethodsPage', guards: [ownerGuard] },
          { path: 'invoices/:invoiceId', page: 'InvoiceDetailPage', remountOnParams: true },
        ],
      },
    ],
  },
});
```

With this configuration:

- **Prefix reuse**: Navigating from `#/settings/billing/invoices` to `#/settings/billing/methods` keeps both `SettingsLayout` and `BillingLayout` mounted and swaps only the leaf page inside `BillingLayout`'s outlet. Moving to `#/settings/profile` keeps `SettingsLayout` mounted and tears down `BillingLayout` and its child.
- **Guard order**: Guards run from outermost route inward — global `beforeEach` hooks, then `authGuard`, then `billingGuard`, then `ownerGuard`. Returning `false`, cancelling, or redirecting at any level stops the remaining guards.
- **Metadata merging**: `to.meta` and `currentRoute.meta` merge metadata from outermost ancestor inward, so `InvoicesPage` receives `{ requiresAuth: true, section: 'billing' }`.
- **Keep-alive & `remountOnParams`**: Keep-alive caching, `priority`, and `remountOnParams` work at every depth. Cached entries are keyed by the full layout chain, so a cached leaf restores into its own layout outlet without colliding with the same page under another layout.
- **Relative paths & deep ranking**: Child paths may be relative (`'invoices'`) or start with `'/'`, and dynamic parameters at multiple levels are ranked segment by segment and merged into `$route.params`.

## 12. Scroll Position

After a navigation the router scrolls the window:

1. On Back, Forward and a reload, to where the reader was on that history entry.
2. Otherwise, when the URL has a [fragment](#fragments) that names an element on the page, to that element.
3. Otherwise, to the top.

Positions are recorded per history entry, not per URL. Opening the same list twice keeps two positions, and following a link to a page visited before starts at the top. This holds for [keep-alive](#keep-alive-page-caching) pages too: a cached page recovers its position when it is reached with Back or Forward.

### `scrollBehavior`

Pass a `scrollBehavior` function in the router options to decide yourself. This one is the default policy, except that it leaves the scroll alone when a page is [updated in place](#7-in-place-parameter-updates):

```javascript avenx-build
import { AvenxApp } from 'avenx-core/runtime';

const app = new AvenxApp({ target: '#app' });

app.initRouter(
  { '/': 'Home', '/second': 'Second' },
  {
    scrollBehavior(to, from, saved) {
      if (saved) return saved; // Back, Forward or reload
      if (to.fragment) return { el: '#' + to.fragment }; // deep link
      if (from && to.page === from.page) return; // same page, new parameters
      return { top: 0 }; // new page
    },
  },
);
```

- `to` and `from` are routes with the properties of `$route`. `from` is `null` for the first page.
- `saved` is `{ left, top }` on Back, Forward and a reload when a position was recorded for that entry, and `null` otherwise.

| Return value                      | Effect                                                                                                                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ top, left }`                   | Scrolls to that offset in pixels. An axis left out keeps its position.                                                                                                                                  |
| `{ el }`                          | Scrolls the element to the top of the view. `el` is a selector or an element. `#name` is looked up as an id first, so an id that is not a valid selector works. Nothing happens when no element matches. |
| Nothing, `null` or `false`        | Leaves the scroll alone.                                                                                                                                                                                |
| A promise of one of the above     | Scrolls when it resolves.                                                                                                                                                                               |

Add `behavior: 'smooth'` to either object to animate the scroll. To keep a heading clear of a sticky header, give it `scroll-margin-top` in CSS.

`scrollBehavior: false` turns the policy off: the router does not scroll, and the browser's own `history.scrollRestoration` stays as it was.

### When it runs

`scrollBehavior` is called two animation frames after the new page has mounted, so the page is in the document and laid out. The `afterEach` hooks have run by then.

- **Lazy pages**: after the page has loaded and mounted. A page left behind that delays its unmount with a promise from `onBeforeLeave()` delays the scroll as well.
- **Page transitions**: with `mode: 'out-in'` the old page keeps its position while it leaves, and the scroll happens once the new page has mounted, as it starts to enter. In the default mode both pages are on screen, and the scroll happens as the transition starts.
- **Refused, redirected and superseded navigations**: a refused navigation does not scroll. A redirect scrolls once, for the page it ends on. A navigation superseded before its page mounted is skipped.
- **The same URL again**: nothing happens when the route and the fragment are those already shown, because no navigation takes place.

Content that a mounted page loads later, for example inside `<@suspense>`, is not there yet, and the browser cannot scroll beyond the end of the page. Return a promise to wait for it:

```javascript
app.initRouter(routes, {
  async scrollBehavior(to, from, saved) {
    if (to.page === 'Orders') await ordersLoaded();
    return saved ?? { top: 0 };
  },
});
```

If the reader starts another navigation before the promise settles, its result is dropped. A policy that throws or rejects is logged, and the navigation stands.

### Fragments

The route already uses the `#` of the URL, so a fragment inside a page follows a second one: `#/docs/routing#keep-alive`, after the query if there is one. It takes no part in matching. The route object has it, decoded and without the `#`, as `fragment`, while `hash` stays the route without it:

```javascript
// #/docs/routing?tab=api#keep-alive
this.$route.hash; // '#/docs/routing?tab=api'
this.$route.fragment; // 'keep-alive'
```

Write links to a heading in full, `<a href="#/docs/routing#keep-alive">`. A plain `<a href="#keep-alive">` replaces the route.

### Which element scrolls

The router scrolls the window unless `scrollElement`, a selector or an element, names another scrolling box. Its position is then the one recorded.

A router with a `prefix` that [shares the page](#8-multi-router-setup--namespaces) with another router does not scroll by default, so that an embedded widget cannot move the page around it. Give it the panel it lives in:

```javascript
widgetApp.initRouter(routes, { prefix: '/widget', scrollElement: '#widget' });
```

Without `scrollElement`, a `scrollBehavior` function on such a router acts on the window. In a panel, `{ el }` does not take `scroll-margin` into account.

### What is stored

While a router scrolls the window it sets `history.scrollRestoration` to `'manual'`, so that the browser does not restore positions as well, and `router.destroy()` puts the previous value back. The recorded positions are kept in `history.state` under `__avenxScrollPositions`, next to whatever the application stored there. If you call `history.replaceState` yourself, spread the existing `history.state` into the new one.

With a [custom navigation delegate](/api-reference/router-guard/#pluggable-navigation-delegates-navigationdelegate) that does not implement `getHistoryIndex()` and `navigationType`, `saved` is always `null`. Without a window, as during server-side rendering, `scrollBehavior` is not called.
