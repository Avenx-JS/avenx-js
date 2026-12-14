/**
 * Grouped and stacked bar charts.
 * @module plugins/avenx-charts/src/components/ChartBar
 */
import { BaseChart } from './BaseChart.js';
import { buildBarLayout } from '../core/barLayout.js';
import { generateGridLines } from '../core/shapes.js';
import { formatValue } from '../core/theme.js';

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * Text appearing inside assembled SVG or tooltip markup.
 * @param {unknown} value - The text value.
 * @returns {string} Escaped markup text.
 */
function text(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ENTITIES[ch]);
}

/**
 * Declarative continuous-value, categorical bar chart.
 */
export class ChartBar extends BaseChart {
  /**
   * @param {object} [bridges] - External bridges.
   * @param {object} [props] - Component properties.
   */
  constructor(bridges, props = {}) {
    super(bridges, props);
    this.onChartKeyDown = this.onChartKeyDown.bind(this);
  }

  /** Installs the same pointer/legend listeners as a line chart plus keyboard navigation. */
  attachEventListeners() {
    super.attachEventListeners();
    this.$refs.svg?.addEventListener('keydown', this.onChartKeyDown);
    this.$refs.svg?.addEventListener('blur', this.onPointerLeave);
  }

  /** Removes listeners installed by attachEventListeners. */
  detachEventListeners() {
    super.detachEventListeners();
    this.$refs.svg?.removeEventListener('keydown', this.onChartKeyDown);
    this.$refs.svg?.removeEventListener('blur', this.onPointerLeave);
  }

  /** Draws the chart and updates the accessibility metadata on its SVG. */
  renderChart() {
    if (!this.getData().length) this.plotData = [];
    super.renderChart();
    const svg = this.$refs.svg;
    if (!svg) return;
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', this.props['aria-label'] || this.props.ariaLabel || 'Bar chart');
    if (this.isPropTrue('tooltip') && this.plotData.length) svg.setAttribute('tabindex', '0');
    else svg.removeAttribute('tabindex');

    if (this.state.tooltipVisible) {
      const active = this.plotData[this.state.activePointIndex];
      if (active && this.isPropTrue('tooltip')) {
        this.updateTooltipDOM(active, this.state.tooltipX, this.state.tooltipY);
      } else {
        if (this.$refs.tooltip) this.$refs.tooltip.style.display = 'none';
        // onUpdate is a read-only render phase; clear stale interaction after it.
        queueMicrotask(() => {
          if (
            svg.isConnected &&
            this.$refs.svg === svg &&
            this.state.tooltipVisible &&
            (!this.isPropTrue('tooltip') || !this.plotData[this.state.activePointIndex])
          ) {
            this.onPointerLeave();
          }
        });
      }
    }
  }

  /**
   * @returns {object} The shared layout, reserving extra room for horizontal labels by default.
   */
  getLayout() {
    const layout = super.getLayout();
    if (this.props.orientation !== 'horizontal' || this.props.margin?.left != null) return layout;
    const maxLeft = Math.min(180, Math.floor(layout.width * 0.42), layout.plotRight - 10);
    const left = Math.max(layout.plotLeft, maxLeft);
    return {
      ...layout,
      margin: { ...layout.margin, left },
      plotLeft: left,
      plotWidth: Math.max(10, layout.plotRight - left),
    };
  }

  /**
   * @param {object[]} data - Chart rows.
   * @param {object} layout - Plot bounds.
   * @returns {object} The chart model used by BaseChart when assembling layers.
   */
  buildPlotModel(data, layout) {
    const rawPadding = Number(this.props.barPadding ?? this.props['bar-padding'] ?? 0.2);
    const padding = Number.isFinite(rawPadding) ? Math.min(0.95, Math.max(0, rawPadding)) : 0.2;
    this.barModel = buildBarLayout(data, this.seriesList, layout, {
      categoryKey: this.props.x || 'x',
      horizontal: this.props.orientation === 'horizontal',
      stacked: this.isPropTrue('stacked'),
      padding,
    });
    return { plotData: this.barModel.plotData };
  }

  /**
   * Bars use flat colors; line-specific gradient definitions are unnecessary.
   * @returns {string} Empty SVG definitions.
   */
  renderDefs() {
    return '';
  }

  /**
   * @param {object} layout - Plot bounds.
   * @returns {string} SVG grid lines at value ticks.
   */
  renderGrid(layout) {
    const { valueScale, horizontal } = this.barModel;
    const ticks = valueScale.ticks(5).map(valueScale);
    const grid = generateGridLines(
      horizontal ? ticks : [],
      horizontal ? [] : ticks,
      [layout.plotLeft, layout.plotRight],
      [layout.plotTop, layout.plotBottom],
      { horizontal: !horizontal, vertical: horizontal },
    );
    return (
      '<g class="ax-chart-grid"><path d="' +
      grid +
      '" stroke="' +
      text(this.activeTheme.gridColor) +
      '" stroke-width="1" stroke-dasharray="3,3" fill="none" shape-rendering="crispEdges" /></g>'
    );
  }

  /**
   * @param {object} layout - Plot bounds.
   * @returns {string} SVG category labels, quantitative ticks, and zero line.
   */
  renderAxes(layout) {
    const { valueScale, horizontal } = this.barModel;
    const { plotLeft, plotTop, plotRight, plotBottom } = layout;
    const label = (x, y, anchor, value) =>
      '<text x="' + x + '" y="' + y + '" text-anchor="' + anchor + '">' + text(value) + '</text>';
    const theme = this.activeTheme;
    const maxLabels = Math.max(1, Math.floor(horizontal ? layout.plotHeight / 18 : layout.plotWidth / 55));
    const step = Math.max(1, Math.ceil(this.plotData.length / maxLabels));
    const categories = this.plotData.map(({ categoryCoord, xVal }, i) => {
      if (i % step !== 0 && i !== this.plotData.length - 1) return '';
      return horizontal
        ? label(plotLeft - 10, categoryCoord + 4, 'end', xVal)
        : label(categoryCoord, plotBottom + 18, 'middle', xVal);
    });
    const values = valueScale
      .ticks(5)
      .map((tick) =>
        horizontal
          ? label(valueScale(tick), plotBottom + 18, 'middle', formatValue(tick))
          : label(plotLeft - 10, valueScale(tick) + 4, 'end', formatValue(tick)),
      );
    const zero = valueScale(0);
    const line = horizontal
      ? 'x1="' + zero + '" y1="' + plotTop + '" x2="' + zero + '" y2="' + plotBottom + '"'
      : 'x1="' + plotLeft + '" y1="' + zero + '" x2="' + plotRight + '" y2="' + zero + '"';
    return (
      '<g class="ax-chart-axes" fill="' +
      text(theme.textMuted) +
      '" font-family="' +
      text(theme.fontFamily) +
      '" font-size="' +
      text(theme.fontSize) +
      '">' +
      categories.join('') +
      values.join('') +
      '<line ' +
      line +
      ' stroke="' +
      text(theme.axisColor) +
      '" stroke-width="1" shape-rendering="crispEdges" /></g>'
    );
  }

  /**
   * @returns {string} SVG rectangles, positioned relative to zero or their stack's value.
   */
  renderPlot() {
    const bars = this.plotData.flatMap(({ bars: row }) =>
      row.map(
        (bar) =>
          '<rect class="ax-chart-bar" x="' +
          bar.x +
          '" y="' +
          bar.y +
          '" width="' +
          bar.width +
          '" height="' +
          bar.height +
          '" fill="' +
          text(bar.color) +
          '" />',
      ),
    );
    return '<g class="ax-chart-bars">' + bars.join('') + '</g>';
  }

  /**
   * @param {number} clientX - Horizontal browser coordinate.
   * @param {number} clientY - Vertical browser coordinate.
   * @param {DOMRect} rect - SVG element bounds.
   * @returns {number} Nearest category index, or -1.
   */
  findPointerIndex(clientX, clientY, rect) {
    const horizontal = this.barModel.horizontal;
    const size = horizontal ? rect.height : rect.width;
    if (size <= 0) return -1;
    const delta = horizontal ? clientY - rect.top : clientX - rect.left;
    const coord = (delta / size) * (horizontal ? this.viewBoxHeight : this.viewBoxWidth);
    let best = -1;
    let distance = Infinity;
    this.plotData.forEach((point, i) => {
      const d = Math.abs(point.categoryCoord - coord);
      if (d < distance) {
        best = i;
        distance = d;
      }
    });
    return best;
  }

  /**
   * @param {object} layout - Plot bounds.
   * @returns {string} Category indicator without line-specific point markers.
   */
  renderInteractiveOverlayMarkup(layout) {
    const active = this.plotData[this.state.activePointIndex];
    if (!active) return '';
    const coord = active.categoryCoord;
    const segment = this.barModel.horizontal
      ? 'x1="' + layout.plotLeft + '" y1="' + coord + '" x2="' + layout.plotRight + '" y2="' + coord + '"'
      : 'x1="' + coord + '" y1="' + layout.plotTop + '" x2="' + coord + '" y2="' + layout.plotBottom + '"';
    return (
      '<line ' +
      segment +
      ' stroke="' +
      text(this.activeTheme.crosshairColor) +
      '" stroke-width="1.5" stroke-dasharray="3,3" shape-rendering="crispEdges" />'
    );
  }

  /**
   * @param {object} activeItem - Target category.
   * @param {number} mouseX - Local pointer position.
   * @param {number} mouseY - Local pointer position.
   */
  updateTooltipDOM(activeItem, mouseX, mouseY) {
    super.updateTooltipDOM({ ...activeItem, xVal: text(activeItem.xVal) }, mouseX, mouseY);
  }

  /**
   * Steps through categories in visual order, sharing the pointer tooltip path.
   * @param {KeyboardEvent} event - Current key press.
   */
  onChartKeyDown(event) {
    if (!this.isPropTrue('tooltip') || !this.plotData.length) return;
    const horizontal = this.barModel.horizontal;
    const old = this.state.activePointIndex;
    const last = this.plotData.length - 1;
    const backward = horizontal ? 'ArrowUp' : 'ArrowLeft';
    const forward = horizontal ? 'ArrowDown' : 'ArrowRight';
    let next;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = last;
    else if (event.key === backward) next = Math.max(0, old - 1);
    else if (event.key === forward) next = Math.min(last, old + 1);
    else return;
    const rect = this.$refs.svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    event.preventDefault();
    const { categoryCoord } = this.plotData[next];
    const clientX = rect.left + rect.width * (horizontal ? 0.5 : categoryCoord / this.viewBoxWidth);
    const clientY = rect.top + rect.height * (horizontal ? categoryCoord / this.viewBoxHeight : 0.5);
    this.onPointerMove({ clientX, clientY });
  }
}
