/**
 * @file blocks.js
 * @description The runtime half of control flow: conditionals, lists, slots, deferred blocks, and boundaries.
 *
 * ## What these replace
 *
 * Control flow used to live in the runtime as a search. `ListManager` ran
 * `root.querySelectorAll('template[data-ax-for]')` on every update, read the
 * list expression out of an attribute, unescaped the body markup, rendered it
 * to a string per item and diffed the result into the document. The runtime was
 * doing the compiler's job, once per update, with a string as the only record
 * of what the author had written.
 *
 * A compiled block arrives already understood. `{ k: 'for', x: 4, as: 'row',
 * key: 7, b: 2 }` says: evaluate expression 4, bind each element to `row`,
 * identify rows by expression 7, and render block 2 for each. Block 2 is a
 * skeleton parsed once for the life of the page and cloned per row, with its
 * own ops writing to its own nodes.
 *
 * ## Anchors, and why each binding owns a range
 *
 * Every construct here occupies a *range* of sibling nodes rather than one
 * node, and the range is empty for a false condition or an empty list. So the
 * compiler reserves a text anchor at the position, and the binding inserts
 * after it and remembers exactly what it inserted.
 *
 * Remembering matters: clearing by emptying the parent would take the siblings
 * that belong to other bindings, which is the bug that makes two adjacent
 * `<@if>` blocks erase each other.
 *
 * ## Reconciliation
 *
 * The list binding is keyed. Entries are matched by key, reused in place, moved
 * with the cursor as the new order is walked, and torn down when their key
 * disappears. An unkeyed list falls back to the item's position, which is the
 * documented behaviour and is why keys matter for a list that reorders.
 *
 * ## Why the instance factory is injected
 *
 * A block is rendered by a `TemplateInstance`, and a `TemplateInstance` creates
 * these bindings for its range ops. Importing the class here would make that
 * mutual, and the bundler refuses a cycle rather than relying on which half
 * happens to initialise first. The owner passes a factory instead, so the
 * dependency runs one way.
 * @module lib/core/renderer/program/blocks
 */

export { RangeBinding } from './blocks/range.js';
export { IfBinding } from './blocks/conditional.js';
export { SwitchBinding } from './blocks/switch.js';
export { ForBinding } from './blocks/iteration.js';
export { SlotBinding } from './blocks/slot.js';
export { DeferBinding } from './blocks/defer.js';
export { PortalBinding } from './blocks/portal.js';
export { SuspenseBinding, ErrorBoundaryBinding } from './blocks/boundary.js';
export { DeadlockBinding } from './blocks/deadlock.js';
