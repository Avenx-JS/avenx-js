/**
 * @file exportTest.js
 * @description Turns a recorded trace into an executable regression test.
 *
 * This is the part of the feature that earns its keep. A causal view explains
 * a bug once; an exported test keeps it fixed. The step from "I reproduced it"
 * to "there is a test for it" is the expensive one on every team, and a trace
 * already contains everything that step needs: the inputs, the expected
 * observations, and the responses to replay instead of the network.
 *
 * The generated file is deliberately readable and deliberately editable. It is
 * a starting point a developer prunes — delete the assertions you do not care
 * about, keep the ones that describe the bug — not an opaque artifact.
 * @module lib/core/trace/exportTest
 */

import { TraceNodeType, Determinism, INPUT_TYPES, indexNodes } from './schema.js';
import { formatCaptured } from './capture.js';

/**
 * Neutralises a recorded value for use inside a generated comment.
 *
 * A trace is not necessarily trustworthy: with `avenx serve --trace` running,
 * any page the developer visits can POST one to the ingest endpoint. Recorded
 * text was interpolated into comments verbatim, so `*` + `/` closed a block
 * comment and a newline ended a line comment, and whatever followed became
 * executable source.
 *
 * Every line terminator JavaScript recognises is replaced -- including U+2028
 * and U+2029, which end a line in source even though they are not `\n` -- and a
 * comment terminator is broken up so it cannot close the comment it sits in.
 * @param {any} value - The recorded value.
 * @param {number} [limit] - Maximum characters to keep.
 * @returns {string} Text that is safe in a line or block comment.
 */
function comment(value, limit = 200) {
  const text = value === null || value === undefined ? '' : String(value);
  const flattened = text
    .replace(/[\n\r\u2028\u2029]+/g, ' ')
    .replace(/\*\//g, '*\\/')
    .replace(/\/\*/g, '/\\*');
  return flattened.length > limit ? `${flattened.slice(0, limit)}…` : flattened;
}

/**
 * Returns a valid JavaScript identifier, or a fallback.
 *
 * The component and bridge names reach generated source as bindings rather than
 * as data, so they are validated instead of escaped: anything that is not an
 * identifier cannot be written there at all.
 * @param {any} name - The proposed identifier.
 * @param {string} fallback - What to use when it is not one.
 * @returns {string} A safe identifier.
 */
function identifier(name, fallback) {
  return typeof name === 'string' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : fallback;
}

/**
 * Names the generated file declares at module level or inside the test, which a
 * component name taken from a trace must not shadow or redeclare.
 * @type {Set<string>}
 */
const RESERVED_NAMES = new Set([
  'describe',
  'it',
  'expect',
  'resolve',
  'replay',
  'mountTestComponent',
  'loadComponent',
  'trace',
  'app',
  'result',
  'step',
]);

/**
 * Returns the binding for the mounted component, which must not collide with
 * the names the generated file already declares.
 * @param {any} name - The component's class name from the trace.
 * @returns {string} A safe identifier.
 */
function componentBinding(name) {
  const safe = identifier(name, 'Component');
  return RESERVED_NAMES.has(safe) ? 'Component' : safe;
}

/**
 * Escapes a value for embedding in generated source.
 * @param {any} value - The value.
 * @returns {string} A JavaScript literal.
 */
function literal(value) {
  return JSON.stringify(value);
}

/**
 * Collects the inputs replay will drive, with the observations each caused.
 * @param {object} trace - The trace.
 * @returns {object[]} One entry per input, in recorded order.
 */
function inputSteps(trace) {
  const byId = indexNodes(trace);
  const stepOf = new Map();
  const steps = [];

  for (const node of trace.nodes) {
    if (!INPUT_TYPES.has(node.type) || (node.parent !== null && node.parent !== undefined)) {
      continue;
    }
    if (node.type === TraceNodeType.RESOURCE && node.phase === 'settled') {
      continue;
    }
    stepOf.set(node.id, steps.length);
    steps.push({ index: steps.length, input: node, writes: [], dom: [], navigations: [] });
  }

  for (const node of trace.nodes) {
    let current = node;
    while (current && !stepOf.has(current.id)) {
      current = current.parent === null || current.parent === undefined ? null : byId.get(current.parent);
    }
    if (!current) {
      continue;
    }
    const step = steps[stepOf.get(current.id)];
    if (node.type === TraceNodeType.WRITE && node.to !== undefined) {
      step.writes.push(node);
    } else if (node.type === TraceNodeType.DOM && (node.op === 'text' || node.op === 'attr')) {
      step.dom.push(node);
    } else if (node.type === TraceNodeType.NAVIGATION && node !== current) {
      step.navigations.push(node);
    }
  }

  return steps;
}

/**
 * Describes an input in a comment.
 * @param {object} input - The input node.
 * @returns {string} A short label.
 */
function describe(input) {
  if (input.type === TraceNodeType.EVENT) {
    const target = input.target ? `<${comment(input.target.selector, 80)}>` : '<unknown>';
    const value = input.value !== undefined ? ` with value ${comment(literal(input.value), 80)}` : '';
    return `${comment(input.eventType, 40)} on ${target}${value}`;
  }
  if (input.type === TraceNodeType.NAVIGATION) {
    return `navigate to ${comment(input.to, 120)}`;
  }
  return comment(input.type, 40);
}

/**
 * Builds the assertion lines for one step.
 *
 * Assertions come from the recorded DOM and state changes rather than from the
 * final state alone, so a generated test fails at the step that broke rather
 * than at the end.
 * @param {object} step - A step from {@link inputSteps}.
 * @param {boolean} redacted - Whether the trace withheld values.
 * @returns {string[]} Assertion source lines, already indented.
 */
function assertionsFor(step, redacted) {
  const lines = [];

  for (const dom of step.dom) {
    if (!dom.target || dom.to === null || dom.to === undefined) {
      continue;
    }
    if (redacted && typeof dom.to === 'string' && dom.to.includes('[redacted]')) {
      continue;
    }
    const selector = literal(dom.target.selector);
    // A trace is untrusted and `nth` is written into source as a bare number,
    // so anything that is not a non-negative integer is treated as the first match.
    const nth = Number.isInteger(dom.target.nth) && dom.target.nth > 0 ? dom.target.nth : 0;
    const finder = nth === 0 ? `find(${selector})` : `findAll(${selector})[${nth}]`;
    if (dom.op === 'text') {
      lines.push(
        `      // Replay verifies the recorded text operation for ${comment(dom.target.selector, 80)}; its value may not be the element's full text.`,
      );
    } else {
      lines.push(
        `      expect(app.${finder}.getAttribute(${literal(dom.name)})).toBe(${literal(String(dom.to))});`,
      );
    }
  }

  if (lines.length === 0) {
    // A step with no assertable DOM change still deserves a line, so the
    // developer can see it happened and decide what to check.
    lines.push('      // No DOM change was recorded for this step.');
  }

  return lines;
}

/**
 * Generates the source of a regression test from a trace.
 * @param {object} trace - The trace to export.
 * @param {object} options - Generation options.
 * @param {string} options.tracePath - Import specifier for the trace JSON, relative to the test.
 * @param {string} [options.componentPath] - Import specifier for the component to mount.
 * @param {string} [options.componentName] - The component's class name, for comments.
 * @param {Array<{name: string, path: string}>} [options.bridges] - Bridges the component
 *   imports, with import specifiers relative to the generated test.
 * @param {string} [options.title] - The test's title.
 * @returns {string} The generated test source.
 */
export function generateTest(trace, options) {
  const steps = inputSteps(trace);
  const deterministic = (trace.determinism && trace.determinism.status) === Determinism.DETERMINISTIC;
  const title = options.title || `regression: ${trace.id}`;
  const redacted = !!trace.redacted;

  const lines = [];

  lines.push(
    '/**',
    ` * Regression test generated by \`avenx trace export ${comment(trace.id, 64)}\`.`,
    ' *',
    ` * Recorded ${comment(trace.createdAt || 'at an unknown time', 64)}${trace.meta && trace.meta.url ? ` at ${comment(trace.meta.url, 120)}` : ''}.`,
    ` * ${steps.length} recorded input${steps.length === 1 ? '' : 's'}.`,
    ' *',
    ' * replay() drives the recorded inputs back through the real framework and',
    ' * compares every state and DOM change against the recording. The assertions',
    ' * below are additional, and are yours to prune: keep the ones that describe',
    ' * the bug, delete the rest.',
    ' *',
    ' * Setup instructions:',
    ' * 1. Install dependencies:',
    ' *      npm install -D vitest happy-dom',
    ' * 2. Ensure vitest.config.js includes:',
    " *      test: { environment: 'happy-dom' },",
    ' * 3. Run from the project root:',
    ' *      npx vitest run',
  );

  if (!deterministic) {
    lines.push(
      ' *',
      ' * ⚠ This trace was recorded as best-effort, so replay may not reproduce it:',
    );
    for (const reason of (trace.determinism && trace.determinism.reasons) || []) {
      lines.push(` *   - ${comment(reason.reason, 120)}${reason.detail ? `: ${comment(reason.detail, 120)}` : ''}`);
    }
    lines.push(
      ' *   allowBestEffort is set below so this file runs, but the result will',
      ' *   never be reported as verified. Fix the source of non-determinism and',
      ' *   re-record for a test you can rely on.',
    );
  }

  if (redacted) {
    lines.push(
      ' *',
      ` * Redacted paths (${comment((trace.redactions || []).join(', '), 160)}) were withheld at`,
      ' * record time, so no assertion below can check them.',
    );
  }

  lines.push(' */', '');

  lines.push(
    "import { describe, it, expect } from 'vitest';",
    "import { mountTestComponent, replay } from 'avenx-core/testing';",
  );
  if (options.componentPath) {
    lines.push("import { resolve } from 'path';");
    lines.push("import { loadComponent } from 'avenx-core/tooling';");
  }

  // A component that imports a bridge compiles to a reference the bundle
  // supplies, so the test has to hand the real bridge instances in. Bridge
  // modules are ordinary ES modules, so they import normally.
  const bridges = options.bridges || [];
  // The local name is prefixed and numbered because a bridge called `expect` or
  // `resolve` would otherwise redeclare an import above; the key handed to
  // loadComponent stays the bridge's own name.
  const bridgeLocal = (index) => `__avx_bridge_${index}`;
  bridges.forEach((entry, index) => {
    lines.push(`import ${bridgeLocal(index)} from ${literal(entry.path)};`);
  });

  lines.push(`import trace from ${literal(options.tracePath)} with { type: 'json' };`, '');

  if (options.componentPath) {
    const bridgeArg =
      bridges.length > 0
        ? `,\n  { bridges: { ${bridges.map((entry, index) => `${identifier(entry.name, 'bridge')}: ${bridgeLocal(index)}`).join(', ')} } },`
        : ',';
    // import.meta.dirname rather than a URL built from import.meta.url: Vitest
    // serves the test through its module server, where import.meta.url is not a
    // file: URL and cannot be turned into a path. dirname is a plain directory
    // path on every platform, so Windows drive letters and `~` need no care.
    lines.push(
      `const ${componentBinding(options.componentName)} = loadComponent(`,
      `  resolve(import.meta.dirname, ${literal(options.componentPath)})${bridgeArg}`,
      ');',
      '',
    );
  } else {
    lines.push(
      '// The recording did not identify a single component to mount. Replace this',
      '// with however your application is set up for tests.',
      '// const Component = loadComponent(resolve(import.meta.dirname, "../src/components/…/….component.js"));',
      '',
    );
  }

  lines.push(`describe(${literal(title)}, () => {`, "  it('replays the recording without divergence', async () => {");
  lines.push('    let app;', '');
  lines.push('    try {', '      const result = await replay(trace, {');
  if (!deterministic) {
    lines.push('        // See the note above: this trace is best-effort.');
    lines.push('        allowBestEffort: true,');
  }
  lines.push('        async mount() {');
  lines.push(`          app = await mountTestComponent(${options.componentPath ? componentBinding(options.componentName) : 'Component'}, {});`);
  lines.push('          return app;', '        },');

  lines.push('        async at(step) {', '          switch (step.index) {');
  for (const step of steps) {
    lines.push(`            // Step ${step.index + 1}: ${comment(describe(step.input), 160)}`);
    lines.push(`            case ${step.index}: {`);
    for (const line of assertionsFor(step, redacted)) {
      lines.push(`        ${line}`);
    }
    lines.push('              break;', '            }');
  }
  lines.push('            default:', '              break;', '          }', '        },', '      });', '');

  lines.push(
    '      // replay() throws on divergence, so reaching here means every recorded state',
    '      // and DOM change was reproduced exactly.',
    '      expect(result.ok).toBe(true);',
  );
  if (deterministic && !redacted) {
    lines.push('      expect(result.verified, \'a deterministic trace reproduced exactly\').toBe(true);');
  }

  const finalWrites = steps.flatMap((step) => step.writes);
  const lastWrite = finalWrites[finalWrites.length - 1];
  if (lastWrite && lastWrite.path && !String(lastWrite.to).includes('[redacted]')) {
    lines.push(
      '',
      `      // Final recorded state: ${comment(lastWrite.path, 120)} ended at ${comment(formatCaptured(lastWrite.to), 80)}.`,
    );
  }

  lines.push('    } finally {', '      app?.unmount();', '    }', '  });', '});', '');

  return lines.join('\n');
}

/**
 * Suggests a file name stem for an exported trace.
 * @param {object} trace - The trace.
 * @returns {string} A kebab-case stem such as `cart-item-click`.
 */
export function suggestName(trace) {
  const nodes = trace.nodes || [];
  const component = nodes.find((node) => node.component);
  const input = nodes.find((node) => node.type === TraceNodeType.EVENT);

  const parts = [];
  if (component) {
    parts.push(
      String(component.component)
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .toLowerCase(),
    );
  }
  if (input && input.eventType) {
    parts.push(input.eventType);
  }
  if (parts.length === 0) {
    parts.push(String(trace.id || 'trace').replace(/[^a-z0-9]+/gi, '-'));
  }
  return parts.join('-').replace(/-+/g, '-');
}
