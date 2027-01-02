# Changelog

All notable changes to Avenx-JS are recorded here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Avenx is pre-1.0, so under SemVer a minor release may change public behaviour;
every such change is listed below with its migration.

(This paragraph used to point at `docs/production-readiness/release-readiness.md`
for the project's SemVer policy. That file was removed in 02bc44b along with the
rest of that directory, and nothing replaced it, so the reference was dead.)

## [Unreleased]

Production-readiness cycle. No public API was removed and no documented feature
was dropped. Behaviour changes are listed with their migration.

### Highlights

- **Templates:** `<@switch>`, `<@portal>` with an optional focus trap, list transitions on `<@for>`,
  property bindings with `.prop`, `key` on components, and `<provide>` / `<inject>` in single-file
  components.
- **Forms:** custom and asynchronous validation rules, date rules, `touched` / `dirty` / `submitted`
  state, and `data-ax-bind` for numbers, files, multiple selects and editable text.
- **Events:** `.debounce`, `.throttle`, `.outside`, `.window`, `.document`, `.middle` and `.exact`.
- **Routing:** nested layouts at any depth, one file per page with code splitting, restored scroll
  positions, accessible focus and announcements, and `router.beforeResolve()`.
- **Data:** automatic `retry` for resources; expiry, debounced writes and sync between tabs in
  `@avenx/persistence`.
- **CLI:** `avenx add` for plugins, `avenx check --fix`, `--staged` and `--sarif`, bundle size
  budgets, `avenx doctor --fix`, and build errors shown in the browser during `avenx serve`.
- **Checks:** accessibility rules, translation checks, and warnings for many mistakes that used to
  be silent.
- **Size and security:** no third-party dependencies, more templates on the compiled render path,
  CSP-strict builds, and the fixes listed next.

### Security fixes to know about

- A route guard given as a name (`guards: ['AuthGuard']`) was ignored and left the route open. An
  unknown name now denies the navigation. Check routes that use this form.
- `avenx serve` refuses requests for a foreign host, which closes a DNS rebinding hole.
- `avenx env` showed the first characters of secrets. They are now masked completely.
- `avenx generate` could write outside the project through a name containing `../`.
- `@avenx/charts` escapes labels, series names, colours and theme values.
- A bound `srcdoc` is escaped, and bound inline event handlers such as `onclick="{{ x }}"` are
  refused.

### Breaking changes at a glance

The sections below explain each change in full.

**Routing**

| Change | What to do |
|---|---|
| Child routes inherit the parent's `meta`, and the guards and layouts of all outer routes apply | Set a `meta` key again on the child where it should differ |
| `keepAlive` on a child route caches the page, not its layout | Set `keepAlive` on the parent route to cache the layout |
| The most specific route wins, not the first declared | Check tables that relied on the order |
| Query values such as `01234` stay text, and a repeated key gives an array | Convert the value yourself; accept an array where a key can repeat |
| Back, Forward and reload restore the scroll position | `scrollRestoration: 'top'` for the old behaviour |
| Focus moves to the new page, and its title is announced | `focus: 'none'` or `announce: false` if the application does this itself |
| A `data-ax-link` click that was prevented no longer navigates | Call `this.$router.navigate()` |
| The router is only linked when it is used | With another bundler, `import 'avenx-core/runtime/router';` |

**Forms**

| Change | What to do |
|---|---|
| Number and range inputs write a number or `null`, multiple selects an array, file inputs an array of files | Remove conversions, and expect `null` for an empty number field |
| `min` and `max` compare the value in number fields, not its length | Use `pattern` to limit the number of digits |
| The `url` rule accepts only `http` and `https` addresses | Use `pattern` for other schemes |
| `date`, `before`, `after`, `beforeOrEqual` and `afterOrEqual` are built-in rules | Rename custom rules with these names |
| `pending` stays `false` until the field is touched or the form is submitted | Read `submitted` and `touched` as well |
| `data-ax-bind` on an element that cannot be edited fails the build | Use a form control or an interpolation |

**Templates and components**

| Change | What to do |
|---|---|
| `key` on a component rebuilds it when the value changes | Rename the prop if the component should be updated in place |
| An attribute starting with a dot is a property binding | Rename the attribute |
| State that the template does not use no longer causes a render | `<contract unconditional />` restores it |
| `data-ax-html` renders sanitized markup instead of escaped text | Use `{{ value }}` to show markup as text |
| A JavaScript literal in `<state>` becomes an object or array | Quote it to keep a string |
| Bound `on*` attributes, malformed templates, declarations without a `name`, and `<state>` or `<computed>` with a body fail the build | Follow the message; it names the file and line |
| A production build fails on an expression it cannot run | Move the logic into an `<action>` |
| `.capture` handlers run before the handlers of descendants | Use a normal handler where the order matters |
| Transitions are skipped when the user prefers reduced motion | `reducedMotion: 'ignore'` |
| `info` in error handlers is `eventHandler:<action>`, not the source of the handler | Adapt code that compares it |

**Styles**

| Change | What to do |
|---|---|
| Rules in `@layer`, `@starting-style` and `@scope`, and selectors with `&` in a quoted attribute, are scoped | Move styles meant for other components into `<@global>` |
| `@keyframes` in `<@css>` are renamed per component | Declare shared ones in `<@global>` |

**CLI and plugins**

| Change | What to do |
|---|---|
| `avenx check` exits `0` when there are only warnings | `avenx check --max-warnings 0` in CI |
| `avenx init` refuses to overwrite a project | `--force`, or `avenx init <name>` for a new directory |
| `avenx destroy` stops when other files still use the target, and keeps files it did not create | Remove the references, or pass `--force` |
| An unknown command, or declining the working-tree prompt, exits `1` | Correct the command; `--force` skips the prompt |
| Size baselines from `avenx stats --save` have a new format | Save them again |
| `avenx serve` refuses a foreign `Host` | Let a proxy or tunnel send `localhost` |
| `@avenx/persistence` refuses unknown options | Correct the option name |

New warnings may appear in existing projects. They do not fail a build, and each can be turned off
under `"warnings"` in `avenx.config.json`.

### Added — property bindings with `.prop` and `AVX_W109`

`.rows="state.rows"` assigns a DOM property instead of an attribute, so a custom element can
receive an object, an array or a function. The value keeps its identity. It is assigned again
only when it changed, which includes a change in place such as `state.rows.push(row)`, and an
element that is defined after it was rendered receives the latest value through its setter. It
also works on native elements; on a component it is the same as `:rows`. Properties that would
run or parse the value, such as `.innerHTML` and `.onclick`, fail the build with `AVX_C26`,
and URL properties refuse `javascript:` URLs.

`AVX_W109` warns when `:attr` on an element with a hyphen in its name is bound to a value the
compiler knows to be an object, an array or a function. `language-metadata.json` lists the
prefixes `:` and `.` under `bindingPrefixes`. (#2672)

**Migration:** an attribute whose name starts with a dot used to be rendered as written and
did nothing. It is now a binding. `data-ax-dom-props` is a reserved directive name. `:attr`
behaves as before; if a custom element reads JSON from an attribute, write
`JSON.stringify(...)`, or silence `AVX_W109`.

### Added — built-in date validation rules

`data-ax-validate` now supports `date`, `before`, `after`, `beforeOrEqual`, and
`afterOrEqual`. `date` validates strict `YYYY-MM-DD` calendar dates and rejects
impossible dates and datetime strings. `before` and `after` are exclusive and
`beforeOrEqual` and `afterOrEqual` are inclusive, comparing by calendar date
against a literal `YYYY-MM-DD` date, local `today`, or another state field name
without `Date(string)` parsing or UTC shifts. (#2660)

**Migration:** applications that registered a custom rule named `date`, `before`,
`after`, `beforeOrEqual`, or `afterOrEqual` (case-insensitive) via
`app.validationRule()` now throw `AVX_R44` because those names are built in;
rename the custom rule (or remove it to use the built-in rule). Because `date`
is now a built-in rule without an argument, `date:x` treats `x` as an inline
custom error message rather than a rule argument.

### Added — nested routes at any depth

Routes can nest beyond one level, with a layout at each level. Navigating keeps every layout
above the first changed segment mounted, with its DOM, state and scroll position. Guards run
from the outermost route inward, `to.meta` is merged in the same order with the inner route
winning, and `keepAlive`, its `priority` and `remountOnParams` work at every level. Cached
pages are kept per layout chain, so the same page under two layouts has two entries. (#2661)

**Migration:** three details change for routes that are already nested.

- A child route now inherits its parent's `meta`. Set a key again on the child if it should
  differ, for example `requiresAuth: false`.
- With more than one level of `children`, only the direct parent's layout and guards used to
  apply. Those of the outer routes now apply too.
- `keepAlive` on a child route now caches that page, and no longer its layout. Set
  `keepAlive` on the parent route to cache the layout.

### Added — `touched`, `dirty` and `submitted` in `$validation`

Each field in `$validation.fields` has `touched` and `dirty`, and `$validation` itself has
`touched`, `dirty` and `submitted`, so a form can hold back an error until the user has been
in the field or tried to submit. Text inputs become touched on `blur`; checkboxes, radio
buttons and selects on `change`. `dirty` compares with the value the field had when it was
first validated. `submitted` is set by `this.$validate()` and by the form's `submit` event.
The new `this.$resetValidation()` clears all three and takes the current values as the new
baseline; a native form reset does the same for the fields of that form. (#2659)

**Migration:** `pending` of a field with an asynchronous rule stays `false` until the field is
touched or the form is submitted. `$resetValidation` is now a component member, so rename an
action or method of that name.

### Fixed - what `avenx generate component` writes to `main.app.js`

- In a project whose `new AvenxApp({ ... })` options are on several lines, the first
  component was registered inside those options, which is a syntax error. A line that
  would end up in the middle of a statement now goes behind the whole statement.
- Generating a component again, for example with `--force`, added its import and its
  `app.register()` call a second time, and the application stopped with `AVX_C03`. Lines
  that are there already are not added again now.
  
### Added — a plugin manifest, so `avenx add` works for any plugin

A plugin can publish an `avenx.plugin` object in its `package.json` that declares its import,
its `app.use()` call, its `avenx.config.json` entries and the `avenx-core` versions it accepts.
`avenx add <npm package>` reads it from the registry before installing, shows what will change,
asks, and then installs and wires the plugin. The manifest is only data: values are checked
against a narrow format, nothing from the package is run, and third-party packages are
installed without their install scripts. The official plugins now use a manifest too. The
format is documented in the plugin authoring guide. (#2666)

**Behaviour changes in `avenx add`:** adding an official plugin that is not installed yet looks
it up with `npm view` first, also with `--dry-run`, which now prints a diff. When the installed
version turns out not to accept the project's `avenx-core`, `package.json` and the lockfile are
put back instead of keeping the package.

### Added — a warning for components that are registered and never used, `AVX_W108`

`avenx check` warns at the `app.register()` call in `main.app.js` when no
template, route or script in use refers to the component. Of several unused components that
render each other, only the topmost is reported, and the message lists the rest. Nothing is
reported while a dynamic component could render any of them, and test files do not count as
uses. `avenx build`, `avenx serve` and `avenx watch` do not report it.

The new `publicComponents` option lists components that are registered on purpose, and
`"warnings": { "AVX_W108": "off" }` turns the check off. (#2674)

**Migration:** a project with an unused registration gets a new warning, which matters to a
CI job that runs `avenx check --max-warnings 0`. Delete the registration or list the
component in `publicComponents`.

### Added — `data-ax-bind` modifiers `.number`, `.trim` and `.lazy`, and `AVX_C41`

`data-ax-bind.number` writes a number from a text input, or `null` when the field is
empty or holds something else. `.trim` writes the text without surrounding whitespace,
and `.lazy` writes on `change` instead of on every `input`. They combine in any order.
Updates do not rewrite what the user is typing, and `data-ax-validate` checks the
converted value. `.number` is refused on selects, checkboxes, radio buttons and other
controls that do not hold a typed number, and `.lazy` on `contenteditable`. Both, and
unknown modifiers, fail the build with `AVX_C41`. `language-metadata.json` lists the
modifiers under `bindModifiers`. Bindings without a modifier behave as before. (#2287)

**Migration:** none for working templates. `data-ax-bind` followed by a dot used to be
ignored, leaving the control unbound; it now binds, or fails the build.

### Added — `key` on a component and `AVX_W101`

`<UserEditor :key="user.id" />` rebuilds the component when the key changes: the old
instance is unmounted with everything it owns, and a new one is mounted in the same place
with fresh state. While the key stays the same, props update the instance in place as
before. Directly inside a `<transition>`, the old instance leaves before the new one
enters. Keys are strings, numbers or other primitives. An object or a function is ignored
with `AVX_W101`. This is separate from the `key` of a `<@for>`, which identifies a row. (#2603)

**Migration:** `key` on a component used to be an ordinary prop. It is still delivered as
`props.key`, but a component that is passed a prop of that name is now rebuilt when the
value changes. Rename the prop if the component should be updated in place.

### Fixed - components are unmounted with the block they are in

A component inside `<@if>`, `<@switch>`, `<@for>` or another block, or passed to a slot in
one, is now unmounted when the block is removed, after its leave transition if it has one.
On a page, `onUnmount` ran late, for example when something else mounted or the page was
left, so timers and listeners of a removed component kept running. Inside a component
mounted with `app.mount()`, and inside a layout, it usually never ran. In templates that
fall back to the string renderer, all blocks but `<@portal>` work as before.

`app.unmount()` now also unmounts the components inside a mounted one, and waits for an
async `onBeforeLeave` of theirs.

### Fixed - slot content that renders after the component has mounted

Content that showed nothing when a component mounted stayed out of its `<slot>` for good,
for example a list that loads later, an `<@if>` that turns true or a `{{ }}` without a value
yet. In a slot without a fallback it now shows as soon as it renders, unless a block with
elements for more than one slot is next to it. A slot with a fallback still keeps showing the
fallback.

A block around elements for a named slot, like a `<@for>` around `<h2 slot="title">`, now keeps
rendering into that slot. Only its first render used to get there. Later ones were lost or
ended up in the default slot. `$slots.has()` no longer counts such a block as default content,
unless there is white space around it.

### Fixed — updates to an element while a transition runs on it

Changing `class` or `data-ax-class` on an element during an enter, leave or move transition
wiped the transition's classes and cut the animation. The new classes are now applied beside
them, and only the author's classes remain when the transition ends. A class the author wrote
that has the name of a transition class is no longer removed.

`data-ax-show` on an element that turns visible again before its leave has ended no longer
stays hidden. In the string renderer it now runs the enter transition, a hidden element no
longer reappears and leaves again on each render, and rendering during a leave no longer adds
a second copy. A `style` written while a list row moves is no longer replaced by the old one.

### Added — `remountOnParams` for routes and `AVX_R43`

A route with `remountOnParams: true` rebuilds its page when a path parameter changes.
The default is still to update the page in place, and a change to the query string or the
fragment never rebuilds it. A layout stays mounted. Combining the option with `keepAlive`
throws `AVX_R43` when the router is created. (#2603)

### Fixed — a component as the row of a `<@for>` in the string renderer

A component written directly as a `<@for>` row, in a template that uses the string
renderer, read its props outside the row, so the loop variable was undefined, and an
update replaced what it had rendered. Its props now see the row, and updates reach it.
Props of components inside a `<@portal>` are now updated there as well. (#2603)

### Added — custom and asynchronous validation rules

`app.validationRule(name, rule)` registers a rule for `data-ax-validate`. The rule returns
`true`, a message, or a promise of either. An asynchronous rule runs when the field loses
focus or changes, on submit and from the new `this.$validate()`, which waits for the
answers; it does not run while a synchronous rule of the field fails. Its field in
`$validation.fields` also has `pending` and `error`, and a pending or unchecked field makes
`isValid` false. An answer to an earlier value is ignored, and the rule's `signal` is aborted.
Registration mistakes throw `AVX_R44`; a rule that breaks is reported as `AVX_R45`. `AVX_W90`
recognises rules registered in the source directory or listed in the new `validationRules`
option. (#2586)

Two details change: `parseValidationRules()` reads the text after an unknown rule's colon as
its argument instead of its message, and `$validate` is now a component member. Forms that
use only built-in rules behave as before. The runtime grows by about 9 KB (2.5 KB gzipped).

### Added — `avenx check --fix`

`avenx check --fix` corrects the diagnostics that have exactly one right answer:
`AVX_C29`, `AVX_C34`, `AVX_W34` and `AVX_W86`. It reports what it changed and then what
is left, and its exit code covers what is left. `--dry-run` prints a diff and writes
nothing. It combines with paths, `--changed` and `--staged`, which stages the fixed files
again and skips a file that also has unstaged changes. Before editing a file with changes
that Git does not hold it asks on a terminal, unless `--force` is given, and never in CI.

The diagnostic catalogue records what is fixable: `avenx explain <CODE>` shows it,
`avenx explain --list --fixable` lists the codes, explain's JSON has `fixable` and `fix`,
and `language-metadata.json` has `fix`. `AVX_C34` now names its file, so `--staged`,
`--changed` and paths no longer drop it. (#2595)

### Added — optional template translation checks

With `i18n.defaultLocale` and `i18n.locales` in `avenx.config.json`, `avenx check`
and `avenx build` check literal template keys against local JSON resources,
including lazy locales. Missing default translations and unreadable resources
fail by default. Other missing keys, unused messages, mismatched placeholders
and dynamic lookups warn (`AVX_W96`–`AVX_W99`). Projects without this configuration are
unchanged.

Both commands now check cardinal plural forms. A missing category in the
default locale fails the build. Other missing forms, unused categories,
plural versus string mismatches and unavailable locale data produce warnings.
To keep building while completing the default locale, set
`"warnings": { "AVX_W102": "warn" }`. (#2664)

### Added — `trap-focus` on `<@portal>`

`<@portal to="body" trap-focus>` moves focus into its content when it appears, keeps Tab and
Shift+Tab inside, and returns focus when the content is removed. Nested traps hand focus back
to the outer one. `autofocus` inside such a portal chooses the first focused element and is
exempt from `AVX_W84`. Escape and the dialog's ARIA attributes remain with the application, and
a portal without the attribute does not touch focus. (#2584)

### Added — `.window`, `.document` and `.middle` event modifiers

`@resize.window="measure()"` and `@keydown.document.escape="close()"` listen on `window` or
`document`, and the listener is removed when the component unmounts. Both combine with the key
modifiers and with `.prevent`, `.stop`, `.once`, `.capture` and `.passive`; using both on one
binding fails the build with `AVX_C37`. `.middle` runs a handler only for the middle mouse
button. (#2580)

### Added — `avenx add <plugin>`

`avenx add persistence`, `avenx add charts` and `avenx add i18n` install the plugin
with the project's package manager, register it in `main.app.js` and write the
`avenx.config.json` entries the compiler needs. `avenx add --list` describes the
plugins and `--dry-run` previews the changes. When `main.app.js` has no clear place
for the code it is printed instead, and a failed install leaves the project files as
they were. (#2596)

### Added — `.debounce(ms)` and `.throttle(ms)` event modifiers and `AVX_C40`

`@input.debounce(300)="search()"` runs the handler once, 300 ms after the last event.
`@scroll.throttle(100)="track()"` runs it for the first event and then at most once every
100 ms, with the latest event. Only the handler waits: `.prevent`, `.stop`, the filters and
`data-ax-bind` still act on every event. A waiting handler is cancelled when its element is
removed or its component unmounts. A missing or invalid delay, or two of these modifiers on
one binding, fails the build with `AVX_C40`. (#2581)

### Added — horizontal `<VirtualList>` and `AVX_R42`

`orientation="horizontal"` makes `<VirtualList>` scroll and window along the X axis.
`item-width` sets the default width, and real widths are measured as heights are in a
vertical list. `scrollToIndex`, `overscan` and pagination work on both axes, also in
right-to-left pages. An unknown `orientation`, or `item-height` together with
`item-width`, logs `AVX_R42`. Vertical stays the default and is unchanged. (#2589)

### Added — accessible names, summaries and data tables for `@avenx/charts`

`title` names a chart for screen readers, `summary` describes it, and `data-table`
adds a visually hidden table with one row per series. The table formats values like the
axis labels, reads a missing value as "No data", and lists at most 100 points of 20
series, saying in its caption when it leaves some out. Without `data-table` no table is
rendered. (#2591)

The new warning `AVX_W95` (rule name `chart-name`) reports a chart with no `title`,
`aria-label` or `aria-labelledby`. Add a `title`, or silence it with
`"warnings": { "AVX_W95": "off" }`. Like every accessibility warning it fails
`avenx check --strict`.

### Changed — line charts are exposed as one image

The SVG of a line chart, and of a custom chart built on `BaseChart`, now has
`role="img"`, as bar and area charts already had. Screen readers announce its name
instead of reading the axis labels one by one. An unnamed line chart is called "Line
chart". `aria-labelledby` and `aria-describedby` on a chart, which were ignored, now
take effect. (#2591)

### Added — bundle size budgets and `AVX_W94`

`budgets` in `avenx.config.json` limits the raw size of the whole build (`total`), of
the stylesheet (`css`) and of what each page loads (`pages`). A production build that
exceeds one fails with `AVX_W94`, which names the budget, the raw and gzipped size, the
overage and the largest contributors, and leaves `distDir` untouched. It warns from 90%
of a limit (`budgets.warnAtPercent`). Development builds, `avenx serve` and `avenx watch`
report without failing, `avenx stats` shows the margin of each budget, and `warnings` can
demote, escalate or silence the code. Projects without `budgets` are unaffected. (#2600)

### Added — `<@switch>`, `<@case>` and `<@default>`

`<@switch status>` evaluates its subject once and renders the first `<@case>` that equals it
(`===`), or `<@default>`, or nothing. There is no fall-through; one case can list several values,
as in `<@case 'done', 'cancelled'>`. A missing expression, or a `<@default>` that is repeated or
not last, fails the build with `AVX_C38`, and a branch outside a `<@switch>` with `AVX_C39`.
`AVX_W93` warns about a repeated case value. (#2582)

### Added — explanations and runtime errors in the `avenx serve` overlay

The error overlay shows the summary, causes and remedies that `avenx explain` prints for a
diagnostic. It now also appears for a runtime error that neither `onErrorCaptured` nor
`app.onError` handled. (#2602)

### Added — `.outside` event modifier and `AVX_C37`

Event bindings now accept `.outside` (such as `@click.outside`,
`@mousedown.outside`, and `@focusin.outside`) to listen on `document` in the
capture phase and run only when the event target lies outside the bound element
and any `<@portal>` subtrees it owns. The opening event that mounts the element
is ignored, and listeners are disposed automatically on teardown or unmount.
Combining `.outside` with `.self` fails the build with `AVX_C37`. (#2579)

### Added — `scrollBehavior`, `scrollElement` and `$route.fragment`

The router option `scrollBehavior(to, from, saved)` decides where to scroll after a
navigation. It returns `{ top, left }`, `{ el }`, nothing, or a promise of one of these.
`saved` is the position recorded for the history entry, given on Back, Forward and reload.
It runs once the new page has mounted, lazy pages and `out-in` transitions included.
`scrollElement` names a scrolling box other than the window. A custom navigation delegate
can support restoring with the optional `navigationType` and `trackScroll()`.
`$route.fragment` is what follows a second `#` in the URL, as in `#/docs/routing#keep-alive`.

### Changed — the router restores the scroll position and follows fragments

Without scroll options the router scrolled to the top after every navigation. The default
is now:

- Back, Forward and a reload return to the position recorded for that history entry.
- A URL with a fragment scrolls to the element it names. Moving between fragments of one
  page scrolls as well.
- Any other navigation scrolls to the top, as before.
- A router with a `prefix` that shares the page with another router no longer scrolls the
  window. Set `scrollElement` to have it scroll its own panel.
- `history.scrollRestoration` is `'manual'` while a router scrolls the window, and is put
  back by `router.destroy()`.

To keep the old behaviour, set `scrollRestoration: 'top'`. An explicit `scrollRestoration`
scrolls as it did. To turn scrolling off, set `scrollBehavior: false`.
### Added — `data-ax-bind` on file inputs

- `<input type="file" data-ax-bind="files" />` writes an array of `File` objects
  to state on `change`, with or without `multiple`. Assigning `[]` or `null`
  clears the input. Browsers do not let a page choose files, so any other
  assignment is refused with the new warning `AVX_R41`. (#2583)
- `data-ax-validate` on a file input validates the selected files as an array,
  so `required`, `min` and `max` count files. It used to see the browser's fake
  path string.
- The binding used to treat a file input as a text input: it wrote the fake path
  on `input`, and assigning a string in code threw. It now writes on `change`.

### Fixed — `@input` and `@change` on a control bound with `data-ax-bind`

The binding listens for `input` or `change` itself, and its listener replaced one
the author wrote for the same event, without a warning. Both run now. The binding
writes to state first, so the handler reads the new value. A listener such as
`@input.stop`, which was not replaced, used to run before the binding and read the
previous value. It now runs after it.

### Added — `@avenx/persistence` makes room when storage is full

Once the storage quota was used up, every later write failed and nothing freed
space. A write that fails for quota now evicts the plugin's own entries, least
recently written first, and is tried once more. The new `priority` option
(`'low'`, `'normal'` or `'high'`, as for keep-alive pages) protects what matters:
nothing is evicted for an entry of lower priority. Each eviction is reported with
the new `onError` phase `evicted`. `onStatusChange` and
`app.$persistence.degraded()` tell the application when state is not being stored.

Behaviour changes, none of which needs a migration:

- The plugin stores one extra entry per prefix, `__avenx_persistence_index__`,
  that lists what it wrote and in what order. A custom storage adapter sees reads
  and writes of that key too.
- `browserLocalStorage()` and `browserSessionStorage()` no longer fall back to
  memory when storage is full but has entries in it, so saved state is still
  restored. They still do when storage has no quota at all.
- State whose write failed is also tried again when the page is hidden, with or
  without `debounce`. (#2593)

### Added — AVX_W92 for an unmatched nested class rule

A top-level nested rule such as `.badge { }` in a used style block compiles to
`.avenx-<hash>.badge`: it matches only an element that carries the block and
also the class `badge`. When no element in the template carrying the block has
that class, the rule has no statically matching host, and the compiler reports
`AVX_W92` (on by default, configurable through `"warnings"` in
`avenx.config.json`). The check reads only static templates. It stays silent for
components with script, actions, imports, slots, component tags, custom or event
attributes (including inline `on*` handlers), dynamic bindings, entity-encoded
class values, and malformed or implicitly closed markup, and it cannot see a class that code outside the component
adds at runtime. No rendering changes.

The check covers every scoped selector of a used `<@css>` block, not only top-level nested
rules, and reads the CSS after preprocessing, so Sass, Less and PostCSS rules are included.
Selectors in `:deep()`, `::v-deep`, `:global(...)` and `<@global>` are not reported. (#2599)

### Fixed — Prettier preserves `@click` and `@css` in text

`avenx format` and the Avenx Prettier plugin rewrote every `@click` and `@css`
in a template, including prose, comments and attribute values, to
`data-avenx-click` and `data-avenx-css`, because only those attribute names
were restored after formatting. Directive attributes are now encoded by their
markup spans, so only real `@click` and `@css` attributes are transformed.

### Added — `retry` for resources

`<resource name="users" retry="3">` repeats a failed request up to three times before the
resource is rejected, with exponential backoff and jitter. An options object sets `attempts`,
`backoff`, `initialDelay`, `maxDelay` and `jitter`, and `Resource` also accepts `retryIf`.
Network errors and the statuses 408, 429 and 5xx are retried, and a `Retry-After` header sets
the delay. For the status to be known, the thrown error must carry `status` (and `headers`).
Meanwhile `status` is `'retrying'`, `loading` stays `true` and `<@suspense>` stays visible.
`mutate()` is never retried. Without `retry` nothing changes. (#2601)

### Added — list transitions with `<@for transition="...">`

A keyed `<@for>` with `transition="slide"` animates rows that are inserted (`slide-enter`),
removed (`slide-leave`) and moved (`slide-move`). A removed row stays in place until its leave
transition ends. Without a stable `key` the attribute is ignored and `AVX_W91` is
reported. (#2306)

### Added — `@load` and `name` on `<@defer>`

`@load` runs a handler once after the deferred content is in the document. `event.detail`
holds the trigger that fired and the block's optional `name`. Traces recorded with
`avenx serve --trace` contain a `defer` node for each load. (#2305)

### Added — explicit declarative validation rules

`data-ax-validate` now supports `minLength`, `maxLength`, `integer`, `between`,
`in`, `different`, and `accepted`. Existing `min` and `max` behavior is unchanged.

### Added — `router.isNavigating` and `router.pendingRoute`

Both are reactive. `isNavigating` is true from the start of a navigation until it
completes, is refused by a guard or fails, and stays true across a redirect chain.
`pendingRoute` is the route being navigated to, or `null`.

### Added — condition-based waits for component tests

`avenx-core/testing` exports `waitFor`, `waitForElement`, and `waitForRemoval` for
asynchronous assertions. A timeout includes the condition and relevant DOM.

### Changed — the duplicate id warning (`AVX_W30`) names both places and skips exclusive `<@if>` arms

`AVX_W30` now names the line of each declaration of a repeated id, and for a
static id inside a `<@for>` body it explains that the id must depend on the row,
with an example built from the loop key. The same id in different arms of one
`<@if>` / `<@elseif>` / `<@else>` chain is no longer reported, since the arms
never render together. A bound constant string such as `:id="'title'"` now
counts as a static id, both here and for `AVX_W89`. No migration is needed; the
code and its `warnings` setting are unchanged. (#2598)

### Fixed — resources resume after Back or Forward restores a page

Resources refresh when the browser restores a page from its back/forward cache.
Polling resumes, and dependency changes and manual refetches update the UI again.
### Fixed — public environment references in JavaScript strings and comments

Public environment variables are inlined where JavaScript reads them. A
message that names a variable keeps its text, and mentioning an unset variable
in a comment does not trigger a warning.

### Fixed — `@avenx/charts` leaves a gap for a missing value

A `null`, absent or non-numeric value was drawn as `0`. Line and area charts now
leave a gap there, and bar charts draw no bar. The new `connect-gaps` prop joins
the points on either side of a gap instead.

### Added — area charts in `@avenx/charts`

`<chart.area />` (`ChartArea`) fills each series down to zero, and `stacked` puts
several series on top of each other. The theme value `areaOpacity` sets how
strong the fill is. (#2590)

### Fixed — multi-line and backtick-quoted values in `.env`

A quoted `.env` value that spanned several lines was cut after its first line,
and its inner lines could become variables of their own. A quoted value now runs
to its closing quote, and backticks work as quotes, as in dotenv.

### Added — `@avenx/persistence` can expire old state

The new `ttl` option, such as `ttl: '7d'`, discards state that was last saved
longer ago than that. State without a `ttl` is stored and restored as before.
(#2592)

### Security — `avenx serve` refuses requests for a foreign host

The development server answered any `Host` header, so a website could read the project through
DNS rebinding. It now answers 403 unless the header names `localhost`, an address or the host
name of this machine, or the host the server was started with. (#2553)

**Migration:** a tunnel or proxy that forwards its own domain in `Host` is refused; let it send
`localhost` instead.

### Security — `@avenx/charts` escapes series colours and theme values

Series colours and theme values are now escaped in the SVG, the legend and the tooltip, as
labels and series names already were.

### Fixed — `avenx destroy component` keeps files it did not create

The whole component folder used to be deleted, including helpers, images and other files added
by hand. Only the files `avenx generate` creates are deleted now, and the folder only when it is
empty afterwards. `--dry-run` lists what is kept. (#2563)

**Migration:** use `--force` to delete the whole folder.

### Fixed — `includes()`, `indexOf()` and `lastIndexOf()` on reactive arrays

These methods did not find an object that was passed in its raw, non-reactive form. They now
find it in either form. (#2564)

### Fixed — a trailing slash in a route

`#/about/` now matches the route `/about`. A single trailing slash is ignored on every route
but the root.

### Fixed — the most specific route wins, not the first declared

Routes were tried in declaration order and the first match won, so with
`'/users/:id'` declared before `'/users/new'` the URL `#/users/new` opened the
user page with `id: 'new'` and the static route could never be reached
(#2559). Every matching pattern is now ranked segment by segment, a static
segment above a `:param` and a `:param` above a `*`; patterns of equal rank
keep declaration order. Nested routes are ranked the same way, by their full
path. A `*` among a parent's `children`, which used to be ignored, is now that
parent's fallback: it mounts inside the parent's layout and is tried before
the router-wide `*`, and, like a `/parent/*` pattern, it counts as a match for
other routers on the page. Migration: none for a table whose more specific
routes were already declared first; a broad pattern such as `'/*'` or
`'/:section/*'` no longer shadows the more specific routes declared after it.
See "How Routes Are Ranked" in the routing guide.

### Fixed — documentation links point at docs.avenx-js.com

Every catalogue `docsUrl` (`avenx explain`, `check --json`, SARIF `helpUri`,
the language server) and every tag/attribute link in the language metadata
pointed at `avenx-js.com`, where the documentation does not live (404). They
now point at `docs.avenx-js.com`, and each diagnostic at its own anchor on the
error reference: `https://docs.avenx-js.com/troubleshooting/errors/#avx_w41`.
The error reference carries that anchor for every code, on its section or, for
codes documented only in a table, on its row, and `npm run test:diagnostic-docs`
fails when a catalogue code has none; existing heading anchors keep working. The error reference also gained the missing entries for
`AVX_R32`, `AVX_W32` and `AVX_W55`, and a stray blank line no longer splits the
runtime table (`AVX_R12`–`AVX_R34` rendered as plain text).

### Fixed - ISO dates with no time in `@avenx/i18n`

- `d('2026-12-21')` showed December 20 to every user west of UTC, because the
  string was read as midnight UTC and then formatted in the reader's time zone.
  An ISO date with no time (`YYYY-MM-DD`, `YYYY-MM` or `YYYY`) now shows the date
  it names in every time zone, and a `timeZone` option does not change it. A day
  that does not exist, such as `'2026-02-30'`, is reported as not a date instead
  of rolling over into March. Strings with a time, `Date` objects and timestamps
  format as before. (#2560)

### Performance — declarative form validation compiles to a render program

- Templates using `data-ax-validate` and `data-ax-validate-messages` now
  compile to a render program instead of falling back to the string renderer
  (`AVX_W47`). Reactive `$validation` bindings update in place without
  re-rendering the whole template, inputs inside `<@if>` and `<@for>` drop and
  restore their validation state as blocks mount and unmount, event-handler
  validation ordering matches the string path, and validated forms no longer
  pull the string renderer into production bundles. (#1673)

### Fixed — package exports in the bundler

- The most specific export pattern now wins, including explicit `null`
  exclusions (both direct and inside condition objects such as
  `{ "browser": null, "default": ... }`). Unlisted subpaths in packages with
  `exports` are rejected instead of falling back to disk, and repeated
  wildcards in a target use the same match. A missing subpath in an installed
  package — with or without `exports` — now names the package directory,
  subpath and file instead of reporting a missing package (`AVX_C17`). (#2524)

### Fixed — radio group and `<select multiple>` validation

- Validating a radio group now reads the checked option across the entire
  group (scoped to its `<form>` or form-less component root) instead of only
  the single input carrying `data-ax-validate`, and picking a peer radio button
  without `data-ax-validate` validates the group. `<select multiple>` now
  validates against the array of selected option values so `required`, `min`
  and `max` check the number of selected options rather than the length of the
  first option's value. (#2497)

### Security — `@avenx/charts` escapes category labels, series names and tooltip titles

- `ChartLine` and `ChartBar` built the axis labels, legend and tooltip as HTML
  strings, so a category label or series name containing markup was parsed and
  its scripts ran. These values are now escaped, and `ChartLine`'s theme colours
  in attributes are escaped too. `ChartBar` and `ChartLine` share one escape
  helper (`core/escape.js`), and `ChartBar` no longer escapes the tooltip title
  before the tooltip does, so ordinary labels such as `R&D` still show as `R&D`.
### Fixed - ambiguous template expressions

- As in JavaScript, an unparenthesized unary expression before `**` and an
  unparenthesized mix of `??` with `&&` or `||` are now build errors.
  Choose `(-2) ** 2` or `-(2 ** 2)` for the intended sign, and group logical
  operands explicitly, for example `a ?? (b || c)` or `(a ?? b) || c`.
### Fixed - pending writes after clearing persisted state

- `app.$persistence.clear()` now cancels queued and debounced writes for the
  cleared keys. A pending save can no longer restore data removed on sign-out.
  The next change to the live state is still persisted. No migration is needed.

### Fixed - `min` and `max` compare values in a `number` field

- With `number` or `numeric` in the same `data-ax-validate` list, `min` and
  `max` now compare a string as the number it holds instead of counting its
  characters. In a text input, `number|min:18` refused `100` because it has three
  characters, and `number|max:10` accepted `999999999`. They skip a string that
  is not a number, so only the `number` rule reports it. Without `number` or
  `numeric`, a string still counts characters. (#2562)
- **Migration:** in a `number` field, `min` and `max` no longer limit how many
  digits are typed: `number|max:5` now refuses `12345`, and `number|min:5`
  accepts `7`. Check the number of digits with `pattern` instead, for example
  `pattern:^\d{5}$` for exactly five.

### Fixed — the `url` validation rule accepts only web addresses

- `data-ax-validate="url"` passed any value the `URL` constructor could parse,
  so `javascript:alert(1)`, `mailto:a@b.c`, `hello:world` and `localhost:3000`
  were valid, while `www.example.com` was not. The rule now passes an `http:` or
  `https:` address with a host, and a bare domain with a dot such as
  `www.example.com`; the value itself is not changed. Plain numbers such as `42`
  and a bare IP address do not pass. Empty values still pass.
  (#2529)
- **Migration:** a field that should accept other schemes, such as `mailto:`
  or `ftp:`, needs a `pattern` rule instead of `url`. A host with a port, such
  as `localhost:3000`, must be written with its scheme (`http://localhost:3000`).
### Fixed — `&` in a quoted attribute value in `<@css>`

- The scope class replaced every `&` in a selector, including one inside a
  quoted attribute value or an escaped `\&`, so `& a[href*="&y="]` and
  `.R\&D` compiled to selectors that matched nothing. Only an `&` outside
  strings and escapes is now replaced. A selector whose only `&` is quoted or
  escaped, such as `a[title="Tom & Jerry"]`, was emitted without the scope class
  and applied to the whole application; it is now scoped like any other
  selector. (#2525)
- **Migration:** styles that relied on that leak to reach other components
  belong in `<@global>`.
### Fixed — router query values keep their text

- The router turned every query value made of digits into a number, so
  `?zip=01234` gave `1234`, `?code=00` gave `0` and `?id=9007199254740993`
  gave `9007199254740992`, while `-1` and `1.5` stayed strings. A value now
  becomes a number only when `String(Number(value))` gives the same text back:
  `16`, `-1` and `1.5` are numbers, and `01234`, `0042`, `1.50` and integers a
  JavaScript number cannot hold exactly stay strings. `true` and `false` are
  booleans as before. A key that appears more than once, such as
  `?tag=a&tag=b`, now gives an array of its values instead of only the last
  one. `AvenxMock.createMockRouter()` parses queries the same way. (#2522)
- **Migration:** code that relied on `query.zip` or a long ID being a number
  should convert it itself. Code that reads a key that can repeat should accept
  an array, for example `[].concat(query.tag)`.

### Fixed — a click checks a required checkbox or radio

- A checkbox or radio with `data-ax-bind` and `data-ax-validate` was validated
  on `click` and `input`, before its binding wrote state on `change`. The
  re-render that followed put the old state back into `checked`, so a click
  could not check a required box or pick a required radio while its error was
  shown. These controls are now validated on `change` only. (#2531)

### Fixed — focus moves into the new page after a navigation

- After a navigation, the router looked for the page as
  `app.currentPageInstance.$el`, which no application has, and then for
  `[data-ax-page]`, which nothing writes. Focus therefore landed on `<main>`,
  or on `<body>` with a `tabindex="-1"`, and a `data-ax-page-heading` outside
  the page could be focused instead of one inside it. Focus now goes to the
  active page's container (`app.activePage.$element`), which is the layout
  outlet for a page in a layout, so `data-ax-page-heading` and
  `a11y.focusTarget` are only searched inside the new page. (#2494)
### Fixed — Ctrl+click on a `data-ax-link` opens a new tab

- The router took every click on a `data-ax-link` element, so Ctrl+click,
  Cmd+click and Shift+click on a link navigated in the current tab, and so did a
  link with `target="_blank"` or `download`. On a link with an `href`, those
  clicks are now left to the browser. A click with a button other than the
  primary one, or one that another handler has already prevented, no longer
  navigates. A modified click on a `<button data-ax-link>` still does. (#2495)
- **Migration:** code that calls `preventDefault()` on a click and still expects
  the `data-ax-link` around it to navigate should call
  `this.$router.navigate()` itself.
### Fixed

- Resource handlers that throw synchronously now reach the error boundary
  just like handlers that return rejected promises (#2499).
- A slower language load can no longer undo a later choice. The i18n plugin
  keeps the messages for reuse without changing the active locale (#2500).
- `ChartLine` keeps points, axis labels and tooltips in row order when x labels repeat (#2527).
- Sorting and filtering in `VirtualList` keep measured heights with their rows. Replacing
  rows no longer leaves empty space from the previous list or server page (#2496).
- A multiple select with `data-ax-bind` keeps options selected when their values
  contain commas (#2523).

### Fixed — native form reset with two-way bindings

- Reset buttons and `form.reset()` restore the initial values of form controls
  with `data-ax-bind` and update their state and validation. Canceling the reset
  keeps edits intact. For these inputs, `[value]` and `[checked]` now reflect
  the initial defaults. Read the live `.value` or `.checked` property in code
  and use `:checked` for styling the current selection.
### Fixed — validation follows the active form controls

- Removing or disabling a field now clears its automatic `$validation` entries.
  Adding it back or enabling it validates the current value again. If you read
  a field that can disappear, use `$validation.fields[name]?.isValid`. (#2498)

### Added — `sync` in `@avenx/persistence`

With `sync: true`, a persisted bridge takes over changes that another tab writes to
`localStorage`, after the same version and migration checks as on startup. It is off by
default, where the last tab to write wins. It has no effect with `browserSessionStorage()` or
`memoryStorage()`, which logs a warning. (#2374)

### Added — `debounce` in `@avenx/persistence`

`debounce: 300` waits until a bridge has not changed for 300 ms before writing it. It can be set
for the plugin or for one `persist()` call. Waiting writes are saved when the bridge is
disposed and when the page is hidden or left, and `app.$persistence.flush()` saves them
immediately. (#2375)

### Added — a notice for stylesheet updates in `avenx serve`

When a rebuild changes only the CSS, the page shows "Styles updated" for a moment after the
stylesheet was swapped.

### Fixed — a `__proto__` key merged into reactive state

Merging parsed JSON with a `__proto__` key into reactive state replaced the prototype of the
target object. The key is now stored as ordinary data. (#2405)

### Added — warnings for `autofocus` (`AVX_W84`) and `accesskey` (`AVX_W85`)

Both attributes can disorient keyboard and screen-reader users. Silence an intended use through
`"warnings"` in `avenx.config.json`. (#2369)

### Added — `app.unregister()` and an inverse for every registry

`unregister`, `unregisterPage`, `unregisterGuard`, `unregisterDirective` and
`unregisterBridge` remove a registration by name and return whether there was one. What is
already mounted keeps working. (#2308)

### Added — `router.beforeResolve()`

The hook runs after every guard has allowed a navigation and before the page mounts, and delays
the mount while its promise is pending, for up to `guardTimeout`. It cannot cancel the
navigation. (#2310)

### Added — keep-alive priority

`keepAlive: { priority: 'high' }` (or `'low'`) on a route decides which cached page is evicted
first when `keepAliveLimit` is reached. `keepAlive: true` means `'normal'`. (#2309)

### Added — `app.unmount()` tears down a mounted application

- `app.unmount()` is the inverse of `mount()` and `mountPage()`. It destroys
  every active component, page and cached keep-alive page, running their
  `onUnmount` hooks, and detaches the router. Component, page, guard, directive
  and bridge registrations stay, so the same app can be mounted again. It
  returns a promise when a component's `onBeforeLeave` does, and calling it
  twice or on an app that was never mounted is safe. (#2458)

### Added — focus management and route announcements in the router

- After a navigation the router now moves focus to the new page's container, or
  to the element in it marked `data-ax-page-heading`, and announces
  `document.title` through a visually hidden live region. Both are on by
  default. The initial load does not move focus, and a navigation to the same
  route does neither. (#2373)
- **Migration:** an application that already manages focus or announces routes
  itself should pass `focus: 'none'` or `announce: false` to
  `app.initRouter(routes, options)`. Give each route a `title`, since that is
  what is announced.

### Added — `media(...)` trigger for `<@defer>`

- `<@defer when="media(min-width: 1024px)">` loads its content once the media
  query matches, immediately if it already does. The content stays loaded when
  the query stops matching. An empty or invalid query is reported as `AVX_W79`.
  (#2289)

### Added — the first generated test sets up Vitest

- `avenx generate test`, and `--with-test` on a component or page, now create
  `vitest.config.js`, add a `"test": "vitest run"` script and add `vitest`,
  `happy-dom` and `@avenx/vite` to `devDependencies`, each only when missing.
  Existing configuration and scripts are left alone, nothing is installed, and
  `--dry-run` previews the changes. (#2423)

### Changed — production bundles omit build-only diagnostics

- Production bundles no longer contain the codes and messages of diagnostics
  that only the compiler reports, which takes about 8 KB gzipped off a Hello
  World build. Development builds and the CLI keep the complete tables. (#2417)

### Fixed — guard redirects left the refused URL in the history

- When a route guard or a global `beforeEach` hook redirected with a string or
  a `{ redirect }` object, or a timed-out guard went to
  `guardTimeoutRedirect`, the router pushed the target on top of the refused
  URL. Pressing Back returned to the refused URL, which was refused again, so
  the user could not leave. These redirects now replace the refused history
  entry, as a route-level `redirect` already did. Guards that deny a
  navigation (`false` or `{ cancel: true }`) are unchanged. (#2492)

### Fixed — a denied navigation left the refused URL in the history

- When a guard denied a navigation (`false` or `{ cancel: true }`), or a
  navigation failed after its guards without a `guardTimeoutRedirect`, the
  router set the previous hash again on top of the refused URL. Back then
  returned to the refused URL and the guard refused it again, and a denied
  Back or Forward deleted the history entries ahead of the page. The router
  now moves back to the entry it left with `history.go()`, so Back leaves the
  page and a denied Back or Forward keeps every entry. A denied navigation
  made with `{ replace: true }` puts the previous hash back in place.
- To tell a Back from a new navigation, `BrowserNavigationDelegate` stores
  each entry's position in `history.state` under `__avenxHistoryIndex`,
  keeping any object the application stored there. Navigation delegates have
  a new optional method, `getHistoryIndex()`; a custom delegate that does not
  implement it keeps the previous behaviour. (#2492)

### Fixed - redirects and denied navigations on a router with a `prefix`

- A route-level `redirect` got the prefix twice. With `prefix: '/widget'`, a
  redirect to `/second` went to `#/widget/widget/second`. It now goes to
  `#/widget/second`.
- After a stopped redirect loop, after a `replace` navigation that was denied or
  failed, and after any denied or failed navigation with a delegate that reports
  no history positions, the router sets the previous hash again. It left out the
  prefix and the `#fragment`: `#/widget/c#notes` became `#/c`, and a router
  without a prefix on the same page then went to its own `/c`. The hash is now put
  back as it was. Without a `prefix`, only the fragment was lost.

### Fixed — `|` inside a `pattern` validation rule

- `data-ax-validate` split the rule list on every `|`, so
  `pattern:^(cat|dog)$` rejected every value. A `|` inside a group or character
  class of a `pattern` or `regex` rule, or escaped as `\|`, now belongs to the
  expression, and `\|` writes a literal `|` in an inline message. A `|` outside
  a group still separates rules, so wrap a top-level alternation in `(...)`. An
  invalid expression now logs a warning naming the rule and field. (#2473)

### Fixed — `.once` is no longer used up by filtered events

- An event rejected by `.self`, a key modifier or a system modifier used to
  consume `.once`, so `@keydown.enter.once` never ran if another key was
  pressed first. Only an event that passes the filters counts now. (#2471)

### Added

- Use `.exact` on event bindings to reject extra system keys. For example,
  `@keydown.enter.exact` leaves Shift+Enter available for a newline.

### Fixed — key modifiers behave the same in both renderers

- In components on the string renderer, `.up`, `.down`, `.left`, `.right` and
  `.backspace` were ignored and the handler ran for every key. In compiled
  components, several key modifiers could never match together. Both renderers
  now filter all key modifiers, and `@keydown.enter.space` runs for either key.
  System modifiers such as `.ctrl.shift` must still all be held. (#2470)

### Fixed — resources survive a cancelled "Leave site?" prompt

- Resources were torn down on `beforeunload`, so staying on the page after the
  prompt left them without polling or refetching. They are now torn down on
  `pagehide` only. (#2472)

### Fixed — `@layer`, `@starting-style` and `@scope` are scoped in `<@css>`

- Rules inside these at-rules were emitted without the component's scope class
  and applied to the whole application. They are now scoped like rules inside
  `@media`. (#2474)
- **Migration:** styles that relied on the leak to reach other components
  belong in `<@global>`.

### Added — unknown validation rule warning (`AVX_W90`)

- Static `data-ax-validate` attributes now warn about unknown rule names and
  suggest a supported name when possible. Runtime validation is unchanged. (#2476)

### Fixed - a redirect loop between route guards is stopped

- Two route guards that redirected to each other ran forever and logged
  nothing. In a browser the loop pushed the user's earlier history out; with the
  memory delegate it never yielded, so a test hung until the process was
  killed. A guard's redirect now counts towards the same chain as a route-level
  `redirect`: a target already in the chain is reported as
  `Redirect loop detected` with the chain, a chain over 10 redirects as
  `Maximum redirect limit exceeded`, and the router returns to the route it was
  on, as after a denied navigation, in place of the loop's last history entry
  (a loop on the entry route stays where it stopped). A loop that mixes the two
  kinds is reported with its real chain, and
  a navigation the chain did not start (a link, Back, a typed URL) begins a new
  chain, so an interrupted chain no longer counts towards the next one. A chain
  of only route-level redirects still stops where it did. (#2493)
- With the memory delegate, the first navigation back to a route the router
  had restored after a refused navigation was ignored; it now goes through. A
  route-level `redirect` whose function was still resolving when a newer
  navigation started could log a `TypeError` or override that navigation; it
  is now dropped.
- **Migration:** none for redirects that settle within 10 steps.

### Fixed - router decode-after-parse for encoded hashes

- The router no longer decodes the whole hash before parsing. Query strings are
  split on the first `?` of the encoded hash and decoded per value, and route
  params are matched per segment and decoded once, so encoded `&`, `#`, `?`,
  `/` and `%` values round-trip correctly. Malformed percent sequences in
  `navigate()` or redirects no longer throw `URIError`. `to.hash` remains in
  encoded form for guards and navigation state. (#2469)

### Added — dangling id reference warning (`AVX_W89`)

- The compiler warns when `for`, `aria-labelledby`, `aria-describedby`,
  `aria-controls`, `aria-owns`, `aria-details`, `aria-errormessage`,
  `aria-flowto` or `aria-activedescendant` names an id that no template in the
  project and no `index.html` declares. Each token of a list is checked.
  Interpolated references and templates with an interpolated id are not
  checked. Silence it with `"warnings": { "AVX_W89": "off" }` or the rule name
  `idref-target`. (#2368)

### Added - sequential page transitions

- Set `mode` to `out-in` to mount the next page after the previous page leaves.
  The default remains `simultaneous`.

### Added — `<@portal>` block directive for rendering outside a component

- `<@portal to="...">` renders block content into `document.body` or a matching
  CSS selector target such as `#overlays` while keeping component reactivity,
  actions, scoped CSS classes, child components, and lifecycle cleanup across
  both compiled and string-rendered paths. `AVX_W81` warns when no template and no
  `index.html` contains the target, and `AVX_R40` reports it at runtime. (#2408)

### Added — `<@suspense>` `delay` and `min-duration` attributes

- `<@suspense>` accepts optional `delay` and `min-duration` attributes (in
  milliseconds, defaulting to `0`) so fast responses avoid loading-fallback
  flicker and shown fallbacks remain visible long enough to be read. Invalid or
  negative values report build-time diagnostics. (#2409)

### Added — `root-margin` and `threshold` options on `<@defer when="visible">`

- `<@defer when="visible">` accepts optional static `root-margin` (one to four
  CSS lengths in `px` or `%`) and `threshold` (`0` to `1`, defaulting to `0.1`)
  attributes passed through to the `IntersectionObserver`. (#2432)

### Fixed — reactive Map keys and iteration

- Reactive maps now find entries using either the original object key or its
  reactive proxy. Mutating an object value reached through `forEach()`,
  `values()`, `entries()` or `for...of` now notifies the parent state. (#2475)

### Fixed — `AVX_W88` follows the `warnings` setting

- An invalid `root-margin` or `threshold` on `<@defer>` was reported against a
  component named "Component", ignored `"warnings": { "AVX_W88": "off" }` and
  `"error"`, and was left out of the `avenx check` warning count. The defer pass
  now receives the component, file and configuration, reads `avenx.config.json`
  when compiled without one (as `<@suspense>` does), and its message ends with a
  single full stop. (#2457)

### Fixed — compiler rejects unbound local export clauses

- The compiler's JavaScript parser now records local `export { X }` names
  (without `from`) and rejects any export whose identifier has no binding in the
  module, matching Acorn's early-error behaviour. (#2431)

### Added — `<transition appear>` for initial-render animations

- `<transition>` accepts an `appear` boolean attribute (and the corresponding
  `data-ax-transition-appear` attribute) to run the standard enter sequence
  (`-enter`, `-enter-active`, `-enter-to`) on first render across both the
  compiled render program and string renderer paths. Elements starting hidden
  under `data-ax-show` do not animate on mount, and later toggles continue to
  run ordinary enter and leave transitions. (#2286)

### Added — `avenx generate --dir` for projects organised by feature

- `avenx generate component|bridge|guard <name> --dir <path>` writes the
  scaffold into a folder inside `srcDir` instead of its default one, and a
  component's import in `main.app.js` points there. `avenx destroy` and
  `avenx generate test` take the same flag to find it, and
  `scaffold.componentsDir` in `avenx.config.json` sets the folder for
  components. Pages do not take `--dir`, since the compiler finds pages in
  `src/pages/` only, and a bridge stays under `src/global/` or `src/bridges/`,
  the folders bridges are found in. A component whose class name
  `main.app.js` already imports from another folder is refused instead of
  being imported twice, and `avenx destroy` leaves `main.app.js` alone when
  the component or guard it was asked for is imported from another folder.
  (#2313)

### Added — two-way binding for editable text

- `data-ax-bind` on a `contenteditable` element reads plain text on `input`
  and preserves the caret when the text already matches state. Changes from
  elsewhere update the element even while it has focus. (#2311)
- A binding on a non-editable element previously had no effect and now stops
  the build with `AVX_C36`. Use a supported form control, enable editing on
  the bound element or use interpolation for read-only text.

### Added — `--staged` and `--changed` for `avenx check` and `avenx format`

- `avenx check` and `avenx format` take `--staged`, for the files staged in
  Git, and `--changed[=<ref>]`, for the files the branch changed against its
  upstream, a named ref or the default branch. A set with no matching file
  exits `0`, outside a Git repository both flags fail naming the flag, and the
  CLI reference has a pre-commit hook to copy. (#2291)

### Fixed — `--changed` counts work that is not committed yet

- `avenx check --changed` and `avenx format --changed` compared commits only,
  so a pre-commit hook saw nothing until the work was committed. They now
  count staged and unstaged changes as well, and when nothing is selected the
  line they print says which changes that covered. Files Git does not track
  yet are still left out. (#2415)

### Changed — `prefers-reduced-motion: reduce` honoured by default in transitions

- `AvenxApp` now defaults to `reducedMotion: 'respect'`. When the user has
  `prefers-reduced-motion: reduce` enabled, `<transition>` and page-level
  transitions apply their final state immediately and run completion callbacks
  without animating, and live OS preference changes take effect without a
  reload. Pass `new AvenxApp({ target: '#app', reducedMotion: 'ignore' })` to
  restore the previous always-animate behaviour. (#2339)

### Added — `avenx impact` and `avenx why` take a file or directory

- `avenx impact <path>` and `avenx why <path>` answer for every symbol Atlas
  records in a file, or in every file under a directory, with one answer per
  symbol, and `--json` groups the answer by file. A symbol is still looked up
  first, so `/checkout` and every name that resolved before resolve the same
  way, and a path Atlas records nothing in says so instead of reporting an
  unknown symbol. (#2340)

### Added — reactive bar charts

- `@avenx/charts` adds `ChartBar` for vertical or horizontal bars, with grouped
  or signed stacked series and a zero baseline. The new chart supports reactive
  updates, legends, tooltips, and keyboard category navigation.

### Changed — Component event warning details

- `AVX_W82` now lists up to five of a component's own emitted events with a
  count of the rest, or says when the component emits none of its own.
  Close-match suggestions still consider every emitted name. (#2370)

### Added — iframe accessible name warning

- Accessibility warning `AVX_W83` (`iframe-name`) reports iframes without a
  non-empty `title`, `aria-label` or `aria-labelledby`. Dynamic names are
  accepted; frames with `aria-hidden="true"` remain covered by `AVX_W75`.

### Added — `avenx atlas diff` and architecture graphs

- `avenx atlas diff <baseline.atlas.json>` compares the current application
  model against an Atlas baseline, grouping changes into nodes, edges, routes
  and unresolved references. It exits `0` by default and `1` with
  `--fail-on-change` when anything differs; a missing file, invalid JSON or a
  mismatched `atlasVersion` fails with a diagnostic.
- `--graph` renders the model as a diagram on `avenx atlas`, `avenx impact`,
  `avenx why` and `avenx inspect` — a Mermaid flowchart by default, Graphviz
  with `--format dot`, saved with `--out`. `--graph` and `--json` are mutually
  exclusive.

### Added — `avenx trace diff`

- `avenx trace diff <a> <b>` compares two recordings of the same interaction,
  grouped by recorded input and causal parent. Each argument accepts a trace
  id, `latest`, or an exported JSON file.

### Added — `avenx generate test`

- `avenx generate test [<kind>] <name>` adds a colocated test to an existing
  component, page, bridge or guard, leaving the source, stylesheet and
  registrations intact. With one name it selects the kind whose file exists and
  exits `1` (writing nothing) when none exists or the name is ambiguous. It
  accepts `--template`, `--dry-run` and `--force`.

### Added — `avenx doctor --fix` and `--dry-run`

- `avenx doctor --fix` applies mechanical repairs — an unresolved bundle
  reference, a missing Git repository and the like — and reports each one's
  outcome. `--dry-run` previews them without touching the filesystem, and
  `--json` reports `dryRun` and a `repairs` list of `path`, `action` and
  `status`. Repairs never follow symbolic links.

### Added — `avenx check --sarif`

- `avenx check --sarif` writes a SARIF 2.1.0 log to stdout, or to a file with
  `--out <file>` (`-o`), to annotate a pull request with each diagnostic on the
  line it refers to.

### Added — `avenx serve --https`

- `avenx serve --https --cert <file> --key <file>` serves the app, inspector
  and live-reload channel over HTTPS, for testing on other devices on the same
  network.

### Added — `avenx stats` size baselines: `--save`, `--compare`, `--max-increase`

- `avenx stats --save [file]` records a bundle-size baseline and `--compare
  [file]` measures the current build against it, both defaulting to
  `.avenx/size-baseline.json`. `--max-increase <percent>` exits `1` when any
  total (raw, minified or gzipped) grows by more than the given percentage, for
  a CI size gate.

### Added — `--quiet` for `avenx build` and `avenx check`

- `--quiet` (`-q`) suppresses progress, success summaries, asset sizes and CSP
  reports while keeping warnings and errors. It overrides `logging.level` for
  the one invocation without changing the config file; `--json` and `--sarif`
  output are unaffected.

### Added — `avenx generate --no-style`

- `--no-style` writes a component or page without its `.component.css` /
  `.page.css`, for projects that style another way. The generated template has
  no `@css` reference, so it builds without `AVX_W49`.

### Added — Published configuration JSON schema

- `schema/avenx.config.schema.json` ships with the package, so the `$schema`
  reference in `avenx.config.json` resolves and editors validate and complete
  the configuration.

### Changed — `avenx init` refuses to overwrite an existing project (breaking)

- **`avenx init` now refuses to initialize when `avenx.config.json` already
  exists**, before writing any file. **Migration:** pass `--force` to
  reinitialize deliberately, or `avenx init <name>` to create a new project in
  a subdirectory. `--yes` accepts wizard defaults only and does not authorize
  overwriting; a `--dry-run` preview is still available without `--force`.

### Fixed — `data-ax-validate` compares number and range inputs by value

- `min`, `max`, and `same` on an `<input type="number">` or `type="range"` now
  compare the numeric value instead of the length of the value's string, so
  `min:18` accepts 25 and `same:pin` matches a numeric `pin` in state.

### Fixed — Repeated configuration warnings

- `avenx check`, `avenx stats`, and `avenx atlas` now print each configuration
  warning once, like `avenx build` and `avenx doctor`.

### Added — `avenx trace view --filter` and `--component`

- `--filter <text>` keeps the branches of a trace whose lines contain the text,
  ignoring case, and `--component <name>` the branches with nodes of one
  component. Each match stays under the chain that led to it, a line says how
  many nodes matched, `--roots=<n>` counts the roots left after filtering, and
  `--json` still prints the whole trace. (#2316)

### Added — warning for a component event nobody emits (`AVX_W82`)

`<Child @save="..." />` is reported when `Child` never emits `save`. Native DOM events and
events emitted by nested components are not reported. (#2303)

### Added — `overscan` on `<VirtualList>`

`overscan` sets how many rows are rendered beyond the visible ones in each direction, from 0
to 100. The default stays at 5. (#2312)

### Fixed — `<VirtualList>` paging controls

- Previous and Next did nothing when a `page` prop was set. (#2131)
- `show-controls="false"` did not hide the paging bar. (#2132)

### Added — `avenx serve --open [path]`

`--open` (`-o`) opens the browser when the server is ready, at the root or at a given route
such as `--open /orders/4312`. `server.open` in `avenx.config.json` sets a default.

### Added — paths for `avenx check`

`avenx check <paths...>` checks only the given files or directories. Components and bridges
they refer to are still resolved.

### Added — `avenx explain --list`

`--list` prints every diagnostic code, and can be narrowed with `--category`, `--severity`,
`--configurable` and `--search <text>`. With `--json` it prints an array. Every code now has an
explanation. (#1256, #2318)

### Added — `--top` and `--sort` for `avenx stats`, and the contents of the bundle

`--top 10 --sort css` limits and ranks the table of components by `file`, `template`, `css` or
`state`. The report also lists the modules in the last build's main bundle with their sizes,
and the optional runtime parts that were linked. Colocated `*.test.js` files are no longer
counted as components. (#2183)

### Changed — more blocks keep the compiled render path

`<@suspense>`, `<@errorBoundary>`, `<@deadlock>`, `<transition>`, `<VirtualList>` and
`data-ax-ref` no longer make the whole component use the string renderer, so updates touch
only what changed and a build that uses nothing else leaves that renderer out. (#2023, #2133, #2210)

### Changed — smaller CSS output

Neighbouring rules with the same selector are merged in the emitted CSS. (#2161)

### Security — `avenx env` no longer shows parts of a secret

Masked values now have a fixed width and reveal neither characters nor length. (#2209)

### Fixed — diagnostics

- `data-ax-link="#/about"` was read as an expression and reported as an undeclared name
  (`AVX_W03`). (#2283)
- Findings on repeated tags and on `<@deadlock>`, including `AVX_W35`, now point at the right
  line of the source file. (#2160)
- `AVX_W87` warns about `data-ax-for` on an element other than `<template>`, where it has no
  effect. Use `<@for>`.
- `AVX_C16` and `AVX_R10` explain the conflict they report more clearly. (#2179, #2185)

### Fixed — plugins

- `@avenx/vite` compiled every `.html` file that was not a page, which broke builds with more
  than one HTML entry. Only `*.component.*` files are compiled as components.
- `@avenx/vite` prints its banner and hot-update log only with `debug`. (#2136)
- `@avenx/persistence` reports the error of a failing bridge `setup()` directly. Unknown
  options in `persist()` and `app.use(avenxPersistence)` are now refused instead of ignored;
  correct the name if a typo surfaces. (#1798)

### Fixed — `avenx destroy` and `avenx generate`

- `avenx destroy page` also deletes the page's test file. (#2180)
- `avenx generate component` no longer adds an `app.mount()` call to an application with a
  router, where it had no effect. (#2164)

### Added — `VirtualList.scrollToIndex`

- `scrollToIndex(index, { align })` brings a row into view, in paginated lists too. (#2290)

### Changed — `avenx check` separates warnings from errors and adds `--max-warnings` (breaking)

- **`avenx check` now exits `0` on warnings when no errors are present**,
  matching `avenx build` and standard linters. Errors still exit `1`, and
  `--strict` / `--strict-a11y` continues to exit `1` on accessibility warnings.
  **Migration:** CI pipelines that depended on `avenx check` failing on any
  warning should pass `avenx check --max-warnings 0` (or promote specific
  codes to `"error"` under `warnings` in `avenx.config.json`).
- **Added `--max-warnings <n>` (and `--max-warnings=<n>`)**: fails with exit
  code `2` when `warningCount > n` and there are no errors (`1` still takes
  precedence when errors exist). In `--watch` mode, `--max-warnings` controls
  the colour of the per-run summary line (red when exceeded, yellow when
  warnings remain within budget, green when clean) rather than exiting.
- **`--json` output** adds `maxWarnings`, `warningBudgetExceeded`, and
  `exitCode` alongside `valid`, `errorCount`, `warningCount`,
  `blockingWarningCount`, and `diagnostics`.

### Added — `app.hasBridge()` and `app.getRegisteredBridges()`

`app.hasBridge(name)` says whether a bridge is registered under `name`, so code
that registers ad-hoc shared state can check first instead of letting
`app.registerBridge()` throw `AVX_R10`. It returns `false` for a name that is not
a string, and it reads only the registry, so a `bridge()` instance's `setup()`
does not run. `app.getRegisteredBridges()` returns the registered names, like
`getRegisteredComponents()` and `getRegisteredPages()`. The `AVX_R10` remedy and
troubleshooting row now point at `hasBridge` instead of `name in app.bridges`.

### Fixed — `AVX_W01` names a configuration key that exists

`AVX_W01` told developers to raise `build.bundleBudget`, which is not a
configuration option, and the documented example produced an unknown-option
warning. The supported key is the top-level `bundleSizeWarningKb` (default
600, KB). It is now listed in the configuration reference, the JSON schema and
the `AVX_W01` remedy. Migration: replace `"build": { "bundleBudget": { ... } }`
with `"bundleSizeWarningKb": <KB>`. The separate JavaScript and CSS limits in
the old example were never applied; the single limit applies to both.

### Fixed — `AVX_W01` fired on every development build

The bundle size budget now applies to production builds only. A development
bundle carries the expression interpreter and is over the default budget even
for a new project, so `"AVX_W01": "error"` also stopped `avenx serve`, `avenx
watch` and `avenx build --dev` from running. Asset sizes are still printed.

### Fixed — directive hook aliases were silently inert

`app.directive()` now honours the documented `bind` / `update` / `unbind`
aliases for `mounted` / `updated` / `unmounted`. A standard hook still wins
when both are present.

### Added — editor APIs for the language server

Everything the language server knows about Avenx now comes from
`avenx-core`, so the editor and `avenx build` cannot disagree. Every API reads
only the text it is given and never throws on broken input.

- **`checkSource(source, options)`** (`avenx-core/tooling`): checks one
  unsaved file in memory with the validation `avenx check` runs for a unit --
  front-end, template, contract, accessibility, tag naming and style checks,
  with severity overrides from the configuration. It reports every independent
  problem instead of stopping at the first, reads nothing from disk when given
  the configuration, component names and companion stylesheet, and writes and
  logs nothing. Codes that need the whole project are listed in
  `PROJECT_DIAGNOSTIC_CODES` and stay in `avenx check`. Internally
  `compileUnit` now reads its files and hands the text to `compileSource`.
- **End positions on diagnostics.** Records carry optional `endLine` /
  `endColumn` (1-based, exclusive, UTF-16), and SARIF output carries
  `region.endLine` / `region.endColumn`. Set for unknown tags, attributes,
  event handlers, `data-ax-*` directives, `{{ }}` and other expressions,
  `<@if (…)>` / `<@for …>` headers and declarations. `CompilerError` and its
  subclasses accept `endLine`/`endColumn`, `endIndex`, or `index` + `length`.
  The schema is published as `avenx-core/schema/diagnostic.schema.json`.
- **`outline(source, options)`** (`avenx-core/tooling`): declarations (state
  keys with values, computed values, actions, resources, the contract with the
  props, events and slots a component uses, provide/inject), the template as a
  tree of elements, component tags and `<@…>` blocks, every template
  expression, and the `@css` / `@global` blocks of a stylesheet, all as
  half-open UTF-16 offset ranges. Atlas's declaration lines are now derived
  from the same ranges.
- **`avenx-core/language-metadata.json`**: declarations, control-flow blocks,
  directives, events, event modifiers, style blocks and every diagnostic code
  with its summary, causes and remedies, generated from
  `lib/core/language/vocabulary.js` and the diagnostic catalogue
  (`npm run generate:language-metadata`, also run by `prepack`).
  `templates/vscode/avenx.html-data.json.template` is generated from it and
  gains `provide`, `inject`, the `<@static>` / `<@isolated>` / `<@pure>` /
  `<@deterministic>` blocks, `data-ax-ref`, `@defer when`, `@fallback as` and
  the `unconditional` / `always-render` contracts.

### Fixed — `avenx trace export` wrote a test that could not run

- The file `avenx trace export` writes now runs under Vitest, the runner its
  header and the command's closing line name. It used to fail at load with
  `TypeError: The URL must be of scheme file` and, past that, contained no
  test, so Vitest rejected it. The export is now a `describe` / `it` file that
  uses `expect`, resolves the component from `import.meta.dirname`, and
  prints nothing of its own. A recording that no longer replays still fails
  the test, with the `AVX_R27` divergence in the runner's output. Tests
  exported earlier are not rewritten: export them again with `--force`.

### Fixed — `avenx stats` reports the gzipped size of the file the build emits

`avenx stats --save` and `--compare` gzipped a re-minified copy of each asset, so
the gzipped figure could be well below the real transfer size (25% for a scaffolded
stylesheet) and disagreed with `avenx build`. It now gzips the emitted file.
Size baselines are version 2: a baseline saved by an earlier build is rejected
with a message to run `avenx stats --save` again, so `--max-increase` never
compares numbers measured two ways.

### Fixed — `AvenxError.componentName` no longer reports an unrelated argument

`componentName` returned the third value of the message (a size, an error string,
a file path) for almost every diagnostic. It now holds a component name or `null`.
If you grouped or filtered errors by `componentName`, errors that do not know their
component now report `null`. Pass `{ componentName }` in the location options to set it.

### Fixed — keep-alive no longer discards the page you navigate to

- With `keepAliveLimit: N` and a cycle over N+1 keep-alive routes, the page you
  navigated to could be evicted and rebuilt, losing its state on every lap. It
  is now restored from the cache with its state intact (#2181).

### Fixed — inline validation messages on rules without an argument

- `required:Password is mandatory` now shows that message. For `required`,
  `email`, `numeric`, `number`, `alpha`, `alphanumeric` and `url` the text was
  read as an argument and the default message was shown. `required::message`
  keeps working (#2158).

### Fixed — diagnostics point at the line the developer wrote

- **Template diagnostics were located in the derived template**, which has the
  component's declarations, imports and comments removed. In any component
  with a `<state>` or `<action>` above its markup, `avenx check`, the dev-server
  overlay and SARIF reported template findings (AVX_W03, AVX_W46, the
  accessibility warnings, …) on the wrong line. They are now located in the
  component file.
- **AVX_W46 and the accessibility warnings underlined one character short**
  (`<di` for `<div>`): the element's position is its `<`, but the length was
  the tag name's. The span now covers `<` and the name, in the compiler and in
  the ESLint accessibility rule.

### Added — code splitting by page

With `"codeSplitting": true`, or `avenx build --code-splitting` (`--split`), each page becomes
its own file in `dist/pages/`, which the browser loads on the first visit. Pages, and layouts
used by routes, can also be registered as functions that import them, with an optional
loading placeholder. It is off by default. (#132)

### Added — `<provide>` and `<inject>` in single-file components

`<provide> theme setTheme </provide>` offers values to all descendants, and
`<inject> theme setTheme </inject>` reads them. `<inject currentTheme="theme" />` renames a
value. (#1997)

### Added — build errors in the browser during `avenx serve`

A failed rebuild is shown over the page with its code, file, line and source excerpt, and
disappears with the next successful build. Warnings appear in a panel that can be closed, and
uncaught runtime errors are shown too. Turn it off with `--no-error-overlay` or
`server.errorOverlay`. (#1173)

### Added — component tree and timeline in the inspector

`/__avenx-inspect` shows the mounted components with their state and props, and a limited
history of updates with their cause. (#1181)

### Changed — `avenx serve` and `avenx watch`

- A change to CSS alone replaces the stylesheet without reloading the page.
- `index.html`, `avenx.config.json`, `package.json` and project templates are watched too.
  Other files in the project root, such as logs, no longer cause a reload.
- With `--host 0.0.0.0`, the addresses other devices can open are printed. (#1913)
- Build warnings stay visible after the reload that follows the rebuild. (#2135)

### Added — accessibility checks for templates

`avenx check`, `avenx build` and the ESLint rule `templateAccessibilityRule` report:

| Code | Reported |
|---|---|
| `AVX_W65` | An image without `alt` |
| `AVX_W66` | A click handler on an element such as `<div>` without a role or keyboard handler |
| `AVX_W67` | A link without `href` |
| `AVX_W68`, `AVX_W69` | A form control without a label, a button without a name |
| `AVX_W70` | A positive `tabindex` |
| `AVX_W72`, `AVX_W73`, `AVX_W74` | An unknown ARIA role, an unknown ARIA attribute, an invalid ARIA value |
| `AVX_W75` | A focusable element with `aria-hidden="true"` |

(#1171, #1648)

**Migration:** existing projects may get new warnings. They do not fail a build; each can be
turned off under `"warnings"`.

### Added — `warnings` by category and rule name

`"warnings"` in `avenx.config.json` also accepts a category such as `"accessibility"` and a rule
name such as `"img-alt"`. A code wins over a rule name, and a rule name over a category. A key
that names no warning is reported instead of ignored.

### Added — new warnings for mistakes that used to be silent

| Code | Reported |
|---|---|
| `AVX_W71` | A name starting with `$` that is not an injected helper, such as `$destroy` without `this.` |
| `AVX_W77` | `data-ax-static`, `data-ax-key` or `data-ax-skip` written by hand |
| `AVX_W78` | An entry file that mounts nothing and starts no router |
| `AVX_W79` | An unknown trigger in `<@defer when="...">`, which falls back to `idle` |
| `AVX_W80` | `process.env.X` without the `AVX_PUBLIC_` prefix, which throws in the browser |

### Added — several triggers for `<@defer>`

`<@defer when="visible; interaction; timer(4000)">` shows its content at the first trigger and
cancels the others. An empty or repeated entry, or an expression in the list, fails the build
with `AVX_C34`. Triggers are also cancelled when the component unmounts.

### Added — `scaffold` defaults and new `avenx init` options

- `scaffold.test`, `scaffold.style` and `scaffold.template` in `avenx.config.json` set defaults
  for `avenx generate`. Flags override them. (#1909)
- `avenx init <name>` creates the project in a new directory. (#1858)
- `avenx init --git` creates a repository with a first commit. (#1911)
- The scaffolded `.gitignore` contains `.env` and `.avenx/traces/`.

### Added — `--json` for `avenx inspect`, `avenx env` and `avenx doctor`

All three print one JSON document. `avenx doctor` also checks `$schema` in
`avenx.config.json`, and `--fix` repairs it. (#1801, #1836, #1999)

### Changed — `avenx destroy` refuses to break other files (breaking)

It lists the files that still use the component, page, bridge or guard and exits `1` without
deleting anything. **Migration:** remove the references first, or pass `--force`.

### Changed — other CLI behaviour

- `avenx format --dry-run` lists the files it would change; it used to write them.
- `avenx clean --dry-run` no longer deletes the build output. (#1894)
- `avenx generate` fails when the template named with `--template` does not exist. (#1896)
- An invalid flag value is reported in one line instead of a stack trace. (#1898)
- `avenx format` and `avenx doctor` accept `--no-color`.
- Scaffolded files pass `avenx format --check`.

### Security — a route guard given as a name is no longer ignored

With `guards: ['AuthGuard']` the route used to be open to everyone. The name is now looked up
among the registered guards, and an unknown name denies the navigation. `AVX_W76` reports
guards written as a string; pass the class instead. (#1769)

### Security — blocked URLs in `data-ax-html`

The sanitizer follows the same URL rules as bound attributes and reports what it removes as
`AVX_W45`. An SVG `data:` URL on an `<img>` is now removed as well. (#1982)

### Changed — state the template does not use no longer causes a render

Changing state that neither the template nor a rendered computed value reads skips the render.
`onUpdate` does not run for such a change. (#1167)

**Migration:** if a component relied on the extra render, add `<contract unconditional />`.

### Changed — the router is only linked when it is used

A production build without pages, guards or router calls leaves the router out.

**Migration:** with another bundler, or when a router API is reached through a computed name,
add `import 'avenx-core/runtime/router';`. Without it, `AVX_R39` is raised.

### Changed — `data-ax-bind` keeps the type of the value

Number and range inputs write a number, or `null` while the field is empty or incomplete, and a
multiple select writes an array. (#1724)

**Migration:** these controls used to write a string. Remove conversions such as
`Number(state.age)` where `null` must not become `0`.

### Changed — `info` in error handlers

For an error in an event handler, `onErrorCaptured` and the application's error handler receive
`eventHandler` or `eventHandler:<action>` instead of the source of the handler. (#1788)

### Added — runtime additions

- `flush: 'pre' | 'post' | 'sync'` on watchers decides whether they run before or after the DOM
  update, or at once. It was documented but had no effect. (#1979)
- `this.el` is an alias for `this.$element`. (#1980)
- `$refs`, `$element`, `$slots`, `$router` and `$app` can be used without `this.` in templates and
  actions. (#1659)
- `maxDepth`, `action` and `isolated` on `<@deadlock>` now take effect. With
  `action="fallback"` the fallback appears without further code. (#1254)
- A route's `children` can share a `layout` given as a page name or a component class; `layout`
  was documented but ignored.
- `Resource`, `isReactiveTarget`, `formatMessage`, `setExpressionCacheCapacity` and the
  inspector functions `getInspectorData`, `buildComponentTree` and `getTimeline` are exported
  from `avenx-core/runtime`, and the `runtime/*` paths have type declarations.

### Added — bundler and compiler

- JSON files can be imported.
- Entries in `alias` are applied to imports in all modules. (#1712)
- `.component.js` files are compiled anywhere under `src/`, not only in `src/components/`.
- `import.meta` is reported as `AVX_C33`, and `node:` modules and paths such as `fs/promises` as
  `AVX_C17`.
- `sourcesContent` and `expressionCacheCapacity` were accepted but had no effect; they do now.

### Fixed — error messages name the place

`AVX_R08` and the warnings for failing directives name the component, the expression and its
position, also in production. `AVX_R09` names the action. A rejected async action is now
reported as `AVX_R09` or `AVX_R12` instead of being lost. `AVX_R37` explains that a component
cannot render without a DOM. `AVX_R17` names a plugin that fails to install, and `AVX_R38` a
component skipped because the one around it is not mounted. (#1178, #1617, #1757, #2041)

### Fixed — rendering

- `<@for [key, value] in source>` over an object or a Map, and `<@for i in 5>`, rendered empty
  or not at all in compiled templates.
- `<@suspense>` and `<@errorBoundary>` replace only their own content with the fallback, not the
  whole component. `<@suspense>` also reacts to a pending value in a `<@for>`. (#2019)
- Components inside one mounted with `app.mount()` are mounted.
- `data-ax-validate` results are rendered on the first render.
- Page transitions work in builds without the string renderer. (#1796)
- `<VirtualList>` rendered no rows when its items came from a nested component's props. (#1749)
- `<@defer>` with `visible` or `interaction` works without a placeholder. (#2043)

### Fixed — events

- `@keydown.enter.prevent` cancelled every key in compiled templates. Key filters are now
  checked before `.prevent` and `.stop`, and system keys such as `.ctrl` are respected.
- A `.passive` handler no longer disables `.prevent` on other elements for the same event.

### Fixed — expressions and actions

- `const [first] = args` in an action was compiled to the wrong code. (#2060)
- A template literal with a brace inside a string, such as `${open ? "}" : ""}`, failed to
  compile.
- A `<resource>` body with several statements is used as written.
- A `<state>` value that looks like code but is not in brackets is reported as `AVX_W51`.
  (#2126)
- `<state>` and `<computed>` with a body fail with `AVX_C35`; the body used to be dropped. (#2100)

### Fixed — routing

- Global `beforeEach` guards also run for the first route. (#1778)
- With two applications or routers on a page, each page is registered with the application
  whose router names it, duplicate patterns are only reported within one prefix, and a router
  ignores addresses outside its prefix without a warning. (#1813, #1814, #1815)

### Fixed — styles

- `@media` and other at-rules at the top level of `<@css>` were dropped. They are kept in order.

### Fixed — Atlas

- Props bound with `:`, dynamic attributes and `<@defer when>` count as reads of state. (#1725)
- Routes are listed per router, and guards are found by class name instead of file name. (#1770,
  #1816)
- A graph shows one arrow per relationship. (#2045)

### Fixed — testing and traces

- `AvenxMock.createMockBridge()` works on a copy of a real bridge, and
  `AvenxMock.createMockRouter()` no longer replaces the other routers. (#1779, #1780)
- Traces with redacted values can be replayed without a false divergence. (#1766)
- A bridge whose `setup()` fails still updates the templates that read it.

### Added — the official plugins can be published

- **A release now publishes `@avenx/i18n`, `@avenx/persistence`,
  `@avenx/charts` and `@avenx/vite`** (`publish-plugins` in
  `npm-publish.yml`), after `avenx-core`, with provenance and public access.
  None of them has been on npm so far; every guide opened with an
  `npm install` that returned 404. Until the first such release, the guides
  explain how to pack the core and the plugin from a checkout.
- **The plugins are versioned in lockstep with `avenx-core`** and require
  `avenx-core` `^` their own version. They move from `0.1.0` to the core
  version (`1.0.0-rc.1` in this tree). The previous peer range, `>=0.4.0`, did
  not match any `1.0.0` prerelease, so installing a plugin next to
  `avenx-core@rc` failed with `ERESOLVE`. `npm version` now syncs the plugin
  manifests (`scripts/sync-plugin-versions.js`).
- **`avenx-core/integration`**: the compiler pieces a build-tool plugin needs
  (`ComponentParser`, `StyleProcessor`, `BuildError`, `AvenxErrorCodes`, the
  source-map writers, `runtimeImportStatement`), with type declarations.
  `@avenx/vite` imports them from here.
- **Type declarations for `@avenx/vite` and `@avenx/charts/preprocessor`.**

### Fixed — the plugins would not have worked once installed

- **`@avenx/vite` imported the compiler as `../../../lib/compiler/…`.** That
  path exists only in this repository. In an installed package it points
  outside `node_modules`, so the plugin would have failed at its first import.
- **`@avenx/i18n`, `@avenx/persistence` and `@avenx/charts` broke every Vite
  build.** They tried `import('avenx-core/runtime')` and fell back to
  `../../../lib/core/index.js`. Vite resolves both statically and failed with
  `UNRESOLVED_IMPORT`. Each now imports `avenx-core/runtime` statically, which
  also drops a top-level `await`. In the repository, the specifier resolves
  through a link `scripts/link-plugin-core.js` creates (run by `prepare`,
  `pretest` and `test:plugins`).
- `test/system/packageIntegrity.test.js` now packs each plugin. It checks the
  exports, types and `dist/`, and walks the shipped import graph, so an import
  that resolves only in a checkout fails the test suite.

### Changed — the published package has no dependencies

- **`acorn` is no longer a dependency.** `"dependencies"` is now empty, so
  `npm install avenx-core` installs Avenx and nothing else. The runtime never
  had a third-party dependency; the compiler did, because it parsed JavaScript
  with acorn in four places — the action compiler (`codegen/actions.js`), the
  `csp.strict` scan (`bundle/validate.js`), the component reader
  (`ComponentParser.js`) and the declaration reader (`parser/declarations.js`).

  All four now use `lib/compiler/parser/js/`, an ECMAScript parser the project
  owns: a re-windable tokenizer and a recursive-descent parser producing ESTree
  nodes with source offsets, which is what the action compiler needs since it
  rewrites bodies by offset. It refuses what it does not model, with a file and
  a position, rather than guessing — the same compile-or-refuse rule the rest of
  the compiler follows.

  Nothing about compiler behaviour changed. Generated action source is identical
  body for body, and the error codes, messages and positions are the same;
  `test/unit/actionCompilerParserSwap.test.js` records that output so it cannot
  drift. acorn stays as a development dependency and is still the authority on
  what JavaScript is: `test/unit/jsParserDifferential.test.js` parses the whole
  repository — including the built bundles — plus thousands of generated and
  deliberately damaged sources with both parsers, and fails on any disagreement
  about the tree, the offsets, or the refusal.

  `test/system/noRuntimeDependencies.test.js` keeps the property from being lost
  again: it fails if a dependency appears in the manifest, if the lockfile
  resolves anything that is not development-only, or if a file that ships
  imports a bare specifier that is not a Node builtin.

### Added — warnings for slots, routes, computed values and environment variables

| Code | Reported |
|---|---|
| `AVX_W57` | An assignment to `this.x` that is not declared in `<state>` and so does not update the page |
| `AVX_W58` | An `@def` variable in a stylesheet that is not defined |
| `AVX_W59` | A route pattern declared twice; the last one applies |
| `AVX_W60` | `process.env.AVX_PUBLIC_*` without a value, which becomes `undefined` |
| `AVX_W61` | An unknown event modifier such as `.prevnt` |
| `AVX_W62` | Content for a slot the component does not have |
| `AVX_W63` | A plain JavaScript module saved as `.component.js` |
| `AVX_W64` | Computed values that depend on each other in a circle |

`<@for>` rows with the same key (`AVX_W20`) and side effects in the actions of a `pure` or
`deterministic` component are now reported in compiled builds too. (#1455, #1456, #1462, #1470)

### Added — `--layout` and `--style` for `avenx init`

`avenx init --layout routing --style sass` chooses the template and the CSS preprocessor without
the wizard.

### Security

- Names passed to `avenx generate` are checked, so `../` cannot write outside the project. (#1458)
- Configuration values shown in the inspector can no longer break out of its script.

### Fixed — runtime

- `user?.profile.name` is `undefined` when `user` is missing, as in JavaScript. It used to throw.
- A router with the prefix `/widget` no longer claims `#/widgets/list`.
- Values computed from the query string update when the page was first opened without one. (#1524)
- Rows with a duplicate key in `<@for>` no longer pile up in the page.
- Custom directives run in compiled templates, and other `data-ax-*` attributes are kept. (#1574)
- `<template slot="header">` and scoped slots work in compiled templates.
- `<VirtualList>` renders only the visible rows in a compiled application. (#1583)
- Transition hooks declared as an `<action>` run, and `onErrorCaptured` of a nested component is
  respected.
- `html` and `SafeHtml` can be used in actions.
- `app.onWarn()` is called for runtime warnings.
- Replacing `this.state` as a whole is reported as `AVX_R16`.

### Fixed — tooling

- `process.env['AVX_PUBLIC_X']` is replaced like the form with a dot.
- `avenx format` no longer fails when a project lacks one kind of file, and works on Windows.
- `avenx <command> --help` shows help instead of running the command.
- `avenx init` reads answers from piped input. An existing `package.json` without a
  `type` gets `"type": "module"`.
- `avenx doctor` checks every section of the configuration for unknown keys, and warns when
  `index.html` does not load the bundle. (#1350)
- The Prettier plugin keeps `<@if>` chains and the bodies of `<action>`, `<computed>` and
  `<resource>`.
- Other bundlers no longer remove parts of the runtime that are needed (`sideEffects`).
- The standalone builds of `@avenx/i18n` and `@avenx/persistence` work beside an application
  bundle. (#1558)
- `AVX_W24` is printed once for each missing preprocessor.

### Fixed — found by an adversarial pass over the release candidate

A second review followed the documentation literally, built a realistic
application, and compared development against production. It found defects the
first pass and the whole test suite had missed.

- **A component nested inside a component did not mount** when its host
  appeared during an update rather than at first render. The page's mount pass
  collects `[data-avenx-comp]` hosts before its children have rendered, so one
  pass reached one level; deeper levels arrived only when another pass happened
  to run. The common shape — fetch in `onMount`, render a list of components
  that contain components — silently lost all of its inner content, with a
  clean build, a passing `avenx check`, an empty console, and development and
  production agreeing with each other. No fixture in the suite nested a
  component inside a component, which is why 156 browser tests said nothing.
- **Every nested reactive object claimed its component's computed properties.**
  One proxy handler serves the root state and every object inside it, and the
  computed traps did not ask which object they were answering for. So
  `Object.keys(state.query)` listed computed names, `JSON.stringify(state.form)`
  serialised computed values into a request, and `state.query.total` returned
  the component's `total`. Templates never showed it, because they read
  computeds off the root where they belong.
- **`this.$router` did not exist.** The routing guide documents
  `navigate()`, `back()`, `forward()` and `go()` on it, and the routing
  tutorial uses it for programmatic navigation; every one of those examples
  threw. It is now implemented, and declared in the type surface.
- **Route parameters were reported as undeclared.** A page routed as
  `'/profile/:id'` receives `id` as state, but the template validator only read
  `<state>`, so `{{ id }}` raised `AVX_W03` and `avenx check` exited 1 — the
  documented feature failing the documented CI command on correct code.
- **`wildcard` was reported as undeclared.** The same fix above covered `:param`
  routes but missed `*`: the router captures a pattern's `*` — a segment
  wildcard like `'/docs/*'` or the catch-all `'*'` — into `params.wildcard` and
  assigns it into state like any parameter, but the validator did not know, so
  the routing guide's `{{ wildcard }}` example still raised `AVX_W03`. The
  validator now declares `wildcard` for the page a wildcard route names.
- `AVX_W07` fired when a page was registered again with the *same* class, which
  overwrites nothing. The routing tutorial tells the reader to register pages by
  hand while the compiler already does, so following it logged one warning per
  page on every load.
- `avenx init my-app` discarded the name and scaffolded into the current
  directory, exiting 0 — the routing tutorial opened with exactly that command.
  It now creates the project in `./my-app`.
- `AVX_W24` now names both the configured CSS preprocessor and the npm package
  to install. A `style.preprocessor` value of `"scss"` points users at `sass`
  with an install command instead of telling them to install a nonexistent
  `scss` package.

### Added — found by the same pass

- `AVX_W56` reports a component a template renders that the application never
  registers. Pages are registered by the compiler and components are not, so a
  hand-written `main.app.js` silently loses them; the runtime renders an empty
  element and says nothing until the page is opened.

### Fixed — documentation that did not survive being followed

- The installation page required Node 18 in one paragraph and recommended v16
  two lines later, with v16 in its requirements table. The CLI exits 1 below 18.
- The routing tutorial's login step could never succeed: it branched on
  `username === 'admin'` with no input on the page.
- Its profile page copied a query parameter into state inside `onMount`, so the
  sub-nav links it tells the reader to add changed the URL and nothing else.

### Fixed — the scaffolded first run

The path a new user takes — `avenx init`, `avenx generate page`, `avenx build`,
open the page — produced a blank screen, a successful build and a silent
console. Four separate defects met there, each individually invisible.

- A route pattern was compiled exactly as written while the URL hash was
  normalised to `#/path`, so only a pattern spelled `#/…` could ever match.
  `''`, `'/'` and `'/about'` matched nothing, silently. The scaffolded routing
  template declared the root twice (`'': 'Home'` beside `'#/': 'Home'`), and
  every fixture copied the habit, which is why a green suite never noticed. All
  four spellings now resolve to the same route, as the compiler's own model
  already assumed.
- A bare `#`, which any `<a href="#">` leaves in the URL, matched no pattern and
  fell through to the wildcard. It now resolves to the root.
- `AVX_W53` reports an application whose pages no route names and no
  `mountPage()` call mounts. `avenx generate page` now prints the route line to
  add instead of saying the page "will be automatically registered and routed if
  you update src/main.app.js", which said both that nothing was required and
  that something was.
- The page scaffold shipped `.page-container { … }` with `class="page-container"`.
  An Avenx style block is a name attached with `@css`, not a CSS selector, so
  every generated page carried a stylesheet that emitted nothing. The component
  scaffold beside it had always been correct.

### Fixed — diagnostics that were wrong rather than missing

- `<@if>` and `<@elseif>` conditions were never walked, so a typo in a condition
  compiled clean (`AVX_W03` fires for an interpolation but did not for a
  condition), and state read only by a condition was reported by `AVX_W40` as
  "read nowhere in the application".
- Attributes were located with a regular expression that ends a tag at the first
  `>`. In `<div title="a > b" @click="go()">` the handler was invisible, so
  `AVX_W41` claimed the action it calls is never invoked. The shared template
  walk now reads the markup lexer, as the other front-end passes already did.
- `AVX_W51` and `AVX_W52` were reported in `avenx check --json` against a file
  called `config.js` — a path that exists in no project — because the recovery
  matched `config.js` inside the `avenx.config.json` named in their own remedy
  text. Both now name their template, and no diagnostic is attributed to a file
  the search invented.
- `AVX_W01` weighed source maps against the bundle budget, so every development
  build warned about `bundle.js.map` by default and a project escalating
  `AVX_W01` to `"error"` could not run one at all.
- An error that an `onErrorCaptured` hook claimed by returning `false` was
  logged at error level exactly like one nothing handled, so the console could
  not tell a handled failure from an unhandled one. The `AVX_R09` and `AVX_R12`
  diagnostics of a claimed error are now written at debug level and name the
  component that claimed it; an unclaimed error is still logged at error level.
- `AVX_C21` on an `<action>` or `<resource>` body told the developer to move the
  code into an `<action>`, which is where it already was, and `AVX_W48`,
  `AVX_C27` and `AVX_C31` called an action body ordinary JavaScript without
  qualification. A body runs through the same sandbox as a template expression,
  so `__proto__`, `constructor` and `prototype` are refused there too. `AVX_C21`
  now gives advice that fits a body, `avenx explain AVX_C21` covers both cases,
  and the components, events, template expressions and deployment pages say
  that a body cannot read those keys. The single-file `onErrorCaptured` example
  in the component reference read `constructor.name` and could not build; it
  now reads `$logContext.componentName`.

### Fixed — silent failures elsewhere

- A tag whose earlier attribute contains `>` no longer hides what follows it:
  `<slot :label="a > b ? x : y">` now reaches the slot, a scoped slot with such
  an attribute is still recognised as one, and `:[name]="val"` still resolves on
  `<div title="a > b" :[name]="val">`. The last was data-dependent — the `>`
  could come from any rendered value — so a template that worked in development
  broke on the first record containing a greater-than sign.
- `initRouter` replaced the router without destroying the old one, leaking a
  navigation listener per call and leaving every abandoned router handling hash
  changes into the same target.
- The working-tree guard read the process's directory rather than the project,
  leaked git's `fatal: not a git repository` to the terminal, and exited 0 when
  declined — so a declined `avenx build` reported success having built nothing.
- An unrecognised command printed the help text and exited 0, so `avenx buidl &&
  deploy` deployed.
- A transition whose active class gives its properties different lengths, such
  as `opacity 100ms, transform 800ms`, ended on the first `transitionend`: the
  faster property took the `-active` and `-to` classes off while the slower one
  was still running, and the element jumped to its final value. The sequence now
  ends with the property that finishes last, entering and leaving, and an end
  event from a child element no longer ends its parent's transition. The
  fallback timeout is unchanged.
- A `<template slot="header">` without `data-slot-props` rendered an empty
  `header` outlet in a template that is not compiled: the runtime projected the
  `<template>` itself, whose content is inert, and the outlet counted as filled,
  so its fallback was hidden too. The runtime now unwraps the template as the
  compiled path already did, so its children fill the slot (a child with its
  own `slot` goes there), and an empty one leaves the fallback. The components
  guide now shows a parent filling a named slot, with an element and with a
  `<template>`.

### Added

- **CSP-strict builds** (`"csp": { "strict": true }`, or `avenx build
  --csp-strict`). A production build already needs no `script-src
  'unsafe-eval'`; a development build carries the expression interpreter, which
  is the framework's last `new Function`. The option declines it, so a project
  whose deployment forbids `'unsafe-eval'` — a browser extension, a hardened
  Electron renderer, a staging environment mirroring production headers — can
  develop under the same policy it ships under. It also parses the emitted
  bundle and refuses it if `eval`, the `Function` constructor or a `with`
  statement survived anywhere in the graph, including in a dependency.

  Off by default, and the default build path is byte-identical to before the
  option existed. A strict development bundle is about 80 KB smaller (18 KB
  gzipped) for an `avenx init` project, having linked one module fewer; a
  production bundle is unchanged. New diagnostics: `AVX_C31` (an expression that
  did not compile, which a strict build refuses in development too) and
  `AVX_C32` (the emitted bundle can still evaluate source). Both ship their
  message text in the runtime's error table, as every other compiler
  diagnostic does, which costs a production bundle about 1 KB raw and 370 bytes
  gzipped.
- Every build now prints the Content-Security-Policy its output can run under,
  including the `style-src 'unsafe-inline'` that runtime-mounted component
  stylesheets need and the `Avenx.styleMountManager.setCspNonce()` call that
  replaces it. The deployment guide has the per-mode table; it previously
  described `script-src` only.
- `AVX_W53` (no reachable page), `AVX_W54` (unterminated interpolation, which
  was rendered to the page as literal text), and `AVX_W55` (a style block no
  template names), each with a catalogue entry.
- `avenx check`'s exit codes are documented: it fails on a warning, which
  `avenx build` does not.
- The Quick Start tutorial's stylesheet used CSS selectors and class attributes
  throughout, which produces no styles at all. It is corrected, and the
  documentation's stylesheet samples were swept for the same mistake.

### Behaviour changes and migration

| Change | Migration |
|---|---|
| `avenx init <name>` creates the project in `./<name>` instead of ignoring the name | To set up the current directory, run `avenx init` without a name |
| `AVX_W56` may appear on an existing project | Register the component, or silence the code |
| `this.$router` now exists | None; it previously threw |
| `''`, `'/'` and `'/about'` route patterns now match | None. They previously matched nothing; a table declaring the root twice still works |
| An unrecognised command exits 1 | Fix the typo; the message names the closest command |
| Declining the working-tree prompt exits 1 | Pass `--force`, or commit first |
| `AVX_W53`/`AVX_W54`/`AVX_W55` may appear on an existing project | Each is a warning and silenceable with `"warnings": { "AVX_W55": "off" }` |
| `AVX_W01` no longer counts source maps | None, unless a build relied on failing there |
| `csp.strict` is validated as a boolean | None; the option is new and off by default. A non-boolean value is refused rather than read as truthy |
| `data-ax-html` renders sanitized markup from a plain string instead of escaped text | To show markup as text, use `{{ value }}` |
| A top-level `@keyframes` (or `@-webkit-keyframes`) inside `<@css>` is renamed to `<name>-<scopeHash>`, as a nested one already was. A reference from outside that stylesheet, such as an inline `style` attribute, `<@global>` CSS or JavaScript, no longer resolves to it | Declare the `@keyframes` in `<@global>` to keep its global name (`<@global>` is not renamed), or keep the reference inside the same `<@css>` stylesheet, where it is rewritten |
| An `<action>` or `<resource>` with no `name` attribute, or an empty one, fails the build with `AVX_C35`. It used to build and drop the block, a resource's fetch included | Give it the name the template uses, for example `<action name="clearStorage">` for `@click="clearStorage()"` |
| A production build no longer emits `data-ax-deadlock-loc` on a `<@deadlock>` boundary, and a development build names the file relative to the project (`src/pages/home.page.js:3:3`) instead of by its absolute path. Nothing at runtime read the attribute | None. To find a boundary from the DOM, use a `--dev` build |
| `@click.capture` handlers now run before the bubble-phase handlers of their descendants, outermost ancestor first, as the modifier documents. Previously they ran in bubble order | If a `.capture` handler relied on running after its children, move that logic into a bubble handler (`@click`) on the same element |

### Fixed — compiler correctness

- The template front-end no longer reads expression or attribute content as
  markup. `@css`, `data-ax-bind` and comment stripping were applied with regular
  expressions that ended a tag at the first `>`; a handler such as
  `@click="count > 3 ? a() : b()"` silently produced a component that rendered
  blank in production. All front-end passes now share one markup lexer.
- An unclosed `<action>` or `<resource>` reports `AVX_C26` with a location
  instead of crashing the build with a bare `TypeError`.
- `new Date(0)`, tagged templates, shorthand properties (`{ count }`) and
  destructuring assignment targets are rewritten correctly in action bodies;
  each was silently miscompiled.
- `<@for item="user" in="users">` and `<@loading>` inside `<@defer>` compile to
  render programs instead of falling back to the string renderer.

### Fixed — build reliability

- A production build now fails with `AVX_C27` when it contains an expression it
  cannot execute, instead of succeeding and throwing in the browser.
  Development still builds, reporting `AVX_W48`.
- `<state>` initialisers written as JavaScript object or array literals
  (`{ id: 1, name: 'Ada' }`) are evaluated at build time instead of silently
  becoming strings. A non-constant initialiser keeps its string value and
  reports `AVX_W51`.

### Fixed — restored functionality

- `<action>` and `<resource>` bodies can use browser APIs again (`fetch`,
  `window`, `setInterval`, `requestAnimationFrame`, …), as the documentation has
  always described. They had been refused at build time since 2026-09-10, which
  broke the README's own `<resource>` example.
- `AVX_W26` no longer warns when a documented lifecycle hook (`onMount`,
  `onUnmount`, …) is declared as an `<action>`, which is the supported way to
  define one. Genuine collisions with reserved instance methods still warn.

### Fixed — dev server

- `avenx serve` now answers on both loopback families. Binding the name
  `localhost` resolved to one family, so everything reaching for `127.0.0.1`
  (curl, proxies, containers, CI) was refused while the browser worked.
- The inspector at `/__avenx-inspect` receives data. Its enabling flag was
  injected after the application bundle, so it was always too late.

### Fixed — reactivity and scheduling

- A reactive cycle quarantines the looping job instead of clearing the queue.
  Previously every unrelated component's pending update in that tick was
  silently discarded.
- Dependency tracking is O(1) per read rather than a linear scan, and the
  causation path is built only when read: a watcher with 400 tracked reads
  re-evaluated 200 times went from 54.6 ms to 25.1 ms, and 100,000 untracked
  nested writes from 73.2 ms to 38.0 ms.

### Security

- A bound `srcdoc` is escaped as HTML rather than treated as a URL; markup with
  no scheme used to execute in a same-origin iframe. Trusted HTML is opted in
  with `html(...)`, as for `data-ax-html`.
- A bound inline event handler (`onclick="{{ x }}"`) is refused at build time
  (`AVX_C28`) with the `@click` rewrite; a static inline handler warns
  (`AVX_W52`); the runtime refuses any `on*` attribute reaching it (`AVX_R35`).
  `@event` bindings and `on*` props on components are unaffected.
- `avenx trace export` can no longer be made to emit executable code by a
  recorded value, and the dev server refuses cross-origin trace uploads.
- `data-ax-html` sanitizes a plain string and injects the result, as the
  directives guide describes. It used to escape the whole value, so `<b>`
  showed as literal text and the sanitizer never ran. Disallowed tags and
  attributes are stripped and reported as `AVX_W16` / `AVX_W17`; a `SafeHtml`
  value is still injected as is. Both renderers share one implementation.

### Added

- Diagnostics `AVX_C24`–`AVX_C28`, `AVX_W49`–`AVX_W52`, `AVX_R35`, each with a
  catalogue entry and an entry in the error reference.
- `test/system/packageIntegrity.test.js`, which asserts that the published
  tarball can actually run.

### Behaviour changes and migration

| Change | Migration |
|---|---|
| A bound `on*` attribute fails the build | Use `@click="handler"`; the message gives the rewrite |
| A plain string bound to `srcdoc` is escaped | Wrap trusted HTML in `html(...)` |
| A JavaScript literal in `<state>` becomes an object/array | To keep a string, quote it (`label="'{ draft }'"`) or set it in `onMount` |
| A production build fails on an expression it cannot execute | Rewrite it, or move the logic into an `<action>`; `--dev` still builds |
| Malformed templates now fail with `AVX_C24`/`AVX_C26` | The diagnostic names the file and line |
