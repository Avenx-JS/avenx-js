---
title: 'Actions & Event Handling'
description: 'Learn about actions, event handling, event delegation, and custom events in Avenx-JS.'
---

Avenx-JS simplifies capturing DOM events by letting you attach action handlers directly within elements using an `@` prefix.

## Binding Events

To bind an event listener, prefix the event name with `@` followed by the expression to execute:

```html
<button @click="increment()">Increment</button>
<input aria-label="Message" @input="state.inputValue = event.target.value" />
```

:::note
**Context Availability:** Inside event expressions, you have access to the component's `state`, computed values, component `methods`, registered `bridges`, the native DOM `event` object, and scoped slot properties (when available).

Event handlers can also pass the `event` object to methods (for example, `@click="selectItem(item.id, event)"`). Compiled action handlers additionally expose an implicit `args` array containing the arguments supplied when the handler is invoked.
:::

## Inline `on*` handlers are not the event system

Use the `@event` directive, never a native inline handler attribute
(`onclick`, `onerror`, `oninput`, …), to run code on an event.

```html
<button @click="save()">Save</button>     <!-- correct -->
<button onclick="save()">Save</button>     <!-- discouraged: AVX_W52 -->
<button onclick="{{ handler }}">Save</button>  <!-- refused: AVX_C28 -->
```

- A **static** inline handler (`onclick="save()"`) still compiles, because it is
  your own literal code, but the build warns (`AVX_W52`): it bypasses the event
  system and does not run under a strict Content-Security-Policy. Rewrite it as
  `@click="save()"`.
- A **bound** inline handler (`onclick="{{ handler }}"`) is a build error
  (`AVX_C28`): its value would be executed as JavaScript, so a state value would
  become code. Rewrite it as `@click="handler"` (or `@click="handler()"` to call
  it).

This applies to inline handler attributes on HTML elements. An `on*` attribute
on a child component (`<Child onReady="{{ cb }}" />`) is an ordinary prop passed
to the child, not a DOM handler, and is unaffected.

## Implicit Event Handler Scope

Event handlers execute inside the component's runtime scope, so several values are automatically available without needing to import or declare them.

An inline handler follows the template-expression rules. A named `<action>` body may also use browser APIs, but it runs through the same sandbox, so neither can read `constructor`, `prototype` or `__proto__` (see [Action and resource bodies](/core-concepts/template-expressions/#action-and-resource-bodies)).

### Using the DOM Event

The native DOM `event` object is always available inside inline event handlers.

```html avenx-build
<button @click="event.preventDefault()">
  Prevent Default
</button>

<input
  @input="state.username = event.target.value"
  aria-label="Username"
  placeholder="Enter your username"
/>
```

### Passing Event to Methods

The `event` object can be passed directly to component methods together with your own arguments.

```html
<button @click="selectItem(item.id, event)">
  Select Item
</button>
```

### Action Arguments

Compiled action handlers expose an implicit `args` array containing the arguments supplied when the handler is invoked. This allows reusable actions to receive values passed from event bindings.

## Atomic Actions

An `<action>` tag accepts an `atomic` modifier. Every state write the action makes is journaled, and undone if the action throws or returns a promise that rejects:

```html
<action name="incQty" atomic>
  busy = true;
  cart.addQty(id, 1);
  return api.setQty(id, cart.qtyOf(id));
</action>
```

`onConflict="safe" | "force" | "abort"` selects what a rewind does when it finds a value the transaction did not write; it defaults to the project's `rewind.onConflict`. See [Avenx Rewind](/core-concepts/rewind).

---

## Event Modifiers

Event bindings support dot-suffixed **modifiers** that adjust how the underlying DOM event is handled before your expression runs. Modifiers are appended directly to the event name, e.g. `@submit.prevent="save"` or `@keydown.enter="submit"`.
| Modifier | Applies to | Behavior |
|---|---|---|
| `.prevent` | Any event | Calls `event.preventDefault()` before invoking the handler. Ignored when combined with `.passive` (browsers disallow `preventDefault` on passive listeners). |
| `.stop` | Any event | Calls `event.stopPropagation()` before invoking the handler. |
| `.self` | Any event | Only triggers the handler if `event.target === event.currentTarget` (i.e. click originates directly on the bound element itself, not on nested children). |
| `.outside` | Any event | Listens on `document` in the capture phase and runs only when `event.target` is outside the element and any `<@portal>` subtrees it owns. |
| `.once` | Any event | Automatically removes or deactivates the listener after it fires a single time. |
| `.debounce(ms)` | Any event | Runs the handler once, `ms` milliseconds after the last event. |
| `.throttle(ms)` | Any event | Runs the handler at most once every `ms` milliseconds: at once for the first event, then with the latest one. |
| `.passive` | Any event | Registers the listener with `{ passive: true }`, improving scroll/touch performance. |
| `.capture` | Any event | Runs the handler in the capture phase: before bubble-phase handlers, outermost ancestor first. |
| `.exact` | Mouse & Keyboard events | Rejects any system key not listed on the binding. |
| `.ctrl` | Mouse & Keyboard events | Only invokes handler if the `Control` key (`event.ctrlKey`) is held down. |
| `.alt` | Mouse & Keyboard events | Only invokes handler if the `Alt` / `Option` key (`event.altKey`) is held down. |
| `.shift` | Mouse & Keyboard events | Only invokes handler if the `Shift` key (`event.shiftKey`) is held down. |
| `.meta` | Mouse & Keyboard events | Only invokes handler if the `Meta` / `Command ⌘` / `Windows` key (`event.metaKey`) is held down. |
| `.cmd` | Mouse & Keyboard events | Alias for `.meta`. Only invokes handler if `event.metaKey` is `true`. |
| `.enter` | Keyboard events | Only invokes the handler if the pressed key is `Enter`. |
| `.esc` / `.escape` | Keyboard events | Only invokes the handler if the pressed key is `Escape` (`.esc` is an alias for `.escape`). |
| `.space` | Keyboard events | Only invokes the handler if the pressed key is Space (`' '`). |
| `.tab` | Keyboard events | Only invokes the handler if the pressed key is `Tab`. |
| `.delete` | Keyboard events | Only invokes the handler if the pressed key is `Delete`. |
| `.backspace` | Keyboard events | Only invokes the handler if the pressed key is `Backspace`. |
| `.up` | Keyboard events | Only invokes the handler if the pressed key is `ArrowUp`. |
| `.down` | Keyboard events | Only invokes the handler if the pressed key is `ArrowDown`. |
| `.left` | Keyboard events | Only invokes the handler if the pressed key is `ArrowLeft`. |
| `.right` | Keyboard events | Only invokes the handler if the pressed key is `ArrowRight`. |

### DOM Modifiers (`.prevent`, `.stop`, `.self`, `.outside`, `.once`, `.passive`, `.capture`)

`.prevent` and `.stop` wrap the handler with the corresponding DOM method call:

```html
<!-- Form submission without page reload -->
<form @submit.prevent="save()">
  <button type="submit">Save</button>
</form>

<!-- Stop event bubbling up to parent containers -->
<button @click.stop="toggleMenu()">Toggle menu</button>
```

`.self` lets a backdrop click dismiss the dialog while clicks inside it reach their own controls. When opening the modal, move focus into the dialog and keep it there until dismissal. The heading names the dialog for screen readers, and pressing Escape anywhere inside closes it. Return focus to the opener when it closes.

```html
<div class="modal-backdrop" @click.self="closeModal()" @keydown.esc="closeModal()">
  <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
    <h2 id="dialog-title">Confirm action</h2>
    <p>Interacting with modal content does not trigger closeModal().</p>
    <button @click="confirmAction()">Confirm</button>
    <button @click="closeModal()">Cancel</button>
  </div>
</div>
```

`.once` executes the handler at most once:

```html
<button @click.once="claimReward()">Claim Reward (Single Click Only)</button>
```

`.capture` handlers run before bubble-phase handlers, outermost ancestor first, the same order native capture listeners use. Delegation emulates this, so `<div @click.capture="intercept()">` sees a click before the buttons inside it do.

`.passive` maps to the native `addEventListener` option and is isolated from non-passive handlers for the same event so it never blocks `.prevent` elsewhere in the tree:

```html
<div @scroll.passive="onScroll()">Scroll container</div>
<button @click.capture="onClickCapture()">Capture-phase click</button>
<div @touchstart.passive.capture="onTouch()">Passive capture touch</div>
```

### Outside Events (`.outside`)

Use `.outside` to dismiss a dropdown, popover, or dialog when an event lands outside the element's subtree. It attaches a capture-phase listener on `document` (so inner handlers using `.stop` cannot suppress it), ignores the opening event that mounted the element, and removes the listener automatically when the element or component unmounts.

```html avenx-build name=outside-menu
<state open="false" />
<div class="dropdown">
  <button @click="open = !open">Menu</button>
  <@if open>
    <ul class="menu" @click.outside="open = false">
      <li>Profile</li>
      <li>Sign out</li>
    </ul>
  </@if>
</div>
```

- **Portalled content counts as inside.** Any subtree the element renders through `<@portal>` is treated as part of the element, so interacting with a portalled panel or dialog does not trigger its owner's `.outside` handler.
- **Any DOM event works.** Besides `@click.outside`, use `@mousedown.outside` or `@focusin.outside` for pointer-down or keyboard-focus dismissal.
- **Modifier composition.** `.outside` composes with `.once`, `.capture`, `.passive`, `.prevent`, `.stop`, and key/system modifiers. Combining `.outside` with `.self` is a build error (`AVX_C37`) because an event target cannot be both outside the element and the element itself.

### Window and Document Events (`.window`, `.document`)

Use `.window` or `.document` to attach a template-declared listener to `window` or `document` instead of the element. This replaces the manual `onMount`/`onUnmount` `addEventListener`/`removeEventListener` pattern: the framework registers the listener on mount, tears it down automatically on unmount (including when mount fails), surfaces it in `avenx atlas` and `avenx trace`, and validates handler references with `AVX_W03`.

```html
<div class="editor" @keydown.document.escape="close()" @resize.window="measure()">
  <p>Width: {{ width }}</p>
</div>
```

- **Choosing a target.** Use `.window` for events like `resize` and `scroll`; use `.document` for events like `keydown` or document-wide `click`. Any event name is accepted.
- **Multiple declarations.** Two components declaring `@resize.window` each invoke their own handler once per event, and each listener is removed independently when its component unmounts.
- **Modifier composition.** Key modifiers, `.prevent`, `.stop`, `.once`, `.capture`, and `.passive` compose with both (for example, `@scroll.window.passive="onScroll()"`). Combining `.window` and `.document` on the same binding is a build error (`AVX_C37`).

### Middle Mouse Button (`.middle`)

Use `.middle` to run a pointer or mouse handler only for the middle mouse button (`event.button === 1`):

```html
<a href="#/item" @mousedown.middle="openInBackground()">Item</a>
```

### Debounce and Throttle (`.debounce(ms)`, `.throttle(ms)`)

Both limit how often a handler runs when events arrive quickly. They differ in
when it runs:

- **`.debounce(300)` waits for a pause.** The handler runs once, 300 ms after the
  last event, and every new event restarts the wait. Use it when only the final
  value matters, such as a search box or autosave.
- **`.throttle(100)` keeps a steady pace.** The handler runs at once for the first
  event. If more events arrive in the next 100 ms, it runs again when that time is
  up, with the latest of them. Use it for updates during a long run of events, such
  as scrolling or dragging.

```html avenx-build name=event-timing
<state query="" searches="0" top="0" />
<input aria-label="Search" data-ax-bind="query" @input.debounce(300)="searches = searches + 1" />
<p>{{ query }}: {{ searches }} searches</p>
<div style="height: 200px; overflow: auto" @scroll.throttle(100)="top = event.target.scrollTop">
  <p style="height: 2000px">Scrolled {{ top }}px</p>
</div>
```

- **Only the handler waits.** `.self`, key filters, `.prevent` and `.stop` act on
  every event as it happens, so `@submit.prevent.debounce(300)` never lets the form
  submit. An event that a filter rejects does not restart the wait. In a handler that
  has waited, `event.preventDefault()` is too late and `event.currentTarget` is `null`.
  `event.target` still works.
- **`data-ax-bind` does not wait.** It updates state on every event, before the
  handler runs. A debounced handler reads the final state, and a throttled `@input`
  handler reads the value just entered. To write only when the user leaves the field,
  use [`data-ax-bind.lazy`](/core-concepts/templates/#modifiers-number-trim-and-lazy).
- **Removal cancels it.** A waiting handler never runs after its component unmounts,
  or after its element is removed.
- **With `.once`,** the binding is used up when the handler runs, not by the first
  event.
- **The delay is required** and must be a whole number of milliseconds from 1,
  written without spaces. Anything else is a build error (`AVX_C40`), and so is more
  than one of these modifiers on a binding. For a delay that changes at run time, use
  a [watcher](/core-concepts/reactivity/) with its `debounce` or `throttle` option.

### Exact shortcuts (`.exact`)

Use `.exact` to reject extra Ctrl, Alt, Shift or Meta keys. For example, a chat
box can send on Enter while leaving Shift+Enter free to insert a newline:

```html avenx-build name=exact-shortcut
<state sent="0" />
<textarea aria-label="Message" @keydown.enter.exact.prevent="sent = sent + 1"></textarea>
<p>Sent: {{ sent }}</p>
```

`@click.ctrl.exact` accepts Ctrl+click and rejects Ctrl+Shift+click. Without
`.exact`, both clicks match `@click.ctrl`. The names `.cmd` and `.meta` refer to the same key.

### System Key Modifiers (`.ctrl`, `.alt`, `.shift`, `.meta`, `.cmd`)

System key modifiers filter mouse and keyboard event execution based on whether modifier keys are currently pressed:

```html
<!-- Trigger openInNewTab only when Control or Command + Click occurs -->
<a href="#/details" @click.ctrl="openInNewTab(event)" @click.cmd="openInNewTab(event)">
  View Details
</a>

<!-- Trigger submitForm on Command + Enter (macOS) or Ctrl + Enter -->
<textarea aria-label="Message" @keydown.cmd.enter="submitForm()" @keydown.ctrl.enter="submitForm()"></textarea>

<!-- Multi-system key combination: Shift + Alt + Click -->
<button @click.shift.alt="inspectElement()">Inspect Element</button>
```

:::tip
**Cross-Platform Command Key:** `.cmd` is a built-in alias for `.meta`. Use `.cmd` for clean macOS Command key syntax (e.g. `@keydown.cmd.enter`).
:::

### Key Filters (`.enter`, `.esc`, `.escape`, `.space`, `.tab`, `.delete`, `.backspace`, `.up`, `.down`, `.left`, `.right`)

Key modifiers act as key filters on keyboard events, so the handler only runs when the matching key is pressed:

```html
<!-- Search input triggered on Enter key -->
<input aria-label="Search items" @keyup.enter="performSearch()" placeholder="Search items and press Enter..." />
<input aria-label="Filter" @keydown.esc="clearInput()" placeholder="Press Esc to clear" />
<input aria-label="Playback shortcut" @keydown.space="togglePlay()" placeholder="Press Space to toggle" />
<input aria-label="Current field" @keydown.tab.prevent="focusNext()" placeholder="Press Tab to navigate" />
<button @keydown.delete="removeItem()">Delete Item</button>
```

:::note
**Combining modifiers:** Modifiers can be chained together. Multiple system modifiers require all listed keys to be held (e.g. `@click.shift.alt`), whereas multiple key modifiers match any of the listed keys (e.g. `@keydown.enter.space` runs on either Enter or Space). For example, `@submit.prevent.stop="save()"` prevents standard form submission and stops bubbling, while `@keydown.cmd.enter.prevent="submit()"` verifies the Command key and Enter key are pressed and calls `event.preventDefault()` before executing `submit()`.
:::

## Scoped Slot Event Handling

Event handlers inside transcluded slot content automatically have access to scoped slot properties exposed through the `data-slot-props` attribute. This allows event handlers to work directly with slot data without requiring additional wiring.

```html
<ListContainer>
  <template data-slot-props="slotProps">
    <button @click="handleItemClick(slotProps.item)">
      Click Me
    </button>
  </template>
</ListContainer>
```

In this example, `slotProps.item` is available directly inside the event handler because the runtime resolves the scoped slot context before executing the handler.

## Event Delegation

Avenx does not attach event listeners to every single DOM node. Instead, the runtime's `EventBinder` uses **event delegation**. It listens for events at the component's root element and determines the correct target on invocation, saving browser memory and keeping dynamic list updates fast.

When rendering into a `DocumentFragment`, Avenx falls back to direct event binding because event delegation is not available in that context.

### Modifier Execution Order

When multiple modifiers are chained together, they execute in the following order:

1. `.self` (filters out events originating from child elements)
2. `.once` (checks and sets execution flags)
3. System key modifiers (`.ctrl`, `.alt`, `.shift`, `.meta`, `.cmd`)
4. Key modifiers (`.enter`, `.esc`, `.escape`, `.space`, `.tab`, `.delete`, `.backspace`, `.up`, `.down`, `.left`, `.right`)
5. `.prevent` (`event.preventDefault()`)
6. `.stop` (`event.stopPropagation()`)
7. Execute the event handler (`.debounce(ms)` and `.throttle(ms)` delay only this step)

For example:

```html
<input aria-label="Message" @keydown.enter.prevent="submit()" />
```

The runtime first verifies the key modifier, then applies `.prevent`, and finally executes the event handler.

## Custom Component Events

Components can communicate with their parent containers by dispatching custom events. Avenx provides two event emission methods on the base `AvenxComponent` class:

- **`this.$emit(eventName, detail)`**: Built-in helper method for standard child-to-parent event emission (defaults `composed: true`).
- **`this.emit(eventName, detail, options)`**: Flexible event emission method allowing component authors to supply native [`CustomEventInit`](https://developer.mozilla.org/en-US/docs/Web/API/CustomEvent/CustomEvent) options (e.g. `{ bubbles: false, cancelable: true, composed: false }`) to fine-tune event propagation.

### Emitting Events (`$emit`)

To emit a standard custom event from a child component, call `$emit` inside actions or component methods. The second parameter is an optional payload (`detail`) passed to the parent handler:

```html avenx-build
<!-- src/components/child/child.component.js -->
<state count="0" />

<action name="increment">
  this.state.count++;
  this.$emit('change', { count: this.state.count });
</action>

<button @click="increment()">Click me</button>
```

### Fine-Tuning Event Propagation (`this.emit`)

When you need granular control over event behavior—such as stopping an event from bubbling up the DOM or creating non-cancelable events—use `this.emit(eventName, detail, options)` instead.

#### Options Parameter Schema (`options`)

| Option | Type | `this.emit()` Default | `this.$emit()` Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `bubbles` | `boolean` | `true` | `true` | Controls whether the event bubbles up through parent DOM elements. |
| `cancelable` | `boolean` | `true` | `true` | Controls whether listeners can cancel the event via `event.preventDefault()`. |
| `composed` | `boolean` | `false` | `true` | Controls whether the event propagates across Shadow DOM boundaries into the parent DOM. |

#### Code Examples: Non-Bubbling or Non-Cancelable Custom Events

```javascript
// 1. Emit a non-bubbling event (prevents parent containers from catching it unless bound directly)
this.emit('tab-selected', { tabId: 'dashboard' }, { bubbles: false });

// 2. Emit a non-cancelable event (event.preventDefault() is ignored)
this.emit('system-alert', { code: 'AVX_01' }, { cancelable: false });

// 3. Emit a non-bubbling, non-cancelable, non-composed internal event
this.emit('internal-scroll', { scrollTop: 250 }, {
  bubbles: false,
  cancelable: false,
  composed: false
});
```

### Listening to Custom Events (`@eventName`)

Parent components can bind listeners to these custom events using standard `@eventName="handler()"` syntax on the child component tag. Access the event payload via `event.detail`:

```html
<!-- src/pages/home/home.page.js -->
<state currentCount="0" />

<action name="handleChildChange">
  this.state.currentCount = event.detail.count;
</action>

<div class="home-page">
  <p>Child count is: {{ currentCount }}</p>
  <ChildComponent @change="handleChildChange()" />
</div>
```

---

## Global Event Bus & Cross-Component Communication

When two components do not share a direct parent-child relationship (for example, a global header component and a deeply nested shopping cart widget), passing props or bubbling events up through multiple levels becomes unwieldy.

Avenx-JS supports two primary patterns for cross-component communication across unrelated components:

:::tip
For most cross-component communication, reach for a [Bridge](/core-concepts/bridges/) rather than a hand-written bus. A bridge already carries both shared state and events, releases subscriptions when the subscribing component unmounts, and lets the compiler check event names. The hand-rolled bus below remains valid if you want full control over the mechanism.
:::

### 1. Global Event Bus Utility

You can create a standalone Event Bus module that implements `on`, `off`, and `emit` methods to publish and subscribe to application-wide events:

```javascript
// src/services/event-bus.js
class EventBus {
  constructor() {
    /** @type {Map<string, Set<Function>>} */
    this.listeners = new Map();
  }

  /**
   * Subscribe to a global event.
   * @param {string} event
   * @param {Function} callback
   */
  on(event, callback) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event).add(callback);
  }

  /**
   * Unsubscribe from a global event.
   * @param {string} event
   * @param {Function} callback
   */
  off(event, callback) {
    if (this.listeners.has(event)) {
      this.listeners.get(event).delete(callback);
    }
  }

  /**
   * Emit a global event with a payload.
   * @param {string} event
   * @param {any} [data]
   */
  emit(event, data) {
    if (this.listeners.has(event)) {
      for (const callback of this.listeners.get(event)) {
        callback(data);
      }
    }
  }
}

export const eventBus = new EventBus();
```

#### Emitter Component (`ProductCard.component.js`)

```html avenx-build
<state productId="42" />

<action name="addToCart">
  // Emit event to global event bus
  eventBus.emit('cart:add', { id: this.state.productId, quantity: 1 });
</action>

<button @click="addToCart()">Add to Cart</button>
```

#### Listener Component (`CartHeader.component.js`)

```javascript
import { AvenxComponent } from 'avenx-core/runtime';
import { eventBus } from '../services/event-bus.js';

export default class CartHeader extends AvenxComponent {
  constructor(bridges, props) {
    super({ cartCount: 0 }, {}, bridges, '<div>Cart ({{ state.cartCount }})</div>', {}, props);
    this.handleCartAdd = this.handleCartAdd.bind(this);
  }

  onMount() {
    // Subscribe to global event
    eventBus.on('cart:add', this.handleCartAdd);
  }

  onUnmount() {
    // Clean up listener to prevent memory leaks
    eventBus.off('cart:add', this.handleCartAdd);
  }

  handleCartAdd(payload) {
    this.state.cartCount += payload.quantity;
  }
}
```

---

### 2. Global State Bridge Pattern (`bridge()`)

For state-driven cross-component communication, a [Bridge](/core-concepts/bridges) is the recommended Avenx-JS architectural approach. Instead of managing manual event listeners, a bridge holds shared reactive state that updates consuming components automatically:

```javascript
// src/bridges/cart.bridge.js
import { bridge } from 'avenx-core/runtime';

export default bridge({
  state: {
    items: [],
  },

  get count() {
    return this.items.length;
  },

  addItem(product) {
    this.items = [...this.items, product];
    this.emit('added', product);
  },
});
```

Components import the bridge and read it straight from the template, receiving reactive updates whenever `addItem()` is called from anywhere in the application:

```html
import cart from '../bridges/cart.bridge.js';

<span>{{ cart.count }}</span>
```

