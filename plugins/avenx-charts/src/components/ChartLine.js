/**
 * Line Chart Component for Avenx Charts
 * @module plugins/avenx-charts/src/components/ChartLine
 */

import { BaseChart } from './BaseChart.js';
import { escapeHtml } from '../core/escape.js';
import {
  generateLinearPath,
  generateSmoothPath,
  generateStepPath,
  generateAreaPath,
} from '../core/shapes.js';

/**
 * Declarative Line Chart Component (<chart.line />).
 * Extends BaseChart with SVG line paths, area gradients, curve smoothing, and data dots.
 */
export class ChartLine extends BaseChart {
  /**
   * @param {object} [bridges] - External bridges.
   * @param {object} [props] - Component properties.
   */
  constructor(bridges, props = {}) {
    super(bridges, props);
  }

  /**
   * @returns {string} The accessible name of an unnamed line chart.
   */
  getDefaultLabel() {
    return 'Line chart';
  }

  /**
   * Renders the line series plot layer into SVG.
   * @param {object} layout - Layout metrics.
   * @returns {string} SVG markup for line and area paths.
   */
  renderPlot(layout) {
    if (!this.plotData || this.plotData.length === 0) {
      return '';
    }

    const curveType = this.props.curve || 'smooth';
    const strokeWidth = Number(this.props.strokeWidth || this.props['stroke-width']) || 2.5;
    const showDots = this.isPropTrue('dots');
    const connectGaps = this.isPropTrue('connectGaps') || this.isPropTrue('connect-gaps');

    let markup = '<g class="ax-chart-lines">';

    this.seriesList.forEach((s, sIdx) => {
      if (s.hidden) return;

      const presentRows = this.plotData.filter((d) => (d.seriesCoords[s.key]?.yCoord ?? null) !== null);
      const rows = connectGaps ? presentRows : this.plotData;
      const toPoint = (d) => [d.xCoord, d.seriesCoords[s.key]?.yCoord ?? null];
      const points = rows.map(toPoint);

      // 1. Area fill underneath the line
      markup += this.renderFill(s, sIdx, rows, layout);

      // 2. Main line path
      let lineD;
      if (curveType === 'linear') {
        lineD = generateLinearPath(points);
      } else if (curveType === 'step') {
        lineD = generateStepPath(points, this.props.stepPosition || 'after');
      } else {
        lineD = generateSmoothPath(points, 0.33);
      }

      markup += `
        <path d="${lineD}" fill="none" stroke="${escapeHtml(s.color)}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" class="ax-chart-line-path" />
      `;

      // 3. Optional point dots
      if (showDots) {
        markup += '<g class="ax-chart-dots">';
        presentRows.map(toPoint).forEach(([px, py]) => {
          markup += `
            <circle cx="${px.toFixed(2)}" cy="${py.toFixed(2)}" r="3.5" fill="${escapeHtml(s.color)}" stroke="${escapeHtml(this.activeTheme.tooltipBg)}" stroke-width="1.5" />
          `;
        });
        markup += '</g>';
      }
    });

    markup += '</g>';
    return markup;
  }

  /**
   * Renders the fill of one series, drawn below its line.
   * @param {object} series - The series to fill.
   * @param {number} index - Position of the series, used to find its gradient.
   * @param {object[]} rows - Plot rows of the series, without missing values when gaps are connected.
   * @param {object} layout - Layout metrics.
   * @returns {string} SVG markup, empty when the fill is switched off.
   * @protected
   */
  renderFill(series, index, rows, layout) {
    if (!this.isPropTrue('fill') && !this.isPropTrue('gradient') && !this.isPropTrue('area')) {
      return '';
    }
    const points = rows.map((d) => [d.xCoord, d.seriesCoords[series.key]?.yCoord ?? null]);
    const areaD = generateAreaPath(points, layout.plotBottom, this.props.curve || 'smooth');
    return `
          <path d="${areaD}" fill="url(#ax-grad-${index})" class="ax-chart-area" opacity="0.9" />
        `;
  }
}
