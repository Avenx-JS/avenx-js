/**
 * Compiler diagnostic catalogue entries.
 */
export default {
  AVX_C01: {
    code: 'AVX_C01',
    name: 'CompilerDistCreationFailed',
    severity: 'error',
    category: 'compiler',
    summary: 'The compiler could not create the build output (dist) directory.',
    causes: [
      'The process lacks write permission for the configured dist path.',
      'A non-directory file already exists at the dist location.'
    ],
    remedies: [
      'Ensure the project directory is writable by the build process.',
      'Remove or rename any file blocking the dist path, then rebuild.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c01'
  },
  AVX_C02: {
    code: 'AVX_C02',
    name: 'CompilerSrcDirMissing',
    severity: 'error',
    category: 'compiler',
    summary: 'The project source directory (src) does not exist.',
    causes: [
      'avenx build or avenx check was run outside a scaffolded project.',
      'srcDir in avenx.config.json points at a missing folder.'
    ],
    remedies: [
      'Run avenx init to create a project skeleton.',
      'Create the configured source directory or correct srcDir.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c02'
  },
  AVX_C03: {
    code: 'AVX_C03',
    name: 'CompilerDuplicateComponentName',
    severity: 'error',
    category: 'compiler',
    runtime: true,
    summary: 'Two or more component files compile to the same class name.',
    causes: [
      'Component class names are derived from file names, so identically named files collide when bundled.'
    ],
    remedies: [
      'Rename or move one of the conflicting files so each produces a distinct class name.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c03'
  },
  AVX_C04: {
    code: 'AVX_C04',
    name: 'CompilerContractStaticViolation',
    severity: 'error',
    category: 'compiler',
    summary: 'A node or component marked with the static contract contains dynamic content.',
    causes: [
      'Interpolations, bindings, or other dynamic expressions appear under a static contract.'
    ],
    remedies: [
      'Remove the dynamic expression, or drop the static contract from that subtree.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c04'
  },
  AVX_C05: {
    code: 'AVX_C05',
    name: 'CompilerContractIsolatedViolation',
    severity: 'error',
    category: 'compiler',
    summary: 'An isolated component reaches outside its isolation boundary.',
    causes: [
      'The template or script accesses $bridges, $parent, or other external scope while isolated.'
    ],
    remedies: [
      'Remove the external access, or stop declaring the isolated contract on that component.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c05'
  },
  AVX_C06: {
    code: 'AVX_C06',
    name: 'CompilerContractInvalidDeclaration',
    severity: 'error',
    category: 'compiler',
    summary: 'A <contract /> declaration is unknown or malformed.',
    causes: [
      'An unrecognized contract name or invalid contract attribute syntax was used.'
    ],
    remedies: [
      'Use a supported contract name and check the contract declaration syntax in the docs.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c06'
  },
  AVX_W01: {
    code: 'AVX_W01',
    name: 'CompilerBundleSizeExceeded',
    severity: 'warning',
    category: 'compiler',
    summary: 'A compiled JavaScript or CSS asset exceeded the configured bundle size budget.',
    causes: [
      'Large third-party dependencies are included in the application bundle.',
      'Unused code or assets are bundled unnecessarily.',
      'Bundle size limits are configured too aggressively for the project.'
    ],
    remedies: [
      'Review generated assets and split or remove large dependencies.',
      'Raise bundleSizeWarningKb in avenx.config.json if the size is expected.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w01'
  },
  AVX_W96: {
    code: 'AVX_W96',
    name: 'CompilerMissingTranslation',
    severity: 'warning',
    category: 'compiler',
    summary: 'A literal template key has no translation. A missing default translation fails the check or build by default.',
    causes: ['A template changed without the corresponding edit to a locale file, or a dotted path is misspelled.'],
    remedies: ['Add the key to the named file or correct the template. Set AVX_W96 to "error" to require all locales.'],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w96'
  },
  AVX_W97: {
    code: 'AVX_W97',
    name: 'CompilerUnusedTranslation',
    severity: 'warning',
    category: 'compiler',
    summary: 'A locale defines a key that no template references literally.',
    causes: ['The last reference was deleted, or only an action, script or dynamic key uses the message.'],
    remedies: ['Check non-template and dynamic uses before deleting the key. Turn off AVX_W97 if those are common.'],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w97'
  },
  AVX_W98: {
    code: 'AVX_W98',
    name: 'CompilerTranslationPlaceholders',
    severity: 'warning',
    category: 'compiler',
    summary: 'The placeholder names in two translations of a key differ.',
    causes: ['A translator changed a parameter name or omitted a substitution.'],
    remedies: ['Use the same names inside braces in every locale. Their order and repetitions may differ.'],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w98'
  },
  AVX_W99: {
    code: 'AVX_W99',
    name: 'CompilerDynamicTranslation',
    severity: 'warning',
    category: 'compiler',
    summary: 'At least one template computes a translation key at runtime.',
    causes: ['A translation call receives a variable or a computed expression instead of a string literal.'],
    remedies: ['Use literal keys where possible and test dynamic choices at runtime. This notice appears once per check or build.'],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w99'
  },
  AVX_W100: {
    code: 'AVX_W100',
    name: 'CompilerTranslationResource',
    severity: 'warning',
    category: 'compiler',
    summary: 'A configured translation resource could not be read as a JSON object. This fails the check or build by default.',
    causes: ['The locale path does not exist or its file does not contain a JSON object.'],
    remedies: ['Check i18n.locales relative to the project root and supply a local JSON file even for a lazy locale.'],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w100'
  },
  AVX_W102: {
    code: 'AVX_W102',
    name: 'CompilerMissingPluralForms',
    severity: 'warning',
    category: 'compiler',
    summary: 'A plural message lacks one or more cardinal categories. Missing forms in the default locale fail the check or build by default.',
    causes: ['A translation copied from another language may have fewer forms than this language needs.'],
    remedies: ['Add the listed forms to the message. Set AVX_W102 to "error" to require them in every locale.'],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w102'
  },
  AVX_W103: {
    code: 'AVX_W103',
    name: 'CompilerUnusedPluralForms',
    severity: 'warning',
    category: 'compiler',
    summary: 'A plural message defines a category its language never selects.',
    causes: ['A translation tool may have copied categories from the source language.'],
    remedies: ['Remove the listed forms after checking the locale. Keep an explicit zero if the message needs separate wording for a count of zero.'],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w103'
  },
  AVX_W104: {
    code: 'AVX_W104',
    name: 'CompilerTranslationKind',
    severity: 'warning',
    category: 'compiler',
    summary: 'One locale uses a plural message where another uses a plain string.',
    causes: ['A translation was flattened into a string or a plural conversion was incomplete.'],
    remedies: ['Use the same message shape in both files. A language with only one category can use a plural message containing just other.'],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w104'
  },
  AVX_W105: {
    code: 'AVX_W105',
    name: 'CompilerPluralLocale',
    severity: 'warning',
    category: 'compiler',
    summary: 'The build cannot determine the required plural forms for this locale.',
    causes: ['The locale tag is invalid or this Node.js installation lacks plural data for its language.'],
    remedies: ['Check the locale tag and run the build with ICU data for that language.'],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w105'
  },
  AVX_W109: {
    code: 'AVX_W109',
    name: 'CompilerObjectAttribute',
    severity: 'warning',
    category: 'compiler',
    summary: 'An attribute of a custom element is bound to an object, an array or a function.',
    causes: [
      'A custom element is given structured data with ":rows", which sets an attribute. An attribute is text, so the element receives "[object Object]".'
    ],
    remedies: [
      'Bind the property instead: .rows="state.rows".',
      'If the element does read a string from the attribute, write the conversion out: :rows="JSON.stringify(state.rows)".'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w109'
  },
  AVX_W94: {
    code: 'AVX_W94',
    name: 'CompilerBundleBudget',
    severity: 'warning',
    category: 'compiler',
    summary: 'A bundle size budget is exceeded, nearly used up, or names a page that does not exist. An exceeded budget fails a production build unless "warnings" sets this code.',
    causes: [
      'The files a budget covers grew past the limit set under "budgets" in avenx.config.json.',
      'The files are within the limit but past "budgets.warnAtPercent" of it (90 by default).',
      'A key under "budgets.pages" is misspelled, or its page was renamed or deleted.'
    ],
    remedies: [
      'Reduce or remove the largest contributors the message lists; "avenx stats" shows every module.',
      'Set "codeSplitting": true so that a page is not charged for the code of the other pages.',
      'Raise the limit in avenx.config.json if the size is expected.',
      'Set "warnings": { "AVX_W94": "warn" } to report an exceeded budget without failing the build.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w94'
  },
  AVX_W03: {
    code: 'AVX_W03',
    name: 'CompilerUndeclaredReference',
    severity: 'warning',
    category: 'compiler',
    summary: 'A template references a variable or method that is not declared on the component.',
    causes: [
      'A typo in a variable or method name.',
      'Referencing state, computed, actions, or bridges that were never declared.'
    ],
    remedies: [
      'Verify the identifier spelling against state, computed, actions, and bridges.',
      'Update the template after renaming a declaration.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w03'
  },
  AVX_W29: {
    code: 'AVX_W29',
    name: 'CompilerCircularDependency',
    severity: 'warning',
    category: 'compiler',
    summary: 'The compiler detected a circular dependency in the component import graph.',
    causes: [
      'Two components import each other directly.',
      'A longer import chain loops back to an earlier component.'
    ],
    remedies: [
      'Remove imports that close a cycle.',
      'Extract shared code into a module both sides can import without looping.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w29'
  },
  AVX_W88: {
    code: 'AVX_W88',
    name: 'CompilerDeferOptionInvalid',
    severity: 'warning',
    category: 'compiler',
    summary: 'A <@defer> root-margin or threshold option is invalid, or is used with a trigger other than visible.',
    causes: [
      'root-margin is not one to four CSS margin lengths in px or %, or threshold is not a number from 0 to 1.',
      'root-margin or threshold is written on a <@defer> whose when trigger is not visible.'
    ],
    remedies: [
      'Use root-margin such as "200px" or "200px 0", and threshold such as "0.25".',
      'Use root-margin and threshold only with when="visible", or remove them.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w88'
  },
  AVX_W35: {
    code: 'AVX_W35',
    name: 'CompilerDeadlockParseFailed',
    severity: 'warning',
    category: 'compiler',
    summary: 'The compiler could not parse a <@deadlock> tag or its attributes.',
    causes: [
      'Malformed or unclosed <@deadlock> / <@fallback> tags.',
      'Invalid attribute values on a <@deadlock> boundary.'
    ],
    remedies: [
      'Fix tag nesting and quoted attributes on the <@deadlock> block.',
      'Confirm nested <@fallback as="..."> is closed with </@fallback>.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w35'
  },
  AVX_W40: {
    code: 'AVX_W40',
    name: 'AtlasUnreadState',
    severity: 'warning',
    category: 'compiler',
    summary: 'A declared state key is not read anywhere Atlas can see.',
    causes: [
      'The state was written but the code meant to render or derive from it was never added.',
      'The last reader was deleted and the declaration outlived it.',
      'The state is superseded by a computed or a bridge getter that reads something else.'
    ],
    remedies: [
      'Run `avenx impact <owner>.<key>` to see every relationship Atlas did find before deleting anything.',
      'Delete the declaration and its writers if the value really is dead.',
      'Add the missing read if the warning has caught a half-finished change.',
      'Silence it for one project with `"warnings": { "AVX_W40": "off" }` in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w40'
  },
  AVX_W41: {
    code: 'AVX_W41',
    name: 'AtlasUnreachableAction',
    severity: 'warning',
    category: 'compiler',
    summary: 'An action has no call site on any invocation surface Atlas models.',
    causes: [
      'The template handler that called it was renamed or removed.',
      'The action is called from code Atlas does not model, such as a bridge setup() or an imported helper module.',
      'It is dead code left behind by a refactor.'
    ],
    remedies: [
      'Run `avenx why <owner>.<action>` to confirm nothing reaches it.',
      'Wire up the missing @event handler or caller.',
      'Delete the action if it really is unreachable.',
      'Lifecycle actions the runtime calls by name (onMount, onUnmount, and the rest) are already exempt; if yours is invoked another way, silence the code with `"warnings": { "AVX_W41": "off" }`.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w41'
  },
  AVX_W42: {
    code: 'AVX_W42',
    name: 'TransactionUnbounded',
    severity: 'warning',
    category: 'compiler',
    summary: "An atomic action's write set could not be resolved completely.",
    causes: [
      'The action reaches state through a computed member, a spread, or an identifier Atlas could not resolve.',
      'The action writes state from inside a promise continuation, which runs outside the transaction and is therefore not journaled.',
      'The action calls into a module Atlas does not model, so what that call writes is unknown here.'
    ],
    remedies: [
      'The rewind itself is unaffected: the journal observes the reactive proxies, not this analysis. What is incomplete is the report.',
      'Move optimistic writes ahead of the promise the action returns, so they sit inside the transaction.',
      'Run `avenx why <owner>.<action>` to see which relationships Atlas did resolve.',
      'Silence it for one project with `"warnings": { "AVX_W42": "off" }` in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w42'
  },
  AVX_W43: {
    code: 'AVX_W43',
    name: 'TransactionIrreversible',
    severity: 'warning',
    category: 'compiler',
    summary: 'An atomic action performs an effect that a rewind cannot undo.',
    causes: [
      'The action emits a bridge event, writes to localStorage or sessionStorage, touches the DOM directly, or starts a timer.',
      'The action performs a request whose result it neither returns nor stores, so the transaction cannot tie its outcome to the rewind.'
    ],
    remedies: [
      'Move the effect after the transaction, where it runs only once the writes have committed.',
      'Return the promise whose rejection should trigger the rewind, so it becomes the transaction outcome rather than a loose effect.',
      'Accept it: state is still restored, and the listed effects are what a rewind will leave behind.',
      'Silence it for one project with `"warnings": { "AVX_W43": "off" }` in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w43'
  },
  AVX_W44: {
    code: 'AVX_W44',
    name: 'TransactionOverlap',
    severity: 'warning',
    category: 'compiler',
    summary: 'Two atomic actions write the same state and may be in flight at the same time.',
    causes: [
      'Two optimistic updates target one value — the classic double-click on a counter or a like button.',
      'An action and its inverse both write the key they toggle.'
    ],
    remedies: [
      'Guard the second invocation while the first is in flight, e.g. with a busy flag the template disables the control on.',
      'Nothing may be wrong: the default "safe" conflict policy refuses to discard a newer value and reports AVX_R29 instead.',
      'Set onConflict="force" on the action when the transaction really is the authority on that value.',
      'Silence it for one project with `"warnings": { "AVX_W44": "off" }` in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w44'
  },
  AVX_W46: {
    code: 'AVX_W46',
    name: 'UnresolvedComponentReference',
    severity: 'warning',
    category: 'compiler',
    summary: 'A PascalCase template tag resolves to no registered component, built-in tag, or known HTML/SVG element.',
    causes: [
      'The component name is misspelled — the single most common template mistake, e.g. <UserCrad /> for <UserCard />.',
      'The component file was never created, or was renamed and a call site was missed.',
      'The tag was meant to be a plain HTML element but was written in PascalCase.'
    ],
    remedies: [
      'Fix the spelling — the warning names the closest registered component when one is near enough.',
      'Create the component file (e.g. "UserCard.component.js") so the name resolves.',
      'Use a lowercase HTML element, or a dash-containing custom element (e.g. "my-widget") which is never flagged.',
      'If the component is registered at runtime via app.register(), silence the code with "warnings": { "AVX_W46": "off" } in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w46'
  },
  AVX_C23: {
    code: 'AVX_C23',
    name: 'CompilerMissingRuntimeCapability',
    severity: 'error',
    category: 'compiler',
    summary: 'The build linked a runtime capability and the bundle it produced does not contain it.',
    causes: [
      'The same runtime file was reached by two different paths and bundled twice, so the registry the capability installs itself into was split.',
      'avenx-core is reached through a symlink -- npm link, a file: dependency, a pnpm store or a workspace -- and resolution did not canonicalise it.',
      'A code generator emitted the module that installs the capability without the import that runs it.'
    ],
    remedies: [
      'Rebuild from a clean dist/ directory.',
      'Reinstall dependencies so avenx-core resolves to a single location.',
      'This is a compiler defect rather than a mistake in your source. Nothing was written, so the previous build is intact; please report it with the template that triggered it.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c23'
  },
  AVX_C24: {
    code: 'AVX_C24',
    name: 'CompilerInvalidStyleDirective',
    severity: 'error',
    category: 'compiler',
    summary: 'An @css attribute or <@css /> tag does not name a style block.',
    causes: [
      'The attribute was written "@css" with nothing after it, or with a value (@css="card").',
      'The name after @css is not a plain block name (letters, digits, "_" and "-").',
      'A <@css /> tag was written without a block name.'
    ],
    remedies: [
      'Write the attribute as "@css blockName" and the tag as "<@css blockName />".',
      'Declare the block inside <@css> in the component stylesheet.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c24'
  },
  AVX_C25: {
    code: 'AVX_C25',
    name: 'CompilerTemplateRewriteIncomplete',
    severity: 'error',
    category: 'compiler',
    summary: 'A directive the template front-end rewrites was still present after rewriting.',
    causes: [
      'The front-end failed to apply @css, <@css /> or data-ax-bind to a tag it should have recognised. Emitting the template anyway would render a component that silently differs from its source.'
    ],
    remedies: [
      'This is a compiler defect rather than a mistake in your source. Nothing was written, so the previous build is intact; please report it with the template that triggered it.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c25'
  },
  AVX_C26: {
    code: 'AVX_C26',
    name: 'CompilerMalformedTemplate',
    severity: 'error',
    category: 'compiler',
    summary: 'A tag or comment in a template is never terminated, or a property binding cannot work.',
    causes: [
      'An opening tag has no closing ">", usually because an attribute quote is never closed.',
      'A "<!--" comment has no matching "-->".',
      'An <action> or <resource> declaration has no closing tag, so its JavaScript body would be read as markup.',
      'A property binding such as .innerHTML="..." names a property that is refused, has no expression or a modifier, or binds the value of a control that data-ax-bind also binds.'
    ],
    remedies: [
      'Close the tag, the attribute quote or the comment at the location shown.',
      'Everything after an unterminated construct would be read as part of it, so the build stops rather than guessing.',
      'For a property binding, use what the message suggests, such as data-ax-html for .innerHTML.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c26'
  },
  AVX_C30: {
    code: 'AVX_C30',
    name: 'CompilerUnhandledAstNode',
    severity: 'error',
    category: 'compiler',
    summary: 'A compiler pass reached a template AST node type it has no branch for.',
    causes: [
      'A change to the template parser introduced a node type that an existing pass was never taught to read.',
      'A pass was handed a hand-built node whose "type" is not one the parser produces.'
    ],
    remedies: [
      'Add an explicit branch for the reported node type to the pass named in the message.',
      'This is an internal invariant, not a template mistake: a node type with no branch would otherwise be mis-handled silently and emit output that looks valid, so the build stops instead.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c30'
  },
  AVX_W49: {
    code: 'AVX_W49',
    name: 'CompilerUnknownStyleBlock',
    severity: 'warning',
    category: 'compiler',
    summary: 'A template names a style block its stylesheet does not declare.',
    causes: [
      'The block name after @css or <@css /> is misspelled.',
      'The component has no stylesheet, or the block lives in a different component\'s stylesheet.'
    ],
    remedies: [
      'Declare the block inside <@css> in the component stylesheet, or correct the name.',
      'The element still renders, without the scoped class.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w49'
  },
  AVX_W50: {
    code: 'AVX_W50',
    name: 'CompilerStyleDirectiveNoTarget',
    severity: 'warning',
    category: 'compiler',
    summary: 'A <@css /> tag has no element to style.',
    causes: [
      'The tag follows text, an interpolation or a directive rather than an element.',
      'The tag is the first thing in the template, so it has no host element.'
    ],
    remedies: [
      'Place <@css name /> as the first child of the element it styles, or immediately after that element.',
      'Use the attribute form, <div @css name>, on the element itself.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w50'
  },
  AVX_C27: {
    code: 'AVX_C27',
    name: 'CompilerExpressionNotExecutable',
    severity: 'error',
    category: 'compiler',
    summary: 'A production build contains an expression the code generator could not compile.',
    causes: [
      'A template expression, computed value or directive uses syntax outside the expression language, such as a destructuring arrow parameter, a regular-expression literal or delete.',
      'An event handler or action body is not valid JavaScript.',
      'A <@defer when> value combines several triggers, which is not supported.'
    ],
    remedies: [
      'Rewrite the expression in the supported expression language; the message names the file, the line and the reason.',
      'Move the logic into an <action>, whose body is ordinary JavaScript apart from the sandbox\'s property restrictions, and call it from the template.',
      'Use "avenx build --dev" to keep building with AVX_W48 while you fix it. A production bundle has no interpreter, so the expression would throw AVX_R32 when evaluated.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c27'
  },
  AVX_C31: {
    code: 'AVX_C31',
    name: 'CompilerCspStrictExpression',
    severity: 'error',
    category: 'compiler',
    summary: 'A CSP-strict build contains an expression the code generator could not compile.',
    causes: [
      'csp.strict is on, and a template expression, computed value, directive, list key or handler uses syntax outside the expression language.',
      'csp.strict is on in a development build, where the same expression would otherwise be reported as AVX_W48 and interpreted at runtime.'
    ],
    remedies: [
      'Rewrite the expression in the supported expression language; the message names the component, the file, the line and the reason.',
      'Move the logic into an <action>, whose body is ordinary JavaScript apart from the sandbox\'s property restrictions, and call it from the template.',
      'Remove "csp": { "strict": true } from avenx.config.json to go back to AVX_W48 in development while you work on it.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c31'
  },
  AVX_C32: {
    code: 'AVX_C32',
    name: 'CompilerCspStrictDynamicCode',
    severity: 'error',
    category: 'compiler',
    summary: 'A CSP-strict build emitted output that can still construct code from a string.',
    causes: [
      'A hand-written module in the project calls eval or the Function constructor, or uses a with-statement.',
      'A dependency the bundle links does one of those.',
      'A framework module that needs \'unsafe-eval\' was reachable from the entry graph, which is a bug in Avenx.'
    ],
    remedies: [
      'Rewrite the reported construct; the message names the artifact, the line and the source text.',
      'Keep the dependency out of the bundle, or replace it with one that does not evaluate source at run time.',
      'Report it if the construct is in framework code: a CSP-strict build is meant to be able to promise this.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c32'
  },
  AVX_C33: {
    code: 'AVX_C33',
    name: 'CompilerImportMeta',
    severity: 'error',
    category: 'compiler',
    summary: 'A module in the bundle uses import.meta, which a classic script cannot contain.',
    causes: [
      'A project module reads import.meta.env, the spelling Vite uses for environment variables.',
      'A project module reads import.meta.url or another import.meta property.',
      'A dependency the bundle links uses import.meta; the message names the package.'
    ],
    remedies: [
      'Read environment variables as process.env.AVX_PUBLIC_* in the entry, components, pages, bridges or guards. The build inlines it there, but not in other imported modules.',
      'Use document.baseURI in place of import.meta.url for the page\'s own address.',
      'For a dependency, use a browser build of the package or a package that does not need import.meta.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c33'
  },
  AVX_W48: {
    code: 'AVX_W48',
    name: 'CompilerExpressionNotCompiled',
    severity: 'warning',
    category: 'compiler',
    summary: 'A development build contains an expression the code generator could not compile.',
    causes: [
      'The expression uses syntax outside the expression language, or a handler or action body is not valid JavaScript.'
    ],
    remedies: [
      'Rewrite it in the supported expression language, or move the logic into an <action>.',
      'The expression fails with AVX_R32 when evaluated in development too; a production build refuses it with AVX_C27.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w48'
  },
  AVX_W51: {
    code: 'AVX_W51',
    name: 'CompilerStateNotLiteral',
    severity: 'warning',
    category: 'compiler',
    summary: 'A bracketed <state> initialiser is not a constant literal and stays a string.',
    causes: [
      'An object or array initialiser refers to a variable, calls a function, spreads another value, uses a computed key or a template literal with substitutions.',
      'An object initialiser defines __proto__, constructor or prototype.'
    ],
    remedies: [
      'Write the value with constants only: strings, numbers, booleans, null, arrays and objects.',
      'Set the value in onMount, or declare a <computed>.',
      'If the text is meant to be a string, quote it: title="\'{ literal }\'".'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w51'
  },
  AVX_C28: {
    code: 'AVX_C28',
    name: 'CompilerBoundEventAttribute',
    severity: 'error',
    category: 'compiler',
    summary: 'An interpolated on* handler would run a value as code.',
    causes: [
      'An inline event-handler attribute such as onclick or onerror on an HTML element has an interpolated value, e.g. onclick="{{ handler }}". Its value is executed as JavaScript, so a state value becomes code, and it does not run under a strict CSP.'
    ],
    remedies: [
      'Use the event directive: @click="handler" or @click="handler()".',
      'on* on a child component (PascalCase tag) is a prop, not a handler, and is not affected.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c28'
  },
  AVX_C29: {
    code: 'AVX_C29',
    name: 'CompilerInterpolatedDynamicAttribute',
    severity: 'error',
    category: 'compiler',
    summary: 'A dynamic attribute binding has {{ }} in a slot that is already an expression.',
    causes: [
      'A dynamic attribute binding was written as :[key]="{{ value }}" or :[{{ key }}]="value". Both slots of :[name]="value" are expressions, so the braces are part of the expression: it resolves to nothing and the attribute is never set, in development and in production alike.'
    ],
    remedies: [
      'Drop the braces: :[key]="value".',
      'To interpolate into an attribute whose name is fixed, write an ordinary attribute instead: data-tone="{{ value }}".'
    ],
    fix: 'Removes the braces around a slot that holds a single {{ }} expression.',
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c29'
  },
  AVX_W52: {
    code: 'AVX_W52',
    name: 'CompilerInlineEventAttribute',
    severity: 'warning',
    category: 'compiler',
    summary: 'A static inline on* handler bypasses the event system and a strict CSP.',
    causes: [
      'An HTML element has a literal inline handler such as onclick="doThing()".'
    ],
    remedies: [
      'Prefer the event directive: @click="doThing()".',
      'Kept as a capability; silence with "warnings": { "AVX_W52": "off" } if intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w52'
  },
  AVX_W53: {
    code: 'AVX_W53',
    name: 'AtlasNoReachablePage',
    severity: 'warning',
    category: 'compiler',
    summary: 'The application compiles pages that no route names and no mountPage() call mounts, so none of them can be rendered.',
    causes: [
      'main.app.js constructs an AvenxApp but never calls initRouter() or mountPage().',
      'Pages were added with "avenx generate page" without registering them in the route table.'
    ],
    remedies: [
      'Declare a route table: app.initRouter({ \'\': \'Home\' }).',
      'Or mount a page directly: app.mountPage(\'Home\').',
      'Silence with "warnings": { "AVX_W53": "off" } if the application mounts pages some other way.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w53'
  },
  AVX_C34: {
    code: 'AVX_C34',
    name: 'CompilerInvalidDeferTriggers',
    severity: 'error',
    category: 'compiler',
    summary: 'A defer trigger list contains a reactive expression, empty entry or repeated subscription.',
    causes: [
      'A semicolon-separated trigger list mixes a reactive condition with subscriptions.',
      'The same trigger is repeated, including equivalent timer(n) and n ms spellings.'
    ],
    remedies: [
      'Combine only idle, visible, hover, click, interaction and literal millisecond timers.',
      'Keep a reactive condition as the only trigger, and remove duplicate or empty list entries.'
    ],
    fix: 'Removes empty entries and repeats of an earlier trigger from the list.',
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c34'
  },
  AVX_C35: {
    code: 'AVX_C35',
    name: 'CompilerDeclarationMissingAttribute',
    severity: 'error',
    category: 'compiler',
    summary: 'A <state> or <computed> is written with a body, a <computed> lacks its name or value attribute, or an <action> or <resource> lacks its name attribute.',
    causes: [
      'A <computed> was written with a body (<computed name="x">return a * 2;</computed>), with or without a value attribute. Its value is read only from the value attribute, so the body is not read.',
      'A <state> was written with a body (<state>a: 2</state>), with or without attributes. Its values are read only from attributes, so the body is not read.',
      'A <computed> has no name or no value attribute.',
      'An <action> has no name attribute, or an empty one. An action is called only by its name, so its body was dropped.',
      'A <resource> has no name attribute, or an empty one. Its result is read only by its name, so the whole fetch was dropped.'
    ],
    remedies: [
      'Write a computed as <computed name="doubled" value="a * 2" />.',
      'Write state as attributes, for example <state a="2" />.',
      'Name the action the template calls, for example <action name="clearStorage">localStorage.clear();</action> for @click="clearStorage()".',
      'Name the resource the template reads, for example <resource name="users">return fetch(\'/api/users\').then((r) => r.json());</resource>.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c35'
  },
  AVX_C36: {
    code: 'AVX_C36',
    name: 'CompilerInvalidBindTarget',
    severity: 'error',
    category: 'compiler',
    summary: 'data-ax-bind targets a non-editable element.',
    causes: [
      'The element is neither a form control nor explicitly editable.',
      'The contenteditable attribute is false or has an invalid value.'
    ],
    remedies: [
      'Use an input, textarea or select for a form value.',
      'For editable text, add contenteditable="true" or contenteditable="plaintext-only" to the bound element.',
      'For read-only text, use an interpolation instead.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c36'
  },
  AVX_C37: {
    code: 'AVX_C37',
    name: 'CompilerConflictingEventModifiers',
    severity: 'error',
    category: 'compiler',
    summary: 'An event binding combines mutually exclusive modifiers such as .outside with .self or .window with .document.',
    causes: [
      'Both .outside and .self appear on the same @event binding.',
      'Both .window and .document appear on the same @event binding.',
      'The two modifiers impose contradictory targets or matching rules.'
    ],
    remedies: [
      'Use .outside on the panel or dialog itself, or .self on an enclosing backdrop element.',
      'Choose either .window (for window events like resize or scroll) or .document (for document events like keydown or click).'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c37'
  },
  AVX_W56: {
    code: 'AVX_W56',
    name: 'AtlasUnregisteredComponent',
    severity: 'warning',
    category: 'compiler',
    summary: 'A template renders a component the application never registers.',
    causes: [
      'main.app.js does not call app.register() for the component.',
      'The registration was removed, or the file was rewritten by hand after "avenx generate component" added it.'
    ],
    remedies: [
      'Import the component in main.app.js and call app.register(\'Name\', Name).',
      'Remove the tag from the template if the component is no longer wanted.',
      'Silence with "warnings": { "AVX_W56": "off" } if the component is registered some other way.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w56'
  },
  AVX_W108: {
    code: 'AVX_W108',
    name: 'AtlasUnusedComponent',
    severity: 'warning',
    category: 'compiler',
    summary: 'A component is registered in main.app.js and nothing uses it. Reported by avenx check.',
    causes: [
      'The last template that rendered the component was changed or deleted, and the registration stayed.',
      'Only components that are themselves unused render it, or only tests do.',
      'The component was just generated and is not placed in a template yet.'
    ],
    remedies: [
      'Render the component, or delete its app.register() call and import from main.app.js. "avenx destroy component <name>" also deletes its files.',
      'If it is registered on purpose, for code outside this project, list its name under "publicComponents" in avenx.config.json.',
      'Silence with "warnings": { "AVX_W108": "off" } to turn the check off for the project.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w108'
  },
  AVX_W54: {
    code: 'AVX_W54',
    name: 'CompilerUnterminatedInterpolation',
    severity: 'warning',
    category: 'compiler',
    summary: 'An interpolation is opened in a template and never closed.',
    causes: [
      'A "{{" was written without a matching "}}".',
      'Another "{{" appears before the closing "}}", so neither is terminated.'
    ],
    remedies: [
      'Close the interpolation with "}}".',
      'If the braces are meant as literal text, escape or restructure them.',
      'Silence with "warnings": { "AVX_W54": "off" } if a template legitimately contains literal "{{".'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w54'
  },
  AVX_W55: {
    code: 'AVX_W55',
    name: 'CompilerUnusedStyleBlock',
    severity: 'warning',
    category: 'compiler',
    summary: 'A stylesheet declares a style block no template names, so it is not emitted.',
    causes: [
      'The stylesheet was written with CSS selectors (".card { }") rather than Avenx block names ("card { }").',
      'The template styles its elements with class attributes instead of the @css directive.',
      'A block was renamed in one file but not the other.'
    ],
    remedies: [
      'Name the block on the element it styles: <div @css card>.',
      'Rename the block to a plain word, since @css only accepts [A-Za-z0-9_-].',
      'Delete the block if it is genuinely unused.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w55'
  },
  AVX_W92: {
    code: 'AVX_W92',
    name: 'CompilerUnmatchedNestedClass',
    severity: 'warning',
    category: 'compiler',
    summary: 'A scoped CSS selector in a style block cannot match any element in the component template.',
    causes: [
      'The class or element was renamed or removed from the template, but the scoped rule was kept.',
      'The selector is misspelled, such as .carrd instead of .card.',
      'A simple nested class was written on a child or sibling element instead of the element that carries @css.'
    ],
    remedies: [
      'Add the class or element to the template, correct the selector, or delete the scoped rule.',
      'Silence this selector with "warnings": { "AVX_W92": "off" } in avenx.config.json if code outside this component adds the class at runtime, such as a global script.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w92'
  },
  AVX_W62: {
    code: 'AVX_W62',
    name: 'CompilerUndeclaredSlot',
    severity: 'warning',
    category: 'compiler',
    summary: 'A template addresses a slot the component does not declare.',
    causes: [
      'A typo in the slot name.',
      'The slot was renamed in the component but not updated in the caller.',
      'Unnamed content passed to a component with no default slot.'
    ],
    remedies: [
      'Fix the spelling — the warning names the closest declared slot when one is near enough.',
      'Update the caller template to match the component’s declared slots.',
      'If intentional, silence with `"warnings": { "AVX_W62": "off" }` in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w62'
  },
  AVX_W90: {
    code: 'AVX_W90',
    name: 'CompilerUnknownValidationRule',
    severity: 'warning',
    category: 'compiler',
    summary: 'A static data-ax-validate attribute names an unknown validation rule.',
    causes: ['A validation rule is misspelled or unsupported. Unknown rules are ignored at runtime.'],
    remedies: [
      'Correct the rule name or remove it. The warning suggests a supported name when possible.',
      'List a rule that a plugin registers with app.validationRule() under "validationRules" in avenx.config.json.',
      'Silence this class with "warnings": { "AVX_W90": "off" } in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w90'
  },
  AVX_W91: {
    code: 'AVX_W91',
    name: 'CompilerForTransitionRequiresKey',
    severity: 'warning',
    category: 'compiler',
    summary: 'A <@for> loop declares transition="..." without a stable key="..." attribute.',
    causes: ['Without a stable key (or when using key="index"), row identity cannot be tracked across inserts, removals, and reorders, so list transitions are ignored.'],
    remedies: [
      'Add a stable key attribute such as key="item.id" to the <@for> header.',
      'Silence this class with "warnings": { "AVX_W91": "off" } in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w91'
  },
  AVX_W61: {
    code: 'AVX_W61',
    name: 'UnknownEventModifier',
    severity: 'warning',
    category: 'compiler',
    summary: 'An event attribute contains an unknown modifier that has no effect.',
    causes: [
      'A modifier name is misspelled, such as .prevnt instead of .prevent.',
      'The event handler uses an unsupported modifier.'
    ],
    remedies: [
      'Correct the modifier using the suggested name, or remove it.',
      'Consult the event modifiers guide for supported names.',
      'Silence with "warnings": { "AVX_W61": "off" } if the name is intentional.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w61'
  },
  AVX_W63: {
    code: 'AVX_W63',
    name: 'CompilerJsModuleAsTemplate',
    severity: 'warning',
    category: 'compiler',
    summary: 'A .component.js file contains a JavaScript module rather than a component template.',
    causes: [
      'An ordinary JavaScript module or helper was saved with a .component.js extension.',
      'A class-based component was placed in a .component.js file instead of using single-file component syntax.',
      'A component file contains export, import, class, or variable declarations at the top level instead of HTML markup.'
    ],
    remedies: [
      'Rename non-component JavaScript files to end with .js rather than .component.js.',
      'Convert class-based components to single-file component template syntax, or use .js for class components registered manually.',
      'Ensure the .component.js file begins with template markup or Avenx declaration tags (<state>, <computed>, <action>, etc.).'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w63'
  },
  AVX_W64: {
    code: 'AVX_W64',
    name: 'AtlasComputedCircularDependency',
    severity: 'warning',
    category: 'compiler',
    summary: 'A computed property reads itself directly or through a cycle of other computeds.',
    causes: [
      'A <computed> expression names its own declaration on the right-hand side.',
      'Two or more computeds form a mutual READS cycle (a reads b, b reads a).'
    ],
    remedies: [
      'Rewrite the expression so it does not reference its own key.',
      'Break mutual cycles by deriving one computed from state or from a non-circular computed.',
      'Run `avenx why <owner>.<computed>` to inspect the edges Atlas recorded.',
      'Silence it for one project with `"warnings": { "AVX_W64": "off" }` in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w64'
  },
  AVX_W71: {
    code: 'AVX_W71',
    name: 'CompilerBareDollarMember',
    severity: 'warning',
    category: 'compiler',
    summary: 'A bare identifier starting with $ was used that is not an injected helper.',
    causes: [
      'Accessing a component instance member (such as $destroy, $isMounted, or $inspect) without "this.".',
      'A typo in an injected $ helper name (such as $ref instead of $refs).'
    ],
    remedies: [
      'Access component instance members via "this.<member>" (e.g. "this.$destroy()").',
      'Verify the spelling of injected helpers ($route, $router, $emit, $watch, $watchEffect, $nextTick, $refs, $element, $slots, $app).'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w71'
  },
  AVX_W78: {
    code: 'AVX_W78', name: 'AtlasNoEntryPoint', severity: 'warning', category: 'compiler',
    summary: 'The application entry file contains no mount or router startup.',
    causes: ['The only mount call was removed or commented out after registering components.'],
    remedies: ['Call app.mount(), app.mountPage() or app.initRouter().',
      'For an intentionally unmounted library bundle, set warnings.AVX_W78 to "off".'],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w78'
  },
  AVX_C07: {
    code: 'AVX_C07',
    name: 'CompilerBridgeNotFound',
    severity: 'error',
    category: 'compiler',
    summary: 'A bridge import could not be resolved to a bridge module.',
    causes: [
      'A component, page or bridge imports a .bridge.js file that does not exist, usually after a typo or a move.'
    ],
    remedies: [
      'Correct the import path, or create the bridge file. The message lists every bridge the project did discover.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c07'
  },
  AVX_C08: {
    code: 'AVX_C08',
    name: 'CompilerBridgeDuplicateName',
    severity: 'error',
    category: 'compiler',
    summary: 'Two bridge files resolve to the same bridge name.',
    causes: [
      'Bridge names are derived from file names, so files with the same base name in different folders collide.'
    ],
    remedies: [
      'Rename one of the files so each bridge name is unique, for example auth.bridge.js to admin-auth.bridge.js.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c08'
  },
  AVX_C09: {
    code: 'AVX_C09',
    name: 'CompilerBridgeUnsupportedImport',
    severity: 'error',
    category: 'compiler',
    summary: 'A bridge imports a module the Avenx bundler could not inline.',
    causes: [
      'The bridge imports something the bundler cannot resolve into the bridge bundle. An import that resolves to nothing is now reported as AVX_C17 instead.'
    ],
    remedies: [
      'Keep helpers inside the bridge file, or import only modules the bundler can resolve.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c09'
  },
  AVX_C10: {
    code: 'AVX_C10',
    name: 'CompilerBridgeIsolatedImport',
    severity: 'error',
    category: 'compiler',
    summary: 'A component with the isolated contract imports a bridge.',
    causes: [
      'An isolated component may not reach outside its own state, and importing a bridge does exactly that.'
    ],
    remedies: [
      'Remove the bridge import and pass the value in as a prop, or drop the isolated contract.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c10'
  },
  AVX_C11: {
    code: 'AVX_C11',
    name: 'CompilerBridgeCircularImport',
    severity: 'error',
    category: 'compiler',
    summary: 'Bridge modules import each other in a cycle.',
    causes: [
      'Bridges are initialised in dependency order, so a cycle has no valid order and would fail at load time.'
    ],
    remedies: [
      'Move the shared state into a third bridge that both import, or pass the value as an action argument instead of reaching across.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c11'
  },
  AVX_C12: {
    code: 'AVX_C12',
    name: 'CompilerBridgeInvalidModule',
    severity: 'error',
    category: 'compiler',
    summary: 'A .bridge.js file is not a bridge module.',
    causes: [
      'The file does not import the bridge() factory from the Avenx runtime and export the definition it returns.'
    ],
    remedies: [
      'Convert the module to export default bridge({ state: { } }), or rename the file if it is not meant to be a bridge.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c12'
  },
  AVX_C13: {
    code: 'AVX_C13',
    name: 'CompilerRuntimeMissing',
    severity: 'error',
    category: 'compiler',
    summary: 'The Avenx runtime bundle file is missing from the installed package.',
    causes: [
      'The avenx-core install is incomplete or damaged. This code is retired: the runtime is now source linked into the application graph, and a missing install surfaces as AVX_C17 instead.'
    ],
    remedies: [
      'Reinstall avenx-core, or run npm run build if you are working inside the framework repository.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c13'
  },
  AVX_C14: {
    code: 'AVX_C14',
    name: 'CompilerHookFailed',
    severity: 'error',
    category: 'compiler',
    summary: 'A build lifecycle hook command failed.',
    causes: [
      'A prebuild or postbuild command configured under hooks in avenx.config.json exited non-zero. A hook is part of the build, so its failure aborts the build.'
    ],
    remedies: [
      'Run the hook command yourself to see its output and fix it, or remove it from hooks if it is not meant to gate the build.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c14'
  },
  AVX_C15: {
    code: 'AVX_C15',
    name: 'CompilerInvalidOutput',
    severity: 'error',
    category: 'compiler',
    summary: 'The compiler produced output that is not valid JavaScript.',
    causes: [
      'The final generated JavaScript fails the compiler parse check. This is a compiler defect, not a mistake in your source, and nothing was written to the output directory.'
    ],
    remedies: [
      'Report the defect with the source that triggered it. The previous build is still in place.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c15'
  },
  AVX_C16: {
    code: 'AVX_C16',
    name: 'CompilerDuplicateBundleBinding',
    severity: 'error',
    category: 'compiler',
    summary: 'Two modules compile to the same bundle-scope name.',
    causes: [
      'A compiled application is one script, so two modules publishing the same uniquely named binding collide in the bundle scope.'
    ],
    remedies: [
      'Rename the class, the exported binding, or the file so the two no longer collide.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c16'
  },
  AVX_C17: {
    code: 'AVX_C17',
    name: 'CompilerUnresolvedImport',
    severity: 'error',
    category: 'compiler',
    summary: 'An import could not be resolved to any module.',
    causes: [
      'The imported path does not match a file, package export, or alias the bundler can resolve.',
      'The package is installed, but its exports field keeps the imported subpath private, or the file the subpath maps to does not exist.'
    ],
    remedies: [
      'Fix the import path or install the missing package. The build stops rather than dropping the import, because a bundle missing a module fails later at run time.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c17'
  },
  AVX_C18: {
    code: 'AVX_C18',
    name: 'CompilerMissingExport',
    severity: 'error',
    category: 'compiler',
    summary: 'An import names something the target module does not export.',
    causes: [
      'The imported name is misspelled, was renamed, or was never exported by the target module.'
    ],
    remedies: [
      'Use one of the names the module does export. The message lists them and suggests the closest match.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c18'
  },
  AVX_C19: {
    code: 'AVX_C19',
    name: 'CompilerModuleUnreadable',
    severity: 'error',
    category: 'compiler',
    summary: 'The import and export declarations of a module could not be read.',
    causes: [
      'The module contains import or export syntax the bundler module reader cannot describe.'
    ],
    remedies: [
      'Simplify the declaration. If the syntax is valid ES modules, report it: a gap in the reader is a bug.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c19'
  },
  AVX_C20: {
    code: 'AVX_C20',
    name: 'CompilerBundleCycle',
    severity: 'error',
    category: 'compiler',
    summary: 'A module cycle carries a binding that cannot cross it.',
    causes: [
      'Two modules import each other and one imports a value rather than a function. Only function declarations are initialised before a module body runs, so reading anything else across a cycle hits the temporal dead zone.'
    ],
    remedies: [
      'Break the cycle, or move the shared value behind a function that is called after both modules load.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c20'
  },
  AVX_C21: {
    code: 'AVX_C21',
    name: 'CompilerExpressionRefused',
    severity: 'error',
    category: 'compiler',
    summary: 'A template expression, or an action or resource body, cannot be compiled because it breaks the sandbox rules.',
    causes: [
      'A template expression or inline handler names a restricted global, or touches __proto__, constructor or prototype.',
      'An action or resource body touches __proto__, constructor or prototype, or calls eval or Function. Bodies may use browser APIs, but they run through the same sandbox as template expressions.'
    ],
    remedies: [
      'In a template expression or inline handler, keep to supported expressions, or move the logic into an action if it genuinely needs a browser API.',
      'In an action or resource body, read the value another way (a component\'s name is $logContext.componentName), or move that code into a plain .js module and call it from the action.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c21'
  },
  AVX_C22: {
    code: 'AVX_C22',
    name: 'CompilerCompiledOnlyConstruct',
    severity: 'error',
    category: 'compiler',
    summary: 'A template uses a directive only the compiled renderer implements, but the template itself cannot be compiled.',
    causes: [
      'Falling back to the string renderer is not safe here: it has no rewrite for that directive and would render the tag into the document as a literal element.'
    ],
    remedies: [
      'Move the construct that refused to compile into a child component so this template compiles, or replace the conditional with data-ax-show.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c22'
  },
  AVX_W02: {
    code: 'AVX_W02',
    name: 'CompilerEmptyTemplate',
    severity: 'warning',
    category: 'compiler',
    summary: 'A component has an empty template.',
    causes: [
      'The component file declares no template content, so the component renders nothing.'
    ],
    remedies: [
      'Add the template markup, or remove the component if it is no longer used.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w02'
  },
  AVX_W04: {
    code: 'AVX_W04',
    name: 'CompilerUnmatchedForTag',
    severity: 'warning',
    category: 'compiler',
    summary: 'A template has unmatched <@for> tags.',
    causes: [
      'An <@for> block is opened without a matching close, or closed without an open.'
    ],
    remedies: [
      'Check the <@for> nesting in the template and close every opened block.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w04'
  },
  AVX_W05: {
    code: 'AVX_W05',
    name: 'CompilerTransitionParseFailed',
    severity: 'warning',
    category: 'compiler',
    summary: 'Transition tags in a template could not be parsed.',
    causes: [
      'A transition tag is malformed, unclosed, or carries an invalid attribute.'
    ],
    remedies: [
      'Fix the transition tag syntax in the template named in the message.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w05'
  },
  AVX_W06: {
    code: 'AVX_W06',
    name: 'CompilerStaticSubtreeOptimizationFailed',
    severity: 'warning',
    category: 'compiler',
    summary: 'A static subtree could not be optimised.',
    causes: [
      'The optimiser failed on a subtree it expected to be static, so that part of the template is rendered without the optimisation.'
    ],
    remedies: [
      'Check the content named in the message for dynamic constructs inside a static subtree.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w06'
  },
  AVX_W24: {
    code: 'AVX_W24',
    name: 'CompilerPreprocessorMissing',
    severity: 'warning',
    category: 'compiler',
    summary: 'A configured CSS preprocessor package is not installed, so raw CSS is used instead.',
    causes: [
      'avenx.config.json configures a preprocessor whose package is missing from the project dependencies.'
    ],
    remedies: [
      'Install the package named in the message, for example npm install -D sass, or remove the preprocessor configuration.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w24'
  },
  AVX_W25: {
    code: 'AVX_W25',
    name: 'CompilerInvalidConfig',
    severity: 'warning',
    category: 'compiler',
    summary: 'avenx.config.json could not be parsed.',
    causes: [
      'The configuration file contains invalid JSON or a syntax error.'
    ],
    remedies: [
      'Fix the parse error reported in the message, then rebuild.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w25'
  },
  AVX_W26: {
    code: 'AVX_W26',
    name: 'ComponentMethodReservedKeyCollision',
    severity: 'warning',
    category: 'compiler',
    runtime: true,
    summary: 'A component method name collides with a reserved instance method.',
    causes: [
      'An action or method is named mount, unmount, update, destroy, or scheduleUpdate, which would shadow a framework method. Lifecycle hooks such as onMount are not reserved.'
    ],
    remedies: [
      'Rename the method. Declare lifecycle behaviour as a hook such as onMount instead of an action with a reserved name.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w26'
  },
  AVX_W28: {
    code: 'AVX_W28',
    name: 'CompilerMultipleStateTags',
    severity: 'warning',
    category: 'compiler',
    summary: 'A component source contains more than one <state> tag.',
    causes: [
      'Only the first <state> declaration is reactive; subsequent tags are ignored.'
    ],
    remedies: [
      'Merge every state field into a single <state> declaration.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w28'
  },
  AVX_W30: {
    code: 'AVX_W30',
    name: 'CompilerDuplicateIdAttribute',
    severity: 'warning',
    category: 'compiler',
    summary: 'A template uses the same static id attribute more than once.',
    causes: [
      'A static id is repeated in one template, or used inside a loop where it renders once per item. Static ids must be unique.',
      'A label for or aria-labelledby that names a duplicated id still resolves, but only to the first element, so the other controls get the wrong name.',
      'The same id in different arms of one <@if> chain is not reported, since the arms never render together. Ids are compared within one template, not across components.'
    ],
    remedies: [
      'Give each element a distinct id, or use a class or data attribute for repeated elements.',
      'Inside <@for>, make the id depend on the row, for example :id="`input-${field.name}`", and bind its references the same way.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w30'
  },
  AVX_W31: {
    code: 'AVX_W31',
    name: 'CompilerPreprocessorFailed',
    severity: 'warning',
    category: 'compiler',
    summary: 'Compiling a file with a preprocessor failed.',
    causes: [
      'The preprocessor threw on the file, for example because of a syntax error in the source it processes.'
    ],
    remedies: [
      'Fix the source error the preprocessor reports for the file named in the message.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w31'
  },
  AVX_W32: {
    code: 'AVX_W32',
    name: 'CompilerContractPureViolation',
    severity: 'warning',
    category: 'compiler',
    runtime: true,
    summary: 'A component with the pure contract contains a potential side effect.',
    causes: [
      'An expression or action under the pure contract writes state, calls an impure function, or otherwise mutates the world.'
    ],
    remedies: [
      'Remove the side effect from the pure component, or drop the pure contract.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w32'
  },
  AVX_W33: {
    code: 'AVX_W33',
    name: 'CompilerContractDeterministicViolation',
    severity: 'warning',
    category: 'compiler',
    runtime: true,
    summary: 'A component with the deterministic contract contains a non-deterministic expression or call.',
    causes: [
      'The component reads the clock, randomness, or another source that can differ between renders.'
    ],
    remedies: [
      'Pass the value in as a prop or state, or drop the deterministic contract.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w33'
  },
  AVX_W34: {
    code: 'AVX_W34',
    name: 'CompilerContractRedundant',
    severity: 'warning',
    category: 'compiler',
    summary: 'A contract declaration repeats one its parent scope already enforces.',
    causes: [
      'The same contract is declared on a component and on an ancestor, so the inner declaration adds nothing.'
    ],
    remedies: [
      'Remove the redundant inner contract declaration.'
    ],
    fix: 'Removes a static, pure, deterministic or isolated attribute from an element inside a static scope.',
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w34'
  },
  AVX_W37: {
    code: 'AVX_W37',
    name: 'CompilerBridgeUnknownMember',
    severity: 'warning',
    category: 'compiler',
    summary: 'A template or action reads a member a bridge does not declare.',
    causes: [
      'The member name is usually a typo. At run time the read would silently return undefined.'
    ],
    remedies: [
      'Use one of the declared members listed in the message, or declare the member on the bridge.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w37'
  },
  AVX_W38: {
    code: 'AVX_W38',
    name: 'CompilerBridgeUnknownEvent',
    severity: 'warning',
    category: 'compiler',
    summary: 'Code subscribes to a bridge event the bridge never emits.',
    causes: [
      'The event name in on() matches no emit() call in the bridge, so the handler would never run.'
    ],
    remedies: [
      'Subscribe to one of the emitted events listed in the message, or emit the event you meant from the bridge.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w38'
  },
  AVX_W77: {
    code: 'AVX_W77',
    name: 'CompilerReconciliationMarker',
    severity: 'warning',
    category: 'compiler',
    summary: 'Authored markup uses a compiler-owned reconciliation attribute.',
    causes: ['A template explicitly sets data-ax-static, data-ax-key, or data-ax-skip.'],
    remedies: [
      'Remove static and skip markers; the compiler and renderer manage these optimizations.',
      'Use the key expression on <@for> for list identity.',
      'Silence intentional usage with "warnings": { "AVX_W77": "off" } in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w77'
  },
  AVX_W87: {
    code: 'AVX_W87',
    name: 'CompilerMisplacedForAttribute',
    severity: 'warning',
    category: 'compiler',
    summary: 'Authored markup places data-ax-for on an element other than <template>.',
    causes: [
      'A template sets data-ax-for on an ordinary element such as <li> or <div> instead of using <@for>. The renderer only processes data-ax-for on <template> elements produced by compiler lowering.'
    ],
    remedies: [
      'Replace the element attribute with <@for item in items>...</@for>.',
      'Silence intentional usage with "warnings": { "AVX_W87": "off" } in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w87'
  },
  AVX_W82: {
    code: 'AVX_W82',
    name: 'CompilerComponentUnknownEvent',
    severity: 'warning',
    category: 'compiler',
    summary: 'A template listens on a component tag for an event the component never emits. The warning shows up to five emitted names and suggests a close match when available.',
    causes: [
      'A typo in the event name on the component tag.',
      'The event was renamed in the component’s $emit call but not in the caller.',
      'The listener is left over from an event the component no longer emits.'
    ],
    remedies: [
      'Fix the spelling using the listed event names or the suggested close match.',
      'Update the caller to match the name the component passes to $emit.',
      'Remove the listener if the component no longer emits the event.',
      'If intentional, silence with `"warnings": { "AVX_W82": "off" }` in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w82'
  },
  AVX_W47: {
    code: 'AVX_W47',
    name: 'CompilerRenderNotCompiled',
    severity: 'warning',
    category: 'compiler',
    summary: 'One or more templates could not be compiled to a render program and will render through the string renderer.',
    causes: [
      'The compiler could not lower the listed templates into a render program. They render correctly, but every update re-renders, reparses, and diffs the whole template instead of updating only changed bindings.'
    ],
    remedies: [
      'Simplify the constructs in the listed templates so they compile, or silence the class with "warnings": { "AVX_W47": "off" } in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w47'
  },
  AVX_W79: {
    code: 'AVX_W79',
    name: 'CompilerUnknownDeferTrigger',
    severity: 'warning',
    category: 'compiler',
    summary: 'A <@defer> block uses an unrecognised when trigger.',
    causes: [
      'The when attribute on <@defer> is neither a known trigger keyword (idle, visible, hover, click, interaction, timer(ms), <n>ms, media(query)) nor a valid declared expression.'
    ],
    remedies: [
      'Use one of idle, visible, hover, click, interaction, timer(ms), <n>ms, media(query), or a valid expression referencing declared state/computed/methods.',
      'Silence intentional forward-compatible triggers with "warnings": { "AVX_W79": "off" } in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w79'
  },
  AVX_W81: {
    code: 'AVX_W81',
    name: 'CompilerPortalTargetMissing',
    severity: 'warning',
    category: 'compiler',
    summary: 'A static <@portal to="..."> target selector matches no element in index.html or any compiled template.',
    causes: [
      'A <@portal> specifies a static ID selector such as to="#overlays" that is missing from index.html and compiled component/page templates.'
    ],
    remedies: [
      'Add the target container to index.html or a rendered component template.',
      'Silence intentional runtime-created targets with "warnings": { "AVX_W81": "off" } in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w81'
  },
  AVX_W86: {
    code: 'AVX_W86',
    name: 'CompilerSuspenseInvalidAttribute',
    severity: 'warning',
    category: 'compiler',
    summary: 'A <@suspense> boundary uses a non-numeric or negative timing attribute.',
    causes: [
      'The delay or min-duration attribute on <@suspense> is negative, empty, or non-numeric.'
    ],
    remedies: [
      'Provide a non-negative number in milliseconds, such as delay="100" min-duration="400".',
      'Silence this warning with "warnings": { "AVX_W86": "off" } in avenx.config.json.'
    ],
    fix: 'Removes the "ms" unit from a delay or min-duration such as "200ms".',
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w86'
  },
  AVX_C38: {
    code: 'AVX_C38',
    name: 'CompilerInvalidSwitchBranch',
    severity: 'error',
    category: 'compiler',
    summary: 'A <@switch> block has an invalid branch order, duplicate <@default>, or missing subject/case expression.',
    causes: [
      'A <@default> branch appears before a <@case> branch or is repeated.',
      'A <@switch> header has no subject expression, or a <@case> header has no match expression.'
    ],
    remedies: [
      'Place a single <@default> branch last inside <@switch>.',
      'Provide a subject expression on <@switch subject> and at least one expression on each <@case expr>.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c38'
  },
  AVX_C39: {
    code: 'AVX_C39',
    name: 'CompilerOrphanSwitchBranch',
    severity: 'error',
    category: 'compiler',
    summary: 'A <@case> or <@default> tag appears outside a <@switch> block.',
    causes: [
      'A <@case> or <@default> element was placed outside any enclosing <@switch>.'
    ],
    remedies: [
      'Move the <@case> or <@default> directly inside a <@switch subject>...</@switch> block.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c39'
  },
  AVX_C40: {
    code: 'AVX_C40',
    name: 'CompilerInvalidEventTiming',
    severity: 'error',
    category: 'compiler',
    summary: 'A .debounce or .throttle event modifier has no usable delay, or a binding has more than one of them.',
    causes: [
      'The modifier has no delay, as in @input.debounce.',
      'The delay is not a whole number of milliseconds from 1 to 2147483647: it is negative, zero, a fraction, a unit such as 300ms, or an expression.',
      'The delay contains a space or its parentheses are not closed.',
      'The same binding combines .debounce and .throttle, or repeats one of them.'
    ],
    remedies: [
      'Write a literal delay directly after the modifier, such as @input.debounce(300) or @scroll.throttle(100).',
      'Keep one timing modifier per binding.',
      'For a delay that changes at run time, use a watcher with its debounce or throttle option.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c40'
  },
  AVX_C41: {
    code: 'AVX_C41',
    name: 'CompilerInvalidBindModifier',
    severity: 'error',
    category: 'compiler',
    summary: 'A data-ax-bind modifier does not exist, or has no meaning on the bound control.',
    causes: [
      'The modifier is misspelled, or is an event modifier such as .prevent or .debounce(300).',
      '.number is on a control that does not hold a typed number: a select, a checkbox, a radio button, a contenteditable element, or an input of type file, color, email, url or a date or time type.',
      '.lazy is on a contenteditable element, which fires no change event.'
    ],
    remedies: [
      'Use only .number, .trim and .lazy, in any order.',
      'To get a number from a select, convert the bound string in a computed value or an action.',
      'To delay the work rather than the write, put .debounce(ms) on an @input listener beside the binding.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_c41'
  },
  AVX_W93: {
    code: 'AVX_W93',
    name: 'CompilerDuplicateSwitchCase',
    severity: 'warning',
    category: 'compiler',
    summary: 'A <@switch> block declares the same <@case> value more than once.',
    causes: [
      'Two <@case> branches (or two entries in a comma-separated <@case>) evaluate to the same expression or string literal.'
    ],
    remedies: [
      'Remove the duplicate branch or merge shared markup into one comma-separated <@case a, b>.',
      'Silence this warning with "warnings": { "AVX_W93": "off" } in avenx.config.json.'
    ],
    docsUrl: 'https://docs.avenx-js.com/troubleshooting/errors/#avx_w93'
  }
};
