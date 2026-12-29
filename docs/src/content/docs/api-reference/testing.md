---
title: 'Testing API'
description: 'API documentation for AvenxMock and AvenxSandbox, the testing utilities for isolating and testing Avenx-JS components.'
---

Avenx-JS ships with built-in testing utilities for mounting and testing components and pages in isolation, without a full app instance.

## `AvenxMock`

A static utility class providing mocking helpers for bridges, sandboxes, and event triggering.

### `AvenxMock.createMockBridge(bridgeClassOrObject, initialData)`

Creates a deep proxy around a bridge class or object, tracking method calls and state changes.

**Parameters**

- `bridgeClassOrObject` (function | object): A bridge class (constructor) or an existing bridge instance to wrap.
- `initialData` (object, optional): Initial state to assign onto the mock instance.

**Returns**

- `object`: A proxied mock bridge with special introspection properties:
  - `$calls` (`MockBridgeCall[]`) — Array containing every intercepted method call as `{ method, args }`.
- `$stateChanges` (`MockBridgeStateChange[]`) — Array containing every intercepted property mutation as `{ prop, value }`.
- `$onStateChange(callback: (prop: string, value: any) => void): () => void` — Subscribes to state changes and returns an unsubscribe function.
- `$onCall(callback: (method: string, args: any[]) => void): () => void` — Subscribes to intercepted method calls and returns an unsubscribe function.
- `$reset(): void` — Clears the recorded `$calls` and `$stateChanges` history.
- `$isMock` (`true`) — Read-only flag indicating the object is a mock bridge.
  **Example**

```javascript
import { AvenxMock } from 'avenx-core/testing';
import AuthBridge from '../src/global/auth.bridge.js';

const mockAuth = AvenxMock.createMockBridge(AuthBridge, { isLoggedIn: false });

mockAuth.login('user@example.com');

console.log(mockAuth.$calls);
// [{ method: 'login', args: ['user@example.com'] }]

mockAuth.isLoggedIn = true;
console.log(mockAuth.$stateChanges);
// [{ prop: 'isLoggedIn', value: true }]
```

### `AvenxMock.createSandbox()`

Creates and returns a new `AvenxSandbox` instance for mounting components in isolation.

**Returns**

- `AvenxSandbox`: A new sandbox instance.

```javascript
import { AvenxMock } from 'avenx-core/testing';

const sandbox = AvenxMock.createSandbox();
```

### `AvenxMock.trigger(element, eventName, eventData)`

Dispatches an event on a DOM element (or a mock element), for simulating user interaction in tests.

**Parameters**

- `element` (Element): The target element to dispatch the event on.
- `eventName` (string): The event type to trigger (e.g., `'click'`, `'input'`).
- `eventData` (object, optional): Additional properties merged onto the dispatched event.

**Behavior**

- If a real `Event`/`CustomEvent` and `dispatchEvent` are available, a standard `CustomEvent` is dispatched with `eventData` set as `detail`.
- If the element exposes a custom `trigger()` method, that is called instead.
- Otherwise, falls back to manually walking up `parentNode` and invoking matching `listeners[eventName]` handlers, respecting `stopPropagation()`.

```javascript
import { AvenxMock } from 'avenx-core/testing';

AvenxMock.trigger(buttonElement, 'click');
```

### `AvenxMock.triggerEvent(target, eventName, detailOrOptions)`

Dispatches native or synthetic DOM events with full support for input values and keyboard/mouse options.

```javascript
import { AvenxMock } from 'avenx-core/testing';

AvenxMock.triggerEvent(inputElement, 'input', { value: 'test@example.com' });
```

### `AvenxMock.createMockRouter(options)`

Creates and attaches an isolated in-memory router to `window.__avenx_routers` for testing components that access route parameters or perform navigation.

```javascript
import { AvenxMock } from 'avenx-core/testing';

const router = AvenxMock.createMockRouter({
  hash: '#/users/42?tab=settings',
  page: 'UserProfile',
  params: { id: '42' },
  queryParams: { tab: 'settings' },
});
```

---

## `AvenxSandbox`

A container for registering components and bridges, then mounting them in isolation for testing.

### `register(name, compClass)`

Registers a component class under a given name in the sandbox.

**Parameters**

- `name` (string): The name to register the component under.
- `compClass` (typeof AvenxComponent): The component class.

**Returns**

- `AvenxSandbox`: The sandbox instance (chainable).

### `registerBridge(name, bridgeInstance)`

Registers a bridge instance under a given name in the sandbox.

**Parameters**

- `name` (string): The name to register the bridge under.
- `bridgeInstance` (object): The bridge instance (often created via `AvenxMock.createMockBridge`).

**Returns**

- `AvenxSandbox`: The sandbox instance (chainable).

### `setRoute(route)`

Mocks the current active router state, allowing components and pages that depend on route parameters, query strings, or the active page path to be tested in isolation without instantiating a full `AvenxRouter`.

**Parameters**

- `route` (`object`): The mocked route object. Properties include:
  - `hash` (`string`, optional): The mocked URL route hash (e.g. `'#/users/42'`).
  - `page` (`string`, optional): The name of the active page component (e.g. `'UserProfile'`).
  - `params` (`object`, optional): Key/value map of dynamic path parameters (e.g. `{ id: '42' }`).
  - `params.query` (`object`, optional): Key/value map of parsed URL query parameters (e.g. `{ tab: 'settings', filter: 'active' }`).

**Returns**

- `AvenxSandbox`: The sandbox instance (chainable).

**Example: Testing a Route-Dependent Component**

```javascript
import { AvenxMock } from 'avenx-core/testing';
import UserProfilePage from '../src/pages/user-profile.page.js';

const sandbox = AvenxMock.createSandbox();

// Mock active route with path parameter 'id' and query parameter 'tab'
sandbox.setRoute({
  hash: '#/users/42?tab=settings',
  page: 'UserProfile',
  params: {
    id: '42',
    query: {
      tab: 'settings',
      filter: 'active',
    },
  },
});

const wrapper = sandbox.mount(UserProfilePage);

console.log(wrapper.html);
// Component accesses route params and renders using mocked id '42' and tab 'settings'
```

### `waitForUpdate()`

Waits for any pending scheduled component updates to flush, before making assertions.

**Returns**

- `Promise<void>`

```javascript
await sandbox.waitForUpdate();
```

### `mount(compClass, props, container)`

Mounts a component (or page) class in isolation using the sandbox's registered bridges and components.

**Parameters**

- `compClass` (typeof AvenxComponent): The component or page class to mount.
- `props` (object, optional): Props to pass into the component.
- `container` (Element, optional): A DOM element to mount into. If omitted, a `<div>` is created automatically (using `document.createElement` when available, or an internal mock element otherwise).

**Returns**

- `object`: A mount helper with:
  - `instance` — the mounted component instance.
  - `container` — the DOM element the component was mounted into.
  - `html` — getter returning the current serialized inner HTML.
  - `update()` — manually triggers `instance.update()`.
  - `trigger(selectorOrElement, eventName, eventData)` — finds an element by CSS selector (or accepts an element directly) within the container and calls `AvenxMock.trigger()` on it.

**Example**

```javascript
import { AvenxMock } from 'avenx-core/testing';
import Counter from '../src/components/counter/counter.component.js';

const sandbox = AvenxMock.createSandbox();

const wrapper = sandbox.mount(Counter, { initialCount: 5 });

console.log(wrapper.html);
// <div class="content">...</div>

wrapper.trigger('button', 'click');
await sandbox.waitForUpdate();

console.log(wrapper.html);
// Reflects updated state after the click
```

### Full Example: Testing a Component with a Mocked Bridge

```javascript
import { AvenxMock } from 'avenx-core/testing';
import ProfileCard from '../src/components/profile-card/profile-card.component.js';
import UserBridge from '../src/global/user.bridge.js';

const sandbox = AvenxMock.createSandbox();
const mockUserBridge = AvenxMock.createMockBridge(UserBridge, { name: 'Ada' });

sandbox.registerBridge('user', mockUserBridge);

const wrapper = sandbox.mount(ProfileCard);

console.log(wrapper.html);
// Renders using the mocked 'Ada' user state

mockUserBridge.name = 'Grace';
await sandbox.waitForUpdate();

console.log(wrapper.html);
// Re-renders reflecting the updated mock state
console.log(mockUserBridge.$stateChanges);
// [{ prop: 'name', value: 'Grace' }]
```

---

## Component Unit Testing Helpers

Avenx-JS exports its testing helpers (`AvenxMock`, `AvenxSandbox`, `mountTestComponent`, `fireEvent`, `flushPromises`, `waitFor`, `waitForElement`, `waitForRemoval`) from `avenx-core/testing` to simplify isolated unit testing with test runners like Vitest, Jest, Node Test Runner, or Playwright.

These live behind their own entry point so they can never reach a production bundle. Importing them from `avenx-core/runtime` does not work — the runtime entry contains only what a browser needs at runtime.

### What the test generator sets up

The first time you run `avenx generate component <name> --with-test`, `avenx generate page <name> --with-test`, or `avenx generate test <name>` in a project, the CLI automatically configures the test runner:

- **Creates `vitest.config.js`** with the `@avenx/vite` plugin and `environment: 'happy-dom'` if no Vitest config file already exists.
- **Adds `"test": "vitest run"`** to `package.json` under `scripts` if no `test` script is defined.
- **Adds `vitest`, `happy-dom`, and `@avenx/vite`** to `devDependencies` in `package.json` if they are not already listed.

What the generator **does not** do:

- It **never overwrites** an existing `vitest.config.*` file or an existing `test` script in `package.json`.
- It **never runs `npm install`** on your behalf. Once the packages are installed, run `npm test`.

### Installing the test dependencies

`@avenx/vite` is not on npm yet, so `npm install -D @avenx/vite` fails with a 404. Until a release publishes it, pack `@avenx/vite` and `avenx-core` from a checkout of the Avenx repository as shown in the [Vite plugin package installation guide](/cli-reference/vite-plugin/#package-installation), then install `vitest` and `happy-dom` alongside the packed tarballs:

```bash
npm install ../avenx-js/avenx-core-<version>.tgz
npm install -D ../avenx-js/avenx-vite-<version>.tgz vitest happy-dom
```

`mountTestComponent` requires a DOM environment. Vitest defaults to `environment: 'node'`, where a component cannot render, so set `environment: 'happy-dom'` and register the `@avenx/vite` plugin in `vitest.config.js`:

```javascript
import { defineConfig } from 'vitest/config';
import avenx from '@avenx/vite';

export default defineConfig({
  plugins: [avenx()],
  test: { environment: 'happy-dom' },
});
```

Vitest needs Node `^22.12`, `^24` or `>=26`, which is narrower than the Node `>=18` that `avenx-core` supports.

### Loading a component without a bundler transform

A `.component.js` file contains Avenx template markup, not an ordinary JavaScript module. The direct component imports in the examples below require a transform such as `@avenx/vite` in the Vitest configuration above.

For the Node test runner, Jest without a component transform, or a Node-side Playwright script, use `loadComponent` from `avenx-core/tooling` to compile the file into a class:

```javascript
import { fileURLToPath } from 'node:url';
import { loadComponent } from 'avenx-core/tooling';
import { mountTestComponent } from 'avenx-core/testing';

const Counter = loadComponent(
  fileURLToPath(new URL('../src/components/counter/counter.component.js', import.meta.url)),
);

const wrapper = await mountTestComponent(Counter);
try {
  // Interact with wrapper and assert the rendered output here.
} finally {
  wrapper.unmount();
}
```

The URL resolves relative to the test module rather than the runner's working directory. `fileURLToPath` also handles Windows paths and escaped characters such as spaces. `loadComponent` is synchronous and runs in Node because it reads from disk; it cannot run inside Playwright's browser page. Mounting still requires a DOM environment such as Happy DOM or jsdom, installed by your runner's setup before this test executes.

For a component that imports bridges, pass their instances as `loadComponent(filePath, { bridges: { cart } })`; `bridgeDependencies(filePath)` from the same tooling entry point lists the required names. Project compiler settings can be supplied through the `config` option.

### `mountTestComponent(ComponentClass, options)`

Instantiates and mounts an Avenx component or page into a test container, pre-configuring props, reactive state overrides, transcluded slots, and mock bridges.

```typescript
function mountTestComponent<C extends AvenxComponent>(
  ComponentClass: new (...args: any[]) => C,
  options?: MountTestComponentOptions,
): Promise<MountTestComponentResult<C>>;
```

#### Options (`MountTestComponentOptions`)

| Option                   | Type                          | Description                                                                                          |
| :----------------------- | :---------------------------- | :--------------------------------------------------------------------------------------------------- |
| `props`                  | `object`                      | Initial property values passed to the component constructor.                                         |
| `state` / `initialState` | `object`                      | Reactive state overrides assigned before mounting.                                                   |
| `slots`                  | `string \| object \| Element` | Slot transclusion content (HTML string or slot map e.g. `{ default: '<p>...</p>', header: '...' }`). |
| `container` / `target`   | `Element`                     | Target DOM element to mount into. Defaults to an auto-created `<div>`.                               |
| `bridges`                | `object`                      | Map of mock or real bridges injected into the component.                                             |
| `components`             | `object`                      | Map of child components registered with the instance.                                                |
| `route`                  | `object`                      | Mock route configuration passed to `AvenxMock.createMockRouter()`.                                   |

#### Return Value (`MountTestComponentResult`)

| Property / Method                           | Type                                                                                     | Description                                                                                              |
| :------------------------------------------ | :--------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------- |
| `instance` / `component`                    | `AvenxComponent`                                                                         | The mounted component instance.                                                                          |
| `element`                                   | `Element`                                                                                | The root DOM element rendered by the component.                                                          |
| `container`                                 | `Element`                                                                                | The parent container hosting the mounted component.                                                      |
| `html`                                      | `string`                                                                                 | Getter returning the current serialized inner HTML markup of the container.                              |
| `update()`                                  | `() => void`                                                                             | Calls the component's `update()` method directly.                                                        |
| `unmount()`                                 | `() => void`                                                                             | Starts the component's leave and teardown sequence.                                                      |
| `find(selector)`                            | `(selector: string) => Element \| null`                                                  | Returns the first matching element. The component root itself is checked before descendants.             |
| `findAll(selector)`                         | `(selector: string) => Element[]`                                                        | Returns all matching elements, with duplicate matches removed.                                           |
| `findComponent(ComponentClassOrName)`       | `(ComponentClassOrName: Function \| string) => AvenxComponent \| null`                   | Finds a mounted component by class or name, preferring a matching child over the wrapper's own instance. |
| `trigger(selectorOrEl, eventName, detail?)` | `(selectorOrEl: string \| Element, eventName: string, detail?: object) => Promise<void>` | Finds or accepts an element and dispatches an event through `fireEvent()`.                               |
| `toMatchSnapshot(name?, options?)`          | `(name?: string, options?: SnapshotOptions) => void`                                     | Asserts the mounted output against a stored snapshot.                                                    |

`find` accepts only a selector. It checks the component's root element before searching its descendants; `findAll` returns every unique match.

### Rendered accessibility assertions

The testing entry point also exports `getAccessibleName`, `getAccessibleRole`, and `expectNoViolations`. They accept ordinary DOM elements, so they work with either a plain element or an element returned by `mountTestComponent`:

<!-- avenx-build-skip: JavaScript testing API example, not an Avenx component template. -->
```js
import { expectNoViolations, getAccessibleName, getAccessibleRole } from 'avenx-core/testing';

const dialog = wrapper.find('[role="dialog"]');
console.log(getAccessibleName(dialog)); // "Delete account"
console.log(getAccessibleRole(dialog)); // "dialog"
const report = expectNoViolations(wrapper);
console.log(report.skippedRules);
```

`getAccessibleName(element)` follows `aria-labelledby`, `aria-label`, associated native form labels, image alternatives, common name-from-content roles, and the `title` fallback. `getAccessibleRole(element)` returns the first valid explicit role token or a common implicit HTML role. These helpers cover common patterns, not every edge case of the Accessible Name and Description Computation or browser accessibility tree. In particular, they do not model CSS generated content or browser-localized default labels.

`expectNoViolations(target)` runs the compiler's accessibility rules against the rendered nodes, then checks live ID references, duplicate IDs, rendered button and form-control names, unnamed dialogs, and role-specific ARIA properties for common widget roles. Pass a `MountTestComponentResult` to check its whole container, or pass an `Element`, `Document`, or `DocumentFragment` directly. It returns an `AccessibilityReport` when clean and throws `AccessibilityAssertionError` when violations are found; the error has `violations` and `report` properties with element descriptions and diagnostic codes.

The report lists checks it skipped. Contrast, geometry, visibility and focus-order checks need browser layout and interaction. ARIA property compatibility is currently covered for common dialog, button, form, selection and value roles; other role/property combinations are not checked. A passing unit-level report is useful for rendered regressions, but it is not a full accessibility audit of an application.

Unmounting calls `onBeforeLeave()` and `onLeave()` when defined, then runs `onUnmount()` and cleans up watchers during teardown. If `onBeforeLeave()` returns a promise, the component waits for it to resolve before continuing. To wait for teardown in a test, call `await wrapper.instance.unmount()`. The wrapper's `unmount()` returns `void`.

```javascript
import assert from 'node:assert/strict';
import { mountTestComponent } from 'avenx-core/testing';
import Toolbar from '../src/components/Toolbar.component.js';

const wrapper = await mountTestComponent(Toolbar);

assert.ok(wrapper.find('.primary-action'));
assert.equal(wrapper.findAll('button').length, 3);
```

---

### `fireEvent(element, eventType, detail)`

Dispatches synthetic DOM events (e.g. `click`, `input`, `change`, `submit`, `keydown`) on rendered DOM elements, applies form control values, and automatically awaits microtask scheduler completion via `nextTick()`.

```typescript
function fireEvent(
  element: Element,
  eventType: string,
  detail?: { value?: any; checked?: boolean; [key: string]: any },
): Promise<void>;
```

**Parameters:**

- `element` (`Element`): The target DOM node to receive the event.
- `eventType` (`string`): The event type name (e.g. `'click'`, `'input'`, `'submit'`).
- `detail` (`object`, optional): Payload or options. If `detail.value` is provided, `element.value` is updated before firing `'input'`/`'change'`. If `detail.checked` is provided, `element.checked` is set.

**Returns:** `Promise<void>` — Resolves after the event has dispatched and all queued microtask DOM updates have flushed.

---

### Waiting for asynchronous changes

After changing component state directly, await the wrapper's `update()` to flush
that render. Use these helpers when the change comes later, such as after a
request, deferred render, or transition.

- **`waitFor(predicate, options?)`** resolves with the first truthy value returned
  by a synchronous predicate. Keep the predicate free of side effects because it
  can run more than once.
- **`waitForElement(container, selector, options?)`** resolves with the first
  matching descendant of the container.
- **`waitForRemoval(element, options?)`** resolves when the element is disconnected
  from its document. Mount the fixture in the document before waiting for its
  removal. An already disconnected element satisfies the condition.

The default `timeout` is 1000 milliseconds. All three helpers accept an override.
A timeout reports the condition and the final HTML. With `waitFor`, pass a
`description` to name the condition and a `container` to limit the HTML shown.
When available, the default container is `document.body`.

```javascript
import { waitFor, waitForElement, waitForRemoval } from 'avenx-core/testing';

const loading = await waitForElement(container, '[role="status"]');
await waitForRemoval(loading);
await waitFor(() => container.textContent.includes('Ada'), {
  container,
  description: 'the loaded name',
});
```

The helpers check after the Avenx scheduler drains and poll for changes outside
the scheduler. Fake clocks must advance to run timer-driven application work,
polling, or the timeout. In Vitest, start the wait before advancing the clock.

```javascript
import { vi } from 'vitest';
import { waitFor } from 'avenx-core/testing';

vi.useFakeTimers();
try {
  setTimeout(() => {
    container.textContent = 'Saved';
  }, 250);
  await Promise.all([
    waitFor(() => container.textContent.includes('Saved'), { container }),
    vi.advanceTimersByTimeAsync(1000),
  ]);
} finally {
  vi.useRealTimers();
}
```

Start the application work while fake timers are active. Advancing through
the full timeout lets the wait reject with its diagnostic if the condition
never becomes true.

---

### Complete Component Unit Test Example

```javascript
import { describe, it, expect } from 'vitest';
import { mountTestComponent, fireEvent } from 'avenx-core/testing';
import SearchBoxComponent from '../src/components/SearchBox.component.js';

describe('SearchBoxComponent Unit Test', () => {
  it('updates query and triggers search on submit', async () => {
    // 1. Mount component with props and initial state overrides
    const wrapper = await mountTestComponent(SearchBoxComponent, {
      props: { placeholderText: 'Search articles...' },
      state: { query: 'Initial query' },
    });

    // 2. Assert initial rendered DOM
    expect(wrapper.element.querySelector('input').value).toBe('Initial query');
    expect(wrapper.element.querySelector('input').placeholder).toBe('Search articles...');

    // 3. Simulate user typing into input field with fireEvent
    const input = wrapper.element.querySelector('input');
    await fireEvent(input, 'input', { value: 'Avenx Reactivity' });

    // 4. Assert reactive state updated
    expect(wrapper.instance.state.query).toBe('Avenx Reactivity');

    // 5. Simulate form submission
    const form = wrapper.element.querySelector('form');
    await fireEvent(form, 'submit');

    // 6. Assert rendered output via wrapper.html
    expect(wrapper.html).toContain('Results for: Avenx Reactivity');

    // 7. Clean up component instance
    wrapper.unmount();
  });
});
```

---

## Headless Router Testing & SSR (`MemoryNavigationDelegate`)

To test router transitions, guards, resolvers, and page title updates in Jest, Vitest, or Node.js without a browser DOM environment, use `MemoryNavigationDelegate` (`lib/core/runtime/navigation/MemoryNavigationDelegate.js`).

### Unit Testing Router Transitions and Guards

```javascript
import { AvenxApp } from 'avenx-core/runtime';
import { MemoryNavigationDelegate } from 'avenx-core/runtime';
import AuthGuard from '../src/guards/auth.guard.js';

describe('Router Headless Tests', () => {
  let app;
  let delegate;
  let router;

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    app = new AvenxApp({ target: '#app' });

    // 1. Create an in-memory navigation delegate starting at '#/'
    delegate = new MemoryNavigationDelegate('#/');

    // 2. Initialize router with memory delegate
    router = app.initRouter(
      {
        '/': { page: 'Home', title: 'Home Page' },
        '/dashboard': { page: 'Dashboard', title: 'Dashboard', guards: [AuthGuard] },
        '/login': { page: 'Login', title: 'Login Page' },
      },
      {
        navigationDelegate: delegate,
        titlePrefix: 'App | ',
      },
    );
  });

  afterEach(() => {
    // 3. Clean up router and delegate listeners
    if (router && typeof router.destroy === 'function') {
      router.destroy();
    }
    if (delegate) {
      delegate.destroy();
    }
  });

  test('navigates in memory and updates title', async () => {
    expect(delegate.getHash()).toBe('#/');
    expect(delegate.title).toBe('App | Home Page');

    // Programmatically navigate
    await router.navigate('#/dashboard');

    // Unauthenticated user redirected to #/login by AuthGuard
    expect(delegate.getHash()).toBe('#/login');
    expect(delegate.title).toBe('App | Login Page');
  });
});
```

---

## Advanced Component Testing Patterns

The recipes below build on `AvenxMock.createSandbox()` for common real-world scenarios: slots, `$emit`, async updates, and lifecycle ordering.

### Testing Slot Transclusion

Mount a host that projects markup into a child `<slot>`, then assert the projected content appears in the rendered HTML.

```javascript
import { AvenxComponent } from 'avenx-core/runtime';
import { AvenxMock } from 'avenx-core/testing';

class Card extends AvenxComponent {
  static template = `
    <div class="card">
      <header class="card-header"><slot name="header"></slot></header>
      <div class="card-body"><slot></slot></div>
    </div>
  `;
}

class CardHost extends AvenxComponent {
  static template = `
    <ax-card>
      <template name="header"><h2>Profile</h2></template>
      <p class="bio">Ada Lovelace</p>
    </ax-card>
  `;
}

const sandbox = AvenxMock.createSandbox();
sandbox.register('ax-card', Card);

const wrapper = sandbox.mount(CardHost);

expect(wrapper.html).toContain('Profile');
expect(wrapper.html).toContain('Ada Lovelace');
expect(wrapper.html).toContain('class="card-body"');
```

:::tip
If your component uses default slot fallback markup, mount it **without** projected children and assert that the fallback text is present in `wrapper.html`.
:::

### Asserting `$emit` Custom Events

`$emit(eventName, detail)` dispatches a `CustomEvent` on the component root. Listen on `wrapper.container` (or the instance root) before triggering the action that emits.

```javascript
import { AvenxComponent } from 'avenx-core/runtime';
import { AvenxMock } from 'avenx-core/testing';

class CounterButton extends AvenxComponent {
  constructor() {
    super();
    this.state = { count: 0 };
  }

  static template = `
    <button class="inc" @click="increment()">+</button>
  `;

  increment() {
    this.state.count += 1;
    this.$emit('change', { count: this.state.count });
  }
}

const sandbox = AvenxMock.createSandbox();
const wrapper = sandbox.mount(CounterButton);

const emissions = [];
wrapper.container.addEventListener('change', (event) => {
  emissions.push(event.detail);
});

wrapper.trigger('.inc', 'click');
await sandbox.waitForUpdate();

expect(emissions).toEqual([{ count: 1 }]);
expect(wrapper.instance.state.count).toBe(1);
```

### Asynchronous State Updates & Microtask Batching

Reactive mutations are scheduled asynchronously. Always `await sandbox.waitForUpdate()` (or chain mutations then wait once) before asserting DOM output so the microtask flush completes.

```javascript
import { AvenxComponent } from 'avenx-core/runtime';
import { AvenxMock } from 'avenx-core/testing';

class StatusBadge extends AvenxComponent {
  constructor() {
    super();
    this.state = { label: 'idle' };
  }

  static template = `<span class="badge">{{ state.label }}</span>`;
}

const sandbox = AvenxMock.createSandbox();
const wrapper = sandbox.mount(StatusBadge);

// Multiple mutations in the same turn batch into one render pass
wrapper.instance.state.label = 'loading';
wrapper.instance.state.label = 'ready';

await sandbox.waitForUpdate();

expect(wrapper.html).toContain('ready');
expect(wrapper.html).not.toContain('loading');
```

When driving updates from a mocked bridge, mutate the bridge then wait once:

```javascript
mockAuth.isLoggedIn = true;
mockAuth.user.name = 'Ada';
await sandbox.waitForUpdate();
```

### Lifecycle Hook Execution Order

Record hook invocations on the instance to verify mount → update → unmount ordering during a test.

```javascript
import { AvenxComponent } from 'avenx-core/runtime';
import { AvenxMock } from 'avenx-core/testing';

class LifecycleProbe extends AvenxComponent {
  constructor() {
    super();
    this.state = { ticks: 0 };
    this.hookLog = [];
  }

  onMount() {
    this.hookLog.push('onMount');
  }

  onBeforeUpdate() {
    this.hookLog.push('onBeforeUpdate');
  }

  onUpdate() {
    this.hookLog.push('onUpdate');
  }

  onUnmount() {
    this.hookLog.push('onUnmount');
  }

  static template = `<div>{{ state.ticks }}</div>`;
}

const sandbox = AvenxMock.createSandbox();
const wrapper = sandbox.mount(LifecycleProbe);

expect(wrapper.instance.hookLog).toEqual(['onMount']);

wrapper.instance.state.ticks = 1;
await sandbox.waitForUpdate();

expect(wrapper.instance.hookLog).toEqual(['onMount', 'onBeforeUpdate', 'onUpdate']);

wrapper.instance.unmount();
expect(wrapper.instance.hookLog).toEqual(['onMount', 'onBeforeUpdate', 'onUpdate', 'onUnmount']);
```

:::note
Exact hook names follow the component lifecycle documented in the [AvenxComponent API reference](/api-reference/component/). Prefer asserting relative order (mount before update, update before unmount) rather than absolute call counts when other framework hooks also run.
:::

## Snapshot Testing

Avenx includes a zero-dependency DOM serializer and snapshot engine designed for component contract testing without external runners.

### Usage in Mounted Components

Use `.toMatchSnapshot()` directly on the wrapper returned by `mountTestComponent`:

```javascript
import { mountTestComponent } from 'avenx-core/testing';
import { MyComponent } from './MyComponent.js';

const wrapper = await mountTestComponent(MyComponent, {
  props: { title: 'Welcome' },
});

// Asserts against __snapshots__/<testfile>.snap
wrapper.toMatchSnapshot('initial render');
```

### Standalone Assertion

Use `assertSnapshot` to test raw markup or detached DOM nodes:

```javascript
import { assertSnapshot } from 'avenx-core/testing';

assertSnapshot(myElement, 'custom element state', {
  masks: [{ match: /id-[0-9]+/g, replace: 'id-[mask]' }],
});
```

### Finding Obsolete Snapshots

Snapshots outlive the tests that wrote them: rename or delete a test and its
entries stay in `__snapshots__/<testfile>.snap`, silently passing forever.
`getObsoleteSnapshots` returns the names stored for a test file that no
`assertSnapshot` or `toMatchSnapshot` call used during the run, so a suite
can fail on stale baselines instead of accumulating them:

```javascript
import { getObsoleteSnapshots } from 'avenx-core/testing';

// Last test in the file, or a teardown step:
const obsolete = getObsoleteSnapshots(new URL(import.meta.url).pathname);
if (obsolete.length > 0) {
  throw new Error(`Obsolete snapshots: ${obsolete.join(', ')}`);
}
```

It returns an empty array when the test file has no snapshot file yet.

### Serializing Markup Yourself

`serializeSnapshot` is the formatter `assertSnapshot` compares with, exposed
for projects that keep their own assertion or storage:

```javascript
import { serializeSnapshot } from 'avenx-core/testing';

const markup = serializeSnapshot(myElement, {
  masks: [{ match: /id-[0-9]+/g, replace: 'id-[mask]' }],
});
```

It normalizes a DOM node or HTML string into stable, deterministic markup:
attributes are sorted alphabetically, whitespace is trimmed, and generated
`ax-` identifiers are masked by default before any custom `masks` apply.

### Dynamic Content & Masking

Volatile attributes such as internal scoped CSS hashes (`ax-[hash]`) and generated IDs
are automatically masked to prevent brittle snapshots. Custom masking rules can be
provided via the `masks` option.

### Updating Snapshots & CI Behavior

- **Update flag**: Pass `-u` or `--update-snapshots` to rewrite stale snapshots.
- **CI Mode**: When `process.env.CI` becomes active, missing or mismatched snapshots immediately fail tests to prevent accidental baseline drift.
