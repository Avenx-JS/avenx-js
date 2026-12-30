/**
 * Grouped and stacked bar charts.
 * @module plugins/avenx-charts/src/components/ChartBar
 */
import { BaseChart } from './BaseChart.js';
import { buildBarLayout } from '../core/barLayout.js';
import { generateGridLines } from '../core/shapes.js';
import { formatValue } from '../core/theme.js';
import { escapeHtml } from '../core/escape.js';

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
  }

  /**
   * @returns {string} The accessible name of an unnamed bar chart.
   */
  getDefaultLabel() {
    return 'Bar chart';
  }

  /**
   * @returns {boolean} Whether the arrow keys move the tooltip of a chart nobody listens to.
   */
  hasTooltipKeys() {
    return this.isPropTrue('tooltip') && this.plotData.length > 0;
  }

  /**
   * @returns {boolean} Whether the categories run from top to bottom.
   */
  isHorizontal() {
    return this.props.orientation === 'horizontal';
  }

  /**
   * @param {number} index - Category index.
   * @param {string} key - Series key.
   * @returns {{x: number, y: number, width: number, height: number}|null} The bar, or null when it is missing.
   */
  getMarkBounds(index, key) {
    return this.plotData[index]?.bars.find((bar) => bar.key === key) ?? null;
  }

  /** Draws the chart and keeps an open tooltip in step with it. */
  renderChart() {
    super.renderChart();
    const svg = this.$refs.svg;
    if (!svg) return;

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
      escapeHtml(this.activeTheme.gridColor) +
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
      '<text x="' + x + '" y="' + y + '" text-anchor="' + anchor + '">' + escapeHtml(value) + '</text>';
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
      escapeHtml(theme.textMuted) +
      '" font-family="' +
      escapeHtml(theme.fontFamily) +
      '" font-size="' +
      escapeHtml(theme.fontSize) +
      '">' +
      categories.join('') +
      values.join('') +
      '<line ' +
      line +
      ' stroke="' +
      escapeHtml(theme.axisColor) +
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
          escapeHtml(bar.color) +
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
      escapeHtml(this.activeTheme.crosshairColor) +
      '" stroke-width="1.5" stroke-dasharray="3,3" shape-rendering="crispEdges" />'
    );
  }

  /**
   * @param {object} activeItem - Target category.
   * @param {number} mouseX - Local pointer position.
   * @param {number} mouseY - Local pointer position.
   */
  updateTooltipDOM(activeItem, mouseX, mouseY) {
    super.updateTooltipDOM(activeItem, mouseX, mouseY);
  }
}
