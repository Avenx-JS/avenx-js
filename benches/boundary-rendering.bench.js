/**
 * @file boundary-rendering.bench.js
 * @description What a boundary-wrapped keyed list costs on compiled vs string paths.
 *
 * `<@suspense>` and `<@errorBoundary>` used to force the whole component onto
 * the string renderer, turning every update of a boundary-wrapped list into a
 * full template re-render, HTML parse, and DOM diff. Both now lower to
 * compiled blocks, so updating one row inside a boundary scales with the
 * change rather than with the list.
 */
import './support/dom.js';

import { compileComponent, cleanup } from './support/compileFixture.js';
import * as S from './support/scenarios.js';

const SIZES = [20, 100, 500];
const ITERATIONS = 20;

/**
 * Builds `size` rows.
 * @param {number} size - How many rows.
 * @returns {Array<{id: number, label: string}>} The rows.
 */
function makeRows(size) {
  return Array.from({ length: size }, (_, i) => ({ id: i, label: `row ${i}` }));
}

/**
 * Mounts a compiled boundary-wrapped list class on one of the two paths.
 * @param {Function} ComponentClass - The compiled class.
 * @param {object} saved - Saved program statics.
 * @param {number} size - How many rows to start with.
 * @param {boolean} compiled - Whether to keep the render program.
 * @returns {Promise<{component: object, el: Element}>} The mount.
 */
async function mount(ComponentClass, saved, size, compiled) {
  if (compiled) {
    ComponentClass.__axProgram = saved.program;
    ComponentClass.__axProgramExprs = saved.exprs;
  } else {
    delete ComponentClass.__axProgram;
  }

  const el = document.createElement('div');
  document.body.appendChild(el);
  const component = new ComponentClass({}, {});
  component.mount(el);
  component.state.rows = makeRows(size);
  await component.$nextTick();

  if (el.querySelectorAll('li').length !== size) {
    throw new Error(
      `expected ${size} rows on the ${compiled ? 'compiled' : 'string'} path, got ${el.querySelectorAll('li').length}`,
    );
  }

  return { component, el };
}

/**
 * Times one scenario on one path.
 * @param {Function} ComponentClass - The compiled class.
 * @param {object} saved - Saved program statics.
 * @param {number} size - List size.
 * @param {boolean} compiled - Which path.
 * @param {function(object): void} mutate - The mutation to time.
 * @returns {Promise<number>} Average milliseconds per update.
 */
async function time(ComponentClass, saved, size, compiled, mutate) {
  const { component, el } = await mount(ComponentClass, saved, size, compiled);

  mutate(component);
  await component.$nextTick();

  const start = performance.now();
  for (let i = 0; i < ITERATIONS; i++) {
    mutate(component);
    await component.$nextTick();
  }
  const elapsed = performance.now() - start;

  component.unmount();
  el.remove();
  return elapsed / ITERATIONS;
}

let renameCounter = 0;

/**
 * Renames one row inside the boundary-wrapped list.
 * @param {object} component - The mounted component.
 */
function renameOneRow(component) {
  component.state.rows[0].label = `renamed ${renameCounter++}`;
}

let appendCounter = 100000;

/**
 * Appends one row inside the boundary-wrapped list.
 * @param {object} component - The mounted component.
 */
function appendRow(component) {
  component.state.rows.push({ id: appendCounter++, label: 'appended' });
}

console.log('Running boundary-rendering benchmark');
console.log('happy-dom, not a browser: read the ratios, not the absolute numbers.\n');

let totalTime = 0;
let samples = 0;

for (const boundary of ['suspense', 'errorBoundary']) {
  const { source } = S.boundaryWrappedList(1, boundary);
  const ComponentClass = compileComponent(source, `BenchBoundary_${boundary}`);
  if (!ComponentClass.__axProgram) {
    throw new Error(`<@${boundary}> list did not compile to a render program`);
  }
  const saved = {
    program: ComponentClass.__axProgram,
    exprs: ComponentClass.__axProgramExprs,
  };

  for (const [label, mutate] of [
    [`<@${boundary}> one row renamed`, renameOneRow],
    [`<@${boundary}> one row appended`, appendRow],
  ]) {
    console.log(`${label}:`);
    for (const size of SIZES) {
      const compiled = await time(ComponentClass, saved, size, true, mutate);
      const string = await time(ComponentClass, saved, size, false, mutate);
      totalTime += compiled + string;
      samples += 2;

      const ratio = compiled > 0 ? (string / compiled).toFixed(1) : 'n/a';
      console.log(
        `  rows=${String(size).padStart(4)}   compiled: ${compiled.toFixed(3).padStart(8)} ms` +
          `   string: ${string.toFixed(3).padStart(8)} ms   ${ratio}x`,
      );
    }
    console.log('');
  }
}

console.log(`Total time: ${totalTime.toFixed(2)}ms`);
console.log(`Average time per update: ${(totalTime / samples).toFixed(4)}ms`);
console.log(`Ops/sec: ${Math.round(1000 / (totalTime / samples))}`);

cleanup();
