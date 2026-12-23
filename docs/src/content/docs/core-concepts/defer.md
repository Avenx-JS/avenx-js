---
title: Deferred Loading (<@defer>)
description: Declarative deferred loading of components and DOM subtrees until a defined trigger fires.
---

The `<@defer>` compiler tag enables **declarative deferred loading** of components and DOM subtrees in Avenx.js. Content is not rendered immediately; instead, it is loaded only when the configured trigger is fired.

This can help reduce the initial rendering and JavaScript workload by processing non-critical content only when needed.

---

## Basic Syntax

To defer a section of your template, simply wrap it with the `<@defer>` tag:

```html
<@defer>
  <HeavyChart data="{{ state.chartData }}" />
</@defer>
```

When no `when` attribute is specified, `<@defer>` defaults to the `idle` trigger. It uses `requestIdleCallback` when available in the browser, falling back to a short timer otherwise.

---

## Compiled output

`<@defer>` compiles to a wrapper `<div data-ax-defer="true">` that also carries `data-ax-defer-when` (the trigger, defaulting to `idle`). That `<div>` is a layout box: inside a flex or grid container it counts as a child, so `gap`, `align-items`, and child selectors apply to the wrapper rather than to the deferred content alone.

Deferred content is stored in a `<template data-ax-defer-content>` inside the wrapper. If you write a `<@placeholder>` or `<@loading>` branch, that content is also stored as a `<template>` inside the same `<div>` (`data-ax-defer-placeholder` or `data-ax-defer-loading`), not as a sibling of the wrapper.

```html avenx-build
<@defer when="visible">
  <@placeholder>
    <p>Scroll down to load chart...</p>
  </@placeholder>
  <span>Deferred chart</span>
</@defer>
```

The compiler emits a structure like this (later passes may also mark static inner elements with `data-ax-static`):

```html
<div data-ax-defer="true" data-ax-defer-when="visible">
  <template data-ax-defer-placeholder>
    <p>Scroll down to load chart...</p>
  </template>
  <template data-ax-defer-content>
    <span>Deferred chart</span>
  </template>
</div>
```

---

## Trigger Modes (`when="..."`)

The `when` attribute defines when the deferred content should be loaded:

| Trigger              | Syntax                              | Description                                                                                 |
| -------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------- |
| **`idle`** (Default) | `<@defer when="idle">`              | Loads content during browser idle time.                                                     |
| **`visible`**        | `<@defer when="visible">`           | Loads content as soon as the defer container becomes visible in the viewport.               |
| **`hover`**          | `<@defer when="hover">`             | Loads content when the pointer enters (`mouseenter`) the placeholder.                       |
| **`click`**          | `<@defer when="click">`             | Loads content when the placeholder is clicked.                                              |
| **`interaction`**    | `<@defer when="interaction">`       | Loads content on either `hover` (`mouseenter`) or `click` interaction with the placeholder. |
| **`timer(ms)`**      | `<@defer when="timer(1000)">`       | Loads content after the specified delay in milliseconds.                                    |
| **`<n>ms`**          | `<@defer when="1000ms">`            | Shorthand for `timer(n)`; loads content after the specified delay in milliseconds.
| **`media(query)`**   | `<@defer when="media(min-width: 1024px)">` | Loads content once the CSS media query matches (one-way load).                              |          |
| **Expression**       | `<@defer when="state.showDetails">` | Evaluates the specified expression and loads content when the result is truthy.             |

> **Unrecognised triggers:** For forward compatibility, an unrecognised `when` value that is neither a known trigger nor a valid expression falls back to `idle` at runtime. The compiler raises warning `AVX_W79` at build time so typos (such as `when="visble"`) are caught early.

---

### `idle`

The `idle` trigger loads deferred content as soon as the browser has idle time available.

```html
<@defer when="idle">
  <HeavyChart />
</@defer>
```

Avenx.js uses `requestIdleCallback` and `window.matchMedia` when this browser API is available, falling back to a short timer otherwise.

### `visible`

The `visible` trigger loads content as soon as the defer container becomes visible in the viewport.

```html
<@defer when="visible">
  <@placeholder>
    <p>Scroll down to load chart...</p>
  </@placeholder>
  <HeavyChart />
</@defer>
```

Avenx.js uses an `IntersectionObserver` for this. When a `<@placeholder>` (or `<@loading>`) element is present, the observer watches that placeholder element; without one, it watches an empty marker element at the block's position in the document rather than the enclosing parent. Once it becomes visible, the observer is disconnected and the deferred content is loaded.

The observer can start earlier and use its own threshold with two optional attributes, which apply only to `when="visible"`:

- **`root-margin`** is passed to the observer as `rootMargin`, with the same syntax as the CSS margin shorthand: `"200px"`, `"200px 0"` or `"0px 0px 400px 0px"`. A value of `"200px"` starts loading while the block is still 200 pixels below the viewport.
- **`threshold`** is a number from `0` to `1` giving the share of the block that must be visible. It defaults to `0.1`.

```html
<@defer when="visible" root-margin="200px" threshold="0.25">
  <@placeholder>
    <div class="chart-skeleton"></div>
  </@placeholder>
  <SalesChart />
</@defer>
```

Both are static attributes, not expressions. They are read once, when the block mounts, because the observer is created then; changing them later has no effect. An invalid value, or one used with another trigger, is reported at build time as [AVX_W88](/troubleshooting/errors#avx_w88--compiler_defer_option_invalid) and ignored.

### `interaction`

The `interaction` trigger loads content as soon as the user interacts with the block's `<@placeholder>` element.

Currently, both `click` and `mouseenter` trigger loading of the content. The trigger values `click` and `hover` are also supported as interaction triggers.

```html
<@defer when="click">
  <@placeholder>
    <button type="button">Load chart</button>
  </@placeholder>
  <HeavyChart />
</@defer>

<@defer when="hover">
  <@placeholder>
    <div>Hover to load chart</div>
  </@placeholder>
  <HeavyChart />
</@defer>
```

> **Placeholder required for user interaction:** `interaction`, `click`, and `hover` attach their event listeners to the `<@placeholder>` (or `<@loading>`) element. Without a placeholder, the trigger attaches to the block's own empty marker rather than widening to the enclosing parent—so interactions elsewhere in the parent will not reveal it, and there is no visible element for the user to click or hover. Always pair `interaction`, `click`, and `hover` with a `<@placeholder>`.

### `timer`

The `timer` trigger loads deferred content after the specified delay in milliseconds elapses.

```html
<@defer when="timer(2000)">
  <BannerAd />
</@defer>
```

In this example, the content is loaded after 2000 milliseconds (2 seconds). Avenx.js also supports time values in the `1000ms` format.

### `media`

The `media` trigger loads deferred content once a CSS media query matches via `window.matchMedia`.

```html
<@defer when="media(min-width: 1024px)">
  <@placeholder>
    <div class="table-skeleton"></div>
  </@placeholder>
  <DataTable/>
</@defer>
```

### Expression

An expression can be used as a trigger in the `when="<expression>"` form to load deferred content based on the current state.

```html
<@defer when="state.isReady">
  <HeavyComponent />
</@defer>
```

The expression is evaluated when the defer container is processed. If the result is truthy, the deferred content is loaded. If the container is processed again later, the expression is re-evaluated.

## Placeholders & Loading States (`<@placeholder>` & `<@loading>`)

Optional sub-tags can be used within `<@defer>`.

### `<@placeholder>`

`<@placeholder>` defines the content displayed while waiting for the configured trigger.

For `visible`, `interaction`, `click`, and `hover`, `<@placeholder>` also supplies the DOM element that the trigger watches or listens on:

- **`interaction` / `click` / `hover`**: The event listener is attached to the placeholder's element, so a `<@placeholder>` is needed to give the user something visible to point at or click. Without one, the listener sits on an empty marker at the block's position and never triggers from clicks or hovers on surrounding elements.
- **`visible`**: `IntersectionObserver` observes the placeholder's element, or an empty marker at the block's position if no placeholder was written.

```html
<@defer when="visible">
  <@placeholder>
    <div class="skeleton-loader">
      The chart will load when it becomes visible...
    </div>
  </@placeholder>

  <HeavyChart data="{{ state.chartData }}" />
</@defer>
```

### `<@loading>`

On the compiled rendering path, `<@loading>` is an alternative spelling of `<@placeholder>`. Its content is displayed while waiting for the trigger and replaced by the deferred content when the trigger fires.

```html
<@defer when="visible">
  <@loading>
    <div class="spinner">Loading profile...</div>
  </@loading>

  <UserProfileDetails user="{{ state.user }}" />
</@defer>
```

These branches describe the waiting state before the trigger, not a separate asynchronous loading phase after it. Use one branch per `<@defer>` block. If both `<@placeholder>` and `<@loading>` are provided, `<@placeholder>` takes precedence on the compiled rendering path.

> **String-renderer fallback:** `<@placeholder>` is displayed while waiting for the trigger. The fallback string renderer recognizes `<@loading>` and parses it into a separate template, but `DeferManager` does not display it while waiting. Use `<@placeholder>` if your template may use the string-renderer fallback.

---

## Multiple Triggers

Separate subscription triggers with semicolons. The block reveals on the first
trigger to fire and immediately cancels every remaining subscription. This
works on both the compiled and string rendering paths:

```html
<@defer when="visible; interaction">
  <HeavyComponent />
</@defer>
```

Combine `idle`, `visible`, `hover`, `click`, `interaction`, `timer(n)`, `media(query)` and
`n ms`, with non-negative integer millisecond delays. For example,
`when="visible; interaction; timer(4000)"` reveals on visibility, interaction,
or after four seconds, whichever happens first.

A reactive condition such as `when="rows.length"` remains a single-trigger
form. Mixing it into a list, leaving an empty entry, or repeating a trigger is
a compile-time `AVX_C34` error. Names are case-insensitive, and `timer(100)` and
`100 ms` count as the same trigger. Existing single-trigger expressions and
duration spellings continue to work.

## Load Event (`@load` & `name`)

Use `@load` to run a handler once after a deferred block's content has been inserted into the document. Add an optional `name` attribute to identify the block in the event payload and in traces (matching `<@deadlock name="...">`).

```html avenx-build name=defer-load
<state loaded="" trigger="" />

<action name="onDeferLoaded">
  const [detail] = args;
  this.state.loaded = detail.name || '';
  this.state.trigger = detail.trigger;
</action>

<@defer when="visible" name="chart" @load="onDeferLoaded(event.detail)">
  <@placeholder>
    <p>Scroll down to load chart...</p>
  </@placeholder>
  <div>Deferred chart: {{ loaded }} ({{ trigger }})</div>
</@defer>
```

`@load` uses the same per-block event model as other `@event` template handlers rather than a component-wide lifecycle hook, so several deferred blocks on one page report independently without needing extra routing logic.

### Payload

`event.detail` is passed to the handler expression:

| Field | Type | Description |
| --- | --- | --- |
| `name` | `string \| undefined` | The block's `name` attribute when provided; omitted otherwise. |
| `trigger` | `string` | The trigger that fired (for example `idle`, `visible`, `click`, `hover`, `interaction`, `timer(1000)`, `500ms`, `media(min-width: 1024px)`, or the condition expression). |

Pass `event.detail` into an `<action>` (as shown above) to receive it via `args`, or read it inline:

```html avenx-build name=defer-load-inline
<state lastTrigger="" />

<@defer when="click" name="details" @load="lastTrigger = event.detail.trigger">
  <@placeholder>
    <button type="button">Show details</button>
  </@placeholder>
  <div>Details loaded via {{ lastTrigger }}</div>
</@defer>
```

### Guarantees

- Fires **once**, after the placeholder is removed and the deferred content is inserted into the document.
- Does not fire if the block's trigger never fires, or if the component unmounts before it fires.
- Blocks with several semicolon-separated triggers report the single trigger that won.
- Multiple `<@defer>` blocks on the same page each fire independently.
- Blocks without `@load` emit nothing and behave identically to before.
- When `avenx serve --trace` is active, each deferred load is recorded as a `defer` node in the causal trace (with `name`, `trigger`, and `component`) so `avenx trace view` shows it alongside whatever triggered it.

## Cleanup and Lifecycle

Avenx.js registers corresponding cleanup functions for active triggers.

Depending on the trigger used, these include:

- Removing event listeners for `click` and `mouseenter`.
- Canceling timers with `clearTimeout()`.
- Canceling idle callbacks with `cancelIdleCallback()`, when available.
- Disconnecting `IntersectionObserver` instances with `disconnect()`.
- Removing matchMedia change listeners.

When any trigger fires, every subscription for that block is released. Unmounting
before a trigger fires also releases them all; callbacks already queued by the
host cannot render into a disposed block.

> [!NOTE]
> Unmounting a component releases its pending `<@defer>` triggers on both rendering paths: compiled blocks dispose their trigger subscriptions, and the string-renderer fallback calls `DeferManager.destroy()`. Observers, timers, idle callbacks and listeners are cancelled, and a trigger that has not fired never renders into the detached component.

---

## How it works

Processing of `<@defer>` takes place in two primary steps:

1. **Compilation step:** The compiler recognizes `<@defer>` and lowers it into a **render program** (or converts it into a special defer container when falling back to the **string renderer** via `ComponentParser`). On both paths the block becomes a `<div data-ax-defer="true">` as described in [Compiled output](#compiled-output). Depending on the content used, templates for `<@placeholder>`, `<@loading>`, and the deferred content itself can be stored within it.

2. **Runtime step:** Compiled templates use `DeferBinding`; the string-renderer fallback uses `DeferManager` to process defer containers. Both set up the configured trigger using `requestIdleCallback`, `IntersectionObserver`, event listeners, or `setTimeout`, depending on the trigger.

Once the trigger fires, the active rendering path renders the deferred content and removes previously rendered placeholder content.
