/**
 * SVG Path and Shape Generation for Avenx Charts
 * @module plugins/avenx-charts/src/core/shapes
 */

/**
 * @typedef {[number, number]} Point - [x, y] coordinates
 */

/**
 * @typedef {[number, number|null]} GapPoint - [x, y] coordinates, with a null y for a missing value
 */

/**
 * Splits points at missing values and joins the path drawn for each run.
 * A lone point between gaps becomes a zero-length line, which round line caps
 * show as a dot.
 * @param {GapPoint[]} points - Points, possibly with missing values.
 * @param {(run: Point[]) => string} draw - Draws one run without gaps.
 * @returns {string} SVG path d attribute string.
 */
function drawRuns(points, draw) {
  if (!points) return '';
  const runs = [[]];
  for (const point of points) {
    if (point[1] === null) runs.push([]);
    else runs[runs.length - 1].push(point);
  }
  return runs
    .filter((run) => run.length > 0)
    .map((run) => (run.length === 1 && points.length > 1 ? draw([run[0], run[0]]) : draw(run)))
    .join(' ');
}

/**
 * Generates an SVG path string for a linear line connecting points.
 * @param {GapPoint[]} points - Array of [x, y] coordinate pairs. A null y leaves a gap.
 * @returns {string} SVG path d attribute string.
 */
export function generateLinearPath(points) {
  return drawRuns(points, linearRun);
}

/**
 * Draws straight lines through one run of points.
 * @param {Point[]} points - Points without gaps.
 * @returns {string} SVG path d attribute string.
 */
function linearRun(points) {
  if (points.length === 1) {
    return `M ${points[0][0]},${points[0][1]}`;
  }

  let d = `M ${points[0][0]},${points[0][1]}`;
  for (let i = 1; i < points.length; i++) {
    d += ` L ${points[i][0]},${points[i][1]}`;
  }
  return d;
}

/**
 * Calculates control points for a smooth Catmull-Rom spline segment.
 * @param {Point} p0 - Previous point.
 * @param {Point} p1 - Current start point.
 * @param {Point} p2 - Next end point.
 * @param {Point} p3 - Point after next.
 * @param {number} [tension] - Curve tension (0 = linear, 0.5 = loose, 0.33 = natural).
 * @returns {[Point, Point]} [controlPoint1, controlPoint2]
 */
function getCatmullRomControlPoints(p0, p1, p2, p3, tension = 0.33) {
  const cp1x = p1[0] + (p2[0] - p0[0]) * tension;
  const cp1y = p1[1] + (p2[1] - p0[1]) * tension;
  const cp2x = p2[0] - (p3[0] - p1[0]) * tension;
  const cp2y = p2[1] - (p3[1] - p1[1]) * tension;
  return [
    [cp1x, cp1y],
    [cp2x, cp2y],
  ];
}

/**
 * Generates a smooth cubic Bezier SVG path through the given points.
 * Uses Catmull-Rom interpolation for aesthetic, natural curve smoothing.
 * @param {GapPoint[]} points - Array of [x, y] coordinate pairs. A null y leaves a gap.
 * @param {number} [tension] - Curve tension parameter.
 * @returns {string} SVG path d attribute string.
 */
export function generateSmoothPath(points, tension = 0.33) {
  return drawRuns(points, (run) => smoothRun(run, tension));
}

/**
 * Draws a smooth curve through one run of points.
 * @param {Point[]} points - Points without gaps.
 * @param {number} tension - Curve tension parameter.
 * @returns {string} SVG path d attribute string.
 */
function smoothRun(points, tension) {
  if (points.length === 1) {
    return `M ${points[0][0]},${points[0][1]}`;
  }
  if (points.length === 2) {
    return `M ${points[0][0]},${points[0][1]} L ${points[1][0]},${points[1][1]}`;
  }

  let d = `M ${points[0][0]},${points[0][1]}`;

  for (let i = 0; i < points.length - 1; i++) {
    const p0 = i > 0 ? points[i - 1] : points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = i < points.length - 2 ? points[i + 2] : p2;

    const [cp1, cp2] = getCatmullRomControlPoints(p0, p1, p2, p3, tension);
    d += ` C ${cp1[0].toFixed(2)},${cp1[1].toFixed(2)} ${cp2[0].toFixed(2)},${cp2[1].toFixed(2)} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`;
  }

  return d;
}

/**
 * Generates a stepped SVG path between points.
 * @param {GapPoint[]} points - Array of [x, y] coordinate pairs. A null y leaves a gap.
 * @param {'after'|'before'|'middle'} [stepPosition] - Position where step occurs.
 * @returns {string} SVG path d attribute string.
 */
export function generateStepPath(points, stepPosition = 'after') {
  return drawRuns(points, (run) => stepRun(run, stepPosition));
}

/**
 * Draws steps between one run of points.
 * @param {Point[]} points - Points without gaps.
 * @param {'after'|'before'|'middle'} stepPosition - Position where step occurs.
 * @returns {string} SVG path d attribute string.
 */
function stepRun(points, stepPosition) {
  if (points.length === 1) {
    return `M ${points[0][0]},${points[0][1]}`;
  }

  let d = `M ${points[0][0]},${points[0][1]}`;

  for (let i = 0; i < points.length - 1; i++) {
    const curr = points[i];
    const next = points[i + 1];

    if (stepPosition === 'before') {
      d += ` L ${curr[0]},${next[1]} L ${next[0]},${next[1]}`;
    } else if (stepPosition === 'middle') {
      const midX = (curr[0] + next[0]) / 2;
      d += ` L ${midX},${curr[1]} L ${midX},${next[1]} L ${next[0]},${next[1]}`;
    } else {
      // 'after'
      d += ` L ${next[0]},${curr[1]} L ${next[0]},${next[1]}`;
    }
  }

  return d;
}

/**
 * Generates a closed area SVG path for gradient fills under the line.
 * @param {GapPoint[]} points - Array of [x, y] points. A null y leaves a gap.
 * @param {number} baselineY - Y coordinate of the baseline (e.g. bottom axis or 0 line).
 * @param {'smooth'|'linear'|'step'} [curve] - Curve style.
 * @returns {string} SVG path string closed to baseline.
 */
export function generateAreaPath(points, baselineY, curve = 'smooth') {
  return drawRuns(points, (run) => areaRun(run, baselineY, curve));
}

/**
 * Draws the closed area under one run of points.
 * @param {Point[]} points - Points without gaps.
 * @param {number} baselineY - Y coordinate of the baseline.
 * @param {'smooth'|'linear'|'step'} curve - Curve style.
 * @returns {string} SVG path d attribute string.
 */
function areaRun(points, baselineY, curve) {
  let lineD;
  if (curve === 'smooth' && points.length > 2) {
    lineD = smoothRun(points, 0.33);
  } else if (curve === 'step') {
    lineD = stepRun(points, 'after');
  } else {
    lineD = linearRun(points);
  }

  const lastPoint = points[points.length - 1];
  const firstPoint = points[0];

  return `${lineD} L ${lastPoint[0]},${baselineY} L ${firstPoint[0]},${baselineY} Z`;
}

/**
 * Generates a closed path between an upper and a lower edge that share their
 * X coordinates. Both edges are drawn with the same curve, so two bands that
 * meet along an edge leave no space between them.
 * @param {Array<[number, number|null, number]>} points - [x, upper y, lower y] triples. A null upper y leaves a gap.
 * @param {'smooth'|'linear'|'step'} [curve] - Curve style.
 * @param {'after'|'before'|'middle'} [stepPosition] - Position where step occurs.
 * @returns {string} SVG path d attribute string.
 */
export function generateBandPath(points, curve = 'smooth', stepPosition = 'after') {
  // The lower edge is drawn backwards, which turns a step before a point into one after it.
  const backwards = { after: 'before', before: 'after' }[stepPosition] ?? stepPosition;
  const edge = (run, position) => {
    if (curve === 'linear') return linearRun(run);
    return curve === 'step' ? stepRun(run, position) : smoothRun(run, 0.33);
  };
  return drawRuns(points, (run) => {
    const upper = edge(run, stepPosition);
    const lower = edge(run.map(([x, , y]) => [x, y]).reverse(), backwards);
    return `${upper} L${lower.slice(1)} Z`;
  });
}

/**
 * Generates SVG path segments for horizontal and vertical grid lines.
 * @param {number[]} xCoords - Array of X pixel coordinates for vertical lines.
 * @param {number[]} yCoords - Array of Y pixel coordinates for horizontal lines.
 * @param {[number, number]} xRange - [xMin, xMax] plot bounds.
 * @param {[number, number]} yRange - [yMin, yMax] plot bounds.
 * @param {object} [options]
 * @param {boolean} [options.horizontal] - Render horizontal grid lines.
 * @param {boolean} [options.vertical] - Render vertical grid lines.
 * @returns {string} SVG path d string of all grid lines combined.
 */
export function generateGridLines(xCoords, yCoords, xRange, yRange, options = {}) {
  const { horizontal = true, vertical = false } = options;
  const [xMin, xMax] = xRange;
  const [yMin, yMax] = yRange;
  let d = '';

  if (horizontal && yCoords) {
    for (const y of yCoords) {
      d += ` M ${xMin},${y.toFixed(2)} L ${xMax},${y.toFixed(2)}`;
    }
  }

  if (vertical && xCoords) {
    for (const x of xCoords) {
      d += ` M ${x.toFixed(2)},${yMin} L ${x.toFixed(2)},${yMax}`;
    }
  }

  return d.trim();
}
