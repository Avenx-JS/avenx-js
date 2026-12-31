---
title: Transition Animations
description: Learn how to use the <transition> compiler tag and CSS classes for enter/leave animations in Avenx-JS.
---

Avenx-JS features a built-in animation framework powered by the template compiler and `DomPatcher`. By wrapping elements in a `<transition>` tag, you can smoothly animate elements as they enter or leave the DOM lifecycle.

---

## The `<transition>` Tag

The `<transition>` component does not render an element itself; instead, it injects dynamic CSS classes into its immediate child element during entry and exit hooks.

```html avenx-build
<transition name="fade">
  <div class="box">Animate Me!</div>
</transition>
```

At compile time the `<transition>` wrapper is stripped out and replaced with a `data-ax-transition` attribute on the child. At runtime the child's class list is toggled through a sequence of six class hooks.

If no `name` attribute is given, the transition defaults to `ax`, producing classes like `.ax-enter` and `.ax-leave`.

```html avenx-build
<transition>
  <p>Default name is "ax"</p>
</transition>
```

### Dynamic Names

The `name` attribute also accepts a template expression so the transition identity can be driven by state:

```html avenx-build
<transition name="{{ state.transitionType }}">
  <div>Dynamic transition</div>
</transition>
```

### Initial Render (`appear`)

By default, an element that is already present on first render mounts without running the enter sequence. Add the `appear` attribute to run the enter transition on initial mount as well:

```html avenx-build
<transition name="fade" appear>
  <p>Fades in on first render</p>
</transition>
```

- **Class prefix**: `appear` reuses the standard enter classes (`<name>-enter`, `<name>-enter-active`, `<name>-enter-to`) and the same duration handling; a separate `appear-class` prefix is not supported.
- **With `data-ax-show`**: An element that starts hidden under `data-ax-show` does not animate on first render. Later visibility toggles run the ordinary enter and leave sequences.

---

## Enter / Leave Class Lifecycle

Every transition produces six CSS classes that follow a precise timing sequence.

### Enter

| Step | Classes on Element                          | Trigger                                                                       |
| ---- | ------------------------------------------- | ----------------------------------------------------------------------------- |
| 1    | `fade-enter` `fade-enter-active`            | Added synchronously when element is inserted                                  |
| 2    | `fade-enter-to` added, `fade-enter` removed | After double `requestAnimationFrame` (browser has rendered the initial paint) |
| 3    | `fade-enter-active` `fade-enter-to` removed | On `transitionend` / `animationend` event or fallback timeout                 |

```text
Element inserted
    ↓
Add: -enter, -enter-active
    ↓
[double rAF]
    ↓
Remove: -enter
Add: -enter-to
    ↓
[transitionend / animationend / timeout]
    ↓
Remove: -enter-active, -enter-to
```

### Leave

| Step | Classes on Element                          | Trigger                                                                                         |
| ---- | ------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 1    | `fade-leave` `fade-leave-active`            | Added synchronously when element is removed                                                     |
| 2    | `fade-leave-to` added, `fade-leave` removed | After double `requestAnimationFrame`                                                            |
| 3    | `fade-leave-active` `fade-leave-to` removed | On `transitionend` / `animationend` event or fallback timeout, then element is removed from DOM |

```text
Element should be removed
    ↓
Add: -leave, -leave-active  (_isLeaving = true)
    ↓
[double rAF]
    ↓
Remove: -leave
Add: -leave-to
    ↓
[transitionend / animationend / timeout]
    ↓
Remove: -leave-active, -leave-to (_isLeaving = false)
Remove from DOM
```

### Rapid Toggling

If a new transition starts on an element before the previous one finishes (for example, rapidly toggling visibility), the in-progress transition is immediately cleaned up so the new one starts from a clean state.

---

## Duration Computation

The framework reads the element's computed style to determine how long to wait before cleaning up:

- `transition-duration` + `transition-delay`
- `animation-duration` + `animation-delay`

If multiple comma-separated values exist (e.g. separate durations for `opacity` and `transform`), the **maximum** value is used. Units can be `s` (seconds) or `ms` (milliseconds).

The sequence ends with the property that finishes last, by its delay plus duration. With `transition: opacity 100ms, transform 800ms`, the `-active` and `-to` classes stay on until the `transform` has finished; the `transitionend` for `opacity` does not take them off. An end event from a child element does not end its parent's sequence.

If the computed duration is `0` (no CSS transition or animation is defined), cleanup runs synchronously and no animation occurs.

A 50 ms buffer is added as a fallback timeout in case the native `transitionend` or `animationend` events do not fire.

---

## CSS Example

A basic fade transition that changes opacity over 300 ms:

```css
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.3s ease;
}

.fade-enter,
.fade-leave-to {
  opacity: 0;
}

.fade-enter-to,
.fade-leave {
  opacity: 1;
}
```

### Slide + Fade

```css
.slide-fade-enter-active,
.slide-fade-leave-active {
  transition:
    opacity 0.3s ease,
    transform 0.3s ease;
}

.slide-fade-enter,
.slide-fade-leave-to {
  opacity: 0;
  transform: translateX(20px);
}

.slide-fade-enter-to,
.slide-fade-leave {
  opacity: 1;
  transform: translateX(0);
}
```

---

## Conditional Rendering Transitions

The `<transition>` tag (or the `data-ax-transition` attribute) works transparently with the `data-ax-show` visibility directive. When the bound expression toggles between truthy and falsy values, the element smoothly passes through the enter or leave class sequence instead of appearing or disappearing instantly.

### How Visibility Toggles Integrate with Transitions

When an element with `data-ax-show` is animated using a named transition:

1. **Boolean Evaluation**: The expression is evaluated as a boolean (`!!value`).
2. **State Conservation**: On initialization, the element's original inline display style (e.g., `flex`, `grid`, `block`, or empty string `""`) is conserved in `__originalDisplay`.
3. **Switching from `false` to `true` (Enter Transition)**:
   - The element's CSS `display` style is immediately restored to its conserved `__originalDisplay` value.
   - The enter transition classes (`<name>-enter`, `<name>-enter-active`) are applied synchronously, followed by `<name>-enter-to` on the next animation frame.
4. **Switching from `true` to `false` (Leave Transition)**:
   - The element is **not** hidden immediately. Its `display` style remains active so the animation is visible.
   - The leave transition classes (`<name>-leave`, `<name>-leave-active`, `<name>-leave-to`) are applied.
   - A runtime exit callback waits for the CSS transition or animation to complete (listening to `transitionend`/`animationend` or fallback duration timeout). Once completed, the callback executes and sets `style.display = 'none'` on the element.

### Complete Visual Example

Here is a complete component example coupling a reactive visibility toggle with a CSS fade-and-scale transition:

```css avenx-build name=pop-notification
/* Define transition animations */
.pop-enter-active,
.pop-leave-active {
  transition:
    opacity 0.3s ease,
    transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.pop-enter,
.pop-leave-to {
  opacity: 0;
  transform: scale(0.9) translateY(-10px);
}

.pop-enter-to,
.pop-leave {
  opacity: 1;
  transform: scale(1) translateY(0);
}

/* Custom flex container whose display state is conserved in __originalDisplay */
.notification-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px;
  background-color: #1e293b;
  color: #f8fafc;
  border-radius: 8px;
  box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
}
```

```html avenx-build name=pop-notification
<div class="app-container">
  <button @click="state.showNotification = !state.showNotification">Toggle Notification</button>

  <!-- Wrapping with <transition> tag -->
  <transition name="pop">
    <div class="notification-card" data-ax-show="state.showNotification">
      <span>🚀 Your changes have been successfully saved!</span>
      <button @click="state.showNotification = false">✕</button>
    </div>
  </transition>
</div>
```


In this example:

- When `state.showNotification` is set to `true`, the card's `display` reverts to `flex` (restored from `__originalDisplay`) and scales/fades in using the `.pop-enter*` classes.
- When `state.showNotification` is set to `false`, the `.pop-leave*` classes scale and fade the card out while it remains in `display: flex`. Only after the 300ms transition finishes does the runtime exit callback apply `display: none`.

---

### Replacing a Keyed Component

A component directly inside a `<transition>` is also animated when its [`key`](/core-concepts/components/#resetting-a-component-with-key) changes. The old instance leaves first, then the new one is mounted and enters:

```html
<transition name="fade">
  <UserEditor :key="selected.id" :user="selected" />
</transition>
```

---

## Page-Level Transitions

Route changes can be animated by passing a `transition` option to `mountPage`. The old page's children are wrapped in an `ax-page-exit-wrapper` div that runs the leave transition, while the new page's children simultaneously run the enter transition.

To overlap the two pages during a simultaneous transition, put the mount target inside a positioned container and take the outgoing wrapper out of normal flow. For example, give the target's parent the class `page-stack` and add this global CSS:

```css
.page-stack {
  position: relative;
}
.page-stack > .ax-page-exit-wrapper {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
```

Use `mode: 'out-in'` to show only one page at a time. The outgoing wrapper leaves and is removed before the next page mounts. Its incoming `onMount` runs after the leave, so await the mount before reading the new DOM. A later navigation cancels the pending mount. The normal transition timeout still applies if the browser sends no end event.

```js
await app.mountPage('Home', {}, { transition: 'fade', mode: 'out-in' });
```

A route can set `mode` to override the router default, including `'simultaneous'` to opt out of a global `'out-in'`. Set the default with `{ transition: 'fade', mode: 'out-in' }` in the router options. When using memory navigation, use `{ mode: 'memory', transition: 'fade', transitionMode: 'out-in' }` to configure both independently.

```javascript
app.mountPage('PageB', {}, { transition: 'fade' });
```

The transition name can also be defined per route or globally on the router:

```javascript
const router = new AvenxRouter(app, {
  transition: 'fade',
});
```

```javascript
const router = new AvenxRouter(app, {
  routes: {
    home: { page: 'HomePage', transition: 'slide-fade' },
    about: { page: 'AboutPage' },
  },
});
```

---

## List Transitions (`<@for transition="...">`)

Add a `transition` attribute to a keyed `<@for>` loop to animate rows as items are inserted, removed, and reordered. Keeping `transition` next to `key` keeps loop configuration in one place without introducing a second wrapper tag.

```html avenx-build name=list-transitions
<state items="[{ id: 1, title: 'First' }, { id: 2, title: 'Second' }]" />

<ul>
  <@for item in items key="item.id" transition="slide">
    <li>{{ item.title }}</li>
  </@for>
</ul>
```

Inserted rows run the standard enter sequence (`slide-enter`, `slide-enter-active`, `slide-enter-to`), and removed rows run the leave sequence (`slide-leave`, `slide-leave-active`, `slide-leave-to`). Reordered rows receive one extra class while settling into their new position:

```css
.slide-enter-active,
.slide-leave-active {
  transition:
    opacity 300ms ease,
    transform 300ms ease;
}

.slide-enter,
.slide-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}

.slide-move {
  transition: transform 300ms ease;
}
```

### Requirements and behaviour

- **Stable `key` required:** Without a `key` attribute (or with `key="index"`), row identity cannot be distinguished from content changes. The compiler reports [AVX_W91](/troubleshooting/errors#avx_w91--compiler_for_transition_requires_key) and ignores `transition` rather than animating index-keyed rows.
- **Leaving rows stay in place:** A removed row remains in the DOM in its position until its leave transition finishes, so surrounding rows do not snap immediately.
- **Move transitions:** When a keyed row changes position, the runtime records its previous position, repositions the reused node, applies a FLIP transform offset when layout geometry changes, and adds `<name>-move` until `transitionend`, `animationend`, or the fallback timeout fires.
- **Rapid updates:** Starting a new transition on a row cleans up any in-progress enter, leave, or move transition (via `_cleanupTransition` / `_cleanupMoveTransition`). Re-inserting a key that is still leaving cancels the exit before mounting the new row.
- **Reduced motion:** Follows the active `reducedMotion` policy (`'respect'` by default).
- **Zero cost without `transition`:** Loops without `transition` keep the exact keyed reconciliation path with no geometry reads or extra allocations.

List transitions work on both the compiled render program (`ForBinding`) and the string-renderer fallback (`ListManager`).

---

## Accessibility & Reduced Motion

By default (`reducedMotion: 'respect'`), `AvenxApp` observes the user's `prefers-reduced-motion: reduce` setting via `window.matchMedia` and updates live if the preference changes while the application is open.

When `prefers-reduced-motion: reduce` is active:

- **What Avenx honours:** `<transition>` blocks, `ax-show` transitions, and page-level transitions apply their final state immediately instead of animating. Enter and leave completion callbacks still run (so elements still arrive at the right visibility and outgoing pages are still removed), and no transition classes or timeouts are left pending.
- **Environments without `matchMedia`:** Treated as "no preference" so server-side or minimal test environments continue to behave predictably.
- **What Avenx cannot honour:** The framework cannot control custom CSS animations or transitions declared directly in your application stylesheets outside `<transition>`. Use `@media (prefers-reduced-motion: reduce)` in your own CSS for those.

To opt out and keep framework animations running even when `prefers-reduced-motion: reduce` is set, pass `reducedMotion: 'ignore'` when constructing `AvenxApp`:

```javascript
const app = new AvenxApp({
  target: '#app',
  reducedMotion: 'ignore', // 'respect' (default) | 'ignore'
});
```

---

## Summary

| Concept          | Behaviour                                                                                                              |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Default name     | `ax` when `name` is omitted                                                                                            |
| Dynamic name     | `name="{{ expr }}"` for runtime resolution                                                                             |
| Initial render   | `appear` runs the standard enter sequence on first mount (skipped when hidden by `data-ax-show`)                       |
| Runtime fallback | Any `<transition>` elements surviving compile time are flattened by `DomPatcher`                                       |
| Cleanup trigger  | `transitionend` / `animationend` events or computed duration + 50 ms timeout                                           |
| Class sequence   | `-enter` → `-enter-active` → `-enter-to` (enter); `-leave` → `-leave-active` → `-leave-to` (leave)                     |
| Rapid toggle     | In-progress transitions are cancelled immediately via `_cleanupTransition`                                             |
| Class updates    | `class` and `data-ax-class` may change while an element animates; the transition's own classes stay until it ends      |
| List transitions | Keyed `<@for transition="name">` animates insert (`-enter`), remove (`-leave`, held in layout), and reorder (`-move`)  |
| Visibility hooks | Works with `data-ax-show`; restores `__originalDisplay` on enter, defers `display: none` until leave callback finishes |
