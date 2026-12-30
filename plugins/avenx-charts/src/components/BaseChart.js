/**
 * Base Chart Component for Avenx Charts
 * @module plugins/avenx-charts/src/components/BaseChart
 */

import { AvenxComponent } from '../runtime.js';
import { createLinearScale, createPointScale, getExtent, toChartNumber } from '../core/scales.js';
import { generateGridLines } from '../core/shapes.js';
import { escapeHtml } from '../core/escape.js';
import { resolveTheme, formatValue } from '../core/theme.js';
import { normalizeSeries, renderLegendHtml } from '../core/legend.js';
import { findNearestIndex, renderTooltipContent, calculateTooltipPosition } from '../core/tooltip.js';
import {
  MOVE_HINT,
  SELECT_HINT,
  VISUALLY_HIDDEN,
  createChartId,
  describePoint,
  hasListener,
  renderDataTable,
  toText,
} from '../core/accessibility.js';

/** Wait before announcing a point that a redraw put under the focus, so quick updates are announced once. */
const ANNOUNCE_DELAY = 100;

/**
 * Base class for all Avenx chart components.
 * Manages responsive layout, coordinate scales, gridlines, axes, legends, and tooltips.
 */
export class BaseChart extends AvenxComponent {
  /**
   * @param {object} [bridges] - External bridges.
   * @param {object} [props] - Component properties.
   */
  constructor(bridges, props = {}) {
    super(
      {
        activePointIndex: -1,
        tooltipVisible: false,
        tooltipX: 0,
        tooltipY: 0,
        containerWidth: 600,
        containerHeight: 320,
        hiddenSeries: {},
      },
      {},
      bridges,
      `
      <div class="ax-chart-wrapper" data-ax-ref="wrapper" style="position: relative; width: 100%; display: flex; flex-direction: column; box-sizing: border-box; user-select: none;">
        <div class="ax-chart-legend-container" data-ax-ref="legend"></div>
        <div class="ax-chart-svg-container" data-ax-ref="svgContainer" style="position: relative; width: 100%; flex: 1 1 auto; min-height: 150px;">
          <svg class="ax-chart-svg" data-ax-ref="svg" style="display: block; width: 100%; height: 100%; overflow: visible;"></svg>
          <div class="ax-chart-tooltip" data-ax-ref="tooltip" style="display: none; position: absolute; pointer-events: none; z-index: 50; padding: 8px 12px; border-radius: 8px; box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.15); backdrop-filter: blur(8px); transition: opacity 0.15s ease, transform 0.1s ease;"></div>
        </div>
        <div class="ax-chart-a11y" data-ax-ref="a11y"></div>
      </div>
      `,
      {},
      props,
    );

    /** @type {ResizeObserver|null} */
    this.resizeObserver = null;
    /** Cached calculated plot points for hit-testing @type {any[]} */
    this.plotData = [];
    /** Current normalized series configurations @type {any[]} */
    this.seriesList = [];
    /** Current active theme @type {object} */
    this.activeTheme = {};
    /** Prefix of the ids that tie the chart to its text alternatives @type {string} */
    this.a11yId = createChartId();
    /** Text alternative markup currently in the DOM @type {string} */
    this.a11yMarkup = '';
    /** Whether the points can be reached from the keyboard @type {boolean} */
    this.interactive = false;
    /** The point the arrow keys start from. It outlives a blur. @type {{index: number, series: number}} */
    this.focusPoint = { index: 0, series: 0 };
    /** Whether the chart has keyboard focus @type {boolean} */
    this.focused = false;
    /** Whether a mouse button is focusing the chart @type {boolean} */
    this.pointerFocus = false;
    /** Series and label of the focused point, to notice when a redraw changes them @type {string} */
    this.focusLabel = '';
    /** The point a key press is activating, while its click is dispatched @type {object|null} */
    this.activating = null;
    /** Announces the focused point @type {HTMLElement|null} */
    this.liveRegion = null;
    /** @type {ReturnType<typeof setTimeout>|null} */
    this.announceTimer = null;

    this.onPointerMove = this.onPointerMove.bind(this);
    this.onPointerLeave = this.onPointerLeave.bind(this);
    this.onLegendClick = this.onLegendClick.bind(this);
    this.onChartMouseDown = this.onChartMouseDown.bind(this);
    this.onChartClick = this.onChartClick.bind(this);
    this.onChartKeyDown = this.onChartKeyDown.bind(this);
    this.onChartFocus = this.onChartFocus.bind(this);
    this.onChartBlur = this.onChartBlur.bind(this);
  }

  /**
   * Component mount lifecycle hook.
   */
  onMount() {
    this.initResizeObserver();
    this.attachEventListeners();
    this.renderChart();
  }

  /**
   * Component update lifecycle hook (called when props or state change).
   */
  onUpdate() {
    this.renderChart();
  }

  /**
   * Component unmount lifecycle hook. The runtime does not know `onDestroy`.
   */
  onUnmount() {
    this.onDestroy();
  }

  /**
   * Releases everything the chart holds on to outside its own DOM.
   */
  onDestroy() {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.detachEventListeners();
    clearTimeout(this.announceTimer);
    this.liveRegion?.remove();
    this.liveRegion = null;
    this.focused = false;
  }

  /**
   * Initializes ResizeObserver to adapt chart layout to container size changes.
   */
  initResizeObserver() {
    if (typeof ResizeObserver === 'undefined') return;

    const target = this.$refs.svgContainer || this._getElement();
    if (!target) return;

    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && Math.abs(width - this.state.containerWidth) > 2) {
          this.state.containerWidth = Math.round(width);
          if (height > 0) {
            this.state.containerHeight = Math.round(height);
          }
          this.renderChart();
        }
      }
    });

    this.resizeObserver.observe(target);
  }

  /**
   * Attaches pointer, keyboard and legend interaction listeners.
   */
  attachEventListeners() {
    for (const [name, listener] of this.getSvgListeners()) this.$refs.svg?.addEventListener(name, listener);
    if (this.$refs.svgContainer) {
      // Not on the SVG: Chrome puts an SVG element with a listener for focus or
      // blur in the tab order, whether it has a tabindex or not.
      this.$refs.svgContainer.addEventListener('focusin', this.onChartFocus);
      this.$refs.svgContainer.addEventListener('focusout', this.onChartBlur);
      this.$refs.svgContainer.addEventListener('mousemove', this.onPointerMove);
      this.$refs.svgContainer.addEventListener('mouseleave', this.onPointerLeave);
      this.$refs.svgContainer.addEventListener('touchstart', this.onPointerMove, { passive: true });
      this.$refs.svgContainer.addEventListener('touchmove', this.onPointerMove, { passive: true });
      this.$refs.svgContainer.addEventListener('touchend', this.onPointerLeave);
    }
    if (this.$refs.legend) {
      this.$refs.legend.addEventListener('click', this.onLegendClick);
    }
  }

  /**
   * Detaches interaction listeners.
   */
  detachEventListeners() {
    for (const [name, listener] of this.getSvgListeners()) this.$refs.svg?.removeEventListener(name, listener);
    if (this.$refs.svgContainer) {
      this.$refs.svgContainer.removeEventListener('focusin', this.onChartFocus);
      this.$refs.svgContainer.removeEventListener('focusout', this.onChartBlur);
      this.$refs.svgContainer.removeEventListener('mousemove', this.onPointerMove);
      this.$refs.svgContainer.removeEventListener('mouseleave', this.onPointerLeave);
      this.$refs.svgContainer.removeEventListener('touchstart', this.onPointerMove);
      this.$refs.svgContainer.removeEventListener('touchmove', this.onPointerMove);
      this.$refs.svgContainer.removeEventListener('touchend', this.onPointerLeave);
    }
    if (this.$refs.legend) {
      this.$refs.legend.removeEventListener('click', this.onLegendClick);
    }
  }

  /**
   * @returns {Array<[string, Function]>} The listeners that select a point, by event name.
   * @private
   */
  getSvgListeners() {
    return [
      ['mousedown', this.onChartMouseDown],
      ['click', this.onChartClick],
      ['keydown', this.onChartKeyDown],
    ];
  }

  /**
   * Handles pointer movements over the chart area for tooltip tracking and crosshairs.
   * @param {MouseEvent|TouchEvent} event
   */
  onPointerMove(event) {
    const isTooltipEnabled = this.isPropTrue('tooltip');
    if (!isTooltipEnabled || !this.plotData || this.plotData.length === 0) {
      return;
    }

    const svgEl = this.$refs.svg;
    if (!svgEl) return;

    const rect = svgEl.getBoundingClientRect();
    const clientX = event.touches ? event.touches[0].clientX : event.clientX;
    const clientY = event.touches ? event.touches[0].clientY : event.clientY;

    const nearestIdx = this.findPointerIndex(clientX, clientY, rect);
    if (nearestIdx >= 0 && nearestIdx !== this.state.activePointIndex) {
      this.showTooltip(nearestIdx, clientX - rect.left, clientY - rect.top);
    }
  }

  /**
   * Opens the tooltip on a category, for the pointer and the keyboard alike.
   * `hover` is emitted when the category changes.
   * @param {number} index - Index of the category.
   * @param {number} left - Position in the chart, in pixels.
   * @param {number} top - Position in the chart, in pixels.
   * @private
   */
  showTooltip(index, left, top) {
    const activeItem = this.plotData[index];
    const changed = index !== this.state.activePointIndex;
    this.state.activePointIndex = index;
    this.state.tooltipVisible = true;
    this.state.tooltipX = left;
    this.state.tooltipY = top;

    if (changed) this.$emit('hover', { index, data: activeItem.raw, x: activeItem.xVal });

    this.updateTooltipDOM(activeItem, left, top);
    this.updateInteractiveOverlay();
  }

  /**
   * Projects a pointer to the closest category. Horizontal charts can use
   * the vertical coordinate instead.
   * @param {number} clientX - Pointer X in the browser viewport.
   * @param {number} clientY - Pointer Y in the browser viewport.
   * @param {DOMRect} rect - SVG element bounds in the browser viewport.
   * @returns {number} Index of the closest category, or -1.
   * @protected
   */
  findPointerIndex(clientX, clientY, rect) {
    const svgX = ((clientX - rect.left) / rect.width) * this.viewBoxWidth;
    return findNearestIndex(svgX, this.plotData);
  }

  /**
   * Handles pointer leaving the chart area.
   */
  onPointerLeave() {
    this.state.activePointIndex = -1;
    this.state.tooltipVisible = false;

    if (this.$refs.tooltip) {
      this.$refs.tooltip.style.display = 'none';
    }
    this.updateInteractiveOverlay();
    this.$emit('leave', {});
  }

  /**
   * Whether the application does something when a point is clicked. `keyboard`
   * overrules what the template shows, for listeners added from JavaScript.
   * @returns {boolean} Whether Enter and Space activate a point.
   * @protected
   */
  isSelectable() {
    if ((this.props.keyboard ?? null) !== null) return this.isPropTrue('keyboard');
    const host = this._getElement();
    return hasListener(host, 'point-click') || hasListener(host, 'click');
  }

  /**
   * Whether the application reacts to the points of this chart in any way, so
   * that the keyboard has to reach them too. `hover` needs `tooltip` to fire.
   * @returns {boolean} Whether to offer keyboard navigation.
   * @protected
   */
  isNavigable() {
    if (this.isSelectable()) return true;
    const isAutomatic = (this.props.keyboard ?? null) === null;
    return isAutomatic && this.isPropTrue('tooltip') && hasListener(this._getElement(), 'hover');
  }

  /**
   * Whether the arrow keys move the tooltip even when the application listens
   * to nothing. Bar and area charts have done so from the start.
   * @returns {boolean} Whether the keys are on.
   * @protected
   */
  hasTooltipKeys() {
    return false;
  }

  /**
   * Whether the categories run from top to bottom, which swaps the arrow keys.
   * @returns {boolean} False when they run from left to right.
   * @protected
   */
  isHorizontal() {
    return false;
  }

  /**
   * Finds where a point is drawn, in SVG units. A chart type that draws
   * something other than a point at `xCoord` and `yCoord` overrides this.
   * @param {number} index - Index of the category.
   * @param {string} key - Key of the series.
   * @returns {{x: number, y: number, width: number, height: number}|null} The bounds, or null when the value is missing.
   * @protected
   */
  getMarkBounds(index, key) {
    const point = this.plotData[index];
    const y = point?.seriesCoords?.[key]?.yCoord;
    return Number.isFinite(y) ? { x: point.xCoord, y, width: 0, height: 0 } : null;
  }

  /**
   * Finds where to show the focus: on the mark, or on the axis below a missing value.
   * @param {{index: number, series: number}} point - The point.
   * @returns {{x: number, y: number, width: number, height: number}} Bounds in SVG units.
   * @private
   */
  getFocusBounds({ index, series }) {
    const bounds = this.getMarkBounds(index, this.seriesList[series].key);
    if (bounds) return bounds;
    const { plotLeft, plotBottom } = this.getLayout();
    const { xCoord, categoryCoord = xCoord } = this.plotData[index];
    return this.isHorizontal()
      ? { x: plotLeft, y: categoryCoord, width: 0, height: 0 }
      : { x: categoryCoord, y: plotBottom, width: 0, height: 0 };
  }

  /**
   * Converts SVG units to pixels from the corner of the chart.
   * @param {number} x - Horizontal position.
   * @param {number} y - Vertical position.
   * @returns {[number, number]} The position in pixels.
   * @private
   */
  toPixels(x, y) {
    const { width, height } = this.$refs.svg.getBoundingClientRect();
    return [width ? (x * width) / this.viewBoxWidth : x, height ? (y * height) / this.viewBoxHeight : y];
  }

  /**
   * Finds the point closest to the pointer: the category the tooltip would
   * show, then the closest series that has a value there.
   * @param {MouseEvent} event - The mouse event.
   * @returns {{index: number, series: number}|null} The point, or null when the category has no values.
   * @private
   */
  findPointAt({ clientX, clientY }) {
    if (!this.plotData.length) return null;
    const rect = this.$refs.svg.getBoundingClientRect();
    const index = this.findPointerIndex(clientX, clientY, rect);
    if (index < 0) return null;
    const pointer = {
      x: ((clientX - rect.left) * this.viewBoxWidth) / rect.width,
      y: ((clientY - rect.top) * this.viewBoxHeight) / rect.height,
    };
    const [across, along] = this.isHorizontal() ? ['y', 'x'] : ['x', 'y'];
    const size = { x: 'width', y: 'height' };
    const distance = (bounds, axis) =>
      Math.max(bounds[axis] - pointer[axis], pointer[axis] - bounds[axis] - bounds[size[axis]], 0);

    let best = null;
    this.seriesList.forEach(({ key, hidden }, series) => {
      const bounds = hidden ? null : this.getMarkBounds(index, key);
      if (!bounds) return;
      // Grouped bars stand side by side, so above a short bar the band decides.
      const band = distance(bounds, across);
      const value = distance(bounds, along);
      if (!best || band < best.band || (band === best.band && value < best.value)) best = { series, band, value };
    });
    return best && { index, series: best.series };
  }

  /**
   * Notes that the pointer is about to focus the chart. Nothing may be drawn
   * until the click has arrived: a browser drops the click when the element the
   * button was pressed on is replaced.
   */
  onChartMouseDown() {
    this.pointerFocus = !this.focused;
  }

  /**
   * Emits `point-click` for the point that was clicked, or for the focused one
   * when a key press dispatched the click.
   * @param {MouseEvent} event - The click.
   */
  onChartClick(event) {
    this.pointerFocus = false;
    const point = this.activating ?? this.findPointAt(event);
    if (!point) return;
    if (this.interactive && !this.activating) {
      // The keyboard goes on from the point that was clicked.
      this.focusPoint = point;
      if (this.focused) {
        this.renderFocusIndicator();
        this.announceFocusPoint();
      }
    }
    const { raw, xVal, seriesCoords } = this.plotData[point.index];
    const { key } = this.seriesList[point.series];
    this.$emit('point-click', {
      index: point.index,
      data: raw,
      x: xVal,
      series: key,
      value: seriesCoords[key].value,
    });
  }

  /**
   * Activates the focused point by clicking it, so a handler on `click` runs as
   * well. A missing value cannot be clicked, so nothing happens on one.
   * @private
   */
  activateFocusPoint() {
    const { svg } = this.$refs;
    const { index, series } = this.focusPoint;
    const bounds = this.getMarkBounds(index, this.seriesList[series].key);
    if (!bounds) return;
    const [left, top] = this.toPixels(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    const rect = svg.getBoundingClientRect();
    const { MouseEvent } = svg.ownerDocument.defaultView;
    this.activating = { index, series };
    try {
      svg.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          composed: true,
          clientX: rect.left + left,
          clientY: rect.top + top,
        }),
      );
    } finally {
      this.activating = null;
    }
  }

  /**
   * Handles the keys of a focused chart. A key that does nothing here, or is
   * part of a shortcut, is left to the browser.
   * @param {KeyboardEvent} event - Current key press.
   */
  onChartKeyDown(event) {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (!this.interactive) {
      this.moveTooltip(event);
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      if (!this.isSelectable()) return;
      event.preventDefault();
      // Holding the key down selects the point once.
      if (!event.repeat) this.activateFocusPoint();
      return;
    }

    const { index, series } = this.focusPoint;
    const last = this.plotData.length - 1;
    const visible = this.seriesList.flatMap(({ hidden }, i) => (hidden ? [] : [i]));
    const target = this.findKeyTarget(event.key, index);
    if (target !== undefined) {
      event.preventDefault();
      this.moveFocus({ index: Math.min(last, Math.max(0, target)), series });
      return;
    }

    const [previous, next] = this.isHorizontal() ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    if (visible.length < 2 || (event.key !== previous && event.key !== next)) return;
    event.preventDefault();
    const position = visible.indexOf(series) + (event.key === next ? 1 : -1);
    this.moveFocus({ index, series: visible[Math.min(visible.length - 1, Math.max(0, position))] });
  }

  /**
   * Finds the category a key moves to.
   * @param {string} key - The pressed key.
   * @param {number} index - The current category.
   * @returns {number|undefined} An index that can lie outside the data, or undefined for another key.
   * @private
   */
  findKeyTarget(key, index) {
    const [previous, next] = this.isHorizontal() ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
    // A tenth of the chart, so ten presses cross a series of any length.
    const page = Math.max(10, Math.round(this.plotData.length / 10));
    return {
      Home: 0,
      End: this.plotData.length - 1,
      [previous]: index - 1,
      [next]: index + 1,
      PageUp: index - page,
      PageDown: index + page,
    }[key];
  }

  /**
   * Moves only the tooltip, in a chart that has `tooltip` but no listeners.
   * @param {KeyboardEvent} event - Current key press.
   * @private
   */
  moveTooltip(event) {
    if (!this.hasTooltipKeys() || event.key.startsWith('Page')) return;
    const target = this.findKeyTarget(event.key, this.state.activePointIndex);
    if (target === undefined) return;
    event.preventDefault();
    const index = Math.min(this.plotData.length - 1, Math.max(0, target));
    if (index === this.state.activePointIndex) return;
    const { xCoord, categoryCoord = xCoord } = this.plotData[index];
    const position = this.isHorizontal()
      ? [this.viewBoxWidth / 2, categoryCoord]
      : [categoryCoord, this.viewBoxHeight / 2];
    this.showTooltip(index, ...this.toPixels(...position));
  }

  /** Shows and announces the point the keyboard is on when the chart gets focus. */
  onChartFocus() {
    if (!this.interactive) return;
    this.focused = true;
    // The click that follows says which point it is.
    if (!this.pointerFocus) this.moveFocus(this.focusPoint);
  }

  /** Hides the focus indicator and the tooltip. The position is kept for the next focus. */
  onChartBlur() {
    this.pointerFocus = false;
    if (!this.focused && !this.hasTooltipKeys() && !this.state.tooltipVisible) return;
    this.focused = false;
    clearTimeout(this.announceTimer);
    if (this.liveRegion) this.liveRegion.textContent = '';
    this.renderFocusIndicator();
    this.updateTabStop();
    this.onPointerLeave();
  }

  /**
   * Moves the keyboard to a point: draws the indicator, opens the tooltip when
   * the chart has one, and announces the point.
   * @param {{index: number, series: number}} point - The point.
   * @private
   */
  moveFocus(point) {
    this.focusPoint = point;
    this.renderFocusIndicator();
    if (this.isPropTrue('tooltip')) {
      const { x, y, width, height } = this.getFocusBounds(point);
      this.showTooltip(point.index, ...this.toPixels(x + width / 2, y + height / 2));
    }
    this.announceFocusPoint();
  }

  /**
   * Writes the focused point to the live region. The chart's name is left out:
   * a screen reader has already read it when the chart got focus.
   * @private
   */
  announceFocusPoint() {
    clearTimeout(this.announceTimer);
    const { index, series } = this.focusPoint;
    const { key, name } = this.seriesList[series];
    const { xVal, seriesCoords } = this.plotData[index];
    this.focusLabel = this.getFocusLabel();
    // textContent, so names and labels from the data are never read as markup.
    if (this.liveRegion) this.liveRegion.textContent = describePoint(name, xVal, seriesCoords?.[key]?.value ?? null);
  }

  /**
   * @returns {string} The series and label of the focused point.
   * @private
   */
  getFocusLabel() {
    const { index, series } = this.focusPoint;
    return JSON.stringify([this.seriesList[series].name, this.plotData[index].xVal]);
  }

  /**
   * Draws the ring around the focused point. Its two system colors contrast
   * with each other on any series color, and follow the user's palette in
   * forced-colors mode.
   * @private
   */
  renderFocusIndicator() {
    const { svg } = this.$refs;
    if (!svg) return;
    svg.querySelector('.ax-chart-focus')?.remove();
    if (!this.focused || !this.interactive) return;

    const { x, y, width, height } = this.getFocusBounds(this.focusPoint);
    const gap = width || height ? 3 : 9;
    const layer = svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'g');
    layer.setAttribute('class', 'ax-chart-focus');
    layer.setAttribute('aria-hidden', 'true');
    layer.setAttribute('pointer-events', 'none');
    for (const [color, strokeWidth] of [
      ['Canvas', 6],
      ['CanvasText', 2.5],
    ]) {
      const ring = svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'rect');
      const attributes = {
        x: x - gap,
        y: y - gap,
        width: width + gap * 2,
        height: height + gap * 2,
        rx: gap,
        fill: 'none',
        stroke: color,
        'stroke-width': strokeWidth,
      };
      for (const [name, value] of Object.entries(attributes)) ring.setAttribute(name, String(value));
      layer.appendChild(ring);
    }
    svg.appendChild(layer);
  }

  /**
   * Makes the chart one tab stop while the keyboard has something to do in it.
   * A focused chart stays one until it loses focus: without its tabindex a
   * chart that is briefly empty would drop the focus to the page.
   * @private
   */
  updateTabStop() {
    const { svg } = this.$refs;
    if (!svg) return;
    if (this.interactive || this.focused || this.hasTooltipKeys()) svg.setAttribute('tabindex', '0');
    else svg.removeAttribute('tabindex');
  }

  /**
   * Brings an open tooltip up to date after new data, or closes it when its
   * category is gone. Only needed where an update leaves the tooltip alone.
   * @private
   */
  refreshTooltip() {
    if (!this.state.tooltipVisible) return;
    const active = this.isPropTrue('tooltip') ? this.plotData[this.state.activePointIndex] : null;
    if (active) this.updateTooltipDOM(active, this.state.tooltipX, this.state.tooltipY);
    else if (this.$refs.tooltip) this.$refs.tooltip.style.display = 'none';
  }

  /**
   * Restores what the keyboard needs after a redraw, which replaces the drawing
   * and can move the focused point or take it away.
   * @private
   */
  updateKeyboard() {
    const { svg, wrapper } = this.$refs;
    if (wrapper.hasAttribute('data-ax-static')) this.refreshTooltip();
    // Taking a focused element out of the page fires no blur in some browsers.
    if (this.focused && svg.getRootNode().activeElement !== svg) this.focused = false;
    this.updateTabStop();
    if (!this.interactive) {
      this.liveRegion?.remove();
      this.liveRegion = null;
      return;
    }

    // The axis labels were hidden by role="img" and would be read otherwise.
    for (const layer of svg.children) layer.setAttribute('aria-hidden', 'true');

    if (!this.liveRegion) {
      this.liveRegion = svg.ownerDocument.createElement('div');
      this.liveRegion.className = 'ax-chart-live';
      this.liveRegion.setAttribute('aria-live', 'polite');
      this.liveRegion.setAttribute('aria-atomic', 'true');
      this.liveRegion.style.cssText = VISUALLY_HIDDEN;
    }
    if (this.liveRegion.parentNode !== wrapper) wrapper.appendChild(this.liveRegion);
    wrapper.setAttribute('data-ax-static', '');

    const index = Math.min(this.focusPoint.index, this.plotData.length - 1);
    let { series } = this.focusPoint;
    if (!this.seriesList[series] || this.seriesList[series].hidden) series = this.seriesList.findIndex((s) => !s.hidden);
    this.focusPoint = { index, series };
    if (!this.focused) return;

    this.renderFocusIndicator();
    // A new value alone is not announced: a live chart would never stop talking.
    if (this.getFocusLabel() === this.focusLabel) return;
    clearTimeout(this.announceTimer);
    this.announceTimer = setTimeout(() => {
      if (this.focused && this.interactive) this.moveFocus(this.focusPoint);
    }, ANNOUNCE_DELAY);
  }

  /**
   * Handles legend item clicks to toggle series visibility.
   * @param {MouseEvent} event
   */
  onLegendClick(event) {
    const itemEl = event.target.closest('.ax-chart-legend-item');
    if (!itemEl) return;

    const idxStr = itemEl.getAttribute('data-series-idx');
    const idx = parseInt(idxStr, 10);
    if (isNaN(idx) || !this.seriesList[idx]) return;

    const seriesKey = this.seriesList[idx].key;
    const currentHidden = !!this.state.hiddenSeries[seriesKey];
    this.state.hiddenSeries[seriesKey] = !currentHidden;

    this.renderChart();
    this.$emit('series-toggle', {
      key: seriesKey,
      hidden: !currentHidden,
    });
  }

  /**
   * Helper to check if a boolean-style prop is true (supports true, 'true', '', 1).
   * @param {string} propName
   * @returns {boolean}
   */
  isPropTrue(propName) {
    const val = this.props[propName];
    return val === true || val === 'true' || val === '' || val === 1 || val === '1';
  }

  /**
   * Unwraps reactive data into a plain array.
   * @returns {any[]}
   */
  getData() {
    let raw = this.props.data;
    if (raw && typeof raw === 'object' && raw[Symbol.for('rawTarget')]) {
      raw = raw[Symbol.for('rawTarget')];
    }
    if (Array.isArray(raw)) {
      return raw;
    }
    return [];
  }

  /**
   * Calculates chart layout dimensions, viewbox, and margins.
   */
  getLayout() {
    const width = Number(this.props.width) || this.state.containerWidth || 600;
    const height = Number(this.props.height) || Number(this.props['height']) || 320;

    const defaultMargin = { top: 24, right: 24, bottom: 38, left: 52 };
    const margin =
      typeof this.props.margin === 'object' && this.props.margin !== null
        ? { ...defaultMargin, ...this.props.margin }
        : defaultMargin;

    const plotWidth = Math.max(10, width - margin.left - margin.right);
    const plotHeight = Math.max(10, height - margin.top - margin.bottom);

    return {
      width,
      height,
      margin,
      plotWidth,
      plotHeight,
      plotLeft: margin.left,
      plotRight: width - margin.right,
      plotTop: margin.top,
      plotBottom: height - margin.bottom,
    };
  }

  /**
   * Renders the template for an update. The runtime would take off whatever the
   * chart added to it before `onUpdate` puts it back: without its tabindex the
   * chart loses the focus in that moment, and a live region that comes and goes
   * is not announced. So the DOM of an interactive chart is marked as its own.
   * @returns {string} The template.
   */
  render() {
    const html = super.render();
    if (this.interactive || this.focused) {
      return html.replace('class="ax-chart-wrapper"', (match) => `${match} data-ax-static=""`);
    }
    return this.hasTooltipKeys() ? html.replace('data-ax-ref="svg"', (match) => `${match} tabindex="0"`) : html;
  }

  /**
   * Main render method. Assembles SVG elements, axes, grid, plot layer, legend, and tooltip.
   */
  renderChart() {
    const svgEl = this.$refs.svg;
    if (!svgEl) return;

    const data = this.getData();
    const layout = this.getLayout();
    this.viewBoxWidth = layout.width;
    this.viewBoxHeight = layout.height;

    this.activeTheme = resolveTheme(this.props.theme || 'light');
    const colors = this.props.colors || this.props.color || 'default';

    // Normalize series
    const rawY = this.props.y || this.props.series || 'value';
    this.seriesList = normalizeSeries(rawY, colors).map((s) => ({
      ...s,
      hidden: !!this.state.hiddenSeries[s.key],
    }));

    // Update legend DOM
    if (this.isPropTrue('legend') && this.$refs.legend) {
      this.$refs.legend.innerHTML = renderLegendHtml(this.seriesList, this.activeTheme);
      this.$refs.legend.style.display = 'block';
    } else if (this.$refs.legend) {
      this.$refs.legend.style.display = 'none';
      this.$refs.legend.innerHTML = '';
    }

    if (data.length === 0) {
      this.plotData = [];
      svgEl.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
      svgEl.innerHTML = `
        <text x="${layout.width / 2}" y="${layout.height / 2}" text-anchor="middle" fill="${escapeHtml(this.activeTheme.textMuted)}" font-family="${escapeHtml(this.activeTheme.fontFamily)}" font-size="13">
          No data available
        </text>
      `;
      this.updateAccessibility([]);
      this.updateKeyboard();
      return;
    }

    const { xScale, yScale, xCategories, plotData } = this.buildPlotModel(data, layout);
    this.plotData = plotData;

    // Generate SVG layers
    let svgMarkup = '';

    // 1. Defs (gradients and filters)
    svgMarkup += this.renderDefs(layout, this.seriesList);

    // 2. Gridlines
    if (this.isPropTrue('grid')) {
      svgMarkup += this.renderGrid(layout, xScale, yScale);
    }

    // 3. Axes
    svgMarkup += this.renderAxes(layout, xScale, yScale, xCategories);

    // 4. Subclass specific plot layer (e.g. lines, bars, areas)
    svgMarkup += `
      <g class="ax-chart-plot" data-ax-ref="plotLayer">
        ${this.renderPlot(layout, xScale, yScale)}
      </g>
    `;

    // 5. Interactive overlay layer (crosshair and active points)
    svgMarkup += `
      <g class="ax-chart-overlay" data-ax-ref="overlayLayer">
        ${this.renderInteractiveOverlayMarkup(layout)}
      </g>
    `;

    svgEl.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);
    svgEl.innerHTML = svgMarkup;
    this.updateAccessibility(plotData);
    this.updateKeyboard();
  }

  /**
   * Names the kind of chart, used when the author gives it no name.
   * @returns {string} The fallback accessible name.
   * @protected
   */
  getDefaultLabel() {
    return 'Chart';
  }

  /**
   * Exposes the chart as one image with a name, a description and, with
   * `data-table`, a table of its data. `role="img"` hides everything inside the
   * SVG from assistive technology, so all of these live beside it.
   *
   * An image cannot be operated, so a chart with keyboard navigation has
   * `role="application"`: a screen reader then passes the arrow keys on instead
   * of moving its own cursor.
   * @param {object[]} points - The plotted points, empty when there is no data.
   * @protected
   */
  updateAccessibility(points) {
    const { svg, a11y } = this.$refs;
    if (!svg || !a11y) return;
    const { props, a11yId } = this;

    // One name only, in the order browsers use, so nothing is announced twice.
    const labelledBy = toText(props['aria-labelledby']);
    const label = toText(props['aria-label']) || toText(props.ariaLabel);
    const title = toText(props.title);
    // role="img" hides the "No data available" text drawn in an empty chart.
    const summary = [toText(props.summary), points.length ? '' : 'No data available'].filter(Boolean).join(' ');
    const series = this.seriesList.filter((s) => !s.hidden);
    this.interactive = points.length > 0 && series.length > 0 && this.isNavigable();
    const hasTable = this.wantsDataTable() && points.length > 0 && series.length > 0;

    let markup = '';
    let nameIds = labelledBy;
    if (!labelledBy && !label && title) {
      nameIds = `${a11yId}-title`;
      markup += `<span id="${nameIds}" hidden>${escapeHtml(title)}</span>`;
    }
    let descriptionIds = toText(props['aria-describedby']);
    if (summary) {
      descriptionIds = `${descriptionIds} ${a11yId}-summary`.trim();
      markup += `<span id="${a11yId}-summary" hidden>${escapeHtml(summary)}</span>`;
    }
    if (this.interactive) {
      descriptionIds = `${descriptionIds} ${a11yId}-keys`.trim();
      markup += `<span id="${a11yId}-keys" hidden>${this.isSelectable() ? SELECT_HINT : MOVE_HINT}</span>`;
    }
    if (hasTable) {
      const table = renderDataTable({
        id: `${a11yId}-table`,
        caption: title || label || this.getDefaultLabel(),
        labelledBy: title || label ? '' : labelledBy,
        series,
        points,
      });
      markup += `<div class="ax-chart-table">${table}</div>`;
    }

    // Hovering redraws the chart. Leaving an unchanged table alone keeps the
    // reading position of someone who is inside it.
    if (markup !== this.a11yMarkup || (markup && !a11y.firstChild)) {
      a11y.innerHTML = markup;
      this.a11yMarkup = markup;
    }
    if (hasTable) a11y.lastElementChild.style.cssText = VISUALLY_HIDDEN;

    const attributes = {
      role: this.interactive ? 'application' : 'img',
      'aria-label': nameIds ? '' : label || this.getDefaultLabel(),
      'aria-labelledby': nameIds,
      'aria-describedby': descriptionIds,
      'aria-details': hasTable ? `${a11yId}-table` : '',
    };
    for (const [name, value] of Object.entries(attributes)) {
      if (value) svg.setAttribute(name, value);
      else svg.removeAttribute(name);
    }
  }

  /**
   * Reads the `data-table` switch. The compiler leaves a plain `data-*`
   * attribute on the chart's host element and passes only the bound form,
   * `:data-table`, as a prop.
   * @returns {boolean} Whether to render the data table.
   * @protected
   */
  wantsDataTable() {
    if (this.props['data-table'] !== undefined) return this.isPropTrue('data-table');
    if (this.props.dataTable !== undefined) return this.isPropTrue('dataTable');
    const attribute = this._getElement()?.getAttribute?.('data-table') ?? null;
    return attribute !== null && attribute !== 'false';
  }

  /**
   * Builds chart-specific coordinates and scales. The default is the
   * categorical point and continuous value model used by the line chart.
   * @param {object[]} data - Data rows.
   * @param {object} layout - Plot bounds.
   * @returns {object} Scales, category labels, and cached tooltip coordinates.
   * @protected
   */
  buildPlotModel(data, layout) {
    // Compute scales
    const xKey = this.props.x || 'x';
    const xCategories = data.map((d, i) => (d[xKey] !== undefined ? String(d[xKey]) : `Point ${i + 1}`));

    const xScale = createPointScale(xCategories, [layout.plotLeft, layout.plotRight], { padding: 0.3 });

    const activeSeriesKeys = this.seriesList.filter((s) => !s.hidden).map((s) => s.key);
    const [yMin, yMax] = getExtent(data, activeSeriesKeys.length > 0 ? activeSeriesKeys : ['value'], {
      includeZero: this.props.zero !== false && this.props.zero !== 'false',
    });

    const yScale = createLinearScale([yMin, yMax], [layout.plotBottom, layout.plotTop], {
      nice: true,
      tickCount: 5,
    });

    // Compute plot coordinates for all points
    const plotData = data.map((d, idx) => {
      const xVal = xCategories[idx];
      const xCoord = xScale.positionAt(idx);
      const seriesCoords = {};

      for (const s of this.seriesList) {
        const val = toChartNumber(d[s.key]);
        seriesCoords[s.key] = {
          value: val,
          yCoord: val === null ? null : yScale(val),
        };
      }

      return {
        raw: d,
        index: idx,
        xVal,
        xCoord,
        seriesCoords,
      };
    });
    return { xScale, yScale, xCategories, plotData };
  }

  /**
   * Draws grid lines at the quantitative ticks.
   * @param {object} layout - Plot bounds.
   * @param {Function} xScale - X scale.
   * @param {Function} yScale - Y scale.
   * @returns {string} Grid markup.
   * @protected
   */
  renderGrid(layout, xScale, yScale) {
    const yTicks = yScale.ticks(5).map((t) => yScale(t));
    const gridD = generateGridLines(
      [],
      yTicks,
      [layout.plotLeft, layout.plotRight],
      [layout.plotTop, layout.plotBottom],
      {
        horizontal: true,
        vertical: false,
      },
    );
    return `
        <g class="ax-chart-grid" opacity="1">
          <path d="${gridD}" stroke="${escapeHtml(this.activeTheme.gridColor)}" stroke-width="1" stroke-dasharray="3,3" fill="none" shape-rendering="crispEdges" />
        </g>
      `;
  }

  /**
   * Renders SVG defs (gradient fills, shadows).
   * @param {object} layout
   * @param {any[]} seriesList
   * @returns {string} SVG defs markup.
   */
  renderDefs(layout, seriesList) {
    let defs = '<defs>';
    seriesList.forEach((s, idx) => {
      defs += `
        <linearGradient id="ax-grad-${idx}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${escapeHtml(s.color)}" stop-opacity="0.35" />
          <stop offset="100%" stop-color="${escapeHtml(s.color)}" stop-opacity="0.0" />
        </linearGradient>
      `;
    });
    defs += '</defs>';
    return defs;
  }

  /**
   * Renders SVG X and Y axes, tick marks, and labels.
   * @param {object} layout
   * @param {Function} xScale
   * @param {Function} yScale
   * @param {string[]} xCategories
   * @returns {string} SVG axes markup.
   */
  renderAxes(layout, xScale, yScale, xCategories) {
    const { fontFamily, fontSize, textMuted, axisColor } = this.activeTheme;
    let markup = '<g class="ax-chart-axes">';

    // Y Axis ticks & labels
    const yTicks = yScale.ticks(5);
    for (const tickVal of yTicks) {
      const yPos = yScale(tickVal);
      const formatted = formatValue(tickVal);
      markup += `
        <text x="${layout.plotLeft - 10}" y="${yPos + 4}" text-anchor="end" fill="${escapeHtml(textMuted)}" font-family="${escapeHtml(fontFamily)}" font-size="${escapeHtml(fontSize)}">
          ${formatted}
        </text>
      `;
    }

    // X Axis ticks & labels
    // Sample labels if too many to avoid overlapping
    const maxLabels = Math.floor(layout.plotWidth / 55);
    const step = Math.ceil(xCategories.length / maxLabels);

    xCategories.forEach((cat, idx) => {
      if (idx % step === 0 || idx === xCategories.length - 1) {
        const xPos = xScale.positionAt(idx);
        markup += `
          <text x="${xPos}" y="${layout.plotBottom + 18}" text-anchor="middle" fill="${escapeHtml(textMuted)}" font-family="${escapeHtml(fontFamily)}" font-size="${escapeHtml(fontSize)}">
            ${escapeHtml(cat)}
          </text>
        `;
      }
    });

    // Bottom baseline axis line
    markup += `
      <line x1="${layout.plotLeft}" y1="${layout.plotBottom}" x2="${layout.plotRight}" y2="${layout.plotBottom}" stroke="${escapeHtml(axisColor)}" stroke-width="1" shape-rendering="crispEdges" />
    `;

    markup += '</g>';
    return markup;
  }

  /**
   * Abstract plot renderer. Overridden by specific chart components (ChartLine, etc.).
   * @returns {string} SVG plot markup.
   */
  renderPlot() {
    return '';
  }

  /**
   * Renders interactive crosshair and highlight markers inside SVG.
   * @param {object} layout
   * @returns {string}
   */
  renderInteractiveOverlayMarkup(layout) {
    if (this.state.activePointIndex < 0 || !this.plotData[this.state.activePointIndex]) {
      return '';
    }

    const activeItem = this.plotData[this.state.activePointIndex];
    const x = activeItem.xCoord;
    let markup = `
      <line x1="${x}" y1="${layout.plotTop}" x2="${x}" y2="${layout.plotBottom}" stroke="${escapeHtml(this.activeTheme.crosshairColor)}" stroke-width="1.5" stroke-dasharray="3,3" shape-rendering="crispEdges" />
    `;

    for (const s of this.seriesList) {
      if (s.hidden) continue;
      const point = activeItem.seriesCoords[s.key];
      if (!point || point.yCoord === null) continue;

      markup += `
        <circle cx="${x}" cy="${point.yCoord}" r="5.5" fill="${escapeHtml(s.color)}" stroke="${escapeHtml(this.activeTheme.tooltipBg)}" stroke-width="2.5" />
      `;
    }

    return markup;
  }

  /**
   * Updates interactive overlay without full re-render for maximum 60fps smoothness.
   */
  updateInteractiveOverlay() {
    const overlayGroup = this.$refs.svg ? this.$refs.svg.querySelector('.ax-chart-overlay') : null;
    if (overlayGroup) {
      overlayGroup.innerHTML = this.renderInteractiveOverlayMarkup(this.getLayout());
    }
  }

  /**
   * Updates tooltip DOM element content and position.
   * @param {object} activeItem
   * @param {number} mouseX
   * @param {number} mouseY
   */
  updateTooltipDOM(activeItem, mouseX, mouseY) {
    const tooltipEl = this.$refs.tooltip;
    const containerEl = this.$refs.svgContainer;
    if (!tooltipEl || !containerEl) return;

    const visibleItems = this.seriesList
      .filter((s) => !s.hidden)
      .map((s) => ({
        name: s.name,
        value: activeItem.raw[s.key],
        color: s.color,
      }));

    tooltipEl.innerHTML = renderTooltipContent(
      {
        title: activeItem.xVal,
        items: visibleItems,
      },
      this.activeTheme,
    );

    tooltipEl.style.background = this.activeTheme.tooltipBg;
    tooltipEl.style.border = `1px solid ${this.activeTheme.tooltipBorder}`;
    tooltipEl.style.display = 'block';

    const pos = calculateTooltipPosition(
      mouseX,
      mouseY,
      containerEl.clientWidth || 600,
      containerEl.clientHeight || 300,
      140,
      70,
    );

    tooltipEl.style.left = `${pos.left}px`;
    tooltipEl.style.top = `${pos.top}px`;
  }
}
