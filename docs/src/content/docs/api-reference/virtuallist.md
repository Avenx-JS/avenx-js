---
title: 'VirtualList'
description: 'Full API reference and template slot scope documentation for the built-in VirtualList component.'
---

The `<VirtualList>` component is a built-in, globally available component for rendering large datasets without creating a DOM node per item. It keeps one scroll viewport, renders only the rows near the visible window, recycles those elements as the user scrolls, and measures dynamic row heights with a `ResizeObserver`.

```mermaid
flowchart TB
    Items["items[]"]
    Viewport["scroll viewport<br/>(height: 100%)"]
    Window["visible window + overscan rows (default 5)"]
    Spacer["spacer<br/>(total list height)"]
    Items --> Viewport
    Viewport --> Window
    Window --> Spacer
```

The spacer is not a second list. It gives the scrollbar the full dataset height while the viewport only patches the small number of recycled rows needed for the current window.

## Props

| Prop                             | Type      | Default        | Description                                                                                                                                                                                  |
| :------------------------------- | :-------- | :------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `items`                          | `Array`   | `[]`           | The array of dataset items to render in the virtual list.                                                                                                                                    |
| `orientation`                    | `String`  | `'vertical'`   | Scroll axis: `'vertical'` (default) or `'horizontal'`. An unknown value logs `AVX_R42` and falls back to `'vertical'`.                                                                       |
| `itemHeight` / `item-height`     | `Number`  | `40`           | Default row height in pixels when `orientation` is `'vertical'`. Ignored when horizontal. Passing both `item-height` and `item-width` logs `AVX_R42`.                                        |
| `itemWidth` / `item-width`       | `Number`  | `40`           | Default item width in pixels when `orientation` is `'horizontal'`. Ignored when vertical. Passing both `item-height` and `item-width` logs `AVX_R42`.                                        |
| `pageSize` / `page-size`         | `Number`  | `0`            | Number of items per page. When set (> 0), activates built-in paginated mode. Built-in controls stay below the list in both orientations.                                                     |
| `page` / `current-page`          | `Number`  | `1`            | The 1-based page the list starts on. Changing it moves the list; a re-render with the same value keeps the page the Prev/Next controls moved to.                                             |
| `totalItems` / `total-items`     | `Number`  | `items.length` | Total dataset count. Useful for server-side pagination when `items` contains only the current page payload.                                                                                  |
| `showControls` / `show-controls` | `Boolean` | `true`         | Whether to display the bottom pagination control bar when `pageSize > 0`.                                                                                                                    |
| `overscan` / `over-scan`         | `Number`  | `5`            | Items rendered beyond the visible window in each direction along the scroll axis (rows when vertical, columns when horizontal). An absent, empty, non-numeric or negative value uses `5`; a fractional value is floored; a value above `100` is clamped to `100`. |

> [!IMPORTANT]
> `containerHeight` is not a component prop. The viewport fills its parent with `height: 100%`. If the parent has no resolved height, the viewport falls back to a `clientHeight` of `400px`.

Raise `overscan` when rows are expensive to create (charts, images, nested components) or when fast scrolling shows blank space before the next frame fills it. Lower it for short rows in a tall viewport, where the default of five extra rows per side is more than needed. The default is usually right; measure before changing it.

## Events

| Event                        | Detail                                                             | Fired when                                                                                                      |
| :--------------------------- | :----------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------- |
| `page-change` / `pageChange` | `{ page, pageSize, totalPages, totalItems, startIndex, endIndex }` | Once per navigation by the Prev/Next controls or `goToPage()`, after the page changes. `endIndex` is exclusive. |

The parent does not have to echo `page-change` back into `page`. To keep the page in its own state, mirror it:

```html
<state page="1" />

<VirtualList :items="rows" :page-size="10" :page="page" @page-change="state.page = event.detail.page">
  <template data-ax-as="row">
    <div>{{ row.name }}</div>
  </template>
</VirtualList>
```

---

## Methods: `scrollToIndex`

`scrollToIndex(index, options)` brings the row at a zero-based index in `items` into view.

```javascript
list.scrollToIndex(4312);
list.scrollToIndex(4312, { align: 'center' });
```

| `align`     | Vertical (`orientation="vertical"`)          | Horizontal LTR                                | Horizontal RTL                                 |
| :---------- | :------------------------------------------- | :-------------------------------------------- | :--------------------------------------------- |
| `'start'`   | At the top of the viewport (default).        | At the left edge of the viewport (default).   | At the right edge of the viewport (default).   |
| `'center'`  | In the middle of the viewport.               | Centered horizontally in the viewport.        | Centered horizontally in the viewport.         |
| `'end'`     | At the bottom of the viewport.               | At the right edge of the viewport.            | At the left edge of the viewport.              |
| `'nearest'` | At the closer edge, if not already visible.  | At the closer edge, if not already visible.   | At the closer edge, if not already visible.    |

An index outside the list is clamped to the first or last item. In paginated mode the list first moves to the page that holds the index, firing `page-change`. A call made before the list can lay out items, for example before it has mounted or while `items` is still empty, is applied once it can.

Items that have not been measured yet count as `itemHeight` (vertical) or `itemWidth` (horizontal), so with dynamic item sizes the first scroll can land slightly off. Call the method again after the items have rendered to correct it.

---

## Scroll container requirements

The component owns its scroll container. The generated viewport uses:

```css
overflow-y: auto;
position: relative;
height: 100%;
width: 100%;
```

Give the parent of `<VirtualList>` a definite height:

```css
.virtual-list-shell {
  height: 480px;
}
```

The component observes the viewport and each rendered row with a single `ResizeObserver`. Row height changes are applied on the next animation frame, so height changes do not force a synchronous full relayout.

Row markup should use `box-sizing: border-box` and avoid relying on vertical margin collapse. Padding inside the row is safer than margins between rows because the measured `offsetHeight` stays predictable.

### Horizontal orientation

Set `orientation="horizontal"` and `item-width` to window along the X axis:

```html
<VirtualList orientation="horizontal" :item-width="120" :items="frames">
  <template data-ax-as="frame">
    <div class="frame-cell">
      <img :src="frame.thumb" alt="" />
    </div>
  </template>
</VirtualList>
```

Items sit side by side in a flex row, and each item's `offsetWidth` is measured the way row heights are in a vertical list. A viewport without a resolved width counts as `400px`.

Layout requirements for horizontal items:

- Give the parent of `<VirtualList>` a definite width and height.
- Use `box-sizing: border-box` and padding instead of horizontal margins, because `offsetWidth` leaves margins out.
- Give items that hold text an explicit `width`, or `white-space: nowrap` to keep the text on one line.
- Inside an item, avoid `inline-block` children when the exact width matters: whitespace in the template becomes a gap between them.
- The built-in pagination controls stay below the list.
- Right-to-left pages are supported. The first item is at the right edge, and `scrollLeft` runs from zero to negative values, as in all current browsers.
- `<VirtualList>` windows one axis at a time. A grid that windows rows and columns together is out of scope.

## Template slot scope and `index`

To define row markup inside `<VirtualList>`, place a `<template data-ax-as="...">` slot tag inside the component element.

The slot scope exposes:

| Variable                   | Type            | Description                                                                |
| :------------------------- | :-------------- | :------------------------------------------------------------------------- |
| `item` _(or custom alias)_ | `Object \| any` | The dataset item for the current row. Rename it with `data-ax-as="alias"`. |
| `index`                    | `Number`        | The zero-based index of the current item in `items`.                       |

## Usage examples

### Basic usage

```html
<state
  items="[
  { id: 1, name: 'Alice' },
  { id: 2, name: 'Bob' },
  { id: 3, name: 'Charlie' }
]"
/>

<VirtualList :item-height="50" :items="items">
  <template data-ax-as="user">
    <div class="user-row">
      <span class="user-index">#{{ index + 1 }}</span>
      <span class="user-name">{{ user.name }}</span>
    </div>
  </template>
</VirtualList>
```

### Custom item alias

Use `data-ax-as` to rename the item variable while keeping `index`:

```html
<VirtualList :item-height="60" :items="products">
  <template data-ax-as="product">
    <div class="product-item">
      <span class="badge">Row {{ index }}</span>
      <strong>{{ product.title }}</strong> — ${{ product.price }}
    </div>
  </template>
</VirtualList>
```

### Dynamic row heights

Set a conservative default with `item-height`, then let the `ResizeObserver` replace it with the measured height of each row:

```html
<VirtualList :item-height="48" :items="messages">
  <template data-ax-as="message">
    <div class="message-row">
      <strong>{{ message.author }}</strong>
      <p>{{ message.body }}</p>
    </div>
  </template>
</VirtualList>
```

```css
.message-row {
  box-sizing: border-box;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
}
```

The default height is used only until the row is measured. When you sort or filter the list, measurements follow the same row objects. New objects start with the default height. A row that grows or shrinks is re-measured and the spacer offsets are updated.

### Infinite scrolling with a load-more action

`<VirtualList>` does not expose a scroll callback prop. Scroll handling is internal and throttled with `requestAnimationFrame`. For a load-more UX, append to `items` from an action; `onUpdate` recalculates the window automatically.

```html
<state items="[]" page="0" loading="false" hasMore="true" />

<action name="onMount"> this.loadMore() </action>

<action name="loadMore">
  if (this.state.loading || !this.state.hasMore) return this.state.loading = true
  fetch(`/api/items?page=${this.state.page}`) .then((response) => response.json()) .then((next) => { this.state.items =
  [...this.state.items, ...next.items] this.state.page += 1 this.state.hasMore = next.has_more this.state.loading =
  false })
</action>

<div class="virtual-list-shell">
  <VirtualList :item-height="48" :items="items">
    <template data-ax-as="item">
      <div class="row">{{ item.title }}</div>
    </template>
  </VirtualList>
  <button @click="loadMore()" data-ax-show="hasMore && !loading">Load more</button>
  <p data-ax-show="loading">Loading...</p>
</div>
```

### High-volume API Data Fetching with `<resource>` & `<@suspense>`

When fetching large datasets (e.g., 10,000+ items) from an API endpoint using `<resource>`, combine `<VirtualList>` with `<@suspense>` and `<@errorBoundary>`. The resource handles async data fetching and pending states, while `<VirtualList>` ensures only the visible rows are rendered into DOM nodes:

```html
<resource name="users">
  return fetch('/api/users').then((res) => {
    if (!res.ok) throw new Error(`API Error: ${res.statusText}`);
    return res.json();
  });
</resource>

<@errorBoundary>
  <@fallback as="err">
    <div class="error-banner">Failed to load user directory: {{ err.message }}</div>
  </@fallback>

  <@suspense>
    <@fallback>
      <div class="loading-spinner">Fetching large user dataset from API...</div>
    </@fallback>

    <!-- Once resolved, users array is passed to VirtualList for high-performance rendering -->
    <div class="virtual-list-shell" style="height: 500px;">
      <VirtualList :item-height="40" :items="users">
        <template data-ax-as="user">
          <div class="user-row">
            <span class="user-id">#{{ index + 1 }}</span>
            <span class="user-name">{{ user.username }}</span>
            <span class="user-email">{{ user.email }}</span>
          </div>
        </template>
      </VirtualList>
    </div>
  </@suspense>
</@errorBoundary>
```

## Performance tips

- `<VirtualList>` compiles directly into the enclosing component's render program. Pages using `<VirtualList>` keep their compiled render program, emit no `AVX_W47` fallback warning, and do not pull the string renderer into production bundles unless another template construct requires it.
- Keep row templates light. `<VirtualList>` recycles pooled row elements and updates only changed bindings per scroll frame, while complex row subtrees still incur DOM work when rows enter or recycle.
- Prefer a stable `item-height` when rows are uniform. Dynamic heights are supported, but each measured change schedules a relayout.
- Update `items` with a new array when data changes so the component's update path runs.
- Do not add another `ResizeObserver` per row. The built-in observer already watches the viewport and every rendered row.
- Leave `overscan` at its default unless measurement shows blank rows during fast scrolling. A larger value renders more rows per frame, so it trades memory and work for smoother scrolling.

## Troubleshooting

- **The list does not scroll.** The parent has no resolved height. Give it an explicit height or a flex/grid container height.
- **Rows jump while scrolling.** Dynamic row heights are being re-measured. Keep content heights stable or make the default `item-height` closer to the real first-measurement height.
- **Nothing renders.** `items` is empty or no `<template>` slot was provided. The component requires a row template to create elements.
- **Invalid orientation or both size props (`AVX_R42`).** Pass `orientation="vertical"` (default) or `orientation="horizontal"`, and specify only `item-height` for vertical lists or only `item-width` for horizontal lists.
- **Build reports `AVX_W47` on a page containing `<VirtualList>`.** Check the `<template data-ax-as="...">` row body for an uncompilable construct (such as `<@deadlock>` or a dynamic attribute name); `<VirtualList>` itself compiles cleanly, and `AVX_W47` names the inner construct that caused the fallback.
