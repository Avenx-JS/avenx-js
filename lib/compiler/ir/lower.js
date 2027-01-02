/**
 * @file lower.js
 * @description Lowers the template IR to a render program.
 *
 * ## What a program is now
 *
 * A skeleton, a list of ops, and a list of **blocks**. A block has the same
 * shape as the root -- skeleton, ops, marker counts -- and control flow refers
 * to blocks by index. `<@if>` becomes one op naming its arms; `<@for>` becomes
 * one op naming its body block, its list expression and its key.
 *
 * That is the whole difference from the previous design, and it is what lets a
 * list compile at all. Before, a loop body had no representation: the compiler
 * rewrote it into a `<template data-ax-for>` element and the runtime parsed the
 * body's markup again on every pass. A block is that body, parsed once and
 * cloned per item, with its own ops addressing its own nodes.
 *
 * ## Expressions are indices, not source
 *
 * An op carries `x: 3`, not `x: "cart.total"`. The sources are interned into an
 * array this function returns *beside* the program, the caller compiles them
 * positionally into the component's expression table, and the array itself
 * never reaches the bundle.
 *
 * The previous design keyed the compiled table by the expression's source text,
 * so every expression shipped twice -- once as a key and once as compiled code
 * -- and the contract between compiler and runtime was string identity, which
 * nothing could check. An index is checkable, smaller, and means a program is
 * self-contained: the runtime never needs the template source to work out what
 * a binding meant.
 *
 * ## Scope inside a block
 *
 * A loop body reads names the enclosing component does not declare. The op
 * records the binding names (`as`, `ix`); the runtime derives a scope holding
 * them and evaluates the block's expressions against it. The compiler does not
 * rewrite `item.qty` into anything else, because the name is what the author
 * wrote and what every diagnostic, Atlas edge and trace entry has to keep
 * calling it.
 * @module lib/compiler/ir/lower
 */

import { serializeHTML } from '../parser/htmlTree.js';
import { IRKind, IRRefusal, RefusalReason } from './nodes.js';
import { OpKind, PROGRAM_VERSION } from '../render/program.js';
import { parseDeferTriggers } from '../utils/deferTriggers.js';

/**
 * Attribute the runtime resolves bound elements by, before it is stripped.
 * @type {string}
 */
const ELEMENT_MARKER = 'data-axb';

/**
 * Blocks that render where they are written, next to a text anchor.
 * @type {Set<string>}
 */
const BLOCKS_IN_PLACE = new Set([
  IRKind.IF,
  IRKind.SWITCH,
  IRKind.FOR,
  IRKind.DEFER,
  IRKind.SUSPENSE,
  IRKind.ERROR_BOUNDARY,
]);

/**
 * Interns strings, returning a stable index per distinct value.
 *
 * Two bindings that read `cart.total` share one compiled closure and one entry,
 * which is the same de-duplication the source-keyed table got for free from
 * being an object. Nothing depends on the de-duplication for correctness; it
 * exists so a template that reads one value in ten places costs one closure.
 */
class Interner {
  /**
   * Creates an empty intern table.
   */
  constructor() {
    /** @type {Map<string, number>} */
    this.index = new Map();
    /** @type {string[]} */
    this.values = [];
  }

  /**
   * Returns the index for a source string, adding it when new.
   * @param {string} source - The expression or statement source.
   * @returns {number} Its index.
   */
  intern(source) {
    const key = String(source);
    const existing = this.index.get(key);
    if (existing !== undefined) return existing;
    const id = this.values.length;
    this.index.set(key, id);
    this.values.push(key);
    return id;
  }
}

/**
 * Builds one block: a skeleton, its ops, and its marker counts.
 *
 * A block is created for the root fragment and for every fragment control flow
 * owns. Markers are numbered per block because each block is parsed and cloned
 * independently, so ids only have to be unique within one skeleton.
 */
class BlockBuilder {
  /**
   * @param {object} context - The shared lowering context.
   */
  constructor(context) {
    this.context = context;
    /** @type {object[]} */
    this.ops = [];
    this.elements = 0;
    this.texts = 0;
  }

  /**
   * Allocates an element marker on a skeleton node.
   * @param {object} node - The skeleton node being built.
   * @returns {number} The marker id.
   */
  markElement(node) {
    if (node.attrs[ELEMENT_MARKER] === undefined) {
      node.attrs[ELEMENT_MARKER] = String(this.elements++);
    }
    return Number(node.attrs[ELEMENT_MARKER]);
  }

  /**
   * Allocates a text marker and returns the skeleton comment that holds it.
   * @returns {{id: number, node: object}} The marker id and its skeleton node.
   */
  markText() {
    const id = this.texts++;
    return { id, node: { type: 'comment', content: `axt:${id}`, attrs: {}, children: [] } };
  }
}

/**
 * Lowers an IR tree to a render program.
 * @param {object} ir - The root fragment from {@link module:lib/compiler/ir/build}.
 * @param {object} [options] - Lowering options.
 * @param {string[]} [options.voidTags] - Project-specific void tag names.
 * @returns {{program: object|null, expressions: string[], statements: string[],
 *   refusal: {reason: string, detail: string}|null}}
 *   The program plus the sources its indices refer to, or the refusal.
 */
export function lowerToProgram(ir, options = {}) {
  const voidTags = options.voidTags || [];
  const production = options.production === true;
  const expressions = new Interner();
  const statements = new Interner();
  /** @type {object[]} */
  const blocks = [];
  let hasValidation = false;
  /** @type {Map<object, string|null>} The slot an IR node is for, filled by `noteSlots`. */
  const slotOf = new Map();

  const context = { expressions, statements, blocks, voidTags, production };

  /**
   * Lowers a fragment into a new block and returns its index.
   * @param {object} irFragment - The fragment to lower.
   * @returns {number} The block's index in `blocks`.
   */
  function lowerBlock(irFragment) {
    // Reserved before the body is lowered, so a block nested inside this one
    // gets a later index and the array stays append-only. Without the
    // placeholder a nested block would take this block's slot.
    const slotIndex = blocks.length;
    blocks.push(null);

    const builder = new BlockBuilder(context);
    const skeleton = lowerNodes(irFragment.children, builder);

    blocks[slotIndex] = {
      html: serializeHTML(skeleton, voidTags),
      ops: builder.ops,
      elements: builder.elements,
      texts: builder.texts,
    };
    return slotIndex;
  }

  /**
   * Lowers a list of IR nodes into skeleton nodes, emitting ops into `builder`.
   * @param {object[]} nodes - IR nodes.
   * @param {BlockBuilder} builder - The block being built.
   * @returns {object[]} Skeleton nodes.
   */
  function lowerNodes(nodes, builder) {
    const out = [];

    for (const node of nodes) {
      switch (node.kind) {
        case IRKind.TEXT:
          out.push({ type: 'text', content: node.value, attrs: {}, children: [] });
          break;

        case IRKind.COMMENT:
          out.push({ type: 'comment', content: node.value, attrs: {}, children: [] });
          break;

        case IRKind.INTERPOLATION: {
          const marker = builder.markText();
          const op = {
            k: node.raw ? OpKind.RAW : OpKind.TEXT,
            t: marker.id,
            x: expressions.intern(node.expr),
          };
          if (node.loc) op.loc = node.loc;
          builder.ops.push(op);
          out.push(marker.node);
          break;
        }

        case IRKind.ELEMENT:
          out.push(lowerElement(node, builder));
          break;

        case IRKind.COMPONENT:
          out.push(lowerComponent(node, builder));
          break;

        case IRKind.IF:
          out.push(lowerConditional(node, builder));
          break;

        case IRKind.SWITCH:
          out.push(lowerSwitch(node, builder));
          break;

        case IRKind.FOR:
          out.push(lowerIteration(node, builder));
          break;

        case IRKind.SLOT:
          out.push(lowerSlot(node, builder));
          break;

        case IRKind.DEFER:
          out.push(lowerDefer(node, builder));
          break;

        case IRKind.SUSPENSE:
          out.push(lowerBoundary(OpKind.SUSPENSE, node, builder));
          break;

        case IRKind.ERROR_BOUNDARY:
          out.push(lowerBoundary(OpKind.ERROR_BOUNDARY, node, builder));
          break;

        case IRKind.DEADLOCK:
          out.push(lowerDeadlock(node, builder));
          break;

        case IRKind.VIRTUAL_LIST:
          out.push(lowerVirtualList(node, builder));
          break;

        case IRKind.PORTAL:
          out.push(lowerPortal(node, builder));
          break;

        default:
          throw new IRRefusal(RefusalReason.UNKNOWN_DIRECTIVE, `IR node "${node.kind}"`);
      }
      // Whatever renders at a text anchor has pushed its own op last.
      if (slotOf.has(node)) builder.ops[builder.ops.length - 1].slot = slotOf.get(node);
    }

    return out;
  }

  /**
   * Notes which slot each binding and block is for, in what a component is passed or in the
   * fallback of an outlet.
   *
   * While one of them shows nothing, the runtime only sees its anchor and can't tell what
   * belongs there, or that anything does. So the op carries the slot's name as `slot`, `''`
   * for the default one. A block with elements for more than one slot has no single place, and
   * its op carries `null`. So do those in the rows of such a list: as long as the list has no
   * place, it doesn't update, and they would go on with old items.
   * @param {object[]} nodes - IR nodes.
   * @param {boolean} [placed] - False in the rows of such a list.
   */
  function noteSlots(nodes, placed = true) {
    for (const node of nodes) {
      const names = [...slotNames([node])];
      const single = names.length < 2;
      const atAnchor = node.kind === IRKind.INTERPOLATION || BLOCKS_IN_PLACE.has(node.kind);
      if (atAnchor) slotOf.set(node, placed && single ? names[0] || '' : null);
      const inside = placed && (single || node.kind !== IRKind.FOR);
      blockBodies(node).forEach((body) => noteSlots(body.children, inside));
    }
  }

  /**
   * Emits the transition op for an element or component when present.
   * @param {object} node - The IR element or component.
   * @param {object} skeleton - Its skeleton node.
   * @param {BlockBuilder} builder - The block being built.
   */
  function lowerTransition(node, skeleton, builder) {
    if (!node.transition) return;
    const element = builder.markElement(skeleton);
    if (node.transition.name !== undefined) {
      const op = { k: OpKind.TRANSITION, e: element, n: node.transition.name };
      if (node.transition.appear) op.ap = 1;
      builder.ops.push(op);
      return;
    }
    const op = { k: OpKind.TRANSITION, e: element, x: expressions.intern(node.transition.expr) };
    if (node.transition.fallback !== undefined) {
      op.f = node.transition.fallback;
    }
    if (node.transition.appear) op.ap = 1;
    builder.ops.push(op);
  }

  /**
   * Emits the ops for one element's bindings and events.
   * @param {object} node - The IR element.
   * @param {object} skeleton - Its skeleton node.
   * @param {BlockBuilder} builder - The block being built.
   */
  function lowerBindings(node, skeleton, builder) {
    for (const binding of node.bindings) {
      const element = builder.markElement(skeleton);

      if (binding.type === 'attrParts') {
        builder.ops.push({
          k: OpKind.ATTR_PARTS,
          e: element,
          a: binding.name,
          p: binding.parts.map((part) => {
            if (typeof part === 'string') return part;
            const p = { x: expressions.intern(part.expr) };
            if (part.loc) p.loc = part.loc;
            return p;
          }),
        });
        continue;
      }

      const kind = {
        attr: OpKind.ATTR,
        bool: OpKind.BOOL,
        show: OpKind.SHOW,
        class: OpKind.CLASS,
        html: OpKind.HTML,
        editable: OpKind.EDITABLE,
        style: OpKind.STYLE,
        custom: OpKind.CUSTOM,
        domProp: OpKind.DOM_PROP,
      }[binding.type];

      if (!kind) {
        throw new IRRefusal(RefusalReason.UNKNOWN_DIRECTIVE, `binding "${binding.type}"`);
      }

      const op = { k: kind, e: element, x: expressions.intern(binding.expr) };
      // The location travels in every build, production included (#1757):
      // it is what lets a compiled binding name the expression source and
      // its file:line:column instead of the interned table index. The
      // template itself still does not ship; the frame is built from the
      // location's own line text.
      if (binding.loc) {
        op.loc = binding.loc;
      }
      if (kind === OpKind.ATTR || kind === OpKind.BOOL || kind === OpKind.DOM_PROP) {
        op.a = binding.name;
      }
      if (kind === OpKind.CUSTOM) {
        op.n = binding.name;
        op.m = binding.modifiers;
        if (binding.attr) op.a = binding.attr;
        // The directive binding's `expression` is the attribute's source
        // text. The development-only `__axProgramExprSrc` table does not
        // exist in production, so the op carries the source itself; without
        // it a directive's mounted/updated/unmounted hooks all see
        // `expression: undefined` in a production build.
        if (typeof binding.expr === 'string') op.s = binding.expr;
      }
      builder.ops.push(op);
    }

    for (const event of node.events) {
      builder.ops.push({
        k: OpKind.EVENT,
        e: builder.markElement(skeleton),
        n: event.event,
        m: event.modifiers.length > 0 ? event.modifiers : undefined,
        x: statements.intern(event.expr),
      });
    }
  }

  /**
   * Lowers an element.
   * @param {object} node - The IR element.
   * @param {BlockBuilder} builder - The block being built.
   * @returns {object} The skeleton node.
   */
  function lowerElement(node, builder) {
    const skeleton = {
      type: 'element',
      tagName: node.tag,
      attrs: { ...node.attrs },
      isSelfClosing: node.selfClosing,
      children: [],
      content: '',
    };

    if (
      node.attrs['data-ax-validate'] !== undefined ||
      node.bindings.some((b) => b.name === 'data-ax-validate')
    ) {
      hasValidation = true;
    }

    // A subtree the compiler proved static can never produce an op, so it is
    // emitted whole and never descended into. This is where a large static
    // template stops costing anything: no ops, no markers, no walk.
    if (
      node.isStatic &&
      !node.transition &&
      node.bindings.length === 0 &&
      node.events.length === 0 &&
      isPurelyStatic(node.children)
    ) {
      skeleton.children = lowerStatic(node.children);
      return skeleton;
    }

    lowerTransition(node, skeleton, builder);
    lowerBindings(node, skeleton, builder);
    skeleton.children = lowerNodes(node.children, builder);
    return skeleton;
  }

  /**
   * Emits a provably static subtree verbatim.
   * @param {object[]} nodes - IR nodes known to contain nothing dynamic.
   * @returns {object[]} Skeleton nodes.
   */
  function lowerStatic(nodes) {
    return nodes.map((node) => {
      if (node.kind === IRKind.TEXT) {
        return { type: 'text', content: node.value, attrs: {}, children: [] };
      }
      if (node.kind === IRKind.COMMENT) {
        return { type: 'comment', content: node.value, attrs: {}, children: [] };
      }
      if (node.kind === IRKind.ELEMENT) {
        if (node.attrs['data-ax-validate'] !== undefined) {
          hasValidation = true;
        }
        return {
          type: 'element',
          tagName: node.tag,
          attrs: { ...node.attrs },
          isSelfClosing: node.selfClosing,
          children: lowerStatic(node.children),
          content: '',
        };
      }
      // A static mark that turns out to contain something dynamic is a bug in
      // whatever applied the mark, not something to render around.
      throw new IRRefusal(RefusalReason.MALFORMED, `"${node.kind}" inside a subtree marked static`);
    });
  }

  /**
   * Lowers a child component to its mount placeholder plus prop ops.
   *
   * The placeholder keeps the `data-avenx-comp` shape the component mounter
   * already looks for, so composition works through one mechanism rather than
   * two during the migration.
   * @param {object} node - The IR component.
   * @param {BlockBuilder} builder - The block being built.
   * @returns {object} The skeleton node.
   */
  function lowerComponent(node, builder) {
    const skeleton = {
      type: 'element',
      tagName: 'div',
      attrs: { 'data-avenx-comp': node.name },
      isSelfClosing: false,
      children: [],
      content: '',
    };

    lowerTransition(node, skeleton, builder);

    for (const prop of node.props) {
      // Refs and validation attributes belong to the parent and live on the
      // component's mount point instead of being passed as child props.
      if (
        prop.name === 'data-ax-ref' ||
        prop.name === 'data-ax-validate' ||
        prop.name === 'data-ax-validate-messages'
      ) {
        if (prop.name === 'data-ax-validate') {
          hasValidation = true;
        }
        if (prop.kind === 'static') {
          skeleton.attrs[prop.name] = prop.value;
        } else if (prop.kind === 'parts') {
          builder.ops.push({
            k: OpKind.ATTR_PARTS,
            e: builder.markElement(skeleton),
            a: prop.name,
            p: prop.parts.map((part) => (typeof part === 'string' ? part : { x: expressions.intern(part.expr) })),
          });
        } else {
          builder.ops.push({
            k: OpKind.ATTR,
            e: builder.markElement(skeleton),
            a: prop.name,
            x: expressions.intern(prop.expr),
          });
        }
        continue;
      }
      emitComponentProp(prop, skeleton, builder);
    }

    noteSlots(node.children);
    skeleton.children = lowerNodes(node.children, builder);
    return skeleton;
  }

  /**
   * Emits a single component prop or component event op onto `skeleton`.
   * @param {object} prop - Prop descriptor from `buildProps`.
   * @param {object} skeleton - Target host skeleton node.
   * @param {BlockBuilder} builder - The block being built.
   */
  function emitComponentProp(prop, skeleton, builder) {
    if (prop.kind === 'event') {
      const [event, ...modifiers] = prop.name.slice(1).split('.');
      builder.ops.push({
        k: OpKind.EVENT,
        e: builder.markElement(skeleton),
        n: event,
        m: modifiers.length > 0 ? modifiers : undefined,
        x: statements.intern(prop.expr),
      });
      return;
    }

    // A literal prop is an op too, rather than a `data-props-*` attribute
    // holding its own source. The attribute form required the mounter to
    // evaluate that source through the component's source-keyed expression
    // table, which is the one thing a compiled component does not have -- and
    // it was the last place the compiled path still read an expression out of
    // the DOM.
    const expr =
      prop.kind === 'static'
        ? literalPropExpression(prop.value)
        : prop.kind === 'parts'
          ? prop.parts.map((part) => (typeof part === 'string' ? JSON.stringify(part) : `(${part.expr})`)).join(' + ')
          : prop.expr;

    builder.ops.push({
      k: OpKind.PROP,
      e: builder.markElement(skeleton),
      n: prop.name,
      x: expressions.intern(expr),
    });
  }

  /**
   * Lowers a `<VirtualList>` node to a host mount point, host bindings/props, and a compiled row block.
   * @param {object} node - The IR virtual list node.
   * @param {BlockBuilder} builder - The block being built.
   * @returns {object} The skeleton node.
   */
  function lowerVirtualList(node, builder) {
    const skeleton = {
      type: 'element',
      tagName: 'div',
      attrs: { 'data-avenx-comp': 'VirtualList', ...(node.attrs || {}) },
      isSelfClosing: false,
      children: [],
      content: '',
    };

    if (
      node.attrs?.['data-ax-validate'] !== undefined ||
      node.bindings.some((b) => b.name === 'data-ax-validate')
    ) {
      hasValidation = true;
    }

    lowerTransition(node, skeleton, builder);
    lowerBindings(node, skeleton, builder);

    for (const prop of node.props) {
      emitComponentProp(prop, skeleton, builder);
    }

    if (node.body) {
      const b = lowerBlock(node.body);
      builder.ops.push({
        k: OpKind.VIRTUAL_LIST,
        e: builder.markElement(skeleton),
        b,
        as: node.itemVar || 'item',
      });
    }

    return skeleton;
  }

  /**
   * Lowers a conditional to an anchor and one op naming its arms.
   * @param {object} node - The IR conditional.
   * @param {BlockBuilder} builder - The block being built.
   * @returns {object} The anchor skeleton node.
   */
  function lowerConditional(node, builder) {
    const marker = builder.markText();
    const arms = node.branches.map((branch) => {
      const arm = {
        x: branch.test === null ? null : expressions.intern(branch.test),
        b: lowerBlock(branch.body),
      };
      if (branch.loc) arm.loc = branch.loc;
      return arm;
    });

    builder.ops.push({ k: OpKind.IF, t: marker.id, arms });
    return marker.node;
  }

  /**
   * Lowers a `<@switch>` block to an anchor and one op whose subject is
   * interned once and evaluated once per render.
   * @param {object} node - The IR switch node.
   * @param {BlockBuilder} builder - The block being built.
   * @returns {object} The anchor skeleton node.
   */
  function lowerSwitch(node, builder) {
    const marker = builder.markText();
    const cases = node.cases.map((entry) => {
      const lowered = {
        xs: entry.values.map((v) => expressions.intern(v)),
        b: lowerBlock(entry.body),
      };
      if (entry.loc) lowered.loc = entry.loc;
      return lowered;
    });

    const op = {
      k: OpKind.SWITCH,
      t: marker.id,
      x: expressions.intern(node.subject),
      c: cases,
    };
    if (node.defaultBody) op.d = lowerBlock(node.defaultBody);
    if (node.loc) op.loc = node.loc;
    builder.ops.push(op);
    return marker.node;
  }

  /**
   * Lowers an iteration to an anchor and one op naming its body block.
   * @param {object} node - The IR iteration.
   * @param {BlockBuilder} builder - The block being built.
   * @returns {object} The anchor skeleton node.
   */
  function lowerIteration(node, builder) {
    const marker = builder.markText();
    const op = {
      k: OpKind.FOR,
      t: marker.id,
      x: expressions.intern(node.list),
      b: lowerBlock(node.body),
    };
    if (node.loc) op.loc = node.loc;
    if (node.item) op.as = node.item;
    // `[a, b] in pairs` destructures each element. Recorded as the names, in
    // order, so the runtime binds `a` to `item[0]` without re-reading a header.
    if (node.destructure) op.ds = node.destructure;
    if (node.key) op.key = expressions.intern(node.key);
    if (node.transition) op.tr = node.transition;
    if (node.empty) op.emp = lowerBlock(node.empty);

    builder.ops.push(op);
    return marker.node;
  }

  /**
   * Lowers a deferred block to an anchor and one op.
   *
   * A trigger that names a condition becomes an expression index, so the op's
   * own effect re-evaluates it; every other trigger is a subscription the
   * runtime makes once and is carried as the literal the author wrote.
   * @param {object} node - The IR defer node.
   * @param {BlockBuilder} builder - The block being built.
   * @returns {object} The anchor skeleton node.
   */
  function lowerDefer(node, builder) {
    const marker = builder.markText();
    const op = { k: OpKind.DEFER, t: marker.id, b: lowerBlock(node.body) };
    if (node.loc) op.loc = node.loc;
    if (node.placeholder) op.ph = lowerBlock(node.placeholder);
    if (node.name) op.n = node.name;
    if (node.onLoad) op.l = statements.intern(node.onLoad);

    const triggers = Array.isArray(node.when) ? node.when : parseDeferTriggers(node.when);
    if (triggers) {
      op.when = triggers.length === 1 ? triggers[0] : triggers;
    } else {
      op.x = expressions.intern(node.when);
      // Carry the expression source when a load handler reads `event.detail.trigger`,
      // because production builds omit `__axProgramExprSrc`.
      if (node.onLoad && typeof node.when === 'string') op.s = node.when;
    }

    builder.ops.push(op);
    return marker.node;
  }

  /**
   * Lowers a `<@suspense>` or `<@errorBoundary>` node to an anchor and one op.
   * @param {string} kind - `OpKind.SUSPENSE` or `OpKind.ERROR_BOUNDARY`.
   * @param {object} node - The IR boundary node.
   * @param {BlockBuilder} builder - The block being built.
   * @returns {object} The anchor skeleton node.
   */
  function lowerBoundary(kind, node, builder) {
    const marker = builder.markText();
    const op = { k: kind, t: marker.id, b: lowerBlock(node.body) };
    if (node.fallback) {
      op.fb = lowerBlock(node.fallback);
      if (kind === OpKind.ERROR_BOUNDARY && node.errorAs && node.errorAs !== 'error') {
        op.as = node.errorAs;
      }
    }
    if (kind === OpKind.SUSPENSE) {
      if (node.delay > 0) op.delay = node.delay;
      if (node.minDuration > 0) op.min = node.minDuration;
    }
    builder.ops.push(op);
    return marker.node;
  }

  /**
   * Lowers a `<@deadlock>` node to a `[data-ax-deadlock]` container element with an internal anchor and op.
   * @param {object} node - The IR deadlock node.
   * @param {BlockBuilder} builder - The block being built.
   * @returns {object} The container skeleton node.
   */
  function lowerDeadlock(node, builder) {
    const marker = builder.markText();
    const attrs = {
      'data-ax-deadlock': 'true',
      'data-ax-deadlock-name': node.name || 'anonymous',
    };
    if (node.maxDepth !== null && node.maxDepth !== undefined) {
      attrs['data-ax-deadlock-depth'] = String(node.maxDepth);
    }
    if (node.action) {
      attrs['data-ax-deadlock-action'] = node.action;
    }
    if (node.isolated) {
      attrs['data-ax-deadlock-isolated'] = node.isolated;
    }

    const skeleton = {
      type: 'element',
      tagName: 'div',
      attrs,
      isSelfClosing: false,
      children: [marker.node],
      content: '',
    };

    const op = {
      k: OpKind.DEADLOCK,
      e: builder.markElement(skeleton),
      t: marker.id,
      name: node.name || 'anonymous',
      b: lowerBlock(node.body),
    };
    if (node.fallback) {
      op.fb = lowerBlock(node.fallback);
      if (node.errorAs && node.errorAs !== 'error') {
        op.as = node.errorAs;
      }
    }
    builder.ops.push(op);
    return skeleton;
  }

  /**
   * Lowers a portal block to an anchor and one op pointing at the external target.
   * @param {object} node - The IR portal node.
   * @param {BlockBuilder} builder - The block being built.
   * @returns {object} The anchor skeleton node.
   */
  function lowerPortal(node, builder) {
    const marker = builder.markText();
    const op = {
      k: OpKind.PORTAL,
      t: marker.id,
      b: lowerBlock(node.body),
    };
    if (node.loc) op.loc = node.loc;
    if (node.trapFocus) op.tf = 1;

    if (node.toExpr !== undefined) {
      op.x = expressions.intern(node.toExpr);
    } else if (Array.isArray(node.toParts)) {
      const expr = node.toParts
        .map((part) => (typeof part === 'string' ? JSON.stringify(part) : `(${part.expr})`))
        .join(' + ');
      op.x = expressions.intern(expr);
    } else {
      op.to = node.to ?? 'body';
    }

    builder.ops.push(op);
    return marker.node;
  }

  /**
   * Lowers a slot outlet.
   *
   * A slot stays a real `<slot>` element in the skeleton, with its fallback as
   * its children, because transclusion is owned by the component mounter: the
   * parent knows what it passed down, the child does not, and the mounter is
   * where the two meet. An anchor and a block here would give the outlet a
   * second owner that cannot see the content it is supposed to render.
   *
   * The fallback is lowered into this block rather than its own, so a binding
   * inside fallback content is an ordinary op of the enclosing skeleton and
   * updates without the slot having to re-render.
   * @param {object} node - The IR slot.
   * @param {BlockBuilder} builder - The block being built.
   * @returns {object} The skeleton node.
   */
  function lowerSlot(node, builder) {
    if (node.fallback) noteSlots(node.fallback.children);
    return {
      type: 'element',
      tagName: 'slot',
      attrs: node.name && node.name !== 'default' ? { name: node.name } : {},
      isSelfClosing: false,
      children: node.fallback ? lowerNodes(node.fallback.children, builder) : [],
      content: '',
    };
  }

  try {
    const rootBuilder = new BlockBuilder(context);
    const skeleton = lowerNodes(ir.children, rootBuilder);

    const program = {
      v: PROGRAM_VERSION,
      html: serializeHTML(skeleton, voidTags),
      ops: rootBuilder.ops,
      elements: rootBuilder.elements,
      texts: rootBuilder.texts,
    };
    // Omitted when empty rather than emitted as `[]`. A template with no
    // control flow is the common case, and `programBlocks` already treats an
    // absent array as none.
    if (blocks.length > 0) {
      program.blocks = blocks;
    }
    if (hasValidation) {
      program.val = 1;
    }

    return {
      program,
      expressions: expressions.values,
      statements: statements.values,
      refusal: null,
    };
  } catch (error) {
    if (error instanceof IRRefusal) {
      return {
        program: null,
        expressions: [],
        statements: [],
        refusal: { reason: error.reason, detail: error.detail },
      };
    }
    throw error;
  }
}

/**
 * The fragments a block can render in its place.
 * @param {object} node - An IR node.
 * @returns {object[]} The fragments. None if the node is no such block.
 */
function blockBodies(node) {
  if (!BLOCKS_IN_PLACE.has(node.kind)) return [];
  const parts = (node.branches || node.cases || []).map((part) => part.body);
  return [...parts, node.body, node.defaultBody, node.empty, node.placeholder, node.fallback].filter(Boolean);
}

/**
 * The names of the slots that nodes passed to a component are for.
 * @param {object[]} nodes - IR nodes.
 * @returns {Set<string>} The names, `''` for the default slot. A bound name adds a second one, so
 *   that it never counts as the only slot. White space, comments and portals add none.
 */
function slotNames(nodes) {
  const names = new Set();
  for (const node of nodes) {
    if (node.kind === IRKind.COMMENT || node.kind === IRKind.PORTAL) continue;
    if (node.kind === IRKind.TEXT && !node.value.trim()) continue;

    if (BLOCKS_IN_PLACE.has(node.kind)) {
      blockBodies(node).forEach((body) => slotNames(body.children).forEach((name) => names.add(name)));
    } else if (node.kind === IRKind.ELEMENT) {
      // A bare `slot` is parsed as "true".
      const { slot = '' } = node.attrs;
      names.add(slot === 'default' || slot === 'true' ? '' : slot);
      if (node.bindings.some((binding) => binding.name === 'slot')) names.add('{{ }}');
    } else {
      names.add('');
    }
  }
  return names;
}

/**
 * Whether a subtree contains nothing that needs an op.
 *
 * The static mark is applied by an earlier pass, and a mark that turns out to
 * wrap control flow is a disagreement between two passes rather than something
 * to render around. Checking here means the disagreement costs an ordinary
 * compile of that subtree instead of refusing the whole template.
 * @param {object[]} nodes - IR nodes.
 * @returns {boolean} True when every node is literal markup.
 */
function isPurelyStatic(nodes) {
  return nodes.every((node) => {
    if (node.kind === IRKind.TEXT || node.kind === IRKind.COMMENT) return true;
    if (node.kind !== IRKind.ELEMENT) return false;
    if (node.transition || node.bindings.length > 0 || node.events.length > 0) return false;
    return isPurelyStatic(node.children);
  });
}

/**
 * Renders a literal prop value as the expression source the mounter expects.
 *
 * The component mounter evaluates `data-props-*` as an expression, so a literal
 * has to arrive quoted -- except for the four literals that mean themselves.
 * @param {string} value - The attribute value as written.
 * @returns {string} An expression source.
 */
function literalPropExpression(value) {
  const trimmed = String(value).trim();
  if (
    trimmed === 'true' ||
    trimmed === 'false' ||
    trimmed === 'null' ||
    (trimmed !== '' && !Number.isNaN(Number(trimmed)))
  ) {
    return trimmed;
  }
  return `'${trimmed.replace(/'/g, "\\'")}'`;
}
