---
title: 'Custom Templates'
description: 'Override the default code generation templates used by the Avenx CLI with your own .avenxtemplates directory.'
---

The Avenx CLI generates boilerplate for components, pages, bridges, and guards from a set of built-in templates. If you want your generated files to follow your own conventions, you can override any of these templates locally without modifying the framework itself.

## How Template Overrides Work

When you run `npx avenx generate`, the CLI resolves each template file in the following order:

1. **Structured local path**: `<project_root>/<templatesDir>/<subfolder>/<filename>`
2. **Flat local path**: `<project_root>/<templatesDir>/<filename>`
3. **Global fallback**: the framework's built-in template shipped with Avenx-JS

The first match found is used. If no local override exists, the CLI falls back to the default built-in template.

`<templatesDir>` defaults to `.avenxtemplates` and can be customized via `avenx.config.json`:

```json
{
  "templatesDir": ".avenxtemplates"
}
```

## Creating a `.avenxtemplates` Directory

Create the directory at your project root, then add subfolders matching the type of file you want to override: `component`, `page`, `bridge`, or `guard`.

```text
.avenxtemplates/
├── component/
│   ├── component.js.template
│   ├── component.css.template
│   ├── component.test.js.template
│   └── existing-component.test.js.template
├── page/
│   ├── page.js.template
│   ├── page.css.template
│   └── page.test.js.template
├── bridge/
│   ├── bridge.js.template
│   └── bridge.test.js.template
└── guard/
    ├── guard.js.template
    ├── auth-guard.js.template
    ├── guard.test.js.template
    └── existing-guard.test.js.template
```

You only need to add the specific template(s) you want to override — any type you don't provide will continue to use the default built-in template.

## Placeholder Syntax

The generator supports four placeholders (`{{ name }}` / `{{name}}`, `{{PascalCaseName}}`, and `{{ file }}` / `{{file}}`). What `{{ name }}` resolves to depends on the kind of file being generated:

| Command                                | `{{ name }}` / `{{name}}` | `{{PascalCaseName}}` | `{{ file }}` / `{{file}}` |
| -------------------------------------- | ------------------------- | -------------------- | ------------------------- |
| `avenx generate component MyWidgetBox` | `MyWidgetBox`             | `MyWidgetBox`        | `my-widget-box`           |
| `avenx generate page UserProfile`      | `UserProfile`             | `UserProfile`        | `user-profile`            |
| `avenx generate bridge ShoppingCart`   | `shoppingCart`            | `ShoppingCart`       | `shopping-cart`           |
| `avenx generate guard AdminOnly`       | `AdminOnlyGuard`          | `AdminOnlyGuard`     | `admin-only`              |

- For **bridges**, `{{ name }}` is `camelCase`. For **guards**, it carries the `Guard` suffix. Use `{{PascalCaseName}}` when you want the PascalCase form regardless of kind.
- In **component** and **page** templates, an unrecognised `{{ ... }}` placeholder is left untouched in the output verbatim, which allows Avenx runtime interpolations (such as `{{ count }}` or `{{ title }}`) to coexist with scaffold placeholders in the same template file. In **bridge** and **guard** templates, unrecognised placeholders cause `avenx generate` to fail with an error.

## Example: Custom Component Template

**`.avenxtemplates/component/component.js.template`**

```html
<state count="0" />

<div>
  <@css container />
  <h1 @css title>{{ name }}</h1>
</div>
```

**`.avenxtemplates/component/component.css.template`**

```css
<@css>
    container {
        padding: 1rem;
        border-radius: 0.5rem;
    }

    title {
        font-weight: 600;
    }
</@css>
```

Once these files exist, running `npx avenx g counter` will use your custom templates instead of the framework defaults, generating `src/components/counter/counter.component.js` and `.css` based on your overrides.

## Example: Custom Bridge Template

**`.avenxtemplates/bridge/bridge.js.template`**

```javascript
import { bridge } from 'avenx-core/runtime';

/**
 * {{ name }} - custom bridge template
 */
export default bridge({
  state: {
    value: null,
  },

  setValue(next) {
    this.value = next;
  },
});
```

## Overriding Test Templates

You can override generated test files by placing matching `*.test.js.template` files in `.avenxtemplates/<subfolder>/` (for example, `.avenxtemplates/component/component.test.js.template`). These overrides are picked up by `--with-test` (e.g., `npx avenx generate component MyWidget --with-test`) and `npx avenx generate test`.

## Notes

- Overrides are matched per file, not per template set — you can override just `component.css.template` while leaving `component.js.template` as the default.
- Built-in template files per subfolder (see `templates/` in the repository for the authoritative list):
  - `component/`: `component.js.template`, `component.css.template`, `component.test.js.template`, `existing-component.test.js.template`
  - `page/`: `page.js.template`, `page.css.template`, `page.test.js.template`
  - `bridge/`: `bridge.js.template`, `bridge.test.js.template`
  - `guard/`: `guard.js.template`, `auth-guard.js.template`, `guard.test.js.template`, `existing-guard.test.js.template`
- Changes to `.avenxtemplates` take effect immediately on the next `avenx generate` run — no build step required.
