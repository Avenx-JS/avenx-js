/**
 * Area Chart Component for Avenx Charts
 * @module plugins/avenx-charts/src/components/ChartArea
 */

import { ChartLine } from './ChartLine.js';
import { escapeHtml } from '../core/escape.js';
import { toChartNumber } from '../core/scales.js';
import { generateBandPath } from '../core/shapes.js';

/**
 * Declarative Area Chart Component (<chart.area />): a line chart whose lines
 * are filled down to zero, or down to the series below them when stacked.
 */
export class ChartArea extends ChartLine {
  /**
   * @param {object} [bridges] - External bridges.
   * @param {object} [props] - Component properties.
   */
  constructor(bridges, props = {}) {
    super(bridges, props);
    this.onChartKeyDown = this.onChartKeyDown.bind(this);
  }

  /** Installs the same pointer and legend listeners as a line chart, plus keyboard navigation. */
  attachEventListeners() {
    super.attachEventListeners();
    this.$refs.svg?.addEventListener('keydown', this.onChartKeyDown);
    this.$refs.svg?.addEventListener('blur', this.onPointerLeave);
  }

  /** Removes the listeners installed by attachEventListeners. */
  detachEventListeners() {
    super.detachEventListeners();
    this.$refs.svg?.removeEventListener('keydown', this.onChartKeyDown);
    this.$refs.svg?.removeEventListener('blur', this.onPointerLeave);
  }

  /**
   * @returns {string} The accessible name of an unnamed area chart.
   */
  getDefaultLabel() {
    return 'Area chart';
  }

  /** Draws the chart and makes it focusable while its tooltip can be used from the keyboard. */
  renderChart() {
    if (!this.getData().length) this.plotData = [];
    super.renderChart();
    const svg = this.$refs.svg;
    if (!svg) return;
    if (this.isPropTrue('tooltip') && this.plotData.length) svg.setAttribute('tabindex', '0');
    else svg.removeAttribute('tabindex');
  }

  /**
   * Areas have a flat fill, so the line chart's gradients are not needed.
   * @returns {string} Empty SVG definitions.
   */
  renderDefs() {
    return '';
  }

  /**
   * Adds the lower edge of each area to the line chart's coordinates. When
   * stacked, the upper edge moves up by the values below it as well.
   * @param {object[]} data - Data rows.
   * @param {object} layout - Plot bounds.
   * @returns {object} Scales, category labels, and cached tooltip coordinates.
   */
  buildPlotModel(data, layout) {
    const stacked = this.isPropTrue('stacked');
    const stacks = data.map((row) => this.stackRow(row, stacked));
    const model = super.buildPlotModel(
      stacks.map(({ tops }, i) => ({ ...data[i], ...tops })),
      layout,
    );

    const [low, high] = model.yScale.domain;
    model.plotData.forEach((point, i) => {
      point.raw = data[i];
      for (const { key } of this.seriesList) {
        const coords = point.seriesCoords[key];
        coords.value = toChartNumber(data[i][key]);
        // Zero can be outside the axis when `zero` is false.
        coords.baseCoord = model.yScale(Math.min(high, Math.max(low, stacks[i].bases[key] ?? 0)));
      }
    });
    return model;
  }

  /**
   * Finds the edges of every area in one row. As in a stacked bar chart,
   * positive and negative values stack separately from zero, and a hidden
   * series or a missing value adds nothing.
   * @param {object} row - A data row.
   * @param {boolean} stacked - Whether each area starts where the previous one ends.
   * @returns {{tops: object, bases: object}} The edges as values, by series key.
   */
  stackRow(row, stacked) {
    const tops = {};
    const bases = {};
    let positive = 0;
    let negative = 0;
    for (const { key, hidden } of this.seriesList) {
      const value = toChartNumber(row[key]);
      if (!stacked || hidden || value === null) {
        tops[key] = value;
        bases[key] = 0;
        continue;
      }
      bases[key] = value < 0 ? negative : positive;
      tops[key] = bases[key] + value;
      if (value < 0) negative = tops[key];
      else positive = tops[key];
    }
    return { tops, bases };
  }

  /**
   * Fills from the line to the lower edge of the area.
   * @param {object} series - The series to fill.
   * @param {number} index - Position of the series.
   * @param {object[]} rows - Plot rows of the series.
   * @returns {string} SVG markup.
   */
  renderFill(series, index, rows) {
    const points = rows.map(({ xCoord, seriesCoords }) => {
      const { yCoord, baseCoord } = seriesCoords[series.key];
      return [xCoord, yCoord, baseCoord];
    });
    const d = generateBandPath(points, this.props.curve || 'smooth', this.props.stepPosition || 'after');
    return `
          <path d="${d}" fill="${escapeHtml(series.color)}" fill-opacity="${escapeHtml(this.activeTheme.areaOpacity)}" class="ax-chart-area" />
        `;
  }

  /**
   * Steps through the points with the arrow keys, Home and End.
   * @param {KeyboardEvent} event - Current key press.
   */
  onChartKeyDown(event) {
    if (!this.isPropTrue('tooltip') || !this.plotData.length) return;
    const current = this.state.activePointIndex;
    const last = this.plotData.length - 1;
    const target = {
      Home: 0,
      End: last,
      ArrowLeft: Math.max(0, current - 1),
      ArrowRight: Math.min(last, current + 1),
    }[event.key];
    if (target === undefined) return;
    const rect = this.$refs.svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    event.preventDefault();
    this.onPointerMove({
      clientX: rect.left + (rect.width * this.plotData[target].xCoord) / this.viewBoxWidth,
      clientY: rect.top + rect.height / 2,
    });
  }
}
