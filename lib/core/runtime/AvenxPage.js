import { AvenxComponent } from './AvenxComponent.js';
import { logger } from './AvenxLogger.js';
import { AvenxErrorCodes, formatMessage } from './AvenxError.js';
import { queueFlushCallback } from '../reactive/scheduler.js';
import { findScope } from '../renderer/bindingScope.js';
import { keyChanged, recordKey, releaseHost, settleHost } from './component/remount.js';

/**
 * How many times the child-mount pass may repeat in one reconciliation.
 *
 * Each pass mounts one further level of nesting, so this is the deepest
 * component tree a page can mount in one go. Generous enough that no real tree
 * reaches it, and bounded so a component that renders itself stops.
 * @type {number}
 */
const MAX_NESTING_PASSES = 50;

/**
 * AvenxPage is a specialized component that can host child components.
 * It automatically mounts child components defined in its template via [data-avenx-comp].
 */
export class AvenxPage extends AvenxComponent {
  /** @type {Map<string, Function>} */
  #componentRegistry;
  /** @type {Map<Element, AvenxComponent>} */
  #childComponents = new Map();

  /**
   * Mount points already reported because their owning component is not mounted.
   * @type {WeakSet<Element>}
   */
  #reportedUnownedMountPoints = new WeakSet();

  /**
   * Set while a child-prop reconciliation is already queued for this flush.
   * @type {boolean}
   */
  #childPropsQueued = false;

  /**
   * @param {object} initialState - Initial state.
   * @param {object} computed - Computed properties.
   * @param {object} bridges - Shared bridges.
   * @param {string} template - HTML template.
   * @param {object} methods - Component methods.
   * @param {Map<string, Function>} componentRegistry - Registry of available components.
   * @param {object} props - Component properties.
   * @param {object} styles - Component CSS variables.
   * @param {object} [resources] - Reactive resources.
   * @param {object} [options] - Component options and compiler contracts.
   */
  constructor(
    initialState = {},
    computed = {},
    bridges = {},
    template = '',
    methods = {},
    componentRegistry = new Map(),
    props = {},
    styles = {},
    resources = {},
    options = {},
  ) {
    super(initialState, computed, bridges, template, methods, props, styles, resources, options);
    this.#componentRegistry = componentRegistry;
  }

  /**
   * Updates the page and then mounts/updates child components.
   *
   * The child pass runs inside {@link AvenxPage#runUpdate}, not here, so that
   * the state a `data-props-*` expression reads is collected by the page's
   * render watcher. Mounting children after `super.update()` returned put
   * those reads outside the watcher, leaving the page with no dependency on
   * the state it passes down -- which only worked while every write scheduled
   * a re-render regardless of what read it.
   */
  update() {
    super.update();
    this.#mountChildComponents();
  }

  /**
   * Renders the page, and registers the state its children's props depend on.
   *
   * Mounting children stays outside the render watcher, in {@link
   * AvenxPage#update}: it *writes* to each child's props, and doing that inside
   * the watcher made the page depend on its children's props, so a child
   * setting its own prop re-ran the parent and overwrote the value.
   *
   * The reads still have to be inside the watcher, though, or the page has no
   * dependency on the state it passes down. `data-props-*` expressions are
   * therefore evaluated here for their dependencies and the results discarded.
   * That only mattered once unobserved writes stopped scheduling a render;
   * before, every write re-rendered every component regardless.
   * @override
   */
  runUpdate() {
    super.runUpdate();
    this.#trackChildPropDependencies();
  }

  /**
   * Evaluates child `data-props-*` expressions so the page's render watcher
   * records what they read. Results are discarded.
   * @private
   */
  #trackChildPropDependencies() {
    const root = this.$element;
    if (!root || typeof root.querySelectorAll !== 'function') {
      return;
    }

    // Queried separately rather than with a comma selector: this runs against
    // whatever DOM the host provides, and a selector list is one of the first
    // things a minimal implementation leaves out.
    const elements = [];
    for (const container of [root, ...this.__getPortalRoots()]) {
      if (container.hasAttribute?.('data-avenx-comp') || container.hasAttribute?.('data-avenx-comp-dynamic')) {
        elements.push(container);
      }
      elements.push(
        ...Array.from(container.querySelectorAll('[data-avenx-comp]')),
        ...Array.from(container.querySelectorAll('[data-avenx-comp-dynamic]')),
      );
    }

    for (const el of elements) {
      if (!el.attributes) continue;
      // A compiled mount point has no prop attributes left to read, and needs
      // none: each prop is already a tracked effect of its own, which is a
      // strictly finer dependency than the page-wide one this pass records.
      if (el.__axProps) continue;
      for (const attr of el.attributes) {
        if (!attr.name.startsWith('data-props-') && attr.name !== 'data-avenx-comp-dynamic') {
          continue;
        }
        try {
          this._evaluate(attr.value, findScope(el, root) || undefined);
        } catch {
          // A prop expression that throws is reported when it is used for
          // real, in #mountChildComponents. This pass exists only to collect
          // dependencies and must never change what the page reports.
        }
      }
    }
  }

  /**
   * Pushes changed compiled props into already-mounted children.
   *
   * On the compiled path each `data-props-*` expression is its own reactive
   * effect, so a prop that changed says so directly instead of the page
   * re-evaluating every prop of every child whenever anything changed.
   *
   * Coalesced to once per flush: several props of several children can change
   * in one tick, and the mount pass reconciles all of them in one go.
   * @override
   */
  __onChildPropsChanged() {
    if (this.#childPropsQueued) return;
    this.#childPropsQueued = true;
    queueFlushCallback(() => {
      this.#childPropsQueued = false;
      if (this.$isUnmounted) return;
      this.#mountChildComponents();
    });
  }

  /**
   * The child components this page mounted, by host element.
   * @returns {Map<Element, object>}
   */
  get __axMounted() {
    return this.#childComponents;
  }

  /**
   * Unmounts the page and all child components.
   */
  unmount() {
    const promises = [];
    for (const compInstance of this.#childComponents.values()) {
      if (typeof compInstance.unmount === 'function') {
        const res = compInstance.unmount();
        if (res instanceof Promise) {
          promises.push(res);
        }
      }
    }
    this.#childComponents.clear();
    const superRes = super.unmount();
    if (superRes instanceof Promise) {
      promises.push(superRes);
    }
    if (promises.length > 0) {
      return Promise.all(promises).then(() => {});
    }
  }

  /**
   * Finds all mount points for child components and initializes or updates them.
   * @private
   */
  #mountChildComponents() {
    const root = this._getElement();
    if (!root) return;

    // Mounting a child renders its template, which can introduce mount points
    // of its own -- a component nested inside a component. Those hosts do not
    // exist in the DOM while this pass is collecting them, so one pass can only
    // ever reach one level below whatever is already rendered.
    //
    // Deeper levels used to arrive by luck: a page that happened to run another
    // pass picked them up, which is why a grandchild rendered when its list was
    // in the initial state and never rendered when the same list was assigned
    // in `onMount`. The build was clean, the console silent, and the content
    // simply absent -- for the most ordinary shape there is, "fetch in onMount,
    // render a list of components that contain components".
    //
    // Repeating until a pass mounts nothing new makes the depth explicit
    // instead of accidental. Each iteration must mount at least one new child
    // to continue, so the bound is only reached by a tree nested deeper than
    // it, or by a component that renders itself.
    //
    // Reaching it is reported rather than absorbed. Stopping quietly would put
    // this back where it started: components missing from the page with
    // nothing said about it, which is the failure this whole pass exists to
    // prevent.
    // A host is rebuilt once per call, so a key that never evaluates to the same
    // value twice costs one rebuild per update instead of never settling.
    const rebuilt = new Set();
    for (let depth = 0; depth < MAX_NESTING_PASSES; depth += 1) {
      if (!this.#mountChildComponentsOnce(root, rebuilt)) return;
    }

    logger.error(formatMessage(AvenxErrorCodes.COMPONENT_NESTING_LIMIT, MAX_NESTING_PASSES));
  }

  /**
   * Finds the instance whose template a mount point was written in.
   *
   * A mount point directly under the page belongs to the page. One nested in
   * another mount point's own template belongs to that mount point's instance,
   * which is the only scope its expressions can resolve in. One projected into
   * another mount point through a slot was written in the template that
   * projected it, so it belongs to that mount point's owner instead.
   * @param {Element} el - The mount point.
   * @param {Element} root - The page's root element.
   * @returns {object|null} The owning instance, or null when the owner is not
   *   mounted yet.
   * @private
   */
  #ownerOf(el, root) {
    if (el.__axPortalOwner) {
      return el.__axPortalOwner;
    }
    let projected = false;
    let node = el.parentElement;
    while (node && node !== root) {
      if (node.hasAttribute('data-avenx-comp') || node.hasAttribute('data-avenx-comp-dynamic')) {
        return projected || node.__axVirtualList ? this.#ownerOf(node, root) : this.#childComponents.get(node) || null;
      }
      if (node.tagName.toLowerCase() === 'slot' && node.hasAttribute('data-avenx-transcluded')) {
        projected = true;
      }
      if (node.__axPortalOwner) {
        return node.__axPortalOwner;
      }
      node = node.parentElement;
    }
    return this;
  }

  /**
   * Builds the evaluator for the expressions on a mount point.
   *
   * A `<@for>` row on the string path binds names its owner does not declare,
   * so the scope the row was rendered under is searched first.
   * @param {Element} el - The mount point.
   * @param {object} owner - The component whose template it was written in.
   * @returns {function(string): any} The evaluator.
   * @private
   */
  #evaluatorFor(el, owner) {
    return (expr) => owner._evaluate(expr, findScope(el, owner._getElement()) || undefined);
  }

  /**
   * Unmounts a child whose `key` changed, so a pass can mount a new one.
   * @param {Element} el - The mount point.
   * @param {function(string): any} evaluate - Evaluates expressions of the mount point.
   * @returns {boolean} True when the host is free already, false when the old
   *   instance is still leaving. A pass is then queued for when it has left.
   * @private
   */
  #releaseChild(el, evaluate) {
    let free = false;
    let waited = false;
    releaseHost(el, this.#childComponents.get(el), evaluate, (hosts) => {
      for (const host of hosts) this.#childComponents.delete(host);
      free = true;
      if (waited) this.__onChildPropsChanged();
    });
    waited = true;
    return free;
  }

  /**
   * Mounts a new child instance.
   * @param {Function} CompClass - The component class.
   * @param {Element} el - The mount point.
   * @param {object} owner - The component whose template it was written in.
   * @param {object} props - The evaluated props.
   * @private
   */
  #mountChild(CompClass, el, owner, props) {
    const instance = new CompClass(this._getBridges(), props);
    instance.$parent = this;
    instance.__axOwner = owner;
    recordKey(instance, props.key);
    instance.mount(el);
    this.#childComponents.set(el, instance);
    settleHost(el, owner);
  }

  /**
   * Runs one reconciliation pass over the page's mount points.
   * @param {object} root - The page's root element.
   * @param {Set<Element>} rebuilt - Hosts whose child this reconciliation has already replaced.
   * @returns {boolean} True when the pass mounted a child that was not mounted before.
   * @private
   */
  #mountChildComponentsOnce(root, rebuilt) {
    let mountedSomethingNew = false;

    const mountPoints = [];
    const seenMountPoints = new Set();
    const collectFrom = (container) => {
      if (!container || !container.querySelectorAll) return;
      if (
        container !== root &&
        (container.hasAttribute?.('data-avenx-comp') || container.hasAttribute?.('data-avenx-comp-dynamic')) &&
        !seenMountPoints.has(container)
      ) {
        seenMountPoints.add(container);
        mountPoints.push(container);
      }
      for (const selector of ['[data-avenx-comp]', '[data-avenx-comp-dynamic]']) {
        for (const el of container.querySelectorAll(selector)) {
          if (!seenMountPoints.has(el)) {
            seenMountPoints.add(el);
            mountPoints.push(el);
          }
        }
      }
    };

    collectFrom(root);
    for (const comp of [this, ...this.#childComponents.values()]) {
      if (typeof comp.__getPortalRoots === 'function') {
        for (const portalRoot of comp.__getPortalRoots()) {
          collectFrom(portalRoot);
        }
      }
    }
    const currentElements = seenMountPoints;

    // 1. Clean up/unmount child components whose elements are no longer in the DOM/page
    for (const [el, compInstance] of this.#childComponents.entries()) {
      if (!currentElements.has(el)) {
        delete el.__axRemount;
        if (typeof compInstance.unmount === 'function') {
          compInstance.unmount();
        }
        this.#childComponents.delete(el);
      }
    }

    // 2. Instantiate new components or update existing ones
    const registry = this.#getRegistry();
    for (const el of mountPoints) {
      // Its instance is on its way out and must not see the next props.
      if (el.__axRemount) continue;
      // A mount point nested inside another component's element belongs to
      // that component's template, so its expressions resolve in that
      // component's scope, not the page's. Its owner must be mounted first; if
      // it is not yet, the owner's mount in this pass or the next one reaches
      // this element.
      const owner = this.#ownerOf(el, root);
      if (owner === null) {
        if (!this.#reportedUnownedMountPoints.has(el)) {
          this.#reportedUnownedMountPoints.add(el);
          const name = el.getAttribute('data-avenx-comp') ?? el.getAttribute('data-avenx-comp-dynamic');
          logger.warn(formatMessage(AvenxErrorCodes.PAGE_MOUNT_POINT_OWNER_UNMOUNTED, name), this);
        }
        continue;
      }
      const evaluate = this.#evaluatorFor(el, owner);

      // Compared before any prop is pushed: the old instance must not see the
      // new props. The mount points inside it are gone with it, so the next
      // pass collects them again.
      const mounted = this.#childComponents.get(el);
      if (mounted && !rebuilt.has(el) && keyChanged(el, mounted, evaluate)) {
        rebuilt.add(el);
        if (this.#releaseChild(el, evaluate)) return true;
        continue;
      }

      let CompClass = null;
      let compName = null;

      if (el.hasAttribute('data-avenx-comp')) {
        compName = el.getAttribute('data-avenx-comp');
        CompClass = registry.get(compName);
      } else if (el.hasAttribute('data-avenx-comp-dynamic')) {
        const dynamicExpr = el.getAttribute('data-avenx-comp-dynamic');
        try {
          let resolvedVal = evaluate(dynamicExpr);
          if (resolvedVal && resolvedVal[Symbol.for('rawTarget')]) {
            resolvedVal = resolvedVal[Symbol.for('rawTarget')];
          }
          if (typeof resolvedVal === 'string') {
            compName = resolvedVal;
            CompClass = registry.get(resolvedVal);
          } else if (typeof resolvedVal === 'function') {
            CompClass = resolvedVal;
            compName = resolvedVal.name;
          }
        } catch (e) {
          logger.warn(formatMessage(AvenxErrorCodes.PAGE_PROP_EVALUATION_FAILED, dynamicExpr, e.message || e));
        }
      }

      if (CompClass) {
        // Props come from whichever mechanism owns them.
        //
        // On the compiled path the parent's program evaluated each
        // `data-props-*` expression as its own reactive effect and left the
        // result on the element, so the attributes are gone and re-evaluating
        // them here would find nothing. On the string path they are still
        // attributes holding expression source, evaluated per render.
        //
        // Checked per element rather than per page: a page can carry a program
        // while a child mount point added by other means does not.
        const props = el.__axProps ? { ...el.__axProps } : {};
        if (!el.__axProps) {
          for (const attr of el.attributes) {
            if (attr.name.startsWith('data-props-')) {
              const propName = attr.name.slice('data-props-'.length);
              try {
                props[propName] = evaluate(attr.value);
              } catch (e) {
                logger.warn(formatMessage(AvenxErrorCodes.PAGE_PROP_EVALUATION_FAILED, attr.value, e.message || e));
              }
            }
          }
        }

        if (this.#childComponents.has(el)) {
          const compInstance = this.#childComponents.get(el);
          if (compInstance.constructor === CompClass) {
            if (typeof compInstance.setProps === 'function') {
              compInstance.setProps(props);
            } else if (typeof compInstance.update === 'function') {
              compInstance.update();
            }
          } else {
            // Component class changed! Unmount the old one and mount the new one
            if (typeof compInstance.unmount === 'function') {
              compInstance.unmount();
            }
            // Clear content of el before mounting new one to avoid merge issues
            el.innerHTML = '';
            this.#mountChild(CompClass, el, owner, props);
            mountedSomethingNew = true;
          }
        } else if (!el._isLeaving) {
          this.#mountChild(CompClass, el, owner, props);
          mountedSomethingNew = true;
        }
      } else {
        // If it was dynamic and is now null/undefined/unresolved, we should unmount any existing component
        if (this.#childComponents.has(el)) {
          const compInstance = this.#childComponents.get(el);
          if (typeof compInstance.unmount === 'function') {
            compInstance.unmount();
          }
          this.#childComponents.delete(el);
          el.innerHTML = '';
        }
        if (compName) {
          logger.warn(formatMessage(AvenxErrorCodes.PAGE_COMPONENT_NOT_REGISTERED, compName), this);
        }
      }
    }

    return mountedSomethingNew;
  }

  /**
   * Retrieves the component registry.
   * @returns {Map<string, Function>}
   * @protected
   */
  _getComponentRegistry() {
    return this.#componentRegistry;
  }

  /**
   * Resolves the component registry dynamically by traversing parent page instances.
   * @returns {Map<string, Function>}
   * @private
   */
  #getRegistry() {
    if (this.#componentRegistry instanceof Map) {
      return this.#componentRegistry;
    }
    const root = this._getElement();
    if (root) {
      let parentEl = root.parentNode;
      while (parentEl) {
        if (
          parentEl.__avenx_comp_instance &&
          typeof parentEl.__avenx_comp_instance._getComponentRegistry === 'function'
        ) {
          const reg = parentEl.__avenx_comp_instance._getComponentRegistry();
          if (reg instanceof Map) {
            return reg;
          }
        }
        parentEl = parentEl.parentNode;
      }
    }
    return new Map();
  }
}
