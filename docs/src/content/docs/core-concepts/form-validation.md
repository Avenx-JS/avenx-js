---
title: 'Form Validation & $validation'
description: 'Learn how to use Avenx-JS declarative form validation with data-ax-validate, built-in and custom validation rules, asynchronous checks, and the reactive this.state.$validation schema.'
---

Avenx-JS includes a built-in declarative form validation engine (`lib/core/validation/validator.js`) integrated directly into `AvenxComponent`. Form input elements specify validation constraints using the `data-ax-validate` attribute. On user interaction (`input`/`change`/`blur` events) and component updates, Avenx-JS automatically evaluates rules and populates the reactive `this.state.$validation` state object, including interaction flags (`touched`, `dirty`, and `submitted`) so errors wait until the user has had a chance to fill in each field.

---

A static `data-ax-validate` value with an unknown rule name (for example,
`requird`) produces compiler warning `AVX_W90`. The warning suggests a known
rule when possible. Interpolated values are not checked by this warning. Rules
your application registers are known too, see
[Where the compiler looks for rules](#where-the-compiler-looks-for-rules).

## `data-ax-validate` Directive Syntax

The `data-ax-validate` directive is applied directly to `<input>`, `<textarea>`, and `<select>` elements.

Control values passed into validation rules depend on the control type:

- **Radio groups (`<input type="radio">`)**: validates the value of the checked radio button sharing the same `name` in the same `<form>` (or within the component host when outside a `<form>`), or `''` if none is checked.
- **Multiple selects (`<select multiple>`)**: validates an `Array` of selected option values, so `required`, `min`, and `max` check the number of selected options rather than character length.
- **File inputs (`<input type="file">`)**: validates an `Array` of the selected `File` objects, so `required` needs at least one file, and `min` and `max` check the number of files. The `accept` attribute only filters the file picker; no rule checks a file's size or type yet.
- **Checkboxes (`<input type="checkbox">`)**: validates the boolean `checked` state.
- **Numeric inputs (`type="number"` / `type="range"`)**: validates `valueAsNumber` when non-empty and numeric.
- **Text inputs, `<textarea>`, and single `<select>`**: validates `el.value`, a string. `min` and `max` count its characters, or compare it as a number when the field also has the `number` or `numeric` rule.

### 1. Pipe-Delimited Rule Definitions

Combine multiple validation rules using the pipe (`|`) delimiter:

```html
<input
  name="email"
  data-ax-bind="email"
  data-ax-validate="required|email"
/>
```

### 2. Rule Arguments

Pass arguments to rules using a colon (`:`):

```html
<input
  type="password"
  name="password"
  data-ax-bind="password"
  data-ax-validate="required|min:8"
/>

<input
  type="password"
  name="confirmPassword"
  data-ax-bind="confirmPassword"
  data-ax-validate="required|same:password"
/>
```

### 3. Custom Validation Messages

Custom error messages can be defined inline or via JSON maps:

#### Inline Custom Messages

Append a custom error message after a colon (`:`). Rules that take an argument (`min`, `max`, `same`) need it after a second colon, after the argument:

```html
<input
  name="password"
  data-ax-bind="password"
  data-ax-validate="required:Password is mandatory|min:8:Must be at least 8 characters"
/>
```

`pattern` and `regex` cannot take an inline message, because everything after the first colon is the regular expression. Use `data-ax-validate-messages` for them.

**Important: Escaped pipe (`\|`) in inline messages**  
When a custom message contains `\|`, the backslash is stripped and a literal `|` appears in the displayed error message. For example:

- `required:Choose A\|B` produces the error message `Choose A|B`

#### Pipe inside `pattern` / `regex` grouping or character classes

The pipe character (`|`) inside a `pattern` or `regex` regular expression is treated as a literal part of the pattern when it appears:
- Inside grouping parentheses: `pattern:^(cat|dog)$` — the `|` is part of the alternation regex, not a rule delimiter
- Inside character classes: `[|,;]` — the `|` is a literal character inside the character class
- At the top level with grouping: `^(?:\d{4}|\d{5})$` — the `|` inside `(...)` is not a rule delimiter

In these cases, the pipe does **not** split rules, and `\|` writes a literal `|` inside inline error messages (while `\|` in the regex pattern itself passes through as a literal pipe match).

#### JSON Message Map (`data-ax-validate-messages`)

Provide custom messages per rule using a JSON string in `data-ax-validate-messages`:

```html
<input
  name="username"
  data-ax-bind="username"
  data-ax-validate="required|min:4|alphanumeric"
  data-ax-validate-messages='{
    "required": "Username cannot be empty",
    "min": "Username must be at least 4 characters",
    "alphanumeric": "Only letters and numbers are allowed"
  }'
/>
```

---

## Built-in Validation Rules Reference

Avenx-JS includes these built-in validation rules:

| Rule Name | Argument | Supported Types | Evaluation & Behavior | Default Error Message |
| :--- | :--- | :--- | :--- | :--- |
| `required` | None | `boolean`, `Array`, `string` | Fails if boolean is `false`, array length is `0`, or trimmed string is empty. | `Field is required` |
| `email` | None | `string` | Validates against regular expression `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`. Empty strings pass unless `required` is present. | `Invalid email address` |
| `min` | `number` | `number`, `Array`, `string` | Fails if numeric value, array length, or string character count is less than `arg`. With `number` or `numeric` in the same list, a string is compared as the number it holds, not by its length. | `Minimum length/value is <arg>` |
| `max` | `number` | `number`, `Array`, `string` | Fails if numeric value, array length, or string character count exceeds `arg`. With `number` or `numeric` in the same list, a string is compared as the number it holds, not by its length. | `Maximum length/value is <arg>` |
| `pattern` / `regex` | `string` | `string` | Evaluates string value against regular expression `new RegExp(arg)`. | `Field format is invalid` |
| `numeric` / `number` | None | `string` | Fails if non-empty string does not match numeric format `/^-?\d+(\.\d+)?$/`. `min` and `max` in the same list skip such a string, so it is not reported twice. | `Must be a number` |
| `alpha` | None | `string` | Fails if non-empty string contains characters outside `/^[a-zA-Z]+$/`. | `Must contain only letters` |
| `alphanumeric` | None | `string` | Fails if non-empty string contains characters outside `/^[a-zA-Z0-9]+$/`. | `Must contain only letters and numbers` |
| `url` | None | `string` | Passes an `http:` or `https:` address with a host, such as `https://example.com`, and a bare host such as `www.example.com` (a domain with a dot, no user name, no port; the value is not rewritten). Fails for other schemes (`javascript:`, `mailto:`, `ftp:`), for `localhost:3000`, for a bare number or IP address (`42`, `192.168.0.1`) and for text such as `hello:world`. Empty strings pass unless `required` is present. | `Invalid URL format` |
| `same` | `stateProp` | `any` | Checks strict equality (`===`) against `this.state[stateProp]`. | `Must match <stateProp>` |
| `minLength` | Non-negative integer | `string` | Fails if a non-blank string is shorter than the limit. | `Must be at least <arg> characters long` |
| `maxLength` | Non-negative integer | `string` | Fails if a non-blank string is longer than the limit. | `Must be at most <arg> characters long` |
| `integer` | None | `number`, `string` | Requires a whole number, such as `-3`, rather than a fraction such as `3.5`. | `Must be a whole number` |
| `between` | `min,max` | `number`, `string` | Compares the number with the inclusive range. For example, `between:1, 10` includes 1 and 10. | `Must be between <min> and <max>` |
| `in` | Comma-separated choices | `string` | Requires an exact match. Spaces around a comma are ignored; spaces inside an entry such as `extra large` are retained. | `Must be one of: <choices>` |
| `different` | `stateProp` | `any` | Checks strict inequality (`!==`) against `this.state[stateProp]`, the same way `same` finds its target. | `Must differ from <stateProp>` |
| `accepted` | None | Checkbox `boolean` | Only a checked checkbox passes. Other values such as the text string `"true"` do not pass. | `Must be accepted` |
| `date` | None | `string` | Requires a strict `YYYY-MM-DD` Gregorian calendar date (rejecting impossible dates such as `2026-02-31` and datetime strings). Empty strings pass unless `required` is present. | `Must be a valid date` |
| `before` | `YYYY-MM-DD`, `today`, or `stateProp` | `string` | Requires a strict `YYYY-MM-DD` date strictly earlier (`<`) than the literal date, local calendar `today`, or `this.state[stateProp]`. | `Must be before <arg>` |
| `after` | `YYYY-MM-DD`, `today`, or `stateProp` | `string` | Requires a strict `YYYY-MM-DD` date strictly later (`>`) than the literal date, local calendar `today`, or `this.state[stateProp]`. | `Must be after <arg>` |
| `beforeOrEqual` | `YYYY-MM-DD`, `today`, or `stateProp` | `string` | Requires a strict `YYYY-MM-DD` date earlier than or equal (`<=`) to the literal date, local calendar `today`, or `this.state[stateProp]`. | `Must be on or before <arg>` |
| `afterOrEqual` | `YYYY-MM-DD`, `today`, or `stateProp` | `string` | Requires a strict `YYYY-MM-DD` date later than or equal (`>=`) to the literal date, local calendar `today`, or `this.state[stateProp]`. | `Must be on or after <arg>` |

The explicit length rules, `integer`, `between`, `in`, and the date rules allow a blank text field;
add `required` to make it mandatory. For the date comparison rules, a valid rule skips blank input
unless `required` is present, whereas a missing/empty argument or an invalid digit-led literal
argument (such as `before:` or `before:2026-02-31`) still errors even when the input is blank.
Literal comparison arguments must be date-only (`YYYY-MM-DD`): because `:` separates the argument
from an inline custom error message, a datetime literal such as `before:2026-05-10T00:00:00Z` splits
at the second colon into an invalid date argument (`2026-05-10T00`) and treats the suffix (`00:00Z`)
as the custom error message. Date comparisons compare calendar dates without `Date(string)` parsing
or UTC shifts, evaluate `today` (case-insensitive) in the local calendar ahead of any state property
named `today`, look up field-name references as own properties of `this.state` (ignoring inherited
prototype properties such as `toString`), fail when a referenced field is missing, blank, or invalid
while the validated field is non-blank, and skip reporting a non-date input twice when `date` is also
in the list.
`accepted` specifically requires a true
checkbox value: in contrast, `required` also works on other controls and checks
presence (including rejecting unchecked checkboxes). `min` and `max` still support
numeric bounds, array length and text length as described above.

**Migration from custom date rules:** applications that registered a custom rule named `date`,
`before`, `after`, `beforeOrEqual`, or `afterOrEqual` (case-insensitive) with `app.validationRule()`
now throw `AVX_R44`; rename the custom rule (or remove it to use the built-in rule). Because `date`
is now a built-in no-argument rule, `date:x` treats `x` as an inline custom error message rather
than a rule argument.

---

## Custom Validation Rules

`app.validationRule(name, rule)` registers a rule of your own. Register rules in
the application entry (or in a plugin), before mounting:

```javascript avenx-build
import { AvenxApp } from 'avenx-core/runtime';

const app = new AvenxApp({ target: '#app' });

app.validationRule('startsWith', (value, arg) => value.startsWith(arg) || `Must start with ${arg}`);

app.mountPage('Home');
```

Use it like a built-in rule. The text up to the next colon is the argument, and
an inline message or `data-ax-validate-messages` replaces the message the rule
returned:

```html
<input name="sku" data-ax-bind="sku" data-ax-validate="required|startsWith:SKU-" />
<input name="ref" data-ax-bind="ref" data-ax-validate="startsWith:R-:Use the R- number" />
```

The rule receives the field's value, the argument (a string, or `null`) and
`{ field, signal }`. What it returns means:

| Result | Meaning |
| :--- | :--- |
| `true` | The value is valid. |
| A string | The value is invalid, and the string is the message. |
| `false` | The value is invalid, with the inline message or `Invalid value`. |
| A promise | An [asynchronous rule](#asynchronous-rules). It resolves to one of the above. |
| Anything else, or an exception | The rule is broken. The field is not valid, its [`error`](#when-a-request-fails) is set, and `AVX_R45` is logged. A forgotten `return` ends up here rather than passing. |

A custom rule runs only when every rule before it passes. A synchronous one runs
on every validation pass, like the built-in rules, so keep it cheap.

A name may not contain spaces, `|`, `:` or braces, and its case is ignored. An
invalid name, the name of a built-in rule, or a second function under a name
already taken throws `AVX_R44`. Registering the same function again does nothing.

### Where the compiler looks for rules

So that `AVX_W90` still catches a typo, the compiler reads the names from
`validationRule('name', …)` calls in the `.js` files of your source directory
(components, pages and tests excepted). It cannot see a name held in a variable
or a rule registered by an installed package. List those in `avenx.config.json`:

```json avenx-build
{
  "validationRules": ["iban", "vatNumber"]
}
```

---

## Asynchronous Rules

A rule may return a promise, so a check that needs a server can live in
`data-ax-validate` as well:

```javascript avenx-build
import { AvenxApp } from 'avenx-core/runtime';

const app = new AvenxApp({ target: '#app' });

app.validationRule('unique', async (value, arg, { signal }) => {
  const response = await fetch(`/api/${arg}/exists?v=${encodeURIComponent(value)}`, { signal });
  if (!response.ok) throw new Error(`The server answered ${response.status}`);
  return (await response.json()).exists ? 'That name is taken.' : true;
});

app.mountPage('Home');
```

```html avenx-build=validation name=sign-up
<state username="" saving="false" done="false" />

<action name="register">
  if (saving) return;
  saving = true;
  if (await this.$validate()) {
    await fetch('/api/users', { method: 'POST', body: JSON.stringify({ username }) });
    done = true;
  }
  saving = false;
</action>

<action name="retry"> this.$validate(); </action>

<form @submit.prevent="register()">
  <label for="username">Username</label>
  <input
    id="username"
    name="username"
    data-ax-bind="username"
    data-ax-validate="required|minLength:3|unique:users"
  />

  <p role="status">{{ state.$validation?.fields?.username?.pending ? 'Checking…' : '' }}</p>
  <p role="alert">{{ (state.$validation?.fields?.username?.touched || state.$validation?.submitted) ? (state.$validation?.errors?.username?.[0] || '') : '' }}</p>

  <p data-ax-show="state.$validation?.fields?.username?.error">
    We could not check that name.
    <button type="button" @click="retry()">Try again</button>
  </p>

  <button type="submit" disabled="{{ saving }}">Sign up</button>
  <p data-ax-show="done">Welcome!</p>
</form>
```

### When they run

Built-in rules run on every keystroke because they cost nothing. An asynchronous
rule costs a request, so by default it runs only once the value is committed:

- when the field loses focus, or on `change` (which includes pressing Enter);
- when its form is submitted;
- when you call `this.$validate()`.

It never runs while mounting, and never while a synchronous rule of the same
field fails. In `required|minLength:3|unique:users` no request is sent for `ab`.
Several asynchronous rules run one after the other in pipe order and stop at the
first that fails.

A blank value (one `required` would reject) passes without a request. Add
`required` to make the field mandatory.

An `async` function is recognised when it is registered. A plain function that
returns a promise is recognised from its first result, which is then discarded;
pass `{ async: true }` as the third argument to avoid that extra call.

### What `$validation` says meanwhile

A field with an asynchronous rule has two more properties, `pending` and `error`:

| The current value | `isValid` | `errors` | `pending` | `error` |
| :--- | :--- | :--- | :--- | :--- |
| fails a synchronous rule | `false` | the messages | `false` | `null` |
| has not been checked yet | `false` | `[]` | `false` | `null` |
| is being checked | `false` | `[]` | `true` | `null` |
| passed | `true` | `[]` | `false` | `null` |
| was rejected by the rule | `false` | the message | `false` | `null` |
| could not be checked | `false` | `[]` | `false` | the reason |

`$validation.isValid` is `true` only when every field's current value has passed,
so a form with a pending or unchecked field is **not submittable**. To mark a
field as wrong, look at `errors.length` rather than at `isValid === false`, and
gate error display on `touched || submitted`.

`pending` uses the same gate: a field with an in-flight asynchronous rule does
not surface `pending: true` while `touched` is `false` and the form has not been
submitted, so a spinner does not appear before the user leaves the field or
attempts to submit.

An edit takes effect at once. The old verdict no longer applies, a running check
is abandoned, and its answer is ignored however late it arrives. The same happens
when the form is reset, when code changes the state, when the field is removed or
disabled, when the page is put away by `keepAlive`, and when the component
unmounts. `signal` is aborted at that point, so passing it to `fetch` cancels
the request.

A verdict is remembered for as long as the component lives: going back to a value
that was already checked needs no new request. The answer must therefore depend
only on the value and the argument. Pass anything else through the argument, as in
`data-ax-validate="unique:{{ teamId }}"`. The server still has to check again when
it saves.

### Submitting

A submit starts the outstanding checks, so a `@submit` handler sees `pending: true`
and `isValid: false`. To wait for the answers, use `await this.$validate()`. It
validates every field, starts only the checks that have no answer yet, and
resolves to whether the form is valid. It resolves to `false` when the user edits
a field during the wait or the component unmounts.

Call `event.preventDefault()` (or use `@submit.prevent`) before the first `await`.

Do not disable the submit button with `!isValid` in such a form: a prefilled value
that has not been checked yet would leave the button disabled. Either let submit
start the check, as above, or call `this.$validate()` in `onMount`. Do not disable
the *input* while it is pending either. Disabled controls are not validated, so
that abandons the check; use `readonly`.

### When a request fails

A rejected promise says nothing about the value, so it does not become a
validation message. `errors` stays empty and `error` holds the reason as text,
which lets the form say "we could not check that" and offer a retry. The request
is sent again when the field next loses focus, on the next submit, or on
`this.$validate()`.

`fetch` does not reject for a status such as 500. Throw in that case, as the
example does, or the rule would read an error page as an answer.

### Limits

- Each component checks its own fields. The `$validation` of a parent does not
  include the asynchronous state of a nested component's fields.
- Give every field its own name. Two controls that share a name share one entry,
  as they do for synchronous rules.

---

## Field Name Resolution

The validator determines the key name for each field in `this.state.$validation` by checking attributes on the element in order of priority:

1. `name` attribute (e.g. `name="user_email"`)
2. `data-ax-bind` property (e.g. `data-ax-bind="email"`)
3. `id` attribute (e.g. `id="email-input"`)
4. Fallback default string: `'field'`

---

## Reactive `this.state.$validation` Schema

When you remove a field, for example by deleting a row from an `<@for>` list, the
next validation pass removes its entries from `fields` and `errors`. Disabled
controls, including controls disabled by a `<fieldset>`, are also excluded.
If the remaining fields are valid, `isValid` becomes `true`. Adding the row back
or enabling the control validates its current value again.

Avoid disabling a validated control or its fieldset based on the whole form's
`isValid`. Clearing the field's error can enable it again, bringing back the
same error. If this repeats during one update, Avenx keeps the error so the
form stays invalid and the rest of the component can still render. Depend on
the prerequisite field instead, for example
`disabled="{{ !state.$validation?.fields?.name?.isValid }}"`.

The automatic pass only removes fields it previously validated. An external
field registered separately with `$validateElement` keeps its entry.

When a component contains elements with `data-ax-validate`, Avenx-JS initializes and updates `this.state.$validation` with the following structure:

```typescript
interface ValidationState {
  /**
   * True if all validated form fields in the component are valid; false otherwise.
   */
  isValid: boolean;

  /**
   * True if any validated field in the component has been touched.
   */
  touched: boolean;

  /**
   * True if any validated field differs from its initial baseline value.
   */
  dirty: boolean;

  /**
   * True after a submit attempt (`$validate()` or a native form `submit`).
   */
  submitted: boolean;

  /**
   * Maps field names to arrays of active validation error strings.
   */
  errors: Record<string, string[]>;

  /**
   * Detailed per-field validity and interaction information.
   */
  fields: Record<
    string,
    {
      isValid: boolean;
      errors: string[];
      touched: boolean;
      dirty: boolean;

      /** An asynchronous rule is running (gated by `touched || submitted`). Only on fields with custom rules. */
      pending?: boolean;

      /** Why a custom rule gave no verdict. Only on fields with custom rules. */
      error?: string | null;
    }
  >;
}
```

### Example `$validation` Object State

```json
{
  "isValid": false,
  "touched": true,
  "dirty": true,
  "submitted": false,
  "errors": {
    "email": ["Invalid email address"],
    "password": []
  },
  "fields": {
    "email": {
      "isValid": false,
      "errors": ["Invalid email address"],
      "touched": true,
      "dirty": true
    },
    "password": {
      "isValid": true,
      "errors": [],
      "touched": false,
      "dirty": false
    }
  }
}
```

### Interaction State: `touched`, `dirty`, and `submitted`

Each field tracks `touched` and `dirty`, and `$validation` exposes form-level `touched`, `dirty`, and `submitted` rollups (so a navigation guard can inspect `dirty` and a submit button or error banner can inspect `touched` and `submitted`).

#### When `touched` is set per control type

| Control Type | Event that sets `touched` |
| :--- | :--- |
| Text-like inputs (`text`, `email`, `password`, `search`, `tel`, `url`, `number`, `range`, date/time inputs) | `blur` |
| `<textarea>` | `blur` |
| File inputs (`<input type="file">`) | `blur` |
| Checkboxes (`<input type="checkbox">`) | `change` |
| Radio groups (`<input type="radio">`) | `change` (including selecting another radio sharing the same `name`) |
| Single and multiple selects (`<select>`, `<select multiple>`) | `change` |

#### How `dirty` tracks the initial value (and asynchronously populated forms)

Each field captures its initial baseline value the first time it is validated (normally at mount, or when conditionally rendered or enabled). `dirty` is `true` whenever the current control value differs from that baseline, and returns to `false` if the user restores the original value. Arrays (`<select multiple>`, `<input type="file">`) are compared by length and item identity.

If a form is populated asynchronously (for example, after loading a record from a resource or `fetch`), updating state changes the control values from the initial empty baseline and marks those fields `dirty: true`. After writing the loaded values to state, wait one flush so the controls reflect them and call `this.$resetValidation()` to re-baseline:

```javascript
const profile = await fetch('/api/profile').then((res) => res.json());
this.state.email = profile.email;
await this.$nextTick();
this.$resetValidation(); // Re-baselines `dirty` to the loaded values and clears `touched` / `submitted`
```

#### Form-level `submitted`

`submitted` starts as `false` and becomes `true` when you call `this.$validate()` or when the `<form>` fires a `submit` event. While `submitted` is `true`, every field can display its errors (and surface `pending` for active async rules) even if the user never visited that field.

---

## Component Instance Methods

### Programmatic Validation (`this.$validateElement(el)`)

You can trigger validation programmatically on any DOM element by passing it to `this.$validateElement(el)`:

```javascript
// Programmatically validate an input element
const emailInput = this.$element.querySelector('input[name="email"]');
const errors = this.$validateElement(emailInput);

console.log(errors); // ['Invalid email address']
```

Calling `$validateElement` evaluates the element's rules against its current value, updates `this.state.$validation` reactively, and returns an array of active error messages. It does not start asynchronous rules.

### Validating the Whole Form (`this.$validate()`)

`this.$validate()` marks `$validation.submitted` as `true`, validates every field, runs the [asynchronous rules](#submitting) that have no answer for the current value, and returns a promise of `true` when the form is valid and `false` otherwise.

### Resetting Validation State (`this.$resetValidation()`)

`this.$resetValidation()` clears `touched`, `dirty`, and `submitted` across the component and re-baselines every validated field to its current control value. Call it after clearing a submitted form or after populating a form asynchronously (await `this.$nextTick()` first so state writes have reached the DOM controls):

```javascript
// Clear after a successful submit
this.state.email = '';
this.state.password = '';
await this.$nextTick();
this.$resetValidation();
```

A native `<form>.reset()` also clears `touched`, `dirty`, and `submitted` and re-baselines the controls inside that form once the reset completes.

---

## Full Form Submit Example

The recommended pattern gates error messages and error styling on `touched || submitted`, so users do not see errors on fields they have not visited yet, while calling `await this.$validate()` on submit reveals every remaining error:

```javascript
// src/components/login-form.component.js
export default {
  state: {
    email: '',
    password: '',
  },

  methods: {
    async handleSubmit(event) {
      event.preventDefault();

      // Marks `submitted = true`, validates all fields, and awaits async rules
      const isValid = await this.$validate();
      if (!isValid) {
        return;
      }

      // Submit the form, then clear values and reset validation flags
      console.log('Submitting form with data:', {
        email: this.state.email,
        password: this.state.password,
      });

      this.state.email = '';
      this.state.password = '';
      await this.$nextTick();
      this.$resetValidation();
    },
  },

  template: `
    <form @submit="handleSubmit">
      <div class="form-group">
        <label>Email Address</label>
        <input
          type="email"
          name="email"
          data-ax-bind="email"
          data-ax-validate="required|email"
          data-ax-class="{ 'has-error': (state.$validation?.fields?.email?.touched || state.$validation?.submitted) && !state.$validation?.fields?.email?.isValid }"
          placeholder="you@example.com"
        />
        <span
          data-ax-show="(state.$validation?.fields?.email?.touched || state.$validation?.submitted) && !state.$validation?.fields?.email?.isValid"
          class="error-text"
        >
          {{ state.$validation?.fields?.email?.errors?.[0] }}
        </span>
      </div>

      <div class="form-group">
        <label>Password</label>
        <input
          type="password"
          name="password"
          data-ax-bind="password"
          data-ax-validate="required:Password is required|min:8:Minimum 8 characters"
          data-ax-class="{ 'has-error': (state.$validation?.fields?.password?.touched || state.$validation?.submitted) && !state.$validation?.fields?.password?.isValid }"
          placeholder="••••••••"
        />
        <span
          data-ax-show="(state.$validation?.fields?.password?.touched || state.$validation?.submitted) && !state.$validation?.fields?.password?.isValid"
          class="error-text"
        >
          {{ state.$validation?.fields?.password?.errors?.[0] }}
        </span>
      </div>

      <button type="submit">
        Sign In
      </button>
    </form>
  `,
};
```
