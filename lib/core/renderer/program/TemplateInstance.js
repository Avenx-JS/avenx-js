/**
 * @file TemplateInstance.js
 * @description One mounted copy of a render program, and the effects that keep
 * it in step with state.
 *
 * ## What replaces the update cycle
 *
 * The string renderer had a single reactive unit per component. Any dependency
 * of any binding woke it, and waking it meant re-rendering, re-parsing and
 * re-diffing the whole template. Change one cell in a table and the framework
 * did work proportional to the table.
 *
 * Here each op is its own reactive unit. A binding's effect reads exactly the
 * state its expression names, so a write wakes only the bindings that read it
 * and each of those writes to exactly one node. Changing one cell costs one
 * expression evaluation and one DOM write, whatever else the template contains.
 *
 * ## Why the effects are lazy with a queueing callback
 *
 * The obvious construction -- a plain effect that re-applies on every write --
 * would update the DOM synchronously inside the assignment. That is faster to
 * write and changes observable behaviour: `$nextTick` would resolve after the
 * DOM had already been touched, and an action making three writes to one value
 * would produce three DOM writes.
 *
 * So each binding uses the same shape the component's render watcher used: a
 * lazy watcher whose callback queues a job. Writes still coalesce into one
 * microtask flush, `$nextTick` still means "after the DOM has settled", and the
 * only thing that changed is how much work the flush does.
 *
 * ## Errors and suspension
 *
 * A binding that throws does not take its siblings with it -- the rest of the
 * template still updates, and the failure is reported once with the expression
 * that caused it. A binding that throws a `Promise` is a resource read under
 * Suspense, which is not an error: it is handed to the owner so the component
 * can suspend as it did before.
 * @module lib/core/renderer/program/TemplateInstance
 */

import { AvenxWatcher } from '../../reactive/watcher.js';
import { queueJob } from '../../reactive/scheduler.js';
import { AvenxErrorCodes } from '../../runtime/AvenxError.js';
import { OpKind, RANGE_OPS, programBlocks } from '../../../compiler/render/program.js';
import { enter } from '../transitions.js';
import { syncBinding } from '../controlValue.js';
import { applyProperty, releaseProperties } from '../domProperty.js';
import { getCompiledTemplate } from './CompiledTemplate.js';
import {
  DeadlockBinding,
  DeferBinding,
  ErrorBoundaryBinding,
  ForBinding,
  IfBinding,
  SwitchBinding,
  PortalBinding,
  SlotBinding,
  SuspenseBinding,
} from './blocks.js';
import {
  applyAttribute,
  applyAttributeParts,
  applyBoolean,
  applyClass,
  applyHtml,
  applyProp,
  applyRaw,
  applyShow,
  applyStyle,
  applyText,
  applyTransition,
  attachEvent,
  reportBindingError,
} from './bindings.js';

/**
 * A mounted render program.
 */
export class TemplateInstance {
  /**
   * @param {object} program - The render program to instantiate.
   * @param {object} host - The owner.
   * @param {function(string): any} host.evaluate - Evaluates an expression.
   * @param {function(Promise): void} [host.onSuspend] - Called when a binding
   *   throws a Promise, so the owner can suspend.
   * @param {number} [host.jobId] - Orders this instance's jobs against other
   *   components in a flush, so a parent still updates before its children.
   * @param {function(): void} [host.onRendered] - Called when a binding has
   *   re-applied, so the owner can fire its once-per-flush lifecycle hooks.
   * @param {function(): void} [host.onChildProps] - Called when a prop for a
   *   child component changed value.
   * @param {function(Element): void} [host.onBlockRemoved] - Called with each
   *   element of a removed block or list row, after it has left the document.
   * @param {function(): void} [host.onBeforeRender] - Called before the first
   *   binding of a flush applies, so the owner can fire `onBeforeUpdate`.
   * @param {object|null} [locals] - Names this instance binds that its
   *   component does not declare, such as a loop's item and index.
   */
  constructor(program, host, locals = null) {
    /** @type {object} */
    this.program = program;
    /** @type {object} */
    this.host = host;

    /**
     * Names this instance binds that its component does not declare -- a loop's
     * item and index. Null for a component's root instance.
     *
     * Held as one mutable object per instance so a reused list row can be given
     * a new value in place, waking only the bindings that read it, instead of
     * being rebuilt.
     * @type {object|null}
     */
    this.locals = locals;

    /**
     * Blocks this program's control flow can render.
     *
     * Read from the root program rather than from a block, because a block is
     * `{html, ops, ...}` and has no table of its own: nesting is expressed by
     * index into one table for the whole component.
     * @type {object[]}
     */
    this.blocks = programBlocks(host && host.program ? host.program : program);

    /** @type {CompiledTemplate} */
    this.compiled = getCompiledTemplate(program);

    /** @type {Element[]} */
    this.elements = [];
    /** @type {Text[]} */
    this.texts = [];

    /**
     * One entry per op, holding its watcher, its job and whatever state that
     * op kind needs to remember between runs.
     * @type {object[]}
     */
    this.bindings = [];

    /** @type {boolean} */
    this.disposed = false;

    /** @type {boolean} */
    this.refreshing = false;

    /** @type {DocumentFragment|null} */
    this.fragment = null;
  }

  /**
   * Whether the program could be prepared for this host environment.
   * @returns {boolean} True when this instance can be mounted.
   */
  get usable() {
    return !this.compiled.failed;
  }

  /**
   * Why the skeleton could not be prepared, when it could not: the compiled
   * template's failure reason ('no-dom' or 'marker-mismatch'), or null when
   * preparation succeeded. The component carries this into the fallback so
   * the diagnostic it raises names the environment cause.
   * @returns {string|null} The failure reason, or null.
   */
  get failureReason() {
    return this.compiled.failureReason;
  }

  /**
   * Clones the skeleton and runs every binding once.
   *
   * The bindings run while the tree is still detached, so the first paint sees
   * finished markup rather than a skeleton that fills in.
   * @returns {DocumentFragment|null} The populated fragment, ready to insert.
   */
  create() {
    const instance = this.compiled.instantiate();
    if (!instance) {
      return null;
    }

    this.fragment = instance.fragment;
    this.elements = instance.elements;
    this.texts = instance.texts;

    try {
      for (const op of this.program.ops) {
        if (this.disposed) break;
        this.#createBinding(op);
      }
    } catch (error) {
      this.dispose();
      throw error;
    }

    return this.fragment;
  }

  /**
   * Runs the enter sequence once for visible elements carrying `<transition appear>`
   * after the fragment has been inserted into the document.
   */
  runAppearTransitions() {
    for (const el of this.elements) {
      if (el && el._transitionAppear && el._transitionName && (!el.style || el.style.display !== 'none')) {
        enter(el, el._transitionName);
      }
    }
  }

  /**
   * Creates one binding's state, effect and job.
   * @param {object} op - The op to bind.
   * @private
   */
  #createBinding(op) {
    const binding = { op, watcher: null, job: null, range: null, virtualList: null, dispose: null };
    this.bindings.push(binding);
    // slots.js reads this when it mounts the component this content is passed to.
    if (op.slot !== undefined && this.texts[op.t]) this.texts[op.t].__axSlot = op.slot;

    if (op.k === OpKind.EVENT) {
      // A handler is attached once and lives as long as the node. Giving it a
      // reactive effect would make every write re-attach a listener, and would
      // track whatever the handler's *source* happened to read while being
      // looked up.
      binding.dispose = attachEvent(
        this.elements[op.e],
        op,
        (event) => this.host.runStatement(op.x, event, this.locals),
        this.host.onValidate || null,
      );
      return;
    }

    if (op.k === OpKind.TRANSITION && op.n !== undefined) {
      applyTransition(this.elements[op.e], op.n, !!op.ap);
      return;
    }

    if (op.k === OpKind.VIRTUAL_LIST) {
      const el = this.elements[op.e];
      const block = this.blocks[op.b];
      const itemVar = op.as || 'item';
      if (el && block) {
        const ownerLocals = this.locals;
        const hasComponents = typeof block.html === 'string' && block.html.includes('data-avenx-comp');
        let syncOuterLocals = null;
        if (ownerLocals) {
          syncOuterLocals = (targetLocals) => {
            for (const key of Object.keys(ownerLocals)) {
              if (key !== itemVar && key !== 'index') {
                targetLocals[key] = ownerLocals[key];
              }
            }
          };
        }
        el.__axVirtualList = {
          block,
          itemVar,
          hasComponents,
          createRow: (rowLocals) => {
            if (ownerLocals) {
              for (const key of Object.keys(ownerLocals)) {
                if (!(key in rowLocals)) rowLocals[key] = ownerLocals[key];
              }
            }
            return new TemplateInstance(block, this.host, rowLocals);
          },
          syncOuterLocals,
          onRowsChanged: this.host.onChildProps || null,
        };
        binding.virtualList = {
          update: () => el.__axVirtualListRefresh?.(),
          dispose: () => {
            el.__axVirtualList = null;
            el.__axVirtualListRefresh = null;
            if (this.host.onChildProps) {
              this.host.onChildProps();
            }
          },
        };
      }
      return;
    }

    if (RANGE_OPS.has(op.k)) {
      binding.range = createRangeBinding(
        op,
        this.texts[op.t],
        (block, locals, hostOverride) => new TemplateInstance(block, hostOverride || this.host, locals),
        this.blocks,
        this.locals,
        this.host.onChildProps || null,
        this.host,
        op.e !== undefined ? this.elements[op.e] : null,
      );
      if (!binding.range) {
        reportBindingError(op, new Error(`No anchor for range op "${op.k}"`), this.host);
        return;
      }
    }

    const run = () => {
      if (this.disposed) return undefined;
      try {
        this.#apply(op, binding);
      } catch (error) {
        if (error instanceof Promise) {
          // A resource read under Suspense. Not a failure: the owner decides
          // what to show while it settles.
          if (this.host.onSuspend) {
            this.host.onSuspend(error);
          }
          return undefined;
        }
        if (error && error.code === AvenxErrorCodes.STATE_MUTATION_IN_UPDATE) {
          throw error;
        }
        if (this.host.onError) {
          this.host.onError(error, op);
          return undefined;
        }
        reportBindingError(op, error, this.host);
      }
      return undefined;
    };

    const job = () => {
      if (this.disposed) return;
      // Announced before the first binding of the flush applies, not after:
      // `onBeforeUpdate` means "the DOM is about to change", and a hook that
      // fires once the first write has landed is telling the truth about the
      // second write and lying about the first. The owner coalesces it.
      if (this.host.onBeforeRender) {
        this.host.onBeforeRender();
      }
      binding.watcher.evaluate();
      // Tells the owner that *something* changed this flush. It coalesces the
      // notification itself; from here every binding reports and the owner
      // decides that means one update.
      if (this.host.onRendered) {
        this.host.onRendered();
      }
    };
    job.id = this.host.jobId || 0;
    job.component = this.host.component || null;
    job.node = (op.e !== undefined ? this.elements[op.e] : op.t !== undefined ? this.texts[op.t] : null) || null;
    job.component = this.host.component || null;
    job.node = (op.e !== undefined ? this.elements[op.e] : op.t !== undefined ? this.texts[op.t] : null) || null;
    // `name` is a read-only own property of a function expression, so the
    // scheduler's diagnostic label has to be defined rather than assigned.
    Object.defineProperty(job, 'name', { value: `binding:${op.k}`, configurable: true });
    binding.job = job;

    binding.watcher = new AvenxWatcher(run, () => queueJob(job), {
      lazy: true,
      // Trace names a woken binding by this, and "text:0" says nothing about
      // what changed. A development build supplies the expression sources, so
      // the name is the expression the binding evaluates; a production build
      // supplies none, and the index is at least unambiguous.
      name: this.#describe(op),
    });

    // The first run both paints the value and registers the dependencies that
    // will wake it. Nothing is tracked until an expression has actually been
    // evaluated, which is why this cannot be deferred to the first update.
    binding.watcher.evaluate();
  }

  /**
   * A readable name for one op, for diagnostics and Trace.
   * @param {object} op - The op.
   * @returns {string} The name.
   * @private
   */
  #describe(op) {
    const describe = this.host.describeExpression;
    const source = describe && typeof op.x === 'number' ? describe(op.x) : undefined;
    const subject = source !== undefined ? source : op.a || (typeof op.x === 'number' ? `#${op.x}` : '');
    return subject ? `${op.k} ${subject}` : op.k;
  }

  /**
   * Evaluates an expression index against this instance's local bindings.
   * @param {number} index - The expression index.
   * @param {object|null} [locals] - Bindings to use instead of this instance's.
   * @returns {any} The value.
   * @private
   */
  #evaluate(index, locals) {
    return this.host.evaluate(index, locals === undefined ? this.locals : locals);
  }

  /**
   * Evaluates one op and writes its result.
   * @param {object} op - The op.
   * @param {object} binding - Its per-binding state.
   * @private
   */
  #apply(op, binding) {
    const evaluate = (index, locals) => this.#evaluate(index, locals);

    switch (op.k) {
      case OpKind.TEXT:
        applyText(this.texts[op.t], evaluate(op.x), binding);
        return;

      case OpKind.RAW:
        applyRaw(this.texts[op.t], evaluate(op.x), binding);
        return;

      case OpKind.ATTR:
        applyAttribute(this.elements[op.e], op.a, evaluate(op.x));
        return;

      case OpKind.ATTR_PARTS: {
        let value = '';
        for (const part of op.p) {
          if (typeof part === 'string') {
            value += part;
          } else {
            const resolved = evaluate(part.x);
            value += resolved === null || resolved === undefined ? '' : String(resolved);
          }
        }
        applyAttributeParts(this.elements[op.e], op.a, value);
        return;
      }

      case OpKind.BOOL:
        applyBoolean(this.elements[op.e], op.a, evaluate(op.x));
        return;

      case OpKind.SHOW:
        applyShow(this.elements[op.e], evaluate(op.x), binding);
        return;

      case OpKind.CLASS:
        applyClass(this.elements[op.e], evaluate(op.x), binding);
        return;

      case OpKind.EDITABLE:
        syncBinding(this.elements[op.e], evaluate(op.x), op.loc?.expr, this.host.component?.$logContext);
        return;

      case OpKind.HTML:
        applyHtml(this.elements[op.e], evaluate(op.x));
        return;

      case OpKind.DOM_PROP:
        applyProperty(this.elements[op.e], op.a, evaluate(op.x));
        return;

      case OpKind.PROP:
        if (applyProp(this.elements[op.e], op.n, evaluate(op.x)) && this.host.onChildProps) {
          // Only when the value actually changed. A prop re-evaluated to the
          // same value must not schedule a child-mount pass, or a parent with
          // several children would do that pass once per prop per flush.
          this.host.onChildProps();
        }
        return;

      case OpKind.STYLE:
        applyStyle(this.elements[op.e], evaluate(op.x), binding);
        return;

      case OpKind.TRANSITION: {
        let name;
        if (op.n !== undefined) {
          name = op.n;
        } else {
          try {
            const val = evaluate(op.x);
            name = typeof val === 'string' && val !== '' ? val : op.f !== undefined ? op.f : 'ax';
          } catch {
            name = op.f !== undefined ? op.f : 'ax';
          }
        }
        applyTransition(this.elements[op.e], name, !!op.ap);
        return;
      }

      case OpKind.CUSTOM: {
        const definition = this.host.app?.directives?.get(op.n);
        if (!definition) {
          // Nothing claims it, so it is an ordinary attribute. A plain value is
          // already in the skeleton; an interpolated one is written here.
          if (op.a) applyAttribute(this.elements[op.e], op.a, evaluate(op.x));
          return;
        }
        const value = evaluate(op.x);
        const oldValue = binding.value;
        const modifiers = Object.fromEntries((op.m || []).map((name) => [name, true]));
        // The op carries the attribute source in `s`; fall back to the
        // development-only expression table for programs compiled before it
        // existed, so `expression` is a string in every build.
        const expression = typeof op.s === 'string' ? op.s : this.host.describeExpression?.(op.x);
        const info = { value, oldValue, expression, modifiers };
        const el = this.elements[op.e];
        if (!binding.initialized) {
          // The skeleton keeps the attribute in case no directive claims it.
          // This one does, so it is consumed like any other binding.
          el.removeAttribute(`data-ax-${[op.n, ...(op.m || [])].join('.')}`);
          if (typeof definition === 'function') definition(el, info);
          else definition.mounted?.(el, info);
        } else if (value !== oldValue) {
          if (typeof definition === 'function') definition(el, info);
          else definition.updated?.(el, info);
        }
        binding.value = value;
        binding.initialized = true;
        return;
      }

      case OpKind.IF:
        binding.range.update(op.arms, (index) => evaluate(index), this.refreshing);
        return;

      case OpKind.SWITCH:
        binding.range.update(op, (index) => evaluate(index), this.refreshing);
        return;

      case OpKind.FOR:
        binding.range.update(op, evaluate, (index) => this.host.describeExpression?.(index), this.refreshing);
        return;

      case OpKind.SLOT:
        binding.range.update(op, this.refreshing);
        return;

      case OpKind.DEFER:
        binding.range.update(op, evaluate, this.refreshing);
        return;

      case OpKind.SUSPENSE:
      case OpKind.ERROR_BOUNDARY:
      case OpKind.DEADLOCK:
        binding.range.update(op);
        return;

      case OpKind.PORTAL:
        binding.range.update(op, evaluate);
        return;

      case OpKind.EVENT:
        // Attached once, at creation, and never re-evaluated: the handler's
        // identity is the op, not the value of anything it reads. Reaching
        // here would mean a dependency was tracked while attaching, which the
        // binding deliberately does not do.
        return;

      default:
        // The compiler and the runtime ship in the same bundle, so an unknown
        // op means a program from a different build. Reporting beats guessing.
        reportBindingError(op, new Error(`Unknown render op "${op.k}"`), this.host);
    }
  }

  /**
   * Re-runs every binding, whatever its dependencies say.
   *
   * Needed when something outside the reactive graph changes what an expression
   * would return -- new props, a swapped bridge, a resource that settled. The
   * fine-grained path handles state; this handles everything else.
   */
  refresh() {
    if (this.disposed) return;
    const prevRefreshing = this.refreshing;
    this.refreshing = true;
    try {
      for (const binding of this.bindings) {
        if (this.disposed) break;
        if (binding.virtualList) {
          binding.virtualList.update();
          continue;
        }
        // Not every binding has a watcher. An event op attaches its listener
        // once at create and returns before one is made, and a range op whose
        // anchor was missing bails out the same way -- both leave `watcher`
        // null, which `dispose()` has always checked for and this did not.
        //
        // The null dereference threw out of `refresh()` and took its caller with
        // it. In `ForBinding.update` that caller is the reconciliation loop, and
        // the throw landed between moving the reused rows and disposing the
        // stale ones: a filtered list reordered correctly and then kept every
        // row the filter had removed, with `entries` never updated either. Any
        // list whose row carries a handler -- a delete button, a toggle -- was
        // affected, and nothing was reported.
        if (!binding.watcher) continue;
        binding.watcher.dirty = true;
        binding.watcher.evaluate();
      }
    } finally {
      this.refreshing = prevRefreshing;
    }
  }

  /**
   * Finds the innermost active boundary of `kind` whose mounted body contains `sourceElement`.
   * @param {string} kind - `OpKind.SUSPENSE` or `OpKind.ERROR_BOUNDARY`.
   * @param {Element|null} sourceElement - Originating element inside the component.
   * @returns {object|null} The matching boundary binding, or null.
   */
  findBoundaryForElement(kind, sourceElement) {
    if (this.disposed || !sourceElement) return null;
    for (const binding of this.bindings) {
      const range = binding.range;
      if (!range) continue;
      for (const childRange of childRangesOf(range)) {
        const nested = childRange.instance?.findBoundaryForElement(kind, sourceElement);
        if (nested) return nested;
      }
      if (binding.op.k === kind && binding.op.fb !== undefined && range.bodyRange) {
        if (range.bodyRange.nodes.some((node) => node === sourceElement || node.contains?.(sourceElement))) {
          return range;
        }
      }
    }
    return null;
  }

  /**
   * Releases every effect and forgets every node reference.
   *
   * Called on unmount. Without it each binding's watcher stays in the
   * dependency sets of the state it read, which keeps the component, its DOM
   * and its scope alive for as long as that state exists.
   */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;

    for (const binding of this.bindings) {
      if (binding.op.k === OpKind.CUSTOM && binding.initialized) {
        const definition = this.host.app?.directives?.get(binding.op.n);
        if (definition && typeof definition === 'object' && typeof definition.unmounted === 'function') {
          const op = binding.op;
          const expression = typeof op.s === 'string' ? op.s : this.host.describeExpression?.(op.x);
          definition.unmounted(this.elements[binding.op.e], {
            value: binding.value,
            oldValue: binding.value,
            expression,
            modifiers: Object.fromEntries((binding.op.m || []).map((name) => [name, true])),
          });
        }
      }
      if (binding.op.k === OpKind.DOM_PROP) releaseProperties(this.elements[binding.op.e]);
      if (binding.dispose) {
        binding.dispose();
        binding.dispose = null;
      }
      if (binding.watcher) {
        binding.watcher.teardown();
      }
      if (binding.range) {
        // Releases the child instances this op mounted. Without it a list's
        // rows keep their own effects, and every row stays in the dependency
        // sets of the state it read for as long as that state exists.
        binding.range.dispose();
        binding.range = null;
      }
      if (binding.virtualList) {
        binding.virtualList.dispose();
        binding.virtualList = null;
      }
      binding.rawNodes = null;
    }

    this.bindings = [];
    this.elements = [];
    this.texts = [];
    this.fragment = null;
  }
}

/**
 * Collects active child ranges owned by a range binding for recursive traversal.
 * @param {object} rangeBinding - A range binding instance.
 * @returns {object[]} Active `BlockRange` objects.
 */
function childRangesOf(rangeBinding) {
  const ranges = [];
  if (rangeBinding.range) ranges.push(rangeBinding.range);
  if (rangeBinding.bodyRange) ranges.push(rangeBinding.bodyRange);
  if (rangeBinding.fallbackRange) ranges.push(rangeBinding.fallbackRange);
  if (rangeBinding.placeholderRange) ranges.push(rangeBinding.placeholderRange);
  if (rangeBinding.emptyRange) ranges.push(rangeBinding.emptyRange);
  if (Array.isArray(rangeBinding.entries)) {
    for (const entry of rangeBinding.entries) {
      if (entry.range) ranges.push(entry.range);
    }
  }
  return ranges;
}

/**
 * Builds the controller for one range op.
 * @param {object} op - The op.
 * @param {Text} anchor - The anchor the compiler reserved.
 * @param {function(object, (object|null), (object|null)): object} createInstance - Builds a
 *   template instance for a block.
 * @param {object[]} blocks - The program's block table.
 * @param {object|null} locals - The enclosing block's local bindings.
 * @param {function(): void|null} onBlockMounted - Announces a mounted block.
 * @param {object|null} [host] - The enclosing instance's host callbacks.
 * @param {Element|null} [element] - Host container element for boundary ops.
 * @returns {object|null} The controller, or null when the anchor is missing.
 */
function createRangeBinding(op, anchor, createInstance, blocks, locals, onBlockMounted, host = null, element = null) {
  if (!anchor) return null;
  if (op.k === OpKind.IF) return new IfBinding(anchor, createInstance, blocks, locals, onBlockMounted);
  if (op.k === OpKind.SWITCH) return new SwitchBinding(anchor, createInstance, blocks, locals, onBlockMounted);
  if (op.k === OpKind.FOR) return new ForBinding(anchor, createInstance, blocks, locals, onBlockMounted);
  if (op.k === OpKind.SLOT) return new SlotBinding(anchor, createInstance, blocks, locals, onBlockMounted);
  if (op.k === OpKind.DEFER) return new DeferBinding(anchor, createInstance, blocks, locals, onBlockMounted, host);
  if (op.k === OpKind.PORTAL) return new PortalBinding(anchor, createInstance, blocks, locals, onBlockMounted, host);
  if (op.k === OpKind.SUSPENSE) {
    return new SuspenseBinding(anchor, createInstance, blocks, locals, onBlockMounted, host);
  }
  if (op.k === OpKind.ERROR_BOUNDARY) {
    return new ErrorBoundaryBinding(anchor, createInstance, blocks, locals, onBlockMounted, host);
  }
  if (op.k === OpKind.DEADLOCK) {
    return new DeadlockBinding(anchor, createInstance, blocks, locals, onBlockMounted, host, element);
  }
  return null;
}
