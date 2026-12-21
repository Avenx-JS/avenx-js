/**
 * @file templates.js
 * @description Template expression, loop-scope, and render-edge collection for Atlas.
 * @module lib/compiler/atlas/templates
 */

import collectTemplateEvents from '../templateEvents.js';
import { AtlasEdgeKind, AtlasNodeKind, Confidence, UnresolvedReason } from './AppModel.js';
import { collectTagListeners } from './events.js';
import { analyzeExpression, applyExpressionAnalysis } from './expressions.js';
import { resolveReference, scanReferences } from './resolve.js';
import { collectAddressedSlots, findElementInner } from './slots.js';
import { lineIndex, maskDeclarations, positionAt } from './source.js';

/**
 * Collects scoped-slot variable names declared in a masked template so they
 * are tagged as `SLOT_SCOPE` rather than unknown identifiers.
 * @param {string} masked - Masked component source.
 * @param {Set<string>} slotProps - Set to populate.
 * @returns {void}
 */
function collectSlotPropNames(masked, slotProps) {
  const slotPropsRegex = /data-slot-props\s*=\s*"([^"]*)"/gi;
  let slotMatch;
  while ((slotMatch = slotPropsRegex.exec(masked)) !== null) {
    for (const part of slotMatch[1].split(/[\s,]+/)) {
      if (part.trim()) slotProps.add(part.trim());
    }
  }
}

/**
 * Records a `<@for>` loop start, analyses its list expression, pushes its
 * bound item variables onto `loopStack`, and analyses any `key` expression.
 * @param {object} event - Loop start event from `collectTemplateEvents`.
 * @param {object} context - `{ownerId, baseScope}`.
 * @param {object} position - `{line, column}` of the event.
 * @param {object} loc - `{file, line, column}` of the event.
 * @param {Array<object>} loopStack - Active loop variable stack.
 * @param {object} sink - `{addNode, addEdge, addUnresolved, getNodeKind}` callbacks.
 * @returns {void}
 */
function handleLoopStart(event, context, position, loc, loopStack, sink) {
  const { ownerId, baseScope } = context;
  const bindingId = `${AtlasNodeKind.BINDING}:${ownerId}@${position.line}:${position.column}`;
  sink.addNode({
    id: bindingId,
    kind: AtlasNodeKind.BINDING,
    owner: ownerId,
    binding: 'for',
    expression: String(event.list).trim(),
    loc,
  });
  sink.addEdge({ from: ownerId, to: bindingId, kind: AtlasEdgeKind.DECLARES, confidence: Confidence.CERTAIN });

  applyExpressionAnalysis(
    sink,
    analyzeExpression({ from: bindingId, code: event.list, scope: baseScope, loc, getNodeKind: sink.getNodeKind }),
  );

  // The item binding stands for an element of the list, so a later read of
  // `item.qty` resolves back to the state key the list came from.
  const listRefs = scanReferences(String(event.list));
  const first = listRefs.references.find((ref) => ref.kind === 'read');
  const resolved = first ? resolveReference(first, baseScope) : null;

  // Every name the header binds, not just the first. `[a, b] in pairs`
  // binds two, and registering only one left the other unresolvable.
  const bindings = event.bindings && event.bindings.length > 0 ? event.bindings : [event.item];
  for (const bound of bindings) {
    loopStack.push({ name: bound, previous: baseScope.loopVars.get(bound), groupSize: bindings.length });
    baseScope.loopVars.set(bound, {
      resolved: resolved && resolved.target ? resolved : null,
    });
  }

  // The key is evaluated *inside* the loop -- `key="row.id"` reads the item
  // -- so it is analysed after the binding exists. Analysing it first
  // reported the loop variable as an unresolved identifier on every keyed
  // list, which is the one shape a keyed list always has.
  if (event.key) {
    applyExpressionAnalysis(
      sink,
      analyzeExpression({ from: bindingId, code: event.key, scope: baseScope, loc, getNodeKind: sink.getNodeKind }),
    );
  }
}

/**
 * Pops one `<@for>` frame group from `loopStack` and restores any shadowed
 * outer loop variables.
 * @param {Map<string, object>} loopVars - Active loop variables map.
 * @param {Array<object>} loopStack - Active loop variable stack.
 * @returns {void}
 */
function handleLoopEnd(loopVars, loopStack) {
  // One frame per name the header bound, popped in reverse so a shadowed
  // outer binding is restored to what it was.
  const count = loopStack.length > 0 ? loopStack[loopStack.length - 1].groupSize || 1 : 0;
  for (let i = 0; i < count; i += 1) {
    const frame = loopStack.pop();
    if (!frame) break;
    if (frame.previous) loopVars.set(frame.name, frame.previous);
    else loopVars.delete(frame.name);
  }
}

/**
 * Records a template interpolation, directive, condition, or event handler.
 * @param {object} event - Template event from `collectTemplateEvents`.
 * @param {object} context - `{ownerId, file, starts, baseScope}`.
 * @param {Array<object>} loopStack - Active loop variable stack.
 * @param {object} sink - `{addNode, addEdge, addUnresolved, getNodeKind}` callbacks.
 * @returns {void}
 */
function handleTemplateEvent(event, context, loopStack, sink) {
  const { ownerId, file, starts, baseScope } = context;
  const position = positionAt(starts, event.index);
  const loc = { file, line: position.line, column: position.column };

  if (event.type === 'loop_start') {
    handleLoopStart(event, context, position, loc, loopStack, sink);
    return;
  }

  if (event.type === 'loop_end') {
    handleLoopEnd(baseScope.loopVars, loopStack);
    return;
  }

  if (event.type === 'interpolation' || event.type === 'directive' || event.type === 'condition') {
    const bindingId = `${AtlasNodeKind.BINDING}:${ownerId}@${position.line}:${position.column}`;
    sink.addNode({
      id: bindingId,
      kind: AtlasNodeKind.BINDING,
      owner: ownerId,
      // A condition is a binding like any other: it reads state and the DOM
      // depends on the result. Leaving it out made AVX_W40 report state that
      // only a condition reads as read nowhere in the application.
      binding: event.type === 'condition' ? event.name : event.type === 'directive' ? event.name : 'text',
      expression: String(event.expr).trim(),
      loc,
    });
    sink.addEdge({ from: ownerId, to: bindingId, kind: AtlasEdgeKind.DECLARES, confidence: Confidence.CERTAIN });
    applyExpressionAnalysis(
      sink,
      analyzeExpression({
        from: bindingId,
        code: event.expr,
        scope: baseScope,
        loc,
        // data-ax-bind is two-way: it renders the value and writes it back.
        writeBack: event.name === 'data-ax-bind',
        getNodeKind: sink.getNodeKind,
      }),
    );
    return;
  }

  if (event.type === 'event') {
    const handlerId = `${AtlasNodeKind.HANDLER}:${ownerId}@${position.line}:${position.column}`;
    sink.addNode({
      id: handlerId,
      kind: AtlasNodeKind.HANDLER,
      owner: ownerId,
      event: event.name,
      expression: String(event.expr).trim(),
      loc,
    });
    sink.addEdge({ from: ownerId, to: handlerId, kind: AtlasEdgeKind.DECLARES, confidence: Confidence.CERTAIN });
    applyExpressionAnalysis(
      sink,
      analyzeExpression({ from: handlerId, code: event.expr, scope: baseScope, loc, getNodeKind: sink.getNodeKind }),
    );
  }
}

/**
 * Walks a component's template and records what each construct relates to.
 *
 * Runs over the **masked original source**, so every node's location is the
 * line and column the developer wrote, not an offset into a rewritten string.
 * @param {object} unit - `{ownerId, file, starts, masked, baseScope}`.
 * @param {string} unit.ownerId - The owning component or page node id.
 * @param {string} unit.file - Root-relative source file path.
 * @param {number[]} unit.starts - Line start offsets.
 * @param {string} unit.masked - Masked component source.
 * @param {object} unit.baseScope - Base resolution scope.
 * @param {object} sink - `{addNode, addEdge, addUnresolved, getNodeKind}` callbacks.
 * @returns {void}
 */
export function collectTemplateRelationships(unit, sink) {
  const { masked, baseScope } = unit;
  const events = collectTemplateEvents(masked);

  // Scoped-slot variables come from whichever parent fills the slot, so they
  // are named here only to keep them out of the unknown-identifier bucket.
  collectSlotPropNames(masked, baseScope.slotProps);

  /** @type {Array<{name: string, previous: object|undefined, groupSize: (number|undefined)}>} */
  const loopStack = [];

  for (const event of events) {
    handleTemplateEvent(event, unit, loopStack, sink);
  }
}

/**
 * Records which components a template renders.
 *
 * Kept separate from the expression walk because the compiler resolves child
 * components by class name after every component has been discovered, so this
 * runs once the model knows what exists.
 * @param {object} unit - `{ownerId, content, file, known, masked?, starts?}`.
 * @param {string} unit.ownerId - The owning component or page node id.
 * @param {string} unit.content - The component source.
 * @param {string} unit.file - Root-relative source file path.
 * @param {Map<string, string>} unit.known - Maps component class name to node id.
 * @param {string} [unit.masked] - Pre-masked source.
 * @param {number[]} [unit.starts] - Precomputed line start offsets.
 * @param {object} sink - `{addEdge, addUnresolved, mergeEdgeListeners?}` callbacks.
 * @returns {void}
 */
export function collectRenderEdges(unit, sink) {
  const { ownerId, content, file, known } = unit;
  const masked = unit.masked || maskDeclarations(content);
  const starts = unit.starts || lineIndex(content);
  const tagRegex = /<([A-Z][A-Za-z0-9]*)\b/g;
  let match;
  while ((match = tagRegex.exec(masked)) !== null) {
    const tagName = match[1];
    const target = known.get(tagName);
    if (!target) {
      sink.addUnresolved({
        reason: UnresolvedReason.DYNAMIC_COMPONENT,
        expr: `<${tagName}>`,
        owner: ownerId,
        loc: { file, line: positionAt(starts, match.index).line },
      });
      continue;
    }
    if (target === ownerId) continue;

    const range = findElementInner(masked, tagName, match.index);
    const addressed = range ? collectAddressedSlots(range.inner) : { slots: [], dynamic: false };
    const listeners = collectTagListeners(masked, match.index).map((listener) => {
      const position = positionAt(starts, listener.offset);
      return { event: listener.event, line: position.line, column: position.column };
    });
    // Components passed in as slot content render inside this one's root, so
    // what they emit bubbles through it to a listener on this tag.
    const slotted = new Set();
    let dynamicSlotted = false;
    if (range && listeners.length > 0) {
      for (const inner of range.inner.matchAll(/<([A-Z][A-Za-z0-9]*)\b/g)) {
        const innerTarget = known.get(inner[1]);
        if (innerTarget) slotted.add(innerTarget);
        else dynamicSlotted = true;
      }
    }

    const edge = {
      from: ownerId,
      to: target,
      kind: AtlasEdgeKind.RENDERS,
      confidence: Confidence.CERTAIN,
      loc: { file, line: positionAt(starts, match.index).line },
      ...(addressed.slots.length > 0 ? { slots: addressed.slots } : {}),
      ...(addressed.dynamic ? { dynamicSlots: true } : {}),
      ...(listeners.length > 0 ? { listeners } : {}),
      ...(slotted.size > 0 ? { slotted: [...slotted].sort() } : {}),
      ...(dynamicSlotted ? { dynamicSlotted: true } : {}),
    };
    if (!sink.addEdge(edge) && listeners.length > 0 && sink.mergeEdgeListeners) {
      // Two tags of one component on the same line share an edge. Keep the
      // second tag's listeners rather than dropping them with its duplicate.
      sink.mergeEdgeListeners(edge, listeners, slotted, dynamicSlotted);
    }
  }
}
