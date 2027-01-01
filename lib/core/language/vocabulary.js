/**
 * @file vocabulary.js
 * @description The Avenx template vocabulary, with the descriptions editors show.
 *
 * This is the one hand-maintained source for declarations, control-flow
 * blocks, directives, events and style blocks. `language-metadata.json` and
 * `templates/vscode/avenx.html-data.json.template` are generated from it by
 * `scripts/generateLanguageMetadata.js`, and
 * `test/unit/languageMetadataInSync.test.js` checks it against the compiler's
 * own lists (contracts, event modifiers, reserved directives, the `@` blocks
 * the parser recognizes), so an addition to the language that is not described
 * here fails a test.
 *
 * It is plain data with no imports from the compiler, so the browser build and
 * the language server can load it without pulling in `fs`.
 */

const DOCS = 'https://docs.avenx-js.com';

/**
 * A boolean attribute written without a value. `v` is the VS Code html-data
 * value set for valueless attributes.
 * @type {string}
 */
const VALUELESS = 'v';

/**
 * @typedef {object} VocabularyAttribute
 * @property {string} name - The attribute name.
 * @property {string} description - What it does.
 * @property {string} [valueSet] - `v` for a valueless (boolean) attribute.
 * @property {Array<{name: string, description: string}>} [values] - Allowed values.
 */

/**
 * @typedef {object} VocabularyEntry
 * @property {string} name - The tag, attribute or block name as written.
 * @property {string} description - What it does.
 * @property {VocabularyAttribute[]} [attributes] - Attributes a tag accepts.
 * @property {string} [syntax] - The canonical spelling.
 * @property {string[]} [children] - Blocks that only make sense inside this one.
 * @property {string} [parent] - The block this one belongs inside.
 * @property {string} [aliasOf] - The canonical name this one is an alias for.
 * @property {('expression'|'statement'|'identifier'|'text'|'none')} [valueKind] - What an attribute's value is.
 * @property {string} [docsUrl] - Documentation page.
 */

/**
 * Declaration tags: they declare part of the component and render nothing.
 * @type {VocabularyEntry[]}
 */
export const DECLARATIONS = [
  {
    name: 'state',
    description:
      "Declares the component's reactive state. One per component. Each attribute becomes a state key; values are coerced (numbers, booleans, null, JSON). May be written across several lines, with JSDoc annotations between attributes.",
    syntax: '<state count="0" label="hits" />',
    attributes: [],
    docsUrl: `${DOCS}/core-concepts/state-management`,
  },
  {
    name: 'computed',
    description:
      'Declares a derived value. The `value` attribute is an expression evaluated by Avenx: it may name state keys directly (`count * 2`) and re-evaluates when any value it reads changes. Statements are not expressions -- use an <action> for those.',
    syntax: '<computed name="doubled" value="count * 2" />',
    attributes: [
      { name: 'name', description: 'The name the template reads.' },
      { name: 'value', description: 'The expression. Bare state keys are reactive; `state.` is optional.' },
    ],
    docsUrl: `${DOCS}/core-concepts/computed`,
  },
  {
    name: 'action',
    description:
      'Declares a method the template can call. The body is JavaScript statements and may use `if`, `for`, `return` and `await`.',
    syntax: '<action name="save">…</action>',
    attributes: [
      { name: 'name', description: 'The name the template calls.' },
      {
        name: 'atomic',
        description:
          'Journal every state write and undo them all if the action throws or its promise rejects (Avenx Rewind).',
        valueSet: VALUELESS,
      },
      {
        name: 'onConflict',
        description: 'What a rewind does when it finds a value the transaction did not write.',
        values: [
          { name: 'safe', description: 'Restore only paths still holding the value the transaction wrote; report the rest.' },
          { name: 'force', description: 'Restore regardless of what is there now.' },
          { name: 'abort', description: 'Abandon the rewind and report.' },
        ],
      },
    ],
    docsUrl: `${DOCS}/core-concepts/events`,
  },
  {
    name: 'resource',
    description:
      'Declares async data. The body returns a promise; the template reads the resolved value by name and suspends until it arrives.',
    syntax: '<resource name="user">…</resource>',
    attributes: [
      { name: 'name', description: 'The name the template reads.' },
      { name: 'handler', description: 'The expression producing the promise, when written as a self-closing tag.' },
      { name: 'pollInterval', description: 'Milliseconds between refetches.' },
    ],
    docsUrl: `${DOCS}/core-concepts/resources`,
  },
  {
    name: 'contract',
    description:
      'Declares compiler contracts the component promises to honour. The compiler reports a violation at build time.',
    syntax: '<contract static />',
    attributes: [
      { name: 'static', description: 'The component renders no reactive bindings.', valueSet: VALUELESS },
      { name: 'pure', description: 'Rendering performs no side effects.', valueSet: VALUELESS },
      { name: 'deterministic', description: 'Rendering does not read non-deterministic values.', valueSet: VALUELESS },
      { name: 'isolated', description: 'The component reads no bridges.', valueSet: VALUELESS },
      {
        name: 'unconditional',
        description: 'Re-render on every state change instead of only when a key the template reads changes.',
        valueSet: VALUELESS,
      },
      { name: 'always-render', description: 'Alias for `unconditional`.', valueSet: VALUELESS },
    ],
    docsUrl: `${DOCS}/core-concepts/compiler-contracts`,
  },
  {
    name: 'provide',
    description:
      'Makes the listed state, computed, action or resource names available to descendant components that <inject> them. Renders nothing.',
    syntax: '<provide theme setTheme />',
    attributes: [{ name: 'keys', description: 'Space- or comma-separated names to provide, instead of valueless attributes.' }],
    docsUrl: `${DOCS}/core-concepts/provide-inject`,
  },
  {
    name: 'inject',
    description:
      'Reads names an ancestor <provide>s into this component. `local="key"` renames on the way in. Renders nothing.',
    syntax: '<inject theme currentUser="user" />',
    attributes: [{ name: 'keys', description: 'Space- or comma-separated names to inject, instead of valueless attributes.' }],
    docsUrl: `${DOCS}/core-concepts/provide-inject`,
  },
];

/**
 * Control-flow and boundary blocks: `<@name …>` tags with a closing `</@name>`.
 * @type {VocabularyEntry[]}
 */
export const CONTROL_FLOW = [
  {
    name: '@if',
    description:
      'Renders its contents when the condition is truthy: <@if user.isAdmin>. Bracket a top-level comparison -- <@if (count > 3)> -- because a bare `>` cannot be told apart from the end of the tag. Close the whole chain with </@if>.',
    syntax: '<@if (condition)>…</@if>',
    children: ['@elseif', '@elif', '@else'],
    docsUrl: `${DOCS}/core-concepts/templates`,
  },
  {
    name: '@elseif',
    description: 'Continues an <@if> chain with another condition. Ends the arm before it; the chain closes with </@if>.',
    syntax: '<@elseif (condition)>',
    parent: '@if',
    docsUrl: `${DOCS}/core-concepts/templates`,
  },
  {
    name: '@elif',
    description: 'Alias for <@elseif> in a conditional chain.',
    syntax: '<@elif (condition)>',
    parent: '@if',
    aliasOf: '@elseif',
    docsUrl: `${DOCS}/core-concepts/templates`,
  },
  {
    name: '@else',
    description: 'The arm of an <@if> chain taken when no condition matched. Must be last.',
    syntax: '<@else>',
    parent: '@if',
    docsUrl: `${DOCS}/core-concepts/templates`,
  },
  {
    name: '@switch',
    description:
      'Evaluates a subject expression once per render and renders the first matching <@case> using strict equality (===) with no fall-through, or <@default> when present.',
    syntax: '<@switch subject>…</@switch>',
    children: ['@case', '@default'],
    docsUrl: `${DOCS}/core-concepts/templates`,
  },
  {
    name: '@case',
    description:
      'Inside a <@switch>, matches one or more comma-separated expressions against the subject with strict equality (===). No fall-through.',
    syntax: "<@case 'a', 'b'>…</@case>",
    parent: '@switch',
    docsUrl: `${DOCS}/core-concepts/templates`,
  },
  {
    name: '@default',
    description: 'Inside a <@switch>, renders when no <@case> matched. Must be last and unique.',
    syntax: '<@default>…</@default>',
    parent: '@switch',
    docsUrl: `${DOCS}/core-concepts/templates`,
  },
  {
    name: '@for',
    description:
      'Repeats its contents for each item: <@for item in items>. Use `key` for stable identity across reorders. `transition` animates keyed row enter, leave, and move states. `index` is bound in every loop.',
    syntax: '<@for item in items key="item.id">…</@for>',
    children: ['@empty'],
    docsUrl: `${DOCS}/core-concepts/templates`,
  },
  {
    name: '@empty',
    description: 'Inside a <@for>, the content rendered when the list is empty.',
    syntax: '<@empty>…</@empty>',
    parent: '@for',
    docsUrl: `${DOCS}/core-concepts/templates`,
  },
  {
    name: '@defer',
    description:
      'Renders its contents once `when` fires: idle, visible, hover, click, interaction, timer(1500), 1500ms, media(query), or an expression.',
    syntax: '<@defer when="visible">…</@defer>',
    children: ['@placeholder', '@loading'],
    attributes: [
      {
        name: 'when',
        description: 'The trigger: idle, visible, hover, click, interaction, timer(ms), a duration, media(query), or an expression.',
      },
      {
        name: 'name',
        description: 'Optional identifier included in the `@load` payload (`event.detail.name`) and trace nodes.',
      },
      {
        name: '@load',
        description: 'Runs once after the deferred content is inserted; `event.detail` contains `{ name?, trigger }`.',
      },
    ],
    docsUrl: `${DOCS}/core-concepts/defer`,
  },
  {
    name: '@placeholder',
    description: 'Inside a <@defer>, the content shown until the trigger fires.',
    syntax: '<@placeholder>…</@placeholder>',
    parent: '@defer',
    docsUrl: `${DOCS}/core-concepts/defer`,
  },
  {
    name: '@loading',
    description: 'Alias for <@placeholder> inside a <@defer>.',
    syntax: '<@loading>…</@loading>',
    parent: '@defer',
    aliasOf: '@placeholder',
    docsUrl: `${DOCS}/core-concepts/defer`,
  },
  {
    name: '@suspense',
    description: 'Shows its <@fallback> while a <resource> inside it is pending.',
    syntax: '<@suspense delay="100" min-duration="400">…<@fallback>…</@fallback></@suspense>',
    children: ['@fallback'],
    attributes: [
      {
        name: 'delay',
        description: 'Milliseconds to wait before showing <@fallback>. Defaults to 0.',
      },
      {
        name: 'min-duration',
        description: 'Minimum milliseconds to keep <@fallback> visible once shown. Defaults to 0.',
      },
    ],
    docsUrl: `${DOCS}/core-concepts/resources`,
  },
  {
    name: '@errorBoundary',
    description: 'Shows its <@fallback> when a descendant throws.',
    syntax: '<@errorBoundary>…<@fallback as="error">…</@fallback></@errorBoundary>',
    children: ['@fallback'],
    docsUrl: `${DOCS}/core-concepts/rendering`,
  },
  {
    name: '@deadlock',
    description: 'A named boundary whose <@fallback> can replace its contents after a reactive cycle.',
    syntax: '<@deadlock name="feed">…<@fallback>…</@fallback></@deadlock>',
    children: ['@fallback'],
    docsUrl: `${DOCS}/core-concepts/deadlock`,
  },
  {
    name: '@fallback',
    description: 'The content shown by the enclosing boundary. `as` names the error binding.',
    syntax: '<@fallback as="error">…</@fallback>',
    attributes: [{ name: 'as', description: 'The name the error is bound to inside the fallback.' }],
    docsUrl: `${DOCS}/core-concepts/rendering`,
  },
  {
    name: '@static',
    description: 'Compiler contract for a subtree: it renders no reactive bindings, so it is never diffed.',
    syntax: '<@static>…</@static>',
    docsUrl: `${DOCS}/core-concepts/compiler-contracts`,
  },
  {
    name: '@isolated',
    description: 'Compiler contract for a subtree: it reads no bridges.',
    syntax: '<@isolated>…</@isolated>',
    docsUrl: `${DOCS}/core-concepts/compiler-contracts`,
  },
  {
    name: '@pure',
    description: 'Compiler contract for a subtree: rendering it performs no side effects.',
    syntax: '<@pure>…</@pure>',
    docsUrl: `${DOCS}/core-concepts/compiler-contracts`,
  },
  {
    name: '@deterministic',
    description: 'Compiler contract for a subtree: rendering it reads no non-deterministic values.',
    syntax: '<@deterministic>…</@deterministic>',
    docsUrl: `${DOCS}/core-concepts/compiler-contracts`,
  },
  {
    name: '@portal',
    description:
      'Renders its contents into another DOM container (such as "body" or "#overlays") while keeping component reactivity, actions, scoped CSS, and lifecycle ownership.',
    syntax: '<@portal to="body">…</@portal>',
    attributes: [
      {
        name: 'to',
        description: 'Target selector ("body" or a CSS selector such as "#overlays"). Defaults to "body".',
      },
      {
        name: ':to',
        description: 'Reactive expression resolving to a target selector string.',
      },
    ],
    docsUrl: `${DOCS}/core-concepts/templates`,
  },
];

/**
 * Template tags that are neither declarations nor control flow.
 * @type {VocabularyEntry[]}
 */
export const TEMPLATE_TAGS = [
  {
    name: '@css',
    description: "Applies a scoped class from the component's stylesheet.",
    syntax: '<@css card />',
    docsUrl: `${DOCS}/core-concepts/styling`,
  },
  {
    name: 'slot',
    description: 'Where transcluded child content renders.',
    syntax: '<slot />',
    docsUrl: `${DOCS}/core-concepts/components`,
  },
];

/**
 * Built-in `data-ax-*` directives.
 * @type {VocabularyEntry[]}
 */
export const DIRECTIVES = [
  { name: 'data-ax-show', description: 'Expression; toggles `display` without removing the element.', valueKind: 'expression' },
  { name: 'data-ax-class', description: 'Expression producing a class map, e.g. `{ active: item.done }`.', valueKind: 'expression' },
  { name: 'data-ax-style', description: 'Expression producing an inline style map.', valueKind: 'expression' },
  {
    name: 'data-ax-html',
    description: 'Expression whose value is inserted as HTML. Escaped unless wrapped in html().',
    valueKind: 'expression',
  },
  {
    name: 'data-ax-bind',
    description: 'Two-way binding between state and a form control or the plain text of a contenteditable element. A file input only writes to state, and an empty array clears it. Takes the modifiers `.number`, `.trim` and `.lazy`.',
    valueKind: 'identifier',
  },
  { name: 'data-ax-key', description: 'Stable identity for a list item.', valueKind: 'expression' },
  { name: 'data-ax-validate', description: 'Validation rules applied to a form control.', valueKind: 'text' },
  {
    name: 'data-ax-ref',
    description: 'Names the element so actions and lifecycle hooks can reach it as `this.$refs.<name>`.',
    valueKind: 'identifier',
  },
].map((entry) => ({ ...entry, docsUrl: `${DOCS}/core-concepts/directives` }));

/**
 * Event handler attributes listed for completion. Any DOM or component event
 * can be bound as `@name`; these are the common ones.
 * @type {VocabularyEntry[]}
 */
export const EVENTS = [
  { name: '@click', description: 'Click handler. The value is a statement, e.g. `count++` or `save()`.' },
  { name: '@input', description: 'Input handler. `event` is in scope.' },
  { name: '@submit', description: 'Submit handler.' },
  { name: '@change', description: 'Change handler.' },
  { name: '@keydown', description: 'Keydown handler. `event` is in scope.' },
  { name: '@keyup', description: 'Keyup handler. `event` is in scope.' },
  { name: '@focus', description: 'Focus handler. `event` is in scope.' },
  { name: '@blur', description: 'Blur handler. `event` is in scope.' },
  { name: '@mouseenter', description: 'Mouse enter handler. `event` is in scope.' },
].map((entry) => ({ ...entry, valueKind: 'statement', docsUrl: `${DOCS}/core-concepts/events` }));

/**
 * Event modifier descriptions, by modifier. The set of names is the runtime's
 * (`EVENT_MODIFIERS`); the generator refuses a modifier described here that
 * the runtime does not accept, and one it accepts that is not described.
 * @type {Object<string, string>}
 */
export const EVENT_MODIFIER_DESCRIPTIONS = {
  prevent: 'Calls event.preventDefault().',
  stop: 'Calls event.stopPropagation().',
  self: 'Runs only when the event target is the element itself.',
  outside: 'Runs when the event occurs outside the element and its portalled descendants.',
  window: 'Attaches the listener to window instead of the element.',
  document: 'Attaches the listener to document instead of the element.',
  middle: 'Runs only for the middle mouse button (event.button === 1).',
  once: 'Runs at most once.',
  passive: 'Registers a passive listener.',
  capture: 'Listens in the capture phase.',
  enter: 'Runs only for the Enter key.',
  esc: 'Runs only for the Escape key.',
  escape: 'Runs only for the Escape key.',
  space: 'Runs only for the Space key.',
  tab: 'Runs only for the Tab key.',
  delete: 'Runs only for the Delete key.',
  backspace: 'Runs only for the Backspace key.',
  up: 'Runs only for the ArrowUp key.',
  down: 'Runs only for the ArrowDown key.',
  left: 'Runs only for the ArrowLeft key.',
  right: 'Runs only for the ArrowRight key.',
  exact: 'Rejects any system key not listed on the binding.',
  debounce: 'Runs the handler once events stop for the given milliseconds, e.g. `.debounce(300)`.',
  throttle: 'Runs the handler at most once per given milliseconds, e.g. `.throttle(100)`, first and last event included.',
  ctrl: 'Runs only while Ctrl is held.',
  alt: 'Runs only while Alt is held.',
  shift: 'Runs only while Shift is held.',
  meta: 'Runs only while Meta (Cmd/Windows) is held.',
  cmd: 'Alias for `meta`.',
};

/**
 * `data-ax-bind` modifier descriptions, by modifier. The names are the
 * compiler's (`BIND_MODIFIERS`), checked like the event modifiers above.
 * @type {Object<string, string>}
 */
export const BIND_MODIFIER_DESCRIPTIONS = {
  number: 'Writes a number, or null when the field is empty or does not hold one.',
  trim: 'Writes the text without leading and trailing whitespace.',
  lazy: 'Writes on `change` instead of on every `input`.',
};

/**
 * The prefixes that turn an attribute into a binding whose value is an expression.
 * `@` is not among them: its value is a statement, and the events are listed above.
 * @type {VocabularyEntry[]}
 */
export const BINDING_PREFIXES = [
  {
    name: ':',
    description: 'Sets an attribute of an element, or a prop of a component. An attribute is text.',
    syntax: ':title="label"',
    valueKind: 'expression',
    docsUrl: `${DOCS}/core-concepts/templates`,
  },
  {
    name: '.',
    description:
      'Assigns a DOM property of an element, mainly to give a custom element an object, an array or a function. On a component it is the same as `:`.',
    syntax: '.rows="state.rows"',
    valueKind: 'expression',
    docsUrl: `${DOCS}/core-concepts/templates`,
  },
];

/**
 * Blocks in a `.component.css` / `.page.css` stylesheet.
 * @type {VocabularyEntry[]}
 */
export const STYLE_BLOCKS = [
  {
    name: '@css',
    description:
      'Scoped style blocks. Each named block inside becomes a hashed class applied with `@css name` or `<@css name />`.',
    syntax: '<@css> card { … } </@css>',
    docsUrl: `${DOCS}/core-concepts/styling`,
  },
  {
    name: '@global',
    description: 'Unscoped CSS added to the global stylesheet, and `@def` design tokens replaced at build time.',
    syntax: '<@global> … </@global>',
    docsUrl: `${DOCS}/core-concepts/styling`,
  },
];
