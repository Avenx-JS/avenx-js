/**
 * Compute signed value bands and rectangles. Category identity is the row index
 * so repeated labels retain their bands.
 * @module plugins/avenx-charts/src/core/barLayout
 */
import { createBandScale, createLinearScale, toChartNumber } from './scales.js';

/**
 * @param {object[]} data - Chart rows.
 * @param {object[]} series - Normalized series, including visibility.
 * @param {object} layout - Plot bounds.
 * @param {object} options - Chart orientation, category key, stacking and gap.
 * @returns {object} Category positions, value scale, and per-row bars.
 */
export function buildBarLayout(data, series, layout, options) {
  const { horizontal, categoryKey, stacked, padding } = options;
  const visible = series.filter((item) => !item.hidden);
  const categoryRange = horizontal ? [layout.plotTop, layout.plotBottom] : [layout.plotLeft, layout.plotRight];
  const valueRange = horizontal ? [layout.plotLeft, layout.plotRight] : [layout.plotBottom, layout.plotTop];
  const categoryScale = createBandScale(
    data.map((_, index) => index),
    categoryRange,
    {
      paddingInner: padding,
      paddingOuter: padding / 2,
    },
  );

  let min = 0;
  let max = 0;
  const points = data.map((raw, index) => {
    let positive = 0;
    let negative = 0;
    const parts = visible.map(({ key, color }) => {
      const value = toChartNumber(raw[key]);
      if (value === null) return { key, value };
      const start = stacked ? (value < 0 ? negative : positive) : 0;
      const end = start + value;
      if (value < 0) negative = end;
      else positive = end;
      min = Math.min(min, end);
      max = Math.max(max, end);
      return { key, color, value, start, end };
    });
    const fallback = 'Point ' + (index + 1);
    return { raw, index, xVal: String(raw[categoryKey] ?? fallback), parts };
  });

  const valueScale = createLinearScale([min, max], valueRange, { nice: true, tickCount: 5 });
  const bandWidth = categoryScale.bandwidth();
  const thickness = stacked ? bandWidth : bandWidth / Math.max(1, visible.length);
  const plotData = points.map(({ parts, ...point }) => {
    const axisStart = categoryScale(point.index);
    const categoryCoord = axisStart + bandWidth / 2;
    const seriesCoords = Object.create(null);
    const bars = parts.flatMap((part, i) => {
      seriesCoords[part.key] = { value: part.value };
      if (part.value === null) return [];
      const band = axisStart + (stacked ? 0 : i * thickness);
      const start = valueScale(part.start);
      const end = valueScale(part.end);
      const valuePos = Math.min(start, end);
      const valueSize = Math.abs(end - start);
      return horizontal
        ? { key: part.key, x: valuePos, y: band, width: valueSize, height: thickness, color: part.color }
        : { key: part.key, x: band, y: valuePos, width: thickness, height: valueSize, color: part.color };
    });
    return { ...point, categoryCoord, seriesCoords, bars };
  });
  return { plotData, valueScale, horizontal };
}
