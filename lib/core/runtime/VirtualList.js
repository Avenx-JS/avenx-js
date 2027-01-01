import { toRaw } from '../reactive/proxyHandler.js';
import { AvenxComponent } from './AvenxComponent.js';
import { AvenxErrorCodes, formatMessage } from './AvenxError.js';
import { logger } from './AvenxLogger.js';
import { PROGRAM_VERSION } from '../../compiler/render/program.js';
import { requireStringRenderer } from '../renderer/stringRenderer.js';
import { unescapeTemplateMarkers } from '../utils/templateUtils.js';

/**
 * Compiled shell render program for `<VirtualList>` so mounting the container,
 * viewport, spacer, and pagination bar never requires the string renderer.
 * @type {object}
 */
const VIRTUAL_LIST_PROGRAM = {
  v: PROGRAM_VERSION,
  html:
    '<div class="virtual-list-container" style="display: flex; flex-direction: column; height: 100%; width: 100%;">' +
    '<div class="virtual-list-viewport" data-ax-ref="viewport" style="overflow-y: auto; position: relative; flex: 1 1 auto; height: 100%; width: 100%;">' +
    '<div class="virtual-list-spacer" data-ax-ref="spacer" style="box-sizing: border-box; width: 100%;"></div>' +
    '</div>' +
    '<div class="virtual-list-pagination" data-ax-ref="pagination" style="display: none; box-sizing: border-box; padding: 8px 12px; align-items: center; justify-content: space-between; gap: 8px; border-top: 1px solid rgba(0,0,0,0.1); user-select: none;">' +
    '<div class="virtual-list-pagination-info" data-ax-ref="pageInfo" style="font-size: 13px; color: inherit;"></div>' +
    '<div class="virtual-list-pagination-controls" style="display: flex; align-items: center; gap: 4px;">' +
    '<button type="button" class="virtual-list-btn prev-btn" data-ax-ref="prevBtn" style="cursor: pointer; padding: 4px 10px; font-size: 13px;">&laquo; Prev</button>' +
    '<span class="virtual-list-page-number" data-ax-ref="pageNum" style="font-size: 13px; padding: 0 4px;">1</span>' +
    '<button type="button" class="virtual-list-btn next-btn" data-ax-ref="nextBtn" style="cursor: pointer; padding: 4px 10px; font-size: 13px;">Next &raquo;</button>' +
    '</div>' +
    '</div>' +
    '</div>',
  ops: [],
  elements: 0,
  texts: 0,
};

/**
 * Reads a boolean prop that may arrive as a string.
 *
 * Template attributes reach `this.props` as strings, and `Boolean("false")` is
 * true, so `show-controls="false"` used to leave the control bar visible. An
 * empty string means on, because a bare attribute (`show-controls`) is on in
 * HTML and in the rest of the template language. An unrecognised value falls
 * back instead of silently flipping.
 * @param {unknown} value - The prop value.
 * @param {boolean} fallback - The value to use when the prop is absent or unrecognised.
 * @returns {boolean} The prop as a boolean.
 */
function readBooleanProp(value, fallback) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value;
  const text = String(value).trim().toLowerCase();
  if (text === '' || text === 'true' || text === '1') return true;
  if (text === 'false' || text === '0') return false;
  return fallback;
}

/**
 * Reads the `page` / `current-page` prop as a number.
 * @param {object} props - Component props.
 * @returns {number|undefined} The prop value, or undefined when none is set.
 */
function readPageProp(props) {
  const pageProp = props.page || props['current-page'];
  return pageProp === undefined || pageProp === null || pageProp === '' ? undefined : Number(pageProp);
}

/** Rows rendered beyond the visible window in each direction when no `overscan` prop is set. */
const DEFAULT_OVERSCAN = 5;

/** Upper bound on `overscan`, so a mistyped value cannot render a whole large list. */
const MAX_OVERSCAN = 100;

/**
 * Reads the `overscan` / `over-scan` prop: rows rendered beyond the visible window in each direction.
 *
 * An absent, empty, non-numeric or negative value falls back to the default of 5. A fractional
 * value is floored, and anything above 100 is clamped to 100.
 * @param {object} props - Component props.
 * @returns {number} The number of overscan rows in each direction.
 */
function readOverscanProp(props) {
  const raw = props.overscan !== undefined ? props.overscan : props['over-scan'];
  if (raw === undefined || raw === null || raw === '') return DEFAULT_OVERSCAN;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return DEFAULT_OVERSCAN;
  return Math.min(MAX_OVERSCAN, Math.floor(value));
}

/** Viewport size assumed while the element has no layout yet. */
const DEFAULT_VIEWPORT_SIZE = 400;

/** The DOM and style properties each orientation scrolls, measures and pads along. */
const AXES = {
  vertical: {
    itemSize: 'itemHeight',
    itemSizeAttr: 'item-height',
    scrollOffset: 'scrollTop',
    clientSize: 'clientHeight',
    offsetSize: 'offsetHeight',
    paddingStart: 'paddingTop',
    paddingEnd: 'paddingBottom',
    minSize: 'minHeight',
  },
  horizontal: {
    itemSize: 'itemWidth',
    itemSizeAttr: 'item-width',
    scrollOffset: 'scrollLeft',
    clientSize: 'clientWidth',
    offsetSize: 'offsetWidth',
    paddingStart: 'paddingInlineStart',
    paddingEnd: 'paddingInlineEnd',
    minSize: 'minInlineSize',
  },
};

/**
 * Reads the size prop of an axis under either spelling.
 * @param {object} props - Component props.
 * @param {object} axis - An entry of `AXES`.
 * @returns {unknown} The prop value as given.
 */
function readItemSizeProp(props, axis) {
  return props[axis.itemSize] || props[axis.itemSizeAttr];
}

/**
 * The sign of `scrollLeft`: right-to-left lists scroll from zero to negative values.
 * @param {object} axis - An entry of `AXES`.
 * @param {Element} viewport - The scrolling element.
 * @returns {1|-1} The factor between `scrollLeft` and the distance scrolled.
 */
function scrollSign(axis, viewport) {
  return axis === AXES.horizontal && getComputedStyle(viewport).direction === 'rtl' ? -1 : 1;
}

/**
 * Built-in component for high-performance virtualized list rendering.
 * Only renders items currently visible within the viewport.
 * Supports optional pagination mode with pageSize, current page tracking, and navigation controls.
 */
export class VirtualList extends AvenxComponent {
  /**
   * @param {object} [bridges] - External bridges.
   * @param {object} [props] - Component properties (items, orientation, itemHeight, itemWidth, pageSize, page, totalItems, showControls, overscan).
   */
  constructor(bridges, props = {}) {
    super({}, {}, bridges, '', {}, props, {}, {}, { program: VIRTUAL_LIST_PROGRAM });

    /** Measured actual sizes of individual items along the active axis. @type {Array<{item: any, size: number}>} */
    this.measuredSizes = [];
    this.measuredItems = toRaw(this.props.items);
    /** The template node extracted from slot transclusion on string fallback paths. @type {HTMLTemplateElement|null} */
    this.templateNode = null;
    /** Loop item variable name (e.g. 'item'). @type {string} */
    this.itemVar = 'item';
    /** Compiled row descriptor attached by `OpKind.VIRTUAL_LIST`, when compiled. @type {object|null} */
    this.__compiledRow = null;
    /** Active pooled compiled row entries. @type {Array<{el: Element, instance: object, locals: object, item: any, index: number}>} */
    this.__rowPool = [];
    /** Resize observer to monitor dynamic item size changes and viewport resizing. @type {ResizeObserver|null} */
    this.resizeObserver = null;
    /** Cached viewport size along the active axis to prevent redundant layout loops. @type {number} */
    this.lastViewportSize = 0;
    /** Axis the container is styled for; the shell program is written for vertical lists. @type {object} */
    this._styledAxis = AXES.vertical;
    /** Invalid prop messages already logged for this list. @type {Set<string>} */
    this._reportedPropWarnings = new Set();
    /** Animation frame request handle. @type {number|null} */
    this.rafId = null;
    /** Animation frame request handle for scroll throttling. @type {number|null} */
    this.scrollRafId = null;
    /** Queued scroll request applied once the list is ready. @type {{index: number, align: string, waitForUpdate: boolean}|null} */
    this._pendingScroll = null;
    /** Currently active 1-based page index. @type {number} */
    this.currentPage = Number(props.page || props['current-page'] || 1);
    /**
     * Last `page` / `current-page` prop value adopted into `currentPage`.
     * The prop sets the page the list starts on and moves it when the parent
     * changes it; it must not undo a page the user navigated to.
     * @type {number|undefined}
     */
    this.lastPageProp = readPageProp(props);

    this.renderer = null;
    this.patcher = null;

    this.onScroll = this.onScroll.bind(this);
  }

  /**
   * Lifecycle hook called after component is mounted.
   * Sets up compiled or transcluded row templates, scroll listeners, and pagination handlers.
   */
  onMount() {
    this.__compiledRow = this.$element?.__axVirtualList || null;
    this.__rowPool = [];

    if (this.__compiledRow) {
      this.itemVar = this.__compiledRow.itemVar || 'item';
      this.$element.__axVirtualListRefresh = () => this._refreshCompiledRows();
    } else {
      const transcluded = this._getTranscludedGroups();
      const defaultNodes = (transcluded && transcluded.default) || [];

      // Extract template slot node from transcluded default contents
      const templateEl = defaultNodes.find((node) => node.nodeType === 1 && node.tagName.toLowerCase() === 'template');

      if (templateEl) {
        this.templateNode = templateEl;
        this.itemVar = templateEl.getAttribute('data-ax-as') || 'item';
      } else {
        // Fallback: If no template is provided, use the first element node as row template
        const itemEl = defaultNodes.find((node) => node.nodeType === 1);
        if (itemEl) {
          const temp = document.createElement('template');
          temp.appendChild(itemEl.cloneNode(true));
          this.templateNode = temp;
        }
      }
    }

    if (this.$refs.viewport) {
      this.$refs.viewport.addEventListener('scroll', this.onScroll);
    }

    if (this.$refs.prevBtn) {
      this.$refs.prevBtn.addEventListener('click', () => this.prevPage());
    }

    if (this.$refs.nextBtn) {
      this.$refs.nextBtn.addEventListener('click', () => this.nextPage());
    }

    if (this.$element && !this.$element.style.height) {
      this.$element.style.height = '100%';
    }

    if (this.$refs.spacer) {
      this.$refs.spacer.innerHTML = '';
    }
    this.measuredSizes = [];
    this.measuredItems = toRaw(this.props.items);
    this.initResizeObserver();
    this.layout();
    this._applyPendingScroll();
  }

  /**
   * Logs an `AVX_R42` warning, once per message.
   * @param {string} message - What is wrong and what the list does instead.
   */
  _warnInvalidProp(message) {
    if (this._reportedPropWarnings.has(message)) return;
    this._reportedPropWarnings.add(message);
    logger.warn(formatMessage(AvenxErrorCodes.VIRTUAL_LIST_INVALID_PROPS, message), this.$logContext);
  }

  /**
   * Picks the axis the list scrolls along, warning about props that contradict it.
   * @returns {object} An entry of `AXES`.
   */
  _readAxis() {
    const orientation = this.props.orientation || 'vertical';
    const known = Object.hasOwn(AXES, orientation);
    if (!known) {
      this._warnInvalidProp(`orientation "${orientation}" is not "vertical" or "horizontal"; using "vertical".`);
    }
    const axis = known ? AXES[orientation] : AXES.vertical;
    if (readItemSizeProp(this.props, AXES.vertical) && readItemSizeProp(this.props, AXES.horizontal)) {
      this._warnInvalidProp(`item-height and item-width were both given; using "${axis.itemSizeAttr}".`);
    }
    return axis;
  }

  /**
   * Restyles the container when the orientation changes. A list that stays
   * vertical keeps the inline styles of the shell program.
   * @param {object} axis - An entry of `AXES`.
   * @param {HTMLElement} viewport - The scrolling element.
   * @param {HTMLElement} spacer - The element that holds the items.
   */
  _styleForAxis(axis, viewport, spacer) {
    if (this._styledAxis === axis) return;
    const previous = this._styledAxis;
    this._styledAxis = axis;
    for (const property of [previous.paddingStart, previous.paddingEnd, previous.minSize]) {
      spacer.style[property] = '';
    }
    const horizontal = axis === AXES.horizontal;
    viewport.style.overflowX = horizontal ? 'auto' : '';
    viewport.style.overflowY = horizontal ? 'hidden' : 'auto';
    spacer.style.display = horizontal ? 'flex' : '';
    spacer.style.height = horizontal ? '100%' : '';
    spacer.style.width = horizontal ? 'max-content' : '100%';
  }

  /**
   * Navigates to a specific page when pagination is enabled.
   * @param {number} targetPage - 1-based target page index.
   */
  goToPage(targetPage) {
    const pageSize = Number(this.props.pageSize || this.props['page-size'] || 0);
    if (pageSize <= 0) return;

    const allItems = this.props.items || [];
    const totalItems =
      this.props.totalItems !== undefined
        ? Number(this.props.totalItems)
        : this.props['total-items'] !== undefined
          ? Number(this.props['total-items'])
          : allItems.length;

    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const page = Math.min(totalPages, Math.max(1, Math.floor(targetPage)));

    if (this.currentPage !== page) {
      this.currentPage = page;
      if (this.$refs.viewport) {
        this.$refs.viewport[this._readAxis().scrollOffset] = 0;
      }
      const eventDetail = {
        page,
        pageSize,
        totalPages,
        totalItems,
        startIndex: (page - 1) * pageSize,
        endIndex: Math.min(totalItems, page * pageSize),
      };
      this.$emit('page-change', eventDetail);
      this.$emit('pageChange', eventDetail);
      this.layout();
    }
  }

  /**
   * Navigates to the next page.
   */
  nextPage() {
    this.goToPage(this.currentPage + 1);
  }

  /**
   * Navigates to the previous page.
   */
  prevPage() {
    this.goToPage(this.currentPage - 1);
  }
  /**
   * Brings an item into view along the active scroll axis, changing the page
   * first in paginated mode. A call made before the list can lay out items (or
   * while waiting for updated server-paginated page data) is applied once ready.
   * Items not measured yet count as `itemHeight` (vertical) or `itemWidth` (horizontal).
   * @param {number} index - Zero-based index in the whole list; clamped to it.
   * @param {object} [options] - Scroll options.
   * @param {'start'|'center'|'end'|'nearest'} [options.align] - Where the item lands.
   */
  scrollToIndex(index, { align = 'start' } = {}) {
    const requestedIndex = Number(index);
    if (!Number.isFinite(requestedIndex)) return;

    this._pendingScroll = { index: Math.floor(requestedIndex), align, waitForUpdate: false };
    this._applyPendingScroll();
  }

  /**
   * Performs the requested scroll when the viewport and items are ready.
   */
  _applyPendingScroll() {
    const pending = this._pendingScroll;
    const viewport = this.$refs?.viewport;
    const allItems = this.props.items || [];
    if (!pending || pending.waitForUpdate || !viewport || !(this.__compiledRow || this.templateNode) || !allItems.length) {
      return;
    }

    const pageSize = Number(this.props.pageSize || this.props['page-size'] || 0);
    const totalProp = this.props.totalItems ?? this.props['total-items'];
    const total = pageSize > 0 && totalProp !== undefined ? Number(totalProp) : allItems.length;
    if (total <= 0) {
      this._pendingScroll = null;
      return;
    }

    const target = Math.min(total - 1, Math.max(0, pending.index));
    const align = pending.align;

    let local = target;
    // Measured heights are keyed by global index only when the list slices pages itself.
    let base = 0;
    if (pageSize > 0) {
      const targetPage = Math.floor(target / pageSize) + 1;
      const isServerPaginated = allItems.length <= pageSize && total > pageSize;
      if (isServerPaginated && targetPage !== this.currentPage) {
        pending.waitForUpdate = true;
        this.goToPage(targetPage);
        return;
      }
      this.goToPage(targetPage);
      local = target % pageSize;
      if (allItems.length > pageSize) base = target - local;
    }

    this._pendingScroll = null;

    if (local >= allItems.length) {
      return;
    }

    const axis = this._readAxis();
    const defaultSize = Number(readItemSizeProp(this.props, axis)) || 40;
    const sizeOf = (i) => this.measuredSizes[base + i]?.size ?? defaultSize;
    let startOffset = 0;
    for (let i = 0; i < local; i++) startOffset += sizeOf(i);

    const itemSize = sizeOf(local);
    const viewportSize = viewport[axis.clientSize] || DEFAULT_VIEWPORT_SIZE;
    const end = startOffset + itemSize - viewportSize;
    const sign = scrollSign(axis, viewport);
    let targetOffset = startOffset;
    if (align === 'end') {
      targetOffset = end;
    } else if (align === 'center') {
      targetOffset = startOffset - (viewportSize - itemSize) / 2;
    } else if (align === 'nearest') {
      const current = Math.max(0, viewport[axis.scrollOffset] * sign);
      if (startOffset >= current && end <= current) return;
      targetOffset = startOffset < current ? startOffset : Math.min(startOffset, end);
    }
    viewport[axis.scrollOffset] = Math.max(0, targetOffset) * sign;
    this.layout();
  }

  /**
   * Initializes unified ResizeObserver for viewport container and row items.
   */
  initResizeObserver() {
    if (this.resizeObserver || typeof ResizeObserver === 'undefined') return;

    this.resizeObserver = new ResizeObserver((entries) => {
      const axis = this._readAxis();
      let layoutNeeded = false;
      for (const entry of entries) {
        if (this.$refs.viewport && entry.target === this.$refs.viewport) {
          const newSize = entry.target[axis.clientSize];
          if (newSize !== this.lastViewportSize) {
            this.lastViewportSize = newSize;
            layoutNeeded = true;
          }
        } else if (entry.target && entry.target.hasAttribute && entry.target.hasAttribute('data-index')) {
          const indexAttr = entry.target.getAttribute('data-index');
          if (indexAttr !== null) {
            const idx = parseInt(indexAttr, 10);
            const newSize = entry.target[axis.offsetSize];
            if (newSize && newSize !== this.measuredSizes[idx]?.size) {
              this.measuredSizes[idx] = { item: toRaw(this.props.items[idx]), size: newSize };
              layoutNeeded = true;
            }
          }
        }
      }
      if (layoutNeeded) {
        this.scheduleLayout();
      }
    });

    if (this.$refs.viewport) {
      this.lastViewportSize = this.$refs.viewport[this._readAxis().clientSize] || 0;
      this.resizeObserver.observe(this.$refs.viewport);
    }
  }

  /**
   * Schedules layout recalculation on the next animation frame to prevent layout thrashing.
   */
  scheduleLayout() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = requestAnimationFrame(() => {
      this.rafId = null;
      this.layout();
    });
  }

  /**
   * Lifecycle hook called after component updates.
   * Re-evaluates virtualization layouts when properties (e.g. items, page) change.
   */
  onUpdate() {
    this._adoptPageProp();

    if (this._pendingScroll?.waitForUpdate) {
      this._pendingScroll.waitForUpdate = false;
    }

    // Heights say nothing about widths, so a new orientation measures again.
    if (this._readAxis() !== this._styledAxis) this.measuredSizes = [];

    // The array may have been sorted or spliced in place. Match measurements
    // to the original row objects, even when they arrive through new proxies.
    const items = toRaw(this.props.items || []);
    const previous = this.measuredSizes;
    const replaced = items !== this.measuredItems;
    if (replaced || previous.some((row, i) => row && (i >= items.length || !Object.is(row.item, toRaw(items[i]))))) {
      // Only objects have a stable identity across arrays. Repeated primitive
      // values can represent unrelated rows, especially on different pages.
      const measured = new Map();
      previous.forEach((row) => {
        if (row && row.item !== null && typeof row.item === 'object') measured.set(row.item, row);
      });
      this.measuredSizes = items.map((item, i) => {
        const key = toRaw(item);
        if (!measured.has(key)) return undefined;
        return previous[i]?.item === key ? previous[i] : measured.get(key);
      });
      this.measuredItems = items;
    }

    this.layout(true);
    this._applyPendingScroll();
  }

  /**
   * Moves `currentPage` to the `page` prop only when the parent changed the
   * prop since it was last adopted, so a re-render does not reset the page
   * the Prev/Next controls moved to.
   */
  _adoptPageProp() {
    const pageProp = readPageProp(this.props);
    if (Object.is(pageProp, this.lastPageProp)) return;
    this.lastPageProp = pageProp;
    if (pageProp !== undefined) {
      this.currentPage = pageProp;
    }
  }

  /**
   * Lazily resolves string-renderer helpers for legacy or standalone fallback callers.
   * Keeping these out of module imports prevents bundling the string renderer when unused.
   */
  _ensureStringRenderer() {
    if (!this.renderer || !this.patcher) {
      const { TemplateRenderer, DomPatcher } = requireStringRenderer('VirtualList');
      if (!this.renderer) this.renderer = new TemplateRenderer();
      if (!this.patcher) this.patcher = new DomPatcher();
    }
  }

  /**
   * Refreshes all active compiled row instances after parent state/prop/outer-loop updates.
   */
  _refreshCompiledRows() {
    if (!this.__rowPool || this.__rowPool.length === 0) return;
    const itemVar = (this.__compiledRow && this.__compiledRow.itemVar) || this.itemVar;
    const outerLocals = this.__compiledRow?.getOuterLocals?.();
    for (const entry of this.__rowPool) {
      if (outerLocals) {
        Object.assign(entry.locals, outerLocals);
        entry.locals[itemVar] = entry.item;
        entry.locals.index = entry.index;
      }
      entry.instance.refresh();
    }
  }

  /**
   * Lifecycle hook called when component unmounts.
   * Clean up event listeners, observers, and compiled row instances to prevent leaks.
   */
  onUnmount() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.scrollRafId) {
      cancelAnimationFrame(this.scrollRafId);
      this.scrollRafId = null;
    }
    this._pendingScroll = null;
    if (this.$refs.viewport) {
      this.$refs.viewport.removeEventListener('scroll', this.onScroll);
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.__rowPool && this.__rowPool.length > 0) {
      for (const entry of this.__rowPool) {
        entry.instance.dispose();
      }
      this.__rowPool = [];
    }
    if (this.$element && this.$element.__axVirtualListRefresh) {
      this.$element.__axVirtualListRefresh = null;
    }
    this.__compiledRow = null;
  }

  /**
   * Viewport scroll event handler.
   * Throttles scroll processing via requestAnimationFrame to align rendering with the screen refresh rate.
   */
  onScroll() {
    if (this.scrollRafId) return;

    this.scrollRafId = requestAnimationFrame(() => {
      this.scrollRafId = null;
      this.layout(false);
    });
  }

  /**
   * Creates a fresh element structure from the template to populate recycled element pool.
   * @returns {Element}
   */
  createItemElement() {
    this._ensureStringRenderer();
    const templateHTML = unescapeTemplateMarkers(this.templateNode.innerHTML);
    const tempDiv = document.createElement('div');
    const html = this.renderer.render(templateHTML, () => '').trim();
    tempDiv.innerHTML = html;
    let element = tempDiv.firstElementChild || document.createElement('div');
    element = this.patcher.cleanElement(element);
    return element;
  }

  /**
   * Measures visible DOM nodes and updates layout variables (e.g., offsets/heights/scrollbars/pagination).
   * @param {boolean} [refreshRows] - When true, forces unchanged visible compiled rows to refresh.
   */
  layout(refreshRows = false) {
    if (!this.__compiledRow && !this.templateNode) return;

    const allItems = this.props.items || [];
    const pageSize = Number(this.props.pageSize || this.props['page-size'] || 0);
    const axis = this._readAxis();
    const defaultSize = Number(readItemSizeProp(this.props, axis)) || 40;
    const viewport = this.$refs.viewport;
    const spacer = this.$refs.spacer;
    const pagination = this.$refs.pagination;
    const pageInfo = this.$refs.pageInfo;
    const pageNum = this.$refs.pageNum;
    const prevBtn = this.$refs.prevBtn;
    const nextBtn = this.$refs.nextBtn;

    if (!viewport || !spacer) return;

    this._styleForAxis(axis, viewport, spacer);

    const totalItems =
      this.props.totalItems !== undefined
        ? Number(this.props.totalItems)
        : this.props['total-items'] !== undefined
          ? Number(this.props['total-items'])
          : allItems.length;

    let displayedItems = allItems;
    let pageOffset = 0;

    if (pageSize > 0) {
      const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
      this._adoptPageProp();
      const page = Number(this.currentPage) || 1;
      this.currentPage = Math.min(totalPages, Math.max(1, Math.floor(page)));

      if (allItems.length > pageSize) {
        // Client-side pagination slicing
        pageOffset = (this.currentPage - 1) * pageSize;
        displayedItems = allItems.slice(pageOffset, pageOffset + pageSize);
      } else {
        // Server-side paginated items provided
        displayedItems = allItems;
        pageOffset = 0;
      }

      // Update Pagination Controls UI
      const showControls = readBooleanProp(
        this.props.showControls !== undefined ? this.props.showControls : this.props['show-controls'],
        true,
      );

      if (pagination && showControls) {
        pagination.style.display = 'flex';
        if (pageInfo) {
          pageInfo.textContent = `Page ${this.currentPage} of ${totalPages} (${totalItems} items)`;
        }
        if (pageNum) {
          pageNum.textContent = String(this.currentPage);
        }
        if (prevBtn) {
          prevBtn.disabled = this.currentPage <= 1;
        }
        if (nextBtn) {
          nextBtn.disabled = this.currentPage >= totalPages;
        }
      } else if (pagination) {
        pagination.style.display = 'none';
      }
    } else if (pagination) {
      pagination.style.display = 'none';
    }

    const items = displayedItems;
    const viewportSize = viewport[axis.clientSize] || DEFAULT_VIEWPORT_SIZE;
    this.lastViewportSize = viewportSize;
    const sign = scrollSign(axis, viewport);
    const scrollOffset = Math.max(0, viewport[axis.scrollOffset] * sign);

    // 1. Calculate sizes array
    const sizes = [];
    for (let i = 0; i < items.length; i++) {
      const globalIdx = pageOffset + i;
      sizes.push(this.measuredSizes[globalIdx]?.size ?? defaultSize);
    }

    // 2. Cumulative sizes for fast offset/index resolution
    const cumSizes = [0];
    for (let i = 0; i < items.length; i++) {
      cumSizes.push(cumSizes[i] + sizes[i]);
    }
    const totalSize = cumSizes[items.length];

    // 3. Find visible item range with buffer
    const buffer = readOverscanProp(this.props);
    let startIndex = 0;
    while (startIndex < items.length && cumSizes[startIndex + 1] <= scrollOffset) {
      startIndex++;
    }
    startIndex = Math.max(0, startIndex - buffer);

    let endIndex = startIndex;
    while (endIndex < items.length && cumSizes[endIndex] < scrollOffset + viewportSize) {
      endIndex++;
    }
    endIndex = Math.min(items.length, endIndex + buffer);

    const visibleCount = endIndex - startIndex;

    // 4. Update spacer paddings and min-size
    const paddingStart = cumSizes[startIndex];
    const paddingEnd = totalSize - cumSizes[endIndex];

    spacer.style[axis.paddingStart] = `${paddingStart}px`;
    spacer.style[axis.paddingEnd] = `${paddingEnd}px`;
    spacer.style[axis.minSize] = `${totalSize}px`;

    if (this.__compiledRow) {
      this._layoutCompiledRows(spacer, items, startIndex, visibleCount, pageOffset, refreshRows);
      return;
    }

    this._layoutStringRows(spacer, items, startIndex, visibleCount, pageOffset, refreshRows);
  }

  /**
   * Renders and recycles visible rows using the compiled render-program block pool.
   * @param {Element} spacer - Spacer container element.
   * @param {any[]} items - Sliced item array for the current view.
   * @param {number} startIndex - Visible window start index.
   * @param {number} visibleCount - Number of rows to display in window.
   * @param {number} pageOffset - Global item index offset for pagination.
   * @param {boolean} refreshRows - Whether to force refresh on unchanged pooled rows.
   */
  _layoutCompiledRows(spacer, items, startIndex, visibleCount, pageOffset, refreshRows) {
    const { itemVar, createRow, getOuterLocals, hasComponents, onRowsChanged } = this.__compiledRow;
    const pool = this.__rowPool;
    const outerLocals = getOuterLocals ? getOuterLocals() : null;
    let structureChanged = false;

    while (pool.length > visibleCount) {
      const entry = pool.pop();
      if (this.resizeObserver && entry.el && entry.el.nodeType === 1) {
        this.resizeObserver.unobserve(entry.el);
      }
      if (entry.el && entry.el.parentNode === spacer) {
        spacer.removeChild(entry.el);
        entry.instance.host?.onBlockRemoved?.(entry.el);
      }
      entry.instance.dispose();
      structureChanged = true;
    }

    this.initResizeObserver();

    for (let i = 0; i < visibleCount; i++) {
      const itemIndex = startIndex + i;
      const globalIndex = pageOffset + itemIndex;
      const item = items[itemIndex];

      if (i < pool.length) {
        const entry = pool[i];
        const changed = !Object.is(entry.item, item) || entry.index !== globalIndex;
        if (changed || refreshRows) {
          if (outerLocals) {
            Object.assign(entry.locals, outerLocals);
          }
          entry.item = item;
          entry.index = globalIndex;
          entry.locals[itemVar] = item;
          entry.locals.index = globalIndex;
          entry.el.setAttribute('data-index', String(globalIndex));
          entry.instance.refresh();
          // A recycled element can keep the same size without a resize event.
          if (this.resizeObserver && (changed || !this.measuredSizes[globalIndex])) {
            this.resizeObserver.unobserve(entry.el);
            this.resizeObserver.observe(entry.el);
          }
        }
        continue;
      }

      const locals = Object.create(null);
      locals[itemVar] = item;
      locals.index = globalIndex;
      const instance = createRow(locals);
      const frag = instance.create();
      let el = frag && frag.firstElementChild;
      if (!el) {
        el = document.createElement('div');
        if (frag) el.appendChild(frag);
      }
      el.setAttribute('data-index', String(globalIndex));
      spacer.appendChild(el);
      if (this.resizeObserver && el.nodeType === 1) {
        this.resizeObserver.observe(el);
      }
      pool.push({ el, instance, locals, item, index: globalIndex });
      structureChanged = true;
    }

    if (structureChanged && hasComponents && onRowsChanged) {
      onRowsChanged();
    }
  }

  /**
   * Renders and patches visible rows via the string renderer fallback path.
   * @param {Element} spacer - Spacer container element.
   * @param {any[]} items - Sliced item array for the current view.
   * @param {number} startIndex - Visible window start index.
   * @param {number} visibleCount - Number of rows to display in window.
   * @param {number} pageOffset - Global item index offset for pagination.
   * @param {boolean} refreshRows - Whether the items may have changed at the same indices.
   */
  _layoutStringRows(spacer, items, startIndex, visibleCount, pageOffset, refreshRows) {
    this._ensureStringRenderer();

    // 5. Sync spacer's child node count with visibleCount to manage recycled elements pool
    while (spacer.childNodes.length > visibleCount) {
      const lastChild = spacer.lastChild;
      if (this.resizeObserver && lastChild.nodeType === 1) {
        this.resizeObserver.unobserve(lastChild);
      }
      spacer.removeChild(lastChild);
    }

    while (spacer.childNodes.length < visibleCount) {
      const itemEl = this.createItemElement();
      spacer.appendChild(itemEl);
    }

    // 6. Ensure unified ResizeObserver is initialized
    this.initResizeObserver();

    // 7. Dynamic patching and recycling of row elements
    const templateHTML = unescapeTemplateMarkers(this.templateNode.innerHTML);

    for (let i = 0; i < visibleCount; i++) {
      const itemIndex = startIndex + i;
      const globalIndex = pageOffset + itemIndex;
      const item = items[itemIndex];
      const domNode = spacer.childNodes[i];

      const index = String(globalIndex);
      if (this.resizeObserver && (refreshRows || domNode.getAttribute('data-index') !== index)) {
        this.resizeObserver.unobserve(domNode);
        this.resizeObserver.observe(domNode);
      }
      domNode.setAttribute('data-index', index);

      // Resolver using parent context or component scope
      const resolver = (expr) => {
        const extraScope = {
          [this.itemVar]: item,
          index: globalIndex,
        };
        // The row template was written in the component that owns this list,
        // which the page records; $parent stays the page for everything else.
        const scope = this.__axOwner ?? this.$parent;
        return scope ? scope._evaluate(expr, extraScope) : this._evaluate(expr, extraScope);
      };

      const renderedHTML = this.renderer.render(templateHTML, resolver).trim();
      const tempDiv = document.createElement('div');
      tempDiv.innerHTML = renderedHTML;
      let newElement = tempDiv.firstElementChild;
      if (newElement) {
        newElement = this.patcher.cleanElement(newElement);
        newElement.setAttribute('data-index', String(globalIndex));

        this.patcher.patchElement(domNode, newElement, resolver, this.$app);
      }
    }
  }
}
