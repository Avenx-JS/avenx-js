# `@avenx/vite` Example

A minimal Vite application demonstrating `@avenx/vite` compiling Avenx pages, components, and companion `<@css>` scoped styles.

## What It Demonstrates

- **[`src/main.js`](src/main.js)** — creates an `AvenxApp` mounted on `#app`, enables routing via `avenx-core/runtime/router`, registers `Hello` and `Home`, and routes `/` to `Home`.
- **[`src/pages/Home.page.js`](src/pages/Home.page.js)** — renders the page heading and mounts the `<Hello />` component.
- **[`src/components/Hello.component.js`](src/components/Hello.component.js)** — reactive counter component with **Increment** and **Reset** actions.
- **[`src/components/Hello.component.css`](src/components/Hello.component.css)** — companion stylesheet using `<@css>` blocks (`container`, `title`, `text`, `button`). `@avenx/vite` automatically injects the stylesheet import when compiling `Hello.component.js` and emits scoped `.avenx-*` CSS rules without any manual CSS import in `src/main.js`.

## Running It

From `plugins/avenx-vite/example`:

```bash
pnpm install
pnpm dev
```

Build and preview the production bundle:

```bash
pnpm build
pnpm preview
```
