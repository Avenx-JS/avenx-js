/**
 * @file runtime.js
 * @description Virtual runtime-capability prelude module emitters for Avenx builds.
 * @module lib/compiler/modules/runtime
 */

/**
 * Builds the module that installs Avenx's documented globals.
 *
 * ## A deliberate narrowing
 *
 * The concatenated build had no module system, so generated component classes
 * reached the runtime through bare globals and `globalThis.Avenx` had to carry
 * the whole export surface for anything else to be reachable at all.
 *
 * Generated modules now import what they use, so the global object is no longer
 * a mechanism — it is a compatibility surface. It carries exactly the names
 * `lib/core/globals.js` declares public. Importing the whole namespace to
 * publish it would pin every module in the runtime into every bundle, which
 * would trade a real saving for an escape hatch that imports already provide.
 *
 * Bare globals on `__avx_root` are restricted to `names` (`PUBLIC_GLOBALS`),
 * while `namespaceOnly` members are attached strictly to the namespace object
 * (`globalThis[namespace]`) for plugin runtime resolution.
 * @param {string[]} names - The public global names installed as bare globals.
 * @param {string} namespace - The namespace global's name.
 * @param {string[]} [namespaceOnly] - Additional names published only on the namespace.
 * @returns {string} The module source.
 */
export function globalsModule(names, namespace, namespaceOnly = []) {
  const allImports = [...new Set([...names, ...namespaceOnly])];
  return [
    `import { ${allImports.join(', ')} } from 'avenx-core/runtime';`,
    '',
    `const __avx_public = { ${allImports.join(', ')} };`,
    '',
    'const __avx_root =',
    "  typeof globalThis !== 'undefined'",
    '    ? globalThis',
    "    : typeof window !== 'undefined'",
    '      ? window',
    "      : typeof global !== 'undefined'",
    '        ? global',
    '        : null;',
    '',
    'if (__avx_root) {',
    `  __avx_root[${JSON.stringify(namespace)}] = __avx_public;`,
    `  for (const __avx_name of ${JSON.stringify(names)}) {`,
    '    __avx_root[__avx_name] = __avx_public[__avx_name];',
    '  }',
    '}',
    '',
  ].join('\n');
}

/**
 * Builds the module that configures Rewind for this project.
 *
 * A project that leaves `rewind` alone gets no module at all, so the defaults
 * baked into the journal are the only thing shipped and the bundle is
 * unchanged from what it was before Rewind existed.
 * @param {object} settings - Non-default journal settings.
 * @returns {string} The module source.
 */
export function rewindConfigModule(settings) {
  return [
    "import { journal } from 'avenx-core/runtime';",
    '',
    `journal.configure(${JSON.stringify(settings)});`,
    '',
  ].join('\n');
}

/**
 * Builds the development-only module that exposes the trace recorder.
 *
 * ## Why this module exists at all
 *
 * The recorder used to ship to every bundle, production included, because a
 * pre-bundled runtime blob had no way to leave anything out. Now it ships when
 * something references it, and in a production build nothing does -- which
 * makes the documentation's promise that recording "never reaches a production
 * build" structurally true rather than nearly true.
 *
 * `avenx serve --trace` still has to work, and it works by calling
 * `window.Avenx.installTraceRecorder(...)` from an injected script. So a
 * development build imports the recorder here, which both keeps it in the graph
 * and puts it where the dev server looks for it. Development and production
 * differ in exactly this: whether the debugging tool is present.
 * @param {string} namespace - The namespace global's name.
 * @returns {string} The module source.
 */
export function devtoolsModule(namespace) {
  const names = [
    'installTraceRecorder',
    'uninstallTraceRecorder',
    'isRecording',
    'TRACE_ENDPOINT',
    'startRecording',
    'stopRecording',
    'activeRecorder',
  ];

  return [
    `import { ${names.join(', ')} } from 'avenx-core/runtime';`,
    '',
    `const __avx_devtools = { ${names.join(', ')} };`,
    '',
    'const __avx_root =',
    "  typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null;",
    '',
    `if (__avx_root && __avx_root[${JSON.stringify(namespace)}]) {`,
    `  Object.assign(__avx_root[${JSON.stringify(namespace)}], __avx_devtools);`,
    '}',
    '',
  ].join('\n');
}

/**
 * Builds the module that installs the expression interpreter.
 *
 * The counterpart of the recorder above, and present for the same reason: a
 * development build should keep working while a template is being edited, and a
 * production build should not carry a JavaScript parser that can never run.
 *
 * It also publishes `interpretedSources` on the namespace: the sources the
 * interpreter actually ran. In a build with no AVX_W48 that list must stay
 * empty, and the E2E parity fixture asserts it does -- an entry there is an
 * expression that works in development and throws in production with nothing
 * at build time saying so.
 * @param {string} namespace - The namespace global's name.
 * @returns {string} The module source.
 */
export function interpreterModule(namespace) {
  return [
    '// Installs the expression interpreter.',
    '//',
    '// A development build keeps working while a template is being edited: an',
    '// expression the generator could not compile -- reported as AVX_W48 -- is',
    '// interpreted instead of failing. A production build imports nothing here,',
    '// so the parser, the tree-walking evaluator and the old source-text sandbox',
    '// are unreachable and the bundler drops them. That is the whole of the',
    '// difference, and it is why a production bundle contains no `new Function`.',
    "import { interpretedSources } from 'avenx-core/runtime/interpreter';",
    '',
    'const __avx_root =',
    "  typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null;",
    '',
    `if (__avx_root && __avx_root[${JSON.stringify(namespace)}]) {`,
    `  __avx_root[${JSON.stringify(namespace)}].interpretedSources = interpretedSources;`,
    '}',
    '',
  ].join('\n');
}

/**
 * A module that pulls the string renderer into the bundle.
 *
 * Added to the entry graph only when at least one component in the build could
 * not be compiled to a render program. An application whose every template
 * compiles never references the renderer, so the bundler drops it -- about
 * 87 KB of source that most applications no longer execute a line of.
 * @returns {string} The module source.
 */
export function stringRendererModule() {
  return [
    '// Installs the string renderer.',
    '//',
    '// This build contains at least one component whose template the compiler',
    '// could not lower -- reported as AVX_W47 with the construct that caused it',
    '// -- so the pre-IR rendering path has to be here to render it. A build',
    '// where every template compiles imports nothing here, and the patcher, the',
    '// list manager, the defer manager and the template renderer all leave the',
    '// graph.',
    "import 'avenx-core/runtime/string-renderer';",
    '',
  ].join('\n');
}
