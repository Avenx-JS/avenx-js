---
title: 'Templates & Slots'
description: 'How slots, data-bindings, loops, and conditional templates work in Avenx-JS.'
---

---

Avenx-JS provides a clean HTML-based template engine that supports text interpolation, HTML transclusion, two-way bindings, and loops.

## 1. Interpolation & HTML Escaping

Avenx-JS template expressions provide two interpolation modes:

- **Escaped Text (`{{ expression }}`)**: Values are automatically passed through an HTML escaper (`HtmlEscaper`) to convert special characters (`<`, `>`, `&`, `"`, `'`) into entities, preventing Cross-Site Scripting (XSS).

```html avenx-build
<p>Hello {{ state.username }}</p>
```

- **Unescaped Raw HTML (`{{{ expression }}}`)**: Allows inserting raw, unescaped HTML nodes directly into the DOM tree.

```html avenx-build
<div>{{{ state.rawHtml }}}</div>
```

### Escaped (`{{ }}`) vs. Unescaped (`{{{ }}}`) Comparison

| Syntax | Output Handling | Example Input | Rendered DOM Output |
| :--- | :--- | :--- | :--- |
| `{{ expr }}` | Automatically HTML-escaped | `<script>alert(1)</script>` | `&lt;script&gt;alert(1)&lt;/script&gt;` |
| `{{{ expr }}}` | Raw HTML interpolation | `<strong>Bold Text</strong>` | `<strong>Bold Text</strong>` |

> [!CAUTION]
> **Cross-Site Scripting (XSS) Security Warning:** Rendering untrusted user input using `{{{ ... }}}` introduces severe Cross-Site Scripting (XSS) vulnerabilities. Never pass raw user inputs, URL parameters, or unvalidated form fields directly to triple-curly expressions.

### Safe Raw HTML Rendering with `Sanitizer`

Before rendering user-generated HTML content with `{{{ ... }}}`, use the built-in `Sanitizer` class from `avenx-core/runtime` to strip dangerous elements (like `<script>`, `<iframe>`, or inline `onerror` handlers):

```javascript
import { AvenxComponent, Sanitizer } from 'avenx-core/runtime';

export default class ForumPost extends AvenxComponent {
  onMount() {
    const sanitizer = new Sanitizer();
    
    // Sanitize untrusted post content before assigning to state
    const untrustedContent = this.props.rawPostContent;
    this.state.safeContent = sanitizer.sanitize(untrustedContent);
  }
}
```

```html avenx-build
<!-- Renders clean, sanitized HTML safely -->
<article class="post-body">
  {{{ state.safeContent }}}
</article>
```

## 2. Dynamic HTML Content (`data-ax-html`)

The `data-ax-html` directive binds HTML content directly to an element. Unlike standard text interpolation (`{{ ... }}`), it is designed for rendering HTML.

### Default Sanitization

When a normal string is provided, it is sanitized and then injected. Allowed markup such as `<strong>` renders; disallowed tags such as `<script>` and attributes such as `onclick` are stripped and reported as `AVX_W16` / `AVX_W17`. `id`, `name` and `target` are stripped too, so injected markup cannot clobber `window` globals or open a new tab that keeps `window.opener`.

```html avenx-build
<div data-ax-html="state.message"></div>
```

```js
state.message = '<strong>Hello</strong><script>alert(1)</script>';
```

Output:

```html avenx-build
<strong>Hello</strong>
```

### Rendering Trusted HTML

To render HTML without sanitization, wrap the content with `SafeHtml` or generate it using the `html` tagged template helper.

```js
state.message = new SafeHtml('<strong>Hello World</strong>');
```

or

```js
state.message = html`<strong>Hello World</strong>`;
```

Output:

```html avenx-build
<strong>Hello World</strong>
```

### Null and Undefined Values

If the bound value is `null` or `undefined`, an empty string is rendered.

### Security Advisory

Only use `SafeHtml` or the `html` helper with trusted content. Rendering untrusted user input without escaping may introduce Cross-Site Scripting (XSS) vulnerabilities.

### Binding `srcdoc`

An `<iframe srcdoc="{{ ... }}">` binding follows the same rule as `data-ax-html`,
because `srcdoc` is an HTML document rather than a URL. A plain string is
escaped and shown as text; to render trusted HTML inside the iframe, bind a
`SafeHtml` value (`html\`...\`` or `new SafeHtml(...)`).

```html
<iframe srcdoc="{{ page }}"></iframe>
```

```js
state.page = '<img src=x onerror="steal()">'; // escaped — shown as text
state.page = html`<h1>Report</h1>`;            // rendered as markup
```

> Before 2026-09, `srcdoc` was treated as a URL attribute: only its scheme was
> checked, so markup with no scheme (`<img onerror=...>`) ran in the iframe. A
> plain string bound to `srcdoc` is now escaped; wrap trusted HTML in `html`.

## 3. Two-Way Bindings (`data-ax-bind`)

Use `data-ax-bind` to keep state in sync with an `<input>`, `<textarea>`, `<select>` or the text of a `contenteditable` element.

```html
<input type="text" data-ax-bind="state.username" />
```

The compiler picks the DOM property from the control, so the same directive works across input types.

### Listening on a bound control

A bound control can have its own `@input` or `@change` listener. The binding
writes to state first, so the handler reads the new value:

```html
<input data-ax-bind="query" @input="search(query)" />
```

### Modifiers: `.number`, `.trim` and `.lazy`

Add a modifier after the directive name, as on an `@event`. Modifiers combine in
any order:

```html avenx-build name=bind-modifiers
<state age="18" username="" search="" note="" />
<input type="text" inputmode="numeric" aria-label="Age" data-ax-bind.number="age" />
<input type="text" aria-label="User name" data-ax-bind.trim="username" />
<input type="text" aria-label="Search" data-ax-bind.lazy="search" />
<textarea aria-label="Note" data-ax-bind.trim.lazy="note"></textarea>
<p>Next year: {{ age + 1 }}</p>
```

- **`.number`** writes a number, or `null` when the field is empty or does not
  hold one, as `type="number"` does. `5x`, `1e`, `-`, `0x10` and `Infinity` all
  write `null`. Spaces around the number are ignored, and `1.` is read as `1`.
- **`.trim`** writes the text without leading and trailing whitespace.
- **`.lazy`** writes on `change`, when the user leaves the field or presses
  Enter, instead of on every keystroke. Use it for a value that starts expensive
  work, such as a [resource](/core-concepts/resources/) request.

**What the user typed stays in the field.** With `.trim` or `.number`, an update
leaves the text alone as long as it stands for the value in state. The space
between two words, or the point in `1.`, is not removed while the user is typing,
and the caret does not move. The field keeps `"Ada "` while state holds `"Ada"`,
so read the value from state: a native form submission sends the text in the field.
With `.lazy`, an update keeps text that has not been written yet, unless the
bound value itself changes.

[Validation](/core-concepts/form-validation/) checks the converted value: the
trimmed text for `.trim`, and the number for `.number`, so `min:18` compares
numbers. A `.lazy` control is validated on `change` rather than on each keystroke.

Not every modifier has a meaning on every control:

| Control | `.number` | `.trim` | `.lazy` |
| :--- | :--- | :--- | :--- |
| `<textarea>` and text inputs (`text`, `search`, `tel`, `password`) | yes | yes | yes |
| `type="email"`, `type="url"` | build error | yes | yes |
| `type="number"`, `type="range"` | no effect, already a number | no effect | yes |
| `type="date"`, `time`, `month`, `week`, `datetime-local`, `color` | build error | no effect, no surrounding whitespace | yes |
| `<select>`, checkboxes, radio buttons, file inputs | build error | no effect | no effect, they already write on `change` |
| A `contenteditable` element | build error | yes | build error, it fires no `change` |

A select or a checkbox group writes the `value` attributes you wrote, which are
strings. To use one as a number, convert it where you read it, for example in a
`<computed>` value. A misspelled or unknown modifier is a build error too
(`AVX_C41`).

### Resetting a form

A `<button type="reset">` or `form.reset()` restores the initial values of
bound controls. Avenx reads the controls on the next task, after the browser
has reset them, and updates state and `$validation`. Calling `preventDefault()`
on the reset event keeps the current edits.

The `value` and `checked` attributes of bound inputs in a form hold the
defaults. To read current values, use the corresponding DOM properties or
the bound state. Use `:checked` to style a checked box or radio button.

A reset does not fire `input` or `change`, so it does not run your listeners for
those events.

### Text inputs, textareas and selects

These bind through `value`. Text inputs and textareas listen for `input`; selects listen for `change`:

```html
<input type="text" data-ax-bind="state.username" />
<textarea data-ax-bind="state.bio"></textarea>
<select data-ax-bind="state.city"></select>
```

They write the string the DOM gives them, `event.target.value`. That includes the other typed inputs (`date`, `time`, `color`, `email`, and so on): a bound date input writes `"2026-11-13"`, not a `Date`. To write a number from a text input, add [`.number`](#modifiers-number-trim-and-lazy).

### Number and range inputs

`type="number"` and `type="range"` write the element's numeric value, so state declared as a number stays a number:

```html
<input type="number" data-ax-bind="state.age" />
<input type="range" min="0" max="100" data-ax-bind="state.volume" />
```

With `state.age` starting as `7`, typing `42` gives `42`, not `"42"`, so `state.age + 1` is still arithmetic and `state.age > 10` compares two numbers.

An empty field writes `null`: never `""`, which would turn the number back into a string, and never `NaN`. A partially typed value the browser does not accept as a number (`1e`, `-`) reads as empty and writes `null` as well, so code that uses the value should expect `null` while the user is still typing.

### Multiple selects

A `<select multiple>` writes the selected option values as an array, in document order. It is the mirror of the checkbox group:

```html
<select multiple data-ax-bind="state.cities">
  <option value="berlin">Berlin</option>
  <option value="lisbon">Lisbon</option>
  <option value="oslo">Oslo</option>
</select>
```

With `state.cities` starting as `[]`, selecting Berlin and Oslo gives `['berlin', 'oslo']`, and the selection follows the array when it changes in code. The array is rendered into the select as a comma-separated list, so the option values of a bound multiple select must not contain commas.

### Checkboxes

A checkbox binds through `checked`, not `value`.

Bound to a boolean, it mirrors that boolean and writes back `event.target.checked`:

```html
<input type="checkbox" data-ax-bind="state.acceptedTerms" />
```

Bound to an array, several checkboxes form a group. Each input's `value` is added to or removed from the array as it is checked, and `checked` follows membership:

```html
<input type="checkbox" value="apple" data-ax-bind="state.fruits" />
<input type="checkbox" value="banana" data-ax-bind="state.fruits" />
```

With `state.fruits` starting as `['apple']`, the first box renders checked; ticking the second gives `['apple', 'banana']`.

### Radio buttons

Radios in a group share one bound value. `checked` is the comparison between the model and the input's `value`, and selecting one stores that value:

```html
<input type="radio" name="color" value="red" data-ax-bind="state.selectedColor" />
<input type="radio" name="color" value="blue" data-ax-bind="state.selectedColor" />
```

Selecting the second input sets `state.selectedColor` to `'blue'`, which unchecks the first.

A `checked` attribute written by hand on a bound checkbox or radio is dropped: the binding owns that state. Set the initial value in `<state>` instead.

### File inputs

A bound file input writes the selected files to state as an array of `File` objects each time the browser fires `change`:

```html avenx-build name=file-input
<state files="[]" />
<form>
  <label for="files">Attachments</label>
  <input type="file" id="files" name="files" multiple data-ax-bind="files" data-ax-validate="required" />
  <p>{{ files.length }} selected</p>
  <button type="button" @click="files = []">Clear</button>
</form>
```

State is always an array, with or without `multiple`, so its type does not depend on an attribute. Without `multiple` it holds at most one file: read `files[0]`. The items are the browser's own `File` objects, so `files[0].slice()` and `formData.append('file', files[0])` work as usual.

**This binding goes one way: from the input to state.** Browsers do not let a page set a file input's value, because a page that could name a file could upload it without the user choosing it. The only thing state can do to the input is empty it:

- Assigning `[]` or `null` clears the input. The user can then pick the same file again.
- Any other assignment is refused with the warning `AVX_R41`, and the input keeps its selection. This includes a filtered copy of the array, because the binding cannot take one file out of the selection. To let users remove single files, copy each selection into a separate state key and edit that list.

State still holds the refused value, so assign `[]` to bring the two back in line.

When the user cancels the file picker, Avenx follows the browser. Most keep the selection and fire no `change`. If the browser empties the selection and fires `change`, state becomes `[]`.

An input that is removed and created again, for example by `<@if>`, starts out empty even though state still holds the files. Hide it with `data-ax-show` to keep the selection.

Write `type="file"` as a literal: with a type computed at runtime, the input is bound as a text input.

### Editable text

Bind a heading directly to a string. The binding supplies its contents, so you can leave the heading empty.

```html avenx-build name=editable-heading
<state title="Draft" />
<h1 contenteditable="true" data-ax-bind="title"></h1>
```

On `input`, Avenx reads the element's `textContent`. The binding handles plain text only. HTML tags in state appear as literal text, and formatting in the editor does not become part of the string.

Avenx leaves the DOM alone when the text already matches state. This keeps the caret in place as you type, including in the middle of a word. A different value from elsewhere updates the text even while the element has focus.

Use `contenteditable`, `contenteditable=""`, `contenteditable="true"` or `contenteditable="plaintext-only"` on the bound element itself. Outside the supported form controls, a missing, false or invalid setting fails the build with `AVX_C36`.

### What each control writes

Without modifiers. For the controls that support them, `.lazy` changes `input` in
the "Listens for" column to `change`, `.trim` trims the string, and `.number`
writes a number or `null` instead of the string. See
[Modifiers](#modifiers-number-trim-and-lazy).

| Control | Reads | Listens for | Writes to state |
| :--- | :--- | :--- | :--- |
| `<input>` of any type not listed below (`text`, `email`, `date`, …) | `value` | `input` | the string in `event.target.value` |
| `<textarea>` | `value` | `input` | the string |
| `<input type="number">`, `<input type="range">` | `value` | `input` | a number, or `null` when the field is empty |
| `<select>` | `value` | `change` | the selected option's value, a string |
| `<select multiple>` | `value` | `change` | an array of the selected option values |
| `<input type="checkbox">` bound to a boolean | `checked` | `change` | `event.target.checked` |
| `<input type="checkbox">` bound to an array | `checked`, by membership | `change` | adds or removes the input's `value` |
| `<input type="radio">` | `checked`, by equality | `change` | the input's `value` |
| `<input type="file">` | nothing; `[]` or `null` clears it | `change` | an array of `File` objects |
| A `contenteditable` element | `textContent` | `input` | the plain text as a string |

## 4. Boolean Attributes Coercion

The framework's template patcher (`lib/core/renderer/domPatch.js`) provides automatic handling for standard HTML boolean attributes when bound to expressions (e.g., `disabled="{{ state.isSubmitting }}"`).

When a boolean attribute's value is bound to an expression, Avenx-JS automatically toggles its presence on the element and sets the underlying DOM property to `true` or `false` based on the evaluated truthiness:

- **Truthy Evaluation**: If the bound expression evaluates to a truthy value, the attribute is added to the HTML element and the underlying DOM property is set to `true` (e.g., `element.disabled = true`).
- **Falsy Evaluation**: If the bound expression evaluates to a falsy value (`false`, `null`, `undefined`, or `"false"`), the attribute is automatically removed from the HTML element and the DOM property is set to `false` (e.g., `element.disabled = false`).

### Supported Boolean Attributes

Avenx-JS automatically coerces the following standard HTML boolean attributes:

- `disabled`
- `checked`
- `required`
- `readonly`
- `selected`
- `multiple`
- `autofocus`
- `novalidate`
- `formnovalidate`
- `hidden`
- `open`
- `reversed`
- `loop`
- `controls`
- `autoplay`
- `muted`
- `default`
- `ismap`
- `async`
- `defer`

### Examples

#### Button State

```html avenx-build
<button disabled="{{ state.isSubmitting }}">Submit</button>
```

When `state.isSubmitting` is `true`, the `disabled` attribute is present on the `<button>` and `button.disabled = true`. When `state.isSubmitting` becomes `false`, the attribute is automatically removed and `button.disabled = false`.

#### Checkbox and Form Inputs

```html
<input type="checkbox" checked="{{ state.accepted }}" />
<input type="text" required="{{ state.requireName }}" readonly="{{ state.readOnly }}" />
```

#### Media Elements

```html avenx-build
<video controls="{{ state.showControls }}" autoplay="{{ state.autoPlay }}" muted="{{ state.muted }}"></video>
```

#### Details Element

```html avenx-build
<details open="{{ state.expanded }}">
  <summary>More Information</summary>
  <p>Content...</p>
</details>
```

When binding conditional flags to inputs or buttons, bind your expression directly to the boolean attribute. Avenx-JS automatically handles adding/removing the attribute and setting the DOM property based on evaluated truthiness.

## 5. Conditional Rendering (`<@if>`)

`<@if>` renders one of several branches, and renders nothing for the branches it
does not take. Use it when a branch should not exist; use
[`data-ax-show`](#6-conditional-visibility-data-ax-show) when it should exist
but be hidden.

```html
<@if user.isAdmin>
  <AdminPanel />
<@elseif user.isMember>
  <p>Welcome back, {{ user.name }}.</p>
<@else>
  <a href="/signup">Create an account</a>
</@if>
```

`<@elseif>` and `<@else>` are optional, and `</@if>` closes the whole chain --
the arms are siblings, not a nest, so anything after `</@if>` is outside the
conditional.

### Comparisons must be bracketed

A `>` in a bare header cannot be told apart from the end of the tag, because
they are the same character:

```html
<!-- Refused at build time -->
<@if count > 3>

<!-- Write this -->
<@if (count > 3)>
```

The compiler detects the truncation and names the bracketed form rather than
silently testing `count`. Brackets are only needed for a top-level `>`; a
comparison already inside a call -- `<@for r in rows.filter(x => x.n > 2)>` --
is unambiguous and needs nothing.

### What it costs

Each arm is compiled as its own block: a skeleton parsed once for the life of
the page, cloned when the arm is entered, torn down when it is left. Switching
arms is the only thing that rebuilds DOM -- an update that leaves the same arm
selected touches nothing, so focus, text selection and scroll position inside
the branch survive.

### Do not use `{{{ }}}` for this

Older documentation suggested raw HTML interpolation with a ternary:

```html
<!-- Don't. -->
{{{ state.isLoggedIn ? '<p>Welcome back!</p>' : '' }}}
```

`{{{ }}}` inserts its value as markup without sanitising it, so the moment any
part of that string comes from user data it is an injection. `<@if>` is the
supported way to render conditionally, and it escapes everything inside it
normally.

### Multi-Branch Rendering (`<@switch>`)

Use `<@switch>` when several branches compare against the same subject expression:

```html
<@switch status>
  <@case 'idle'>    <span class="dot grey">Idle</span></@case>
  <@case 'queued'>  <span class="dot blue">Queued</span></@case>
  <@case 'done', 'cancelled'> <span class="dot green">Finished</span></@case>
  <@default>        <span class="dot red">Failed</span></@default>
</@switch>
```

- **Single evaluation:** The `subject` expression is evaluated once per render.
- **Strict equality (`===`):** Each `<@case>` expression is compared against the subject with `===`.
- **No fall-through:** Each `<@case>` is an independent block. Only the first matching branch renders.
- **Multiple values:** Separate multiple match expressions with commas (`<@case 'done', 'cancelled'>`).
- **No match and no `<@default>`:** Renders nothing.
- **Build-time checks:** `<@default>` must be last and unique (`AVX_C38`), `<@case>` and `<@default>` must appear inside `<@switch>` (`AVX_C39`), and duplicate case values warn with `AVX_W93`.

---

## 6. Conditional Visibility (`data-ax-show`)

The `data-ax-show` directive reactively toggles the visibility of an element by modifying its inline CSS `display` property based on the evaluated expression.

### Basic Usage

```html avenx-build
<div data-ax-show="state.isVisible">This content is conditionally visible.</div>
```

When `state.isVisible` evaluates to a truthy value, the element is visible. When it evaluates to a falsy value, the element is hidden using `display: none`.

### How It Works & State Conservation

Unlike simple directives that hardcode `display: block` or remove the element from the DOM entirely, `data-ax-show` carefully conserves your layout styling:

1. **Boolean Conversion**: The directive evaluates the expression and converts the result to a strict boolean (equivalent to `!!value`).
2. **Conserving Original Display**: On initialization, before any styles are modified, Avenx-JS saves the element's original CSS `display` property (such as `flex`, `grid`, `inline-block`, or default `""`) to an internal property (`__originalDisplay`) on the DOM element.
3. **Restoring Visibility**:
   - When switching to **true** (visible), the element's `style.display` is restored to its conserved `__originalDisplay` value.
   - When switching to **false** (hidden), `style.display` is set to `'none'`.

### Example with Flexbox and Grid Layouts

Because `__originalDisplay` is conserved, toggling visibility will never break custom layout containers:

```html avenx-build
<!-- The inline 'display: flex' is saved to __originalDisplay on init -->
<div style="display: flex; gap: 10px;" data-ax-show="state.showToolbar">
  <button>Action 1</button>
  <button>Action 2</button>
</div>
```

When `state.showToolbar` becomes `true`, the element correctly reverts to `display: flex` instead of defaulting to `block`.

### Integration with Transitions

`data-ax-show` integrates seamlessly with Avenx-JS's animation lifecycle when combined with `<transition>` wrappers or `data-ax-transition` attributes:

- **Enter Transitions**: When switching from `false` to `true`, `display` is restored to `__originalDisplay` immediately, and the compiler triggers the `-enter`, `-enter-active`, and `-enter-to` CSS class sequence.
- **Leave Transitions**: When switching from `true` to `false`, the element is **not** hidden immediately. Instead, the `-leave`, `-leave-active`, and `-leave-to` CSS classes are applied. An exit callback waits for the CSS transition or animation to finish before finally setting `style.display = 'none'`.

For a complete guide and code examples on animating visibility toggles, see the [Transition Animations](./transitions.md#conditional-rendering-transitions) documentation.

:::tip
If evaluating a `data-ax-show` expression fails (for instance, when referencing an undefined property on `state`), Avenx-JS emits warning **AVX_W22** (`DIRECTIVE_SHOW_EVALUATION_FAILED`). Refer to the [Error Codes reference](/troubleshooting/errors#avx_w22--directive_show_evaluation_failed) for detailed troubleshooting steps.
:::


## 7. Reactive Style Bindings (`data-ax-style`)

Use the `data-ax-style` directive to dynamically apply inline CSS styles using a JavaScript object.

### Basic Usage

```html avenx-build
<p data-ax-style="{{ { color: state.textColor } }}">Dynamic text color</p>
```

When `state.textColor` changes, the element's `color` style is updated automatically.

### Multiple Style Bindings

```html avenx-build
<div
  data-ax-style="{{ {
    color: state.textColor,
    backgroundColor: state.backgroundColor,
    fontSize: state.fontSize + 'px'
  } }}"
>
  Styled content
</div>
```

### Conditional Styles

```html avenx-build
<span
  data-ax-style="{{ {
    color: state.isError ? 'red' : 'green',
    fontWeight: state.isActive ? 'bold' : 'normal'
  } }}"
>
  Status
</span>
```

Using object syntax keeps templates more readable and maintainable than manually constructing inline style strings.

## 8. Dynamic Class Bindings (`data-ax-class`)

Use the `data-ax-class` directive to add or remove CSS classes reactively. Static `class="…"` attributes on the same element are preserved.

### String Format

When the expression evaluates to a string, its space-separated tokens are applied as class names:

```html avenx-build
<div class="card" data-ax-class="state.themeClass">Themed card</div>
```

```js
// e.g. in <state />
themeClass = 'theme-dark highlight';
```

When `state.themeClass` changes, previously applied dynamic classes from this directive are replaced with the new set. The static `card` class remains.

### Object Format

Pass an object whose **truthy** keys become class names (quote keys that are not valid identifiers):

```html avenx-build
<button class="btn" data-ax-class="{ active: state.isActive, 'text-large': state.isLarge, disabled: state.isDisabled }">
  Action
</button>
```

| Expression value                        | Result                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------ |
| `{ active: true, 'text-large': false }` | adds `active`; removes `text-large` if it was previously set by this directive |
| `"theme-blue"`                          | applies `theme-blue`                                                           |
| `""` / falsy                            | clears dynamic classes from this directive                                     |

> **Note:** Object and string forms are evaluated as template expressions in the component scope (same rules as other `data-ax-*` bindings). Prefer object form for multiple independent toggles.

## 9. Click Navigation (`data-ax-link`)

The `data-ax-link` attribute lets any clickable element (such as a `<button>` or card) trigger a client-side route change without writing an `onClick` action. The router attaches a delegated click listener that resolves `e.target.closest("[data-ax-link]")` and navigates to the attribute value. See [Declarative Navigation](/core-concepts/routing/#5-declarative-navigation-data-ax-link) in the Pages & Routing guide for a full example and how it interacts with a router prefix.

## 10. Loops (`<@for>`)

Render lists, objects, sets, maps, or numeric ranges using the custom `<@for>` loop tag. Loop bodies are compiled to their own block -- a skeleton parsed once for the life of the page and cloned per row -- and reconciled by key:

```html avenx-build
<@for item in state.todos key="item.id">
  <li>{{ item.title }}</li>
</@for>
```

### Supported Data Sources

The `<@for>` loop can iterate over various sources:

1. **Arrays**: Iterates over array elements.
2. **Objects**: Iterates over the object's enumerable properties (entries). Use destructuring syntax to get `[key, value]`:
   ```html avenx-build
   <@for [key, value] in state.settings key="key">
     <li>{{ key }}: {{ value }}</li>
   </@for>
   ```
3. **Maps and Sets**: Iterates in insertion order. For maps, destructuring works just like objects: `[key, value]`.
4. **Numeric Ranges**: Iterates `N` times from `0` to `N-1`.
   ```html avenx-build
   <!-- Renders 0, 1, 2, 3, 4 -->
   <@for n in 5 key="n">
     <li>Item #{{ n }}</li>
   </@for>
   ```

### The Implicit `index` Variable

In addition to your item variable, every `<@for>` loop automatically injects a zero-indexed `index` variable into the template scope. You don't need to declare it — `ListManager` adds it for you on each iteration:

```html avenx-build
<@for item in state.todos key="item.id">
  <li class="{{ index % 2 === 0 ? 'even' : 'odd' }}">
    {{ index + 1 }}. {{ item.title }}
  </li>
</@for>
```

### Empty States (`<@empty>`)

When the iterable source is empty (e.g. `[]`, `{}`, or `0`), you can display a fallback block using the `<@empty>` tag inside the loop:

```html avenx-build
<@for item in state.todos key="item.id">
  <li>{{ item.title }}</li>
  <@empty>
    <li class="empty-state">No todos left!</li>
  </@empty>
</@for>
```

### Keys (`key="..."`)

A key gives each row in a `<@for>` loop a stable identity. When the list changes,
Avenx-JS uses keys to match the new rows with the existing ones. Matching rows
can be moved or updated instead of being torn down and created again. This
preserves the DOM and component instances inside a row, including input values,
focus, and other local UI state, when items are reordered.

Choose a key that is **stable and unique for each item**:

```html avenx-build
<@for item in state.todos key="item.id">
  <li>{{ item.title }}</li>
</@for>
```

The key expression is evaluated in each row's scope. It can use the loop
variable (such as `item.id`), the item itself (for lists of unique primitive
values), or the implicit zero-based `index`. If the loop destructures entries,
use the names declared in that destructuring pattern. For object records,
prefer a stable identifier such as `item.id`; using the object itself is not a
portable substitute for an identifier across rendering paths.

#### What if you omit the key?

When `key` is omitted, Avenx-JS uses the row's `index`. This is positional
identity: row 0 is matched with row 0, row 1 with row 1, and so on. It is fine
for a list whose order and membership never change, but it does not identify
the underlying item when rows are inserted, removed, or reordered.

For example, after reversing this list, an index-keyed renderer reuses the
first row's DOM for the new first item. An input value or component state that
belonged to Alice can therefore appear beside Bob:

```html avenx-build
<!-- Avoid this when the list can change order. -->
<@for person in state.people key="index">
  <label>
    {{ person.name }}
    <input value="{{ person.note }}" />
  </label>
</@for>
```

Use the item's stable identifier instead:

```html avenx-build
<@for person in state.people key="person.id">
  <label>
    {{ person.name }}
    <input value="{{ person.note }}" />
  </label>
</@for>
```

With `person.id`, the row for each person keeps its identity even when the
array is reordered. The same warning applies to the implicit index used when
you omit `key`: both identify a position, not an item.

#### Duplicate keys

Every row must produce a different key. If two rows produce the same value,
Avenx-JS emits **[AVX_W20](/troubleshooting/errors#avx_w20--render_list_duplicate_key)**.
The runtime has a recovery path to avoid treating colliding rows as one
identity: the string-renderer path adds the row index as a suffix (for example,
`key_0` and `key_1`), while the compiled renderer warns and creates a separate
row range for the colliding entry. This is a fallback, not a substitute for
unique keys; duplicate keys can still cause extra DOM work and state or focus
surprises.

Use a genuinely unique field, such as a database ID or UUID. Avoid shared
values such as a category or status:

```html
<!-- Wrong: several people can have the same team. -->
<@for person in state.people key="person.team">
  <p>{{ person.name }}</p>
</@for>

<!-- Right: each person has a stable, unique ID. -->
<@for person in state.people key="person.id">
  <p>{{ person.name }}</p>
</@for>
```

For more on how list rows are reconciled and moved during updates, see the
[rendering guide](./rendering.md). The later
[reconciliation marker note](#14-static-subtree-optimization--reconciliation-markers-data-ax-static-data-ax-skip-data-ax-key)
explains the internal `data-ax-key` attribute; templates should normally use
the `key` expression on `<@for>` rather than setting that marker themselves.

## 11. Slots & Transclusion

Components can receive child HTML blocks using `<slot>` elements. Both default and named slots are fully supported.

#### Component Definition (e.g. `Card`)

```html avenx-build
<div class="card">
  <div class="card-header">
    <slot name="header">Default Header</slot>
  </div>
  <div class="card-body">
    <slot></slot>
    <!-- Default Slot -->
  </div>
</div>
```

#### Component Usage

```html
<Card>
  <h2 slot="header">Special Title</h2>
  <p>This content goes directly into the default slot!</p>
</Card>
```

For grouping several elements under one slot name — the spelling Vue and
Svelte refugees reach for first — the `<template slot="...">` wrapper is
supported as well. It is unwrapped at compile time: each element inside
the wrapper behaves exactly as if it carried the `slot` attribute itself.

```html
<Card>
  <template slot="header">
    <h2>Special Title</h2>
    <p>Also part of the header slot</p>
  </template>
  <p>This content goes directly into the default slot!</p>
</Card>
```

One nuance: only element children can carry a slot assignment, so text
directly inside a `<template slot="...">` wrapper (with no surrounding
element) falls back to the default slot — wrap it in an element if it
should land in the named slot.

#### Fallback (Default) Slot Content

If a component's caller does not provide content for a given slot, Avenx-JS automatically falls back to rendering the default content defined inside that `<slot>` element in the component's template. This applies to both named and default slots. For example, in the `Card` component above, if no `slot="header"` element is passed in, the header slot will render its fallback text, `Default Header`, instead of being left empty. This makes it easy to define sensible defaults for optional component content without requiring the caller to always supply every slot.

### Checking Slot Presence (`this.$slots.has()`)

Components can determine whether a slot was provided by the parent using
`this.$slots.has(slotName)`.

#### Default Slot

```javascript
if (this.$slots.has('default')) {
  console.log('Default slot provided');
}
```

#### Named Slot

```javascript
if (this.$slots.has('header')) {
  console.log('Header slot provided');
}
```

If the slot is not provided, `this.$slots.has()` returns `false`, allowing components to conditionally render fallback content.

## 12. Passing Props to Child Components (`data-props-*`)

Custom child components can receive props from a parent page or component using the `data-props-<propName>` attribute syntax. The parser evaluates the attribute's value as an expression in the parent's scope and passes the resulting value into the child component as a prop.

```html
<MyProfile data-props-user="state.currentUser" />
```

Here, `data-props-user` passes the value of `state.currentUser` from the parent scope into the `MyProfile` component as the `user` prop. Inside the child component, the prop is accessed via `this.props.user`:

```html avenx-build
<!-- src/components/my-profile/my-profile.component.js -->
<div class="profile">
  <p>Welcome, {{ this.props.user.name }}</p>
</div>
```

> **Note:** The portion of the attribute name after `data-props-` becomes the prop name on the child (e.g. `data-props-user` → `props.user`). Multiple props can be passed by adding additional `data-props-*` attributes:

```html
<MyProfile data-props-user="state.currentUser" data-props-isAdmin="state.isAdmin" />
```

### The plain attribute form

A plain attribute whose value interpolates does the same thing, and reads more
like ordinary HTML:

```html
<MyProfile user="{{ currentUser }}" isAdmin="{{ isAdmin }}" />
```

The two differ only in how the value is read. `data-props-user="currentUser"`
is an **expression**, so a literal string needs its own quotes
(`data-props-title="'Account Overview'"`). `user="{{ currentUser }}"` is an
**interpolation**, so an unbraced value is a literal string
(`title="Account Overview"`). Both deliver the value to `this.props.<name>`,
and both are reactive: the child updates when the state behind the value
changes.

Use whichever reads better. The generated components and the Quick Start use
the plain form.

## 13. SVG Support

Avenx-JS natively supports rendering SVG elements inside templates. During template cloning and patching, the framework automatically preserves the correct SVG namespace (`http://www.w3.org/2000/svg`), ensuring that SVG graphics render correctly in the browser.
This includes nested SVG elements such as `<rect>`, `<circle>`, `<path>`, and other SVG-specific tags. Even when templates are parsed using `DOMParser`, Avenx-JS automatically transitions SVG elements into the correct namespace during patching and cloning, so no additional configuration or manual namespace handling is required.

#### Example

```html avenx-build
<svg width="200" height="200" viewBox="0 0 200 200">
  <rect x="20" y="20" width="160" height="160" rx="12" fill="#4F46E5" />
  <circle cx="100" cy="100" r="50" fill="#22C55E" />
  <path d="M50 150 L100 50 L150 150 Z" fill="#FACC15" />
</svg>
```

---

## 14. Static Subtree Optimization & Reconciliation Markers (`data-ax-static`, `data-ax-skip`, `data-ax-key`)

To achieve maximum rendering performance and eliminate Virtual DOM overhead, the Avenx-JS compiler performs static template analysis during component compilation. It decorates template subtrees with internal reconciliation attributes that instruct `DomPatcher` and `ListManager` to bypass unnecessary DOM diffing.

### 1. Static Subtree Marker (`data-ax-static="true"`)

During component parsing (`ComponentParser.optimizeStaticSubtrees()`), Avenx-JS walks the HTML template tree and identifies subtrees that contain no dynamic interpolations (`{{ }}` or `{{{ }}}`), directives (`data-ax-*`), or nested components. The root node of each static subtree is automatically decorated with `data-ax-static="true"`.

During reactive state updates, when `DomPatcher` encounters an element with `data-ax-static="true"`, it immediately bypasses attribute patching and child node diffing for that entire subtree:

```javascript
// Inside DomPatcher.#patchNode
if (!isPatchRoot && oldNode.nodeType === Node.ELEMENT_NODE && oldNode.hasAttribute('data-ax-static')) {
  return; // Skip diffing for static subtree!
}
```

#### Compiled Output Example

**Source SFC Template:**

```html avenx-build
<div class="user-card">
  <!-- Static Subtree: No interpolations or directives -->
  <header class="card-header">
    <h3>User Profile</h3>
    <p>Account Overview & Settings</p>
  </header>

  <!-- Dynamic Content -->
  <div class="card-body">
    <p>Welcome, {{ state.username }}</p>
  </div>
</div>
```

**Compiled Template Output:**

```html
<div class="user-card">
  <header class="card-header" data-ax-static="true">
    <h3>User Profile</h3>
    <p>Account Overview & Settings</p>
  </header>

  <div class="card-body">
    <p>Welcome, {{ state.username }}</p>
  </div>
</div>
```

Because `<header>` is tagged with `data-ax-static="true"`, any update to `state.username` re-diffs only `<div class="card-body">`, while `<header>` and its children are skipped entirely during DOM patching.

Automatically detected static subtrees, and the `static` attribute form, mark the existing element. The `<@static>` block form is different: it wraps its content in a new `<div data-ax-static="true">`. See [Directive Block Tags](/core-concepts/compiler-contracts#directive-block-tags).

### 2. Directive Bypass Marker (`data-ax-skip="true"`)

Directives like `data-ax-html` or custom element directives can instruct `DomPatcher` to skip recursive child node diffing (`skipChildren = true`). This prevents `DomPatcher` from overwriting imperatively managed DOM structures or custom inner HTML trees.

### 3. Reconciliation Key Marker (`data-ax-key` / `key`)

During `<@for>` list rendering, `ListManager` assigns or reads `data-ax-key="value"` to track element identities across reactive updates:

- **Node Reuse & Reordering**: During list reconciliations, `DomPatcher` matches elements by `data-ax-key`. Reordered array items are moved in the DOM rather than unmounted and re-created.
- **Node Isolation**: Ensures component state and input focus inside list items are preserved cleanly during array mutations.

## 15. Block Directives and Layout Boxes

Some block directives compile to a wrapper `<div>` that becomes a box in the layout. Others do not. `<@if>` and `<@for>` add no element, so their lack of a wrapper does not apply to `<@static>`, `<@defer>`, or the async boundaries.

Inside a flex or grid container, that extra box changes `gap`, `align-items`, and child selectors. The [Compiler Contracts](./compiler-contracts.md) page shows how to avoid the box for `static` and `isolated` by using the attribute form (`<header static>`) instead of the block form.

| Directive | Introduces an element | Compiled output |
| :--- | :--- | :--- |
| `<@if>` | No | Handled by the render program. The taken branch's nodes appear as they are written. |
| `<@switch>` | No | Handled by the render program (and `<template data-ax-switch>` on the string path), which adds no layout box. |
| `<@for>` | No | A `<template data-ax-for>` (and an optional `<template data-ax-empty>`), which generate no box. |
| `<@portal>` | No | Renders its children into the target container without adding a wrapper box in the layout. |
| `<transition>` | No | Does not render an element itself. It puts `data-ax-transition` on its child. See [Transition Animations](./transitions.md). |
| `<@static>` | Yes | `<div data-ax-static="true">`. The attribute form (`<header static>`) marks the existing element instead. See [`<@static>`](#static) and [Compiler Contracts](./compiler-contracts.md). |
| `<@isolated>` | Yes | `<div data-ax-isolated="true">`. The attribute form (`<div isolated>`) does not add a wrapper. See [`<@isolated>`](#isolated-and-data-ax-deadlock-isolated). |
| `<@pure>` | Yes | `<div data-ax-pure="true">`. The attribute form does not add a wrapper. See [`<@pure>`](#pure). |
| `<@deterministic>` | Yes | `<div data-ax-deterministic="true">`. The attribute form does not add a wrapper. See [`<@deterministic>`](#deterministic). |
| `<@defer>` | Yes | `<div data-ax-defer="true">`, with deferred content in a `<template data-ax-defer-content>`. See [Deferred Loading](./defer.md). |
| `<@suspense>` | Yes | `<div data-ax-suspense="true">`. See [Resources](./resources.md). |
| `<@errorBoundary>` | Yes | `<div data-ax-error-boundary="true">`. The fallback is also wrapped in `<div class="ax-error-boundary">`. See [Resources](./resources.md). |
| `<@deadlock>` | Yes | `<div data-ax-deadlock="true">`. See [`<@deadlock>` Reactive Boundary](./deadlock.md). |

## 16. Portals (`<@portal>`)

A `<@portal>` renders its markup into another location in the document (such as `body` or a dedicated `#overlays` root) while keeping it owned by the component that wrote it:

```html
<state showDialog="false" title="Edit Profile" />
<action name="open"> showDialog = true; </action>
<action name="close"> showDialog = false; </action>

<div class="card">
  <button @click="open()">Edit</button>

  <@portal to="body">
    <@if showDialog>
      <div class="dialog" role="dialog" aria-modal="true">
        <h2>{{ title }}</h2>
        <button @click="close()">Close</button>
      </div>
    </@if>
  </@portal>
</div>
```

### Target Selection

- **`to="body"`** — renders directly into `document.body` (the default when `to` is omitted).
- **`to="#overlays"`** — resolves a CSS selector against `document` so the application can centralise overlay containers and `z-index` layers in `index.html`.
- **`:to="targetExpr"` / `to="modal-{{ id }}"`** — re-evaluates reactively when the expression changes and moves the portal content if it resolves to a different element.

### Ownership, Scoped Styles & Teardown

Content inside `<@portal>` remains part of its declaring component:

- Reactive bindings (`{{ title }}`) update when component state changes, and event handlers (`@click="close()"`) invoke the declaring component's actions.
- Component-scoped CSS classes are stamped onto the portalled elements during compilation, so scoped component rules apply outside the component's DOM subtree.
- Child components mounted inside a `<@portal>` receive reactive props and are torn down automatically.
- Portalled DOM nodes and their reactive bindings are removed when the owning component unmounts, when an enclosing `<@if>` becomes falsy, or when navigation changes the active page.
- Works identically on both the compiled render-program path and the string-renderer fallback path.

### Ordering Across Multiple Portals

When several `<@portal>` blocks target the same container (for example `#overlays`), each active portal appends its own anchor on mount in **FIFO mount order**. Re-renders inside an earlier portal update in place before later portals rather than jumping to the end of the container.

### Missing Targets & Accessibility Boundary

- If a static `to="..."` selector matches no element in `index.html` or any compiled template, the compiler emits `AVX_W81`. If a target cannot be found at runtime, the framework reports `AVX_R40`.
- **Opt-in focus trapping (`trap-focus`):** Add `trap-focus` to a `<@portal>` (for example `<@portal to="body" trap-focus>`) to manage dialog focus automatically while the portal has element content:
  - Moves focus into the portalled content when it appears: the first eligible `[autofocus]` element wins, then the first tabbable element, otherwise the first portal root element (with a temporary `tabindex="-1"` removed on close).
  - Traps `Tab` and `Shift+Tab` inside the portal subtree. The focusable set is computed at the moment of each key press, covering controls added, removed, disabled, hidden (`hidden`, `inert`, `display: none`, `visibility: hidden`, or disabled `<fieldset>`), `contenteditable`, and `iframe` elements.
  - Maintains a trap stack so a nested `<@portal trap-focus>` takes over while open and hands focus and trapping back to the enclosing portal when closed.
  - Restores focus to the previously focused element when the content is removed or the portal unmounts. If that element is gone, disabled, or hidden, focus falls back to: (1) the next active enclosing trap on the stack, (2) the first focusable element inside the nearest connected non-`body` ancestor of the portal's local anchor, or (3) `<main>` / `[role="main"]` (its first focusable descendant, or itself with `tabindex="-1"`).
  - **`autofocus` and `AVX_W84`:** `autofocus` inside `<@portal trap-focus>` is honoured for initial modal focus and is exempt from `AVX_W84`. Outside `trap-focus` portals (including plain `<@portal>` blocks), `autofocus` still emits `AVX_W84`.
  - **What remains with the application:** Portals without `trap-focus` do not touch focus. `trap-focus` deliberately does **not** handle `Escape` (because dismissal policy belongs to the dialog — use `@keydown.document.escape="close()"` declaratively instead) and does not add `role="dialog"` / `aria-modal="true"` / `aria-labelledby` semantics.

## 17. Property Bindings & Custom Elements (`.prop`)

`.name="expression"` assigns a **DOM property**. `:name="expression"` sets an
**attribute**, and an attribute is text: an array bound with `:rows` reaches a custom
element as `"[object Object]"`. Use `.` to give an element an object, an array, a function
or a `Date`.

```html avenx-build kind=page name=property-bindings
<state rows="[{ id: 1, name: 'Ada' }]" dense="true" />

<main>
  <h1>People</h1>
  <data-grid .rows="state.rows" .dense="state.dense" aria-label="People"></data-grid>
</main>
```

The value is an expression, as in `data-ax-show`; no braces are needed. It is assigned when
the element is rendered and again when the value changes.

### A complete example

The element is ordinary browser code. It takes `rows` through a setter and reports a choice
with a `CustomEvent`:

```js
// src/elements/data-grid.js
class DataGrid extends HTMLElement {
  #rows = [];

  set rows(rows) {
    this.#rows = rows ?? [];
    this.#render();
  }

  get rows() {
    return this.#rows;
  }

  #render() {
    this.replaceChildren(
      ...this.#rows.map((row) => {
        const button = document.createElement('button');
        button.textContent = row.name;
        button.addEventListener('click', () => {
          this.dispatchEvent(new CustomEvent('row-select', { detail: row, bubbles: true }));
        });
        return button;
      }),
    );
  }
}

customElements.define('data-grid', DataGrid);
```

Import it from `src/main.app.js` with `import './elements/data-grid.js';`. The page binds the
data and listens to the event:

```html avenx-build kind=page name=people-grid
<state rows="[{ id: 1, name: 'Ada' }, { id: 2, name: 'Grace' }]" selected="null" />

<action name="choose">selected = args[0];</action>
<action name="add">rows.push({ id: rows.length + 1, name: 'Person ' + (rows.length + 1) });</action>

<main>
  <h1>People</h1>
  <button @click="add()">Add</button>
  <data-grid .rows="state.rows" @row-select="choose(event.detail)"></data-grid>
  <p>{{ selected ? selected.name : 'Nobody selected' }}</p>
</main>
```

### Listening to a `CustomEvent`

`@row-select` listens to the event of that name. The variable is `event` (there is no
`$event`), and what the element sent is in `event.detail`. An object that came from a
property binding comes back as the same object, so `event.detail === state.rows[0]` holds.

Dispatch the event with `bubbles: true`. A template that uses the string renderer listens on
the root of the component, and an event that does not bubble never gets there.

### Which value the element receives

The element receives the value itself, never a copy or a string. State arrives as the
reactive object that an action or a child component sees, so a change the element makes to it
is a change to the state. Three things follow:

- An element must not change the value inside its setter. That is a write to state during a
  render and is refused with `AVX_R11`. If it sorts its input, pass a copy:
  `.rows="[...state.rows]"`.
- `structuredClone()` and `postMessage()` refuse reactive objects. Convert the value first,
  for example with `JSON.parse(JSON.stringify(rows))`.
- `undefined` is not assigned until the binding has had another value, so the element keeps
  its default. After that, `undefined` is assigned like any other value. `null` is always
  assigned.

### When the property is assigned again

An unchanged value is not assigned again, however often the component renders.

- State that is changed in place counts as changed, at any depth: after
  `state.rows.push(row)` or `state.rows[0].name = 'Eve'` the same array is assigned again and
  the setter runs. An element that ignores a value with the same reference, as Lit's default
  `hasChanged` does, needs a new array: `state.rows = [...state.rows, row]`.
- A literal such as `.options="{ dense: true }"` or a filtered array counts as unchanged
  while its contents are the same, up to three levels deep.
- An object that is not state, such as a class instance, only counts as changed when it is
  replaced.
- A function written in the template may be assigned again on any render. Use an action,
  `.format="formatRow"`, if that matters to the element.

### Elements that are defined later

The definition of an element may load after the page has rendered. The binding then assigns
the latest value through the class's setter as soon as the element is defined. An element that
has been unmounted by then is left alone.

### Property names

The name keeps its case, so `.rowData` assigns `rowData`. `.row-data` assigns `rowData` as
well.

### On other elements

- **Native elements:** any property works, for example `.indeterminate="state.partial"` or
  `.currentTime="0"`. For a property that holds text, `null` and `undefined` become an empty
  string. `.value` and `.checked` only write to the control; use
  [`data-ax-bind`](#3-two-way-bindings-data-ax-bind) to read it as well. Having both on one
  element fails the build with `AVX_C26`.
- **Components and `<slot>`:** `.user="..."` is the same as `:user="..."`, since a prop takes
  any value.

### Refused properties

A property binding is not a way around the framework's protection:

- Handler properties such as `.onclick` fail the build with `AVX_C26`. Use `@click`.
- So do `.innerHTML`, `.outerHTML`, `.innerText`, `.outerText`, `.textContent` and `.srcdoc`,
  also on a custom element. Use `data-ax-html`, `{{ }}` or `srcdoc="{{ }}"`.
- `.href`, `.src` and the other URL properties refuse `javascript:` URLs like the attributes
  do. On a custom element, a value for them that is not a string or a `URL` passes unchanged.

### A warning for attributes

`:rows="state.rows"` on an element with a hyphen in its name is reported as
[`AVX_W109`](/troubleshooting/errors/#avx_w109--compiler_object_attribute) when the compiler can tell that the value is an
object, an array or a function. The attribute is still set as before. If the element does read
JSON from the attribute, write `:rows="JSON.stringify(state.rows)"`.
## 17. Optimization and Purity Directives

`<@static>`, `<@pure>`, `<@deterministic>`, and `<@isolated>` declare [compiler contracts](./compiler-contracts.md) on a template subtree. Each has an attribute form (`<header static>`, `<div pure deterministic>`, `<section isolated>`) that marks the element in place without adding a wrapper `<div>`, and a component-level form (`<contract static />`).

### `<@static>`

- **Asserts:** The subtree never changes after the first render — no `{{ }}`/`{% %}` expressions, `@event` listeners, `data-ax-bind`, dynamic `:[attr]` names, or `<slot>`.
- **What the compiler does:** Emits `<div data-ax-static="true">` (or marks the element with `static`). The render compiler emits a verbatim static skeleton with no patch ops; on the string-renderer path, `DomPatcher` skips attribute and child diffing for the subtree.
- **If false / checked:** Checked at build time as error **[`AVX_C04`](/troubleshooting/errors#avx_c04--compiler_contract_static_violation)**, which fails the build. Nesting another contract inside a `static` ancestor warns with **[`AVX_W34`](/troubleshooting/errors#avx_w34--compiler_contract_redundant)**. Imperative DOM changes made outside Avenx inside a static subtree are never reconciled.

```html avenx-build name=contract-static-ok
<@static><footer><p>Copyright Example Corp.</p></footer></@static>
```

```html avenx-build name=contract-static-wrong expect=AVX_C04
<state year="2026" />
<@static><footer><p>Copyright {{ year }}</p></footer></@static>
```

### `<@pure>`

- **Asserts:** Evaluating expressions in the subtree performs no side effects — no assignments (`=`, `++`, `--`, `+=`, `-=`) and no `window.*`, `document.*`, `localStorage.*`, `sessionStorage.*`, `fetch()`, `XMLHttpRequest`, or `navigator.sendBeacon()`. Event handlers (`@click`, etc.) are excluded from this check.
- **What the compiler does:** Emits `<div data-ax-pure="true">` (or removes the raw `pure` attribute). On its own, `<@pure>` performs no DOM skipping; paired with `deterministic` on the same element (`<div pure deterministic>`), the compiler emits `data-ax-memo="true"` so `DomPatcher` skips child diffing when `oldNode.isEqualNode(newNode)` is true. Recorded traces (`avenx trace`) also check `pure` units for reactive state writes.
- **If false / checked:** Checked by a build-time pattern scan as warning **[`AVX_W32`](/troubleshooting/errors#avx_w32--compiler_contract_pure_violation)** (and in trace recordings). The build still succeeds, and side effects hidden inside called helper functions are not caught statically — if paired with `deterministic`, a hidden side effect can run inconsistently or leave memoized output stale.

```html avenx-build name=contract-pure-ok
<state price="12" qty="3" />
<@pure><p>Total: {{ price * qty }}</p></@pure>
```

```html avenx-build name=contract-pure-wrong expect=AVX_W32
<state count="0" />
<@pure><p>Render #{{ count++ }}</p></@pure>
```

### `<@deterministic>`

- **Asserts:** Rendering the subtree always produces the same output for the same inputs — no `Math.random()`, `Date.now()`, `new Date()`, `Date()`, `performance.now()`, `crypto.getRandomValues()`, or `crypto.randomUUID()`.
- **What the compiler does:** Emits `<div data-ax-deterministic="true">`. Alone, it validates the subtree and marks it for trace verification; paired with `pure` (`<div pure deterministic>`), it enables `data-ax-memo="true"` child-diff skipping in `DomPatcher`.
- **If false / checked:** Checked by a build-time pattern scan as warning **[`AVX_W33`](/troubleshooting/errors#avx_w33--compiler_contract_deterministic_violation)** (and in trace recordings for `Date.now()`, `new Date()`, and `Math.random()`). The build still succeeds, and indirect calls inside helper functions are not caught statically — non-deterministic values break trace replay and can produce unexpected output when combined with `pure` memoization.

```html avenx-build name=contract-deterministic-ok
<state total="19.5" />
<@deterministic><p>${{ total.toFixed(2) }}</p></@deterministic>
```

```html avenx-build name=contract-deterministic-wrong expect=AVX_W33
<@deterministic><p>Token: {{ Math.random() }}</p></@deterministic>
```

### `<@isolated>` and `data-ax-deadlock-isolated`

- **Asserts:** The subtree depends only on local state and explicit props, never on ambient `$bridges`, `this.$bridges`, `$parent`, or `this.$parent`.
- **What the compiler does:** Emits `<div data-ax-isolated="true">` and rejects `$bridges`/`$parent` references in the subtree. Disconnecting global bridge subscriptions from runtime scope and forbidding `.bridge.js` imports (`AVX_C10`) applies at component level via `<contract isolated />`.
- **If false / checked:** Checked at build time as error **[`AVX_C05`](/troubleshooting/errors#avx_c05--compiler_contract_isolated_violation)** for `$bridges`/`$parent` references in template text or attributes (and `AVX_C10` for bridge imports on an `isolated` component). Values passed indirectly through props or external modules are not flagged.
- **Not the same as `data-ax-deadlock-isolated`:** Despite the shared word, `<@isolated>` and `data-ax-deadlock-isolated` are unrelated features. `<@isolated>` is a compiler contract restricting ambient bridge/`$parent` reads. `data-ax-deadlock-isolated` is emitted by `<@deadlock isolated="true">` and controls runtime scheduler fault containment so a tripped reactive cycle does not abort updates outside that boundary (see [`<@deadlock>` Reactive Boundary](./deadlock.md)).

```html avenx-build name=contract-isolated-ok
<state badge="Pro" />
<@isolated><span>{{ badge }}</span></@isolated>
```

```html avenx-build name=contract-isolated-wrong expect=AVX_C05
<@isolated><span>{{ this.$bridges.auth.name }}</span></@isolated>
```

### Comparison with Reconciliation Markers

| Marker / Directive | Authored by | Asserts / Purpose | Runtime Effect | Build / Trace Check |
| :--- | :--- | :--- | :--- | :--- |
| `<@static>` / `static` | Author | Subtree never changes after mount | Verbatim static skeleton; `DomPatcher` skips diffing | Error `AVX_C04` (nested contract warns `AVX_W34`) |
| `<@pure>` / `pure` | Author | Expressions have no side effects | None alone; with `deterministic`, emits `data-ax-memo="true"` | Warning `AVX_W32` (static scan + trace) |
| `<@deterministic>` / `deterministic` | Author | Same inputs always yield same output | None alone; with `pure`, emits `data-ax-memo="true"` | Warning `AVX_W33` (static scan + trace) |
| `<@isolated>` / `isolated` | Author | No `$bridges` or `$parent` access | Block checks references; `<contract isolated />` omits bridge scope | Error `AVX_C05` (component bridge import: `AVX_C10`) |
| `data-ax-static` | Compiler | Internal static-subtree marker | `DomPatcher` skips attribute and child diffing | Warning [`AVX_W77`](/troubleshooting/errors#avx_w77--compiler_reconciliation_marker) if written by hand |
| `data-ax-skip` | Renderer / Directives | Internal child-diff bypass for imperative DOM | `DomPatcher` skips recursive child diffing | Warning [`AVX_W77`](/troubleshooting/errors#avx_w77--compiler_reconciliation_marker) if written by hand |
