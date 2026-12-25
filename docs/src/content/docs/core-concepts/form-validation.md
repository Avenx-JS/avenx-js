---
title: 'Form Validation & $validation'
description: 'Learn how to use Avenx-JS declarative form validation with data-ax-validate, built-in validation rules, and the reactive this.state.$validation schema.'
---

Avenx-JS includes a built-in declarative form validation engine (`lib/core/validation/validator.js`) integrated directly into `AvenxComponent`. Form input elements specify validation constraints using the `data-ax-validate` attribute. On user interaction (`input`/`change` events) and component updates, Avenx-JS automatically evaluates rules and populates the reactive `this.state.$validation` state object.

---

A static `data-ax-validate` value with an unknown rule name (for example,
`requird`) produces compiler warning `AVX_W90`. The warning suggests a known
rule when possible. Interpolated values are not checked by this warning.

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

The explicit length rules, `integer`, `between`, and `in` allow a blank text field;
add `required` to make it mandatory. `accepted` specifically requires a true
checkbox value: in contrast, `required` also works on other controls and checks
presence (including rejecting unchecked checkboxes). `min` and `max` still support
numeric bounds, array length and text length as described above.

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
   * Maps field names to arrays of active validation error strings.
   */
  errors: Record<string, string[]>;

  /**
   * Detailed per-field validity information.
   */
  fields: Record<
    string,
    {
      isValid: boolean;
      errors: string[];
    }
  >;
}
```

### Example `$validation` Object State

```json
{
  "isValid": false,
  "errors": {
    "email": ["Invalid email address"],
    "password": []
  },
  "fields": {
    "email": {
      "isValid": false,
      "errors": ["Invalid email address"]
    },
    "password": {
      "isValid": true,
      "errors": []
    }
  }
}
```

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

Calling `$validateElement` evaluates the element's rules against its current value, updates `this.state.$validation` reactively, and returns an array of active error messages.

---

## Full Form Submit Example

The following Single File Component example demonstrates form validation, error message rendering, dynamic CSS class binding (`data-ax-class`), and submit handling:

```javascript
// src/components/login-form.component.js
export default {
  state: {
    email: '',
    password: '',
    submitted: false,
  },

  methods: {
    handleSubmit(event) {
      event.preventDefault();
      this.state.submitted = true;

      // Check form validity before submission
      if (!this.state.$validation.isValid) {
        console.warn('Form validation failed:', this.state.$validation.errors);
        return;
      }

      console.log('Submitting form with data:', {
        email: this.state.email,
        password: this.state.password,
      });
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
          data-ax-class="{ 'has-error': state.$validation?.fields?.email?.isValid === false }"
          placeholder="you@example.com"
        />
        <span
          data-ax-show="state.$validation?.errors?.email?.length > 0"
          class="error-text"
        >
          {{ state.$validation?.errors?.email?.[0] }}
        </span>
      </div>

      <div class="form-group">
        <label>Password</label>
        <input
          type="password"
          name="password"
          data-ax-bind="password"
          data-ax-validate="required:Password is required|min:8:Minimum 8 characters"
          data-ax-class="{ 'has-error': state.$validation?.fields?.password?.isValid === false }"
          placeholder="••••••••"
        />
        <span
          data-ax-show="state.$validation?.errors?.password?.length > 0"
          class="error-text"
        >
          {{ state.$validation?.errors?.password?.[0] }}
        </span>
      </div>

      <button
        type="submit"
        data-ax-disabled="!state.$validation?.isValid"
      >
        Sign In
      </button>
    </form>
  `,
};
```
