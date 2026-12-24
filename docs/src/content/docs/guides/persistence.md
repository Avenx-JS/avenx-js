---
title: 'State Persistence (@avenx/persistence)'
description: 'Make Avenx bridge state survive a page reload with the official persistence plugin.'
---

State in an Avenx application lives in memory, which means a reload throws it
away. A shopping cart, a chosen theme, a half-finished form: all gone.

`@avenx/persistence` is the official plugin that fixes that. It is an
extension of Avenx state rather than a second store — your data stays in the
[Bridge](/core-concepts/bridges) that already owns it, mutations still go
through that bridge's actions, and components still read it exactly as before.
The plugin only adds two movements around it:

- **state → storage**, whenever a persisted value changes
- **storage → state**, once, when the bridge first initializes

---

## Installation

`@avenx/persistence` is not on npm yet, so `npm install @avenx/persistence`
fails with a 404. Until a release publishes it, build it from a checkout of the
Avenx repository and install the result. These commands assume the checkout
sits next to your project, in the same parent folder:

<!-- avenx-build-skip: Shell setup and package installation. -->

```bash
# Once: get the repository and the tools its packages build with
git clone https://github.com/avenx-js/avenx-js.git
cd avenx-js
npm ci

# Pack the core and the plugin. Each command prints the .tgz file it wrote.
npm pack
npm pack ./plugins/avenx-persistence

# In your project
cd ../my-app
npm install ../avenx-js/avenx-core-<version>.tgz ../avenx-js/avenx-persistence-<version>.tgz
```

Replace `<version>` with the version in the file names `npm pack` printed.
Install `avenx-core` from the same checkout as the plugin: the plugin is built
against the core beside it and requires exactly that version.

Your imports are the same either way. Once the package is on npm, this step
becomes `npm install @avenx/persistence` and nothing else changes.

## Persisting a bridge

A bridge already has a hook that runs once, the first time anything reads it:
`setup()`. Call `persist()` there and return its result.

```javascript avenx-build=persistence kind=bridge name=cart
// src/global/cart.bridge.js
import { bridge } from 'avenx-core/runtime';
import { persist } from '@avenx/persistence';

export default bridge({
  state: { items: [], coupon: null },

  get total() {
    return this.items.reduce((sum, item) => sum + item.price, 0);
  },

  add(item) {
    this.items.push(item);
  },

  setup() {
    return persist(this, { key: 'cart' });
  },
});
```

That is the whole integration. Nothing in any component changes:

```html avenx-build=persistence kind=component name=cart-badge
<!-- src/components/cart-badge/cart-badge.component.js -->
import cart from '../../global/cart.bridge.js';

<span class="badge">{{ cart.items.length }}</span>
```

Reload the page and the cart is still there.

:::note
**Why `setup()`?** It is the one place in an Avenx application where restoring
is legitimate. Bridge state is [read-only outside the
bridge](/core-concepts/bridges) so that every mutation has a single traceable
origin — and inside `setup()`, `this` is the bridge's own write-capable facade,
so a restore is a write from inside the bridge like any other. Avenx also runs
`setup()` exactly once, lazily, untracked and detached from any component's
scope, and calls whatever it returns on `$dispose`, which is precisely the
lifetime persistence needs.
:::

## Installing the plugin

`persist()` works on its own defaults. Installing the plugin sets
application-wide defaults for every persisted bridge and adds
`app.$persistence`:

```javascript avenx-build=persistence
// src/main.app.js
import { AvenxApp } from 'avenx-core/runtime';
import { avenxPersistence } from '@avenx/persistence';

const app = new AvenxApp({ target: '#app' });

app.use(avenxPersistence, { prefix: 'shop:', version: 2 });
```

Install it before any persisted bridge is read. A bridge hydrates on first use
and reads its configuration once at that moment; a plugin installed later warns
that it arrived too late rather than applying to only half the application.

You can also install the plugin with `createAvenxPersistence`. `avenxPersistence` is the plugin object itself, passed to `app.use` together with its options. `createAvenxPersistence(options)` takes the same options and returns a plugin with them already filled in, so you pass it on its own:

<!-- avenx-build-skip: App fragment requiring an existing app. -->

```javascript
import { createAvenxPersistence } from '@avenx/persistence';

app.use(createAvenxPersistence({ prefix: 'shop:', version: 2 }));
```

:::note
**Toolchain.** The Avenx CLI resolves and bundles imports from bridge modules,
including third-party packages. The imports above use the same form with the
CLI, Vite via `@avenx/vite`, Rollup, and webpack. The plugin also provides
`dist/avenx-persistence.global.js` for applications that prefer a script tag;
it is an alternative, not a requirement of the CLI. See the plugin README for
both forms.
:::

## Choosing what is persisted

Every key declared in `state` is persisted by default. Getters never are: they
are derived, and recompute from the restored state on their own.

Use `exclude` for anything that should not outlive the page:

<!-- avenx-build-skip: Method fragment to place inside a bridge. -->

```javascript
setup() {
  return persist(this, { key: 'cart', exclude: ['isLoading', 'draftNote'] });
}
```

Two kinds of state belong there: transient UI flags, which would come back as a
stuck spinner, and anything you would rather not leave on the device at all.
`include` does the same job from the other direction.

## Where it is stored

The `storage` option takes any object with the three methods Web Storage
already defines — `getItem`, `setItem`, `removeItem` — so `window.localStorage`
qualifies as it stands, and so does a custom backend:

<!-- avenx-build-skip: Import and method fragment to place in a bridge module. -->

```javascript
import { browserSessionStorage } from '@avenx/persistence';

setup() {
  return persist(this, { key: 'wizard', storage: browserSessionStorage() });
}
```

| Adapter                   | Lifetime                                                 |
| ------------------------- | -------------------------------------------------------- |
| `browserLocalStorage()`   | Survives reloads and a closed browser. **The default.**  |
| `browserSessionStorage()` | Survives reloads; ends with the tab.                     |
| `memoryStorage()`         | Ends with the page. For tests and server-side rendering. |

If the browser has storage switched off or refuses a write — private browsing,
an exhausted quota — the two browser adapters warn once and fall back to
memory. The application keeps working; it just stops surviving reloads.

## Versions and stale state

Persisted data outlives the code that wrote it: a user who last visited three
releases ago still has that release's state on their device.

Each stored value records the `version` it was written for. When that does not
match what the application expects, the data is **discarded** and the bridge
starts from its declared defaults — an old shape never reaches code that no
longer understands it. Bump `version` whenever you change the shape of
persisted state, and add `migrate` when the old data is worth keeping:

<!-- avenx-build-skip: Method fragment to place inside a bridge. -->

```javascript
setup() {
  return persist(this, {
    key: 'cart',
    version: 2,
    // v1 stored `products`; v2 calls the same thing `items`.
    migrate: (state, fromVersion) =>
      fromVersion === 1 ? { items: state.products ?? [] } : null,
  });
}
```

Returning `null` discards the data. If `migrate` throws, the data is discarded
and the failure is reported — a broken migration costs a stored value, never
the application.

## Expiry

A version protects against an old shape. `ttl` protects against old content, such
as a cart from six months ago:

<!-- avenx-build-skip: Method fragment without an enclosing bridge. -->

```javascript
setup() {
  return persist(this, { key: 'cart', ttl: '7d' });
}
```

`ttl` takes a number of milliseconds or a string with one of the units `ms`, `s`,
`m`, `h`, `d` and `w`. Set it on a bridge, or in `app.use()` as the default for
every bridge. Anything else throws where it is written.

**The time runs from the last write.** Every saved change starts it again, and
reading or restoring the state does not extend it. Use `ttl` as follows:

- For state that should last as long as the user keeps changing it, such as a cart
  or a draft, set it to the longest pause you want to allow.
- For a cached response, which is written once per fetch, it is the maximum age.

Expiry is checked when the state is restored, so state on an open page does not
disappear while someone is using it. Expired state is removed from storage and
the bridge starts from its declared defaults. This is reported with the phase
`expired`. With `sync: true`, other tabs whose state has expired too return to
their defaults, so they cannot save the old values again.

State whose age is unknown also counts as expired: a timestamp in the future, and
state saved before the bridge had a `ttl`. Adding `ttl` to a released application
therefore discards the saved state of existing users once.

The `ttl` covers the whole bridge. To give two values different lifetimes, keep
them in two bridges.

## When persistence fails

Persistence never throws into your application. A store that is blocked, full
or holding unreadable data leaves the bridge on its declared defaults, and the
failure is reported through the Avenx logger and to an `onError` callback:

<!-- avenx-build-skip: App fragment requiring the plugin and an application error reporter. -->

```javascript
app.use(avenxPersistence, {
  onError: ({ key, phase, message }) => {
    reportToMonitoring(`persistence ${phase} failed for ${key}: ${message}`);
  },
});
```

`phase` is one of `read`, `write`, `quota`, `serialize`, `deserialize`,
`malformed`, `expired`, `version` or `migrate`, so a full quota can be handled differently
from a corrupted value. Diagnostics name the key and the phase, never the
persisted value.

Configuration mistakes are the exception — a missing `key`, an `include` naming
a state key that does not exist — and those throw where they are written.

## Debouncing writes

By default (`debounce: 0`), `@avenx/persistence` coalesces writes per scheduler
flush: multiple changes in the same tick produce one write, while changes across
separate ticks (such as typing in a draft form or dragging a slider) each write
synchronously.

Pass `debounce` (in milliseconds) to wait for quiet across ticks before writing,
either globally or on an individual `persist()` call (the per-bridge value
overrides the global default):

```javascript
app.use(avenxPersistence, {
  storage: browserLocalStorage(),
  debounce: 300,
});
```

When `debounce` is greater than `0`, any pending write is automatically flushed
on bridge teardown (`$dispose()`), on `pagehide`, and when `document.visibilityState`
becomes `'hidden'`. You can also force an immediate write at any time with
`app.$persistence.flush()`.

Be aware of the trade-off: a debounced value can lag up to `debounce`
milliseconds behind live state, which is the window of exposure if a crash or
abrupt termination prevents those flush hooks from running. (`debounce` was
chosen over a fixed-interval `throttle` so bursts of typing settle into a single
write after the user pauses.)

## Cross-tab synchronization

By default (`sync: false`), restoration happens once at startup: if two tabs of
the same application are open on `localStorage`, changes made in one tab are not
propagated to the other, so **the last tab to write wins** and silently
overwrites changes from other tabs.

Set `sync: true` (globally or per bridge) to listen for `window` `storage`
events and apply updates from other tabs live:

<!-- avenx-build-skip: App fragment requiring an installed persistence plugin. -->

```javascript
app.use(avenxPersistence, {
  storage: browserLocalStorage(),
  sync: true,
});
```

Incoming cross-tab updates pass through the same `deserialize`, envelope, and
`version`/`migrate` checks as `restore()`, report failures via `onError` without
throwing, and do not write back to storage. The listener is removed when the
bridge is disposed.

`sync: true` only applies to `browserLocalStorage()` (shared across tabs on the
same origin). Passing `sync: true` with `browserSessionStorage()` or
`memoryStorage()` logs a warning and has no effect.

## Reaching persistence directly

<!-- avenx-build-skip: App fragment requiring an installed persistence plugin. -->

```javascript
app.$persistence.flush(); // write pending changes now
app.$persistence.clear('cart'); // discard stored data; live state is untouched
app.$persistence.clear(); // discard everything this application persists
```

`flush()` belongs in a `pagehide` handler, because the queued write runs at the
end of the tick and a page that is going away may not get one:

<!-- avenx-build-skip: Browser fragment requiring an app with persistence installed. -->

```javascript
window.addEventListener('pagehide', () => app.$persistence.flush());
```

`clear()` belongs in sign-out. It decides what the next reload finds, not what
the application is showing — reset the state itself through the bridge's own
actions, as usual.

## Things to keep in mind

- **Browser storage is not secure storage.** It is readable by any script on
  your origin and by anyone with access to the device, and it is not encrypted.
  Keep credentials, tokens and personal data out of it; `exclude` is how.
- **Persisted state should be JSON-representable.** `Date`, `Map`, `Set` and
  class instances are not restored as themselves unless you supply your own
  `serialize`/`deserialize` pair.
- **Persist what a reload needs, not a cache.** Web Storage quotas are a few
  megabytes per origin.
- **By default, restoration happens once at startup.** Without `sync: true`,
  changes in another tab are not observed and the last tab to write wins. Enable
  `sync: true` with `browserLocalStorage()` to keep open tabs in sync.
