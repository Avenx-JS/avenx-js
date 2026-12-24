import assert from 'assert';
import '../../../test/helpers/register-happy-dom.js';
import { AvenxApp } from '../../../lib/core/runtime/AvenxApp.js';
import {
  avenxCharts,
  ChartLine,
  ChartArea,
  ChartBar,
  BaseChart,
  createLinearScale,
  createPointScale,
  createBandScale,
  generateLinearTicks,
  getExtent,
  generateSmoothPath,
  generateLinearPath,
  generateStepPath,
  generateAreaPath,
  generateBandPath,
  generateGridLines,
  chartsPreprocessor,
  parseChartAttributes,
  formatValue,
  resolveTheme,
  findNearestIndex,
} from '../src/index.js';

/**
 * Runs the test suite for avenx-charts.
 */
async function runChartTests() {
  console.log('🧪 Starting Avenx Charts Plugin Test Suite...\n');

  // -------------------------------------------------------------------------
  // 1. Scales and Extent Calculation Tests
  // -------------------------------------------------------------------------
  console.log('  1. Testing scales and extent calculations...');
  const data = [
    { month: 'Jan', sales: 120, expenses: 80 },
    { month: 'Feb', sales: 240, expenses: 140 },
    { month: 'Mar', sales: 360, expenses: 200 },
  ];

  const [minY, maxY] = getExtent(data, ['sales', 'expenses']);
  assert.strictEqual(minY, 0, 'Min Y should be 0 when includeZero is true');
  assert.strictEqual(maxY, 360, 'Max Y should be 360');

  const rawTicks = generateLinearTicks(0, 360, 5);
  assert(rawTicks.length >= 3, 'generateLinearTicks generates nice ticks');

  const linearScale = createLinearScale([0, 360], [300, 20]);
  assert.strictEqual(linearScale(0), 300, '0 maps to range bottom');
  assert.strictEqual(linearScale(linearScale.domain[1]), 20, 'Domain max maps to range top');

  const exactScale = createLinearScale([0, 360], [300, 20], { nice: false });
  assert.strictEqual(exactScale(360), 20, '360 maps to range top when nice=false');

  const ticks = linearScale.ticks(5);
  assert(Array.isArray(ticks), 'Ticks should return array');
  assert(ticks.length >= 3, 'Ticks should return multiple values');

  const pointScale = createPointScale(['Jan', 'Feb', 'Mar'], [50, 550]);
  assert(pointScale('Jan') < pointScale('Feb'), 'Jan x position is before Feb');
  assert(pointScale('Feb') < pointScale('Mar'), 'Feb x position is before Mar');

  const repeatedScale = createPointScale(['Mon', 'Tue', 'Mon'], [0, 100], { padding: 0 });
  assert.strictEqual(repeatedScale.positionAt(0), 0);
  assert.strictEqual(repeatedScale.positionAt(2), 100);

  const bandScale = createBandScale(['A', 'B', 'C'], [0, 300]);
  assert(bandScale.bandwidth() > 0, 'Bandwidth must be positive');
  console.log('  ✅ Scales and extent calculations passed!');

  // -------------------------------------------------------------------------
  // 2. SVG Shape and Path Generator Tests
  // -------------------------------------------------------------------------
  console.log('  2. Testing SVG shape and path generators...');
  const points = [
    [50, 250],
    [200, 150],
    [350, 80],
  ];

  const linearPath = generateLinearPath(points);
  assert(linearPath.startsWith('M 50,250 L 200,150 L 350,80'), 'Linear path matches points');

  const smoothPath = generateSmoothPath(points);
  assert(smoothPath.includes('C'), 'Smooth path uses cubic Bezier C commands');

  const areaPath = generateAreaPath(points, 300, 'smooth');
  assert(areaPath.endsWith('L 350,300 L 50,300 Z'), 'Area path closes down to baseline and Z');

  const gridPath = generateGridLines([], [100, 200], [50, 550], [20, 300]);
  assert(gridPath.includes('M 50,100'), 'Grid lines contain horizontal segments');
  console.log('  ✅ SVG shape generators passed!');

  // -------------------------------------------------------------------------
  // 3. Theme, Colors, and Value Formatting Tests
  // -------------------------------------------------------------------------
  console.log('  3. Testing theme and value formatting...');
  const lightTheme = resolveTheme('light');
  assert.strictEqual(lightTheme.fontFamily.includes('sans-serif'), true);

  const darkTheme = resolveTheme('dark');
  assert.strictEqual(darkTheme.textColor, '#cbd5e1');

  assert.strictEqual(formatValue(1500), '1.5k');
  assert.strictEqual(formatValue(2500000), '2.5M');
  assert.strictEqual(formatValue(42), '42');
  assert.strictEqual(formatValue(null), '–');
  console.log('  ✅ Theme and formatting passed!');

  // -------------------------------------------------------------------------
  // 4. Preprocessor and Attribute Parsing Tests
  // -------------------------------------------------------------------------
  console.log('  4. Testing charts preprocessor...');
  const rawTemplate = `
    <div class="card">
      <chart.line
        data={sales}
        x="month"
        y="value"
        grid
        legend
        tooltip
      />
    </div>
  `;

  const processed = chartsPreprocessor(rawTemplate);
  assert(
    processed.includes('data-avenx-comp="chart.line"'),
    'Preprocessor converted tag to data-avenx-comp="chart.line"',
  );
  assert(processed.includes('data-props-data="sales"'), 'Preserved data={sales} binding');
  assert(processed.includes('data-props-x="\'month\'"'), 'Preserved x="month" prop');
  assert(processed.includes('data-props-y="\'value\'"'), 'Preserved y="value" prop');
  assert(processed.includes('data-props-grid="true"'), 'Parsed boolean grid flag');
  assert(processed.includes('data-props-legend="true"'), 'Parsed boolean legend flag');
  assert(processed.includes('data-props-tooltip="true"'), 'Parsed boolean tooltip flag');

  const attrs = parseChartAttributes('data={{ sales }} x="category" grid');
  assert.strictEqual(attrs.data, '{{ sales }}');
  assert.strictEqual(attrs.x, 'category');
  assert.strictEqual(attrs.grid, 'true');
  console.log('  ✅ Preprocessor passed!');

  // -------------------------------------------------------------------------
  // 5. Plugin Installation on AvenxApp
  // -------------------------------------------------------------------------
  console.log('  5. Testing plugin installation in AvenxApp...');
  const mountTarget = document.createElement('div');
  mountTarget.id = 'app-root';
  document.body.appendChild(mountTarget);

  const app = new AvenxApp({ target: '#app-root' });
  app.use(avenxCharts);

  assert(app.components.has('chart.line'), 'app.components has chart.line');
  assert(app.components.has('ChartLine'), 'app.components has ChartLine');
  assert(app.components.has('chart-line'), 'app.components has chart-line');
  assert(app.components.has('BaseChart'), 'app.components has BaseChart');
  assert.strictEqual(BaseChart.prototype instanceof Object, true);
  console.log('  ✅ Plugin installation passed!');

  // -------------------------------------------------------------------------
  // 6. Component Mounting & SVG Output
  // -------------------------------------------------------------------------
  console.log('  6. Testing ChartLine mounting and SVG rendering...');
  const chartContainer = document.createElement('div');
  document.body.appendChild(chartContainer);

  const sampleSales = [
    { month: 'Jan', value: 100 },
    { month: 'Feb', value: 250 },
    { month: 'Mar', value: 180 },
    { month: 'Apr', value: 420 },
  ];

  const chartInstance = new ChartLine(
    {},
    {
      data: sampleSales,
      x: 'month',
      y: 'value',
      grid: true,
      legend: true,
      tooltip: true,
      dots: true,
      fill: true,
    },
  );

  chartInstance.mount(chartContainer);

  const svg = chartContainer.querySelector('svg');
  assert(svg !== null, 'ChartLine rendered an SVG element');
  assert(svg.querySelector('.ax-chart-lines') !== null, 'SVG contains line plot group');
  assert(svg.querySelector('.ax-chart-grid') !== null, 'SVG contains grid lines');
  assert(svg.querySelector('.ax-chart-axes') !== null, 'SVG contains axes');
  assert(svg.querySelector('.ax-chart-dots') !== null, 'SVG contains data dots');

  const legend = chartContainer.querySelector('.ax-chart-legend');
  assert(legend !== null, 'Legend element rendered');
  assert(legend.textContent.includes('Value'), 'Legend contains series name');
  console.log('  ✅ ChartLine mounting and SVG rendering passed!');

  // -------------------------------------------------------------------------
  // 7. Reactive Data Updates (setProps)
  // -------------------------------------------------------------------------
  console.log('  7. Testing reactivity and automatic updates...');
  const updatedSales = [
    { month: 'Jan', value: 100 },
    { month: 'Feb', value: 250 },
    { month: 'Mar', value: 180 },
    { month: 'Apr', value: 420 },
    { month: 'May', value: 650 },
  ];

  chartInstance.setProps({
    data: updatedSales,
    x: 'month',
    y: 'value',
    grid: true,
    legend: true,
    tooltip: true,
    dots: true,
    fill: true,
  });

  await chartInstance.nextTick();

  assert.strictEqual(chartInstance.plotData.length, 5, 'Plot data reactively updated to 5 points');
  assert.strictEqual(chartInstance.plotData[4].xVal, 'May', 'Fifth point is May');
  console.log('  ✅ Reactive data updates passed!');

  // -------------------------------------------------------------------------
  // 8. Hit-Testing & Tooltip Navigation
  // -------------------------------------------------------------------------
  console.log('  8. Testing tooltip nearest point calculation...');
  const nearest = findNearestIndex(chartInstance.plotData[2].xCoord + 2, chartInstance.plotData);
  assert.strictEqual(nearest, 2, 'Finds closest data point index');
  console.log('  ✅ Tooltip hit-testing passed!');

  // Repeated categories must not move points or their axis labels.
  const positions = chartInstance.plotData.map((point) => point.xCoord);
  const repeated = updatedSales.map((row, i) => ({ ...row, month: i % 2 ? 'Tue' : 'Mon' }));
  chartInstance.setProps({ data: repeated, x: 'month', y: 'value', tooltip: true });
  await chartInstance.nextTick();
  assert.deepStrictEqual(
    chartInstance.plotData.map((point) => point.xCoord),
    positions,
  );
  const labels = svg.querySelectorAll('.ax-chart-axes text[text-anchor="middle"]');
  assert.deepStrictEqual(
    Array.from(labels, (label) => Number(label.getAttribute('x'))),
    positions,
  );

  svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: chartInstance.viewBoxWidth, height: 320 });
  svg.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: positions[2], clientY: 100 }));
  assert.match(chartContainer.querySelector('.ax-chart-tooltip').textContent, /180/);

  // ChartBar uses the same component lifecycle with categorical value bands.
  for (const alias of ['chart.bar', 'ChartBar', 'chart-bar']) {
    assert(app.components.has(alias), 'bar chart alias registered: ' + alias);
  }
  assert.ok(chartsPreprocessor('<chart.bar data={sales} />').includes('data-avenx-comp="chart.bar"'));
  const bars = document.createElement('div');
  document.body.appendChild(bars);
  const rows = [
    { name: 'Repeat & one', a: 4, b: -2, c: 5 },
    { name: 'Repeat & one', a: 3, b: 7, c: -1 },
  ];
  const config = {
    data: rows,
    x: 'name',
    y: ['a', 'b', 'c'],
    grid: true,
    legend: true,
    tooltip: true,
    'aria-label': 'Example revenue',
  };
  const bar = new ChartBar({}, config);
  bar.mount(bars);
  const barSvg = bars.querySelector('svg');
  assert.equal(barSvg.getAttribute('role'), 'img');
  assert.equal(barSvg.getAttribute('aria-label'), 'Example revenue');
  assert.equal(barSvg.getAttribute('tabindex'), '0');
  assert.equal(barSvg.querySelectorAll('.ax-chart-bars rect').length, 6);
  assert.equal(
    [...barSvg.querySelectorAll('.ax-chart-axes text')].filter((el) => el.textContent === 'Repeat & one').length,
    2,
  );
  assert.notEqual(bar.plotData[0].bars[0].x, bar.plotData[0].bars[1].x);
  const baseY = bar.barModel.valueScale(0);
  assert(bar.plotData[0].bars[0].y < baseY);
  assert.equal(bar.plotData[0].bars[1].y, baseY);

  bar.setProps({ ...config, orientation: 'horizontal', stacked: true });
  await bar.nextTick();
  const [a, b, c] = bar.plotData[0].bars;
  assert.equal(a.y, b.y);
  assert.equal(b.y, c.y);
  assert.ok(Math.abs(a.x + a.width - c.x) < 1e-7);
  assert.ok(Math.abs(b.x + b.width - a.x) < 1e-7);
  assert.notEqual(bar.plotData[0].categoryCoord, bar.plotData[1].categoryCoord);
  barSvg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 320 });
  barSvg.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', cancelable: true }));
  assert.equal(bar.state.activePointIndex, 1);
  assert.match(bars.querySelector('.ax-chart-tooltip').textContent, /Repeat & one/);
  bars.querySelector('.ax-chart-legend-item').click();
  assert.equal(barSvg.querySelectorAll('.ax-chart-bars rect').length, 4);

  bar.setProps({ ...config, orientation: 'horizontal', data: [rows[0], { ...rows[1], name: 'Updated' }] });
  await bar.nextTick();
  assert.match(bars.querySelector('.ax-chart-tooltip').textContent, /Updated/);

  bar.setProps({ ...config, data: [rows[0]], y: 'b', orientation: 'horizontal', barPadding: 0.5 });
  await bar.nextTick();
  await Promise.resolve();
  assert.equal(barSvg.querySelectorAll('.ax-chart-bars rect').length, 1);
  assert(bar.plotData[0].bars[0].width > 0);
  assert.equal(bar.state.activePointIndex, -1);
  const layout = bar.getLayout();
  assert.ok(Math.abs(bar.plotData[0].categoryCoord - (layout.plotTop + layout.plotBottom) / 2) < 1e-7);
  assert.equal(bars.querySelector('.ax-chart-tooltip').style.display, 'none');
  barSvg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', cancelable: true }));
  assert.equal(bar.state.activePointIndex, 0);
  assert.match(bars.querySelector('.ax-chart-tooltip').textContent, /Repeat & one/);
  bar.unmount();

  // -------------------------------------------------------------------------
  // Missing values
  // -------------------------------------------------------------------------
  console.log('  Testing missing values...');
  const start = [
    [0, null],
    [10, 5],
    [20, 6],
  ];
  const middle = [
    [0, 5],
    [10, 6],
    [20, null],
    [30, 7],
    [40, 8],
  ];
  const end = [
    [0, 5],
    [10, 6],
    [20, null],
  ];
  assert.equal(generateLinearPath(start), 'M 10,5 L 20,6');
  assert.equal(generateLinearPath(middle), 'M 0,5 L 10,6 M 30,7 L 40,8');
  assert.equal(generateLinearPath(end), 'M 0,5 L 10,6');
  assert.equal(
    generateLinearPath([
      [0, 5],
      [10, null],
    ]),
    'M 0,5 L 0,5',
  );
  assert.equal(generateLinearPath([[0, null]]), '');
  for (const generate of [generateSmoothPath, generateStepPath, (p) => generateAreaPath(p, 100)]) {
    assert.equal(generate(start), generate(start.slice(1)));
    assert.equal(generate(middle), generate(middle.slice(0, 2)) + ' ' + generate(middle.slice(3)));
    assert.equal(generate(end), generate(end.slice(0, 2)));
  }
  assert.deepEqual(getExtent([{ v: null }, { v: 5 }, { v: 'N/A' }, {}, { v: 9 }], 'v', { includeZero: false }), [5, 9]);

  const gapRows = [
    { m: 'Jan', v: 12 },
    { m: 'Feb', v: null },
    { m: 'Mar', v: 0 },
    { m: 'Apr' },
    { m: 'May', v: 'N/A' },
    { m: 'Jun', v: 15 },
  ];
  const renderGaps = (Chart, props) => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const chart = new Chart({}, { data: gapRows, x: 'm', y: 'v', width: 600, height: 300, ...props });
    chart.mount(target);
    return { chart, target };
  };
  const lineStarts = ({ target }) => target.querySelector('.ax-chart-line-path').getAttribute('d').match(/M/g).length;

  const gapLine = renderGaps(ChartLine, { dots: true, tooltip: true });
  assert.equal(lineStarts(gapLine), 3);
  assert.equal(gapLine.target.querySelectorAll('.ax-chart-dots circle').length, 3);
  const zeroPoint = gapLine.chart.plotData[2].seriesCoords.v;
  assert.equal(zeroPoint.value, 0);
  assert.equal(zeroPoint.yCoord, gapLine.chart.getLayout().plotBottom);
  gapLine.chart.state.activePointIndex = 1;
  assert.doesNotMatch(gapLine.chart.renderInteractiveOverlayMarkup(gapLine.chart.getLayout()), /<circle/);
  gapLine.chart.unmount();

  const connected = renderGaps(ChartLine, { dots: true, 'connect-gaps': true });
  assert.equal(lineStarts(connected), 1);
  assert.equal(connected.target.querySelectorAll('.ax-chart-dots circle').length, 3);
  connected.chart.unmount();

  const gapBars = renderGaps(ChartBar, {});
  assert.equal(gapBars.target.querySelectorAll('.ax-chart-bar').length, 3);
  gapBars.chart.unmount();
  console.log('  ✅ Missing values passed!');

  // -------------------------------------------------------------------------
  // Area charts
  // -------------------------------------------------------------------------
  console.log('  Testing area charts...');
  for (const alias of ['chart.area', 'ChartArea', 'chart-area']) {
    assert(app.components.has(alias), 'area chart alias registered: ' + alias);
  }
  const renderArea = (data, props) => {
    const target = document.createElement('div');
    document.body.appendChild(target);
    const chart = new ChartArea({}, { data, x: 'm', y: 'a', width: 600, height: 300, curve: 'linear', ...props });
    chart.mount(target);
    return {
      chart,
      svg: target.querySelector('svg'),
      fills: () => [...target.querySelectorAll('.ax-chart-area')],
      // The upper and lower edge of a series in every row, as values.
      edges: (key) => {
        const { yScale } = chart.buildPlotModel(data, chart.getLayout());
        return chart.plotData.map(({ seriesCoords }) => {
          const { yCoord, baseCoord } = seriesCoords[key];
          const toValue = (y) => (y === null ? null : Math.round(yScale.invert(y)));
          return [toValue(baseCoord), toValue(yCoord)];
        });
      },
    };
  };

  const single = renderArea([{ m: 'Jan', a: 4 }, { m: 'Feb', a: -2 }, { m: 'Mar', a: 6 }], { theme: { areaOpacity: 0.6 } });
  assert.deepEqual(single.edges('a'), [[0, 4], [0, -2], [0, 6]], 'the baseline is zero, also for negative values');
  assert.equal(single.fills().length, 1);
  assert.equal(single.fills()[0].getAttribute('fill-opacity'), '0.6');
  assert.match(single.fills()[0].getAttribute('d'), /^M [^M]* Z$/);
  assert.equal(single.svg.getAttribute('role'), 'img');
  assert.equal(single.svg.getAttribute('aria-label'), 'Area chart');
  assert.equal(single.svg.hasAttribute('tabindex'), false);
  single.chart.unmount();

  const raised = renderArea([{ m: 'Jan', a: 100 }, { m: 'Feb', a: 110 }], { zero: false });
  assert.equal(raised.chart.plotData[0].seriesCoords.a.baseCoord, raised.chart.getLayout().plotBottom);
  raised.chart.unmount();

  const areaRows = [
    { m: 'Jan', a: 1, b: 2, c: 3 },
    { m: 'Feb', a: 4, b: null, c: 2 },
    { m: 'Mar', a: 2, b: -3, c: 5 },
  ];
  const overlapping = renderArea(areaRows, { y: ['a', 'b', 'c'] });
  assert.deepEqual(overlapping.edges('c'), [[0, 3], [0, 2], [0, 5]], 'areas overlap by default');
  overlapping.chart.unmount();

  const areas = renderArea(areaRows, { y: ['a', 'b', 'c'], stacked: true, tooltip: true, legend: true });
  assert.deepEqual(areas.edges('a'), [[0, 1], [0, 4], [0, 2]]);
  assert.deepEqual(areas.edges('b'), [[1, 3], [0, null], [0, -3]], 'a gap stays a gap and negatives stack from zero');
  assert.deepEqual(areas.edges('c'), [[3, 6], [4, 6], [2, 7]], 'a missing value adds nothing to the stack');
  assert.equal(areas.fills()[1].getAttribute('d').match(/M/g).length, 2, 'a missing value splits the area');
  assert.equal(areas.chart.plotData[0].seriesCoords.c.value, 3, 'the value stays the one in the data');
  assert.deepEqual(areas.chart.plotData[0].raw, areaRows[0], 'the tooltip reads the original row');

  assert.equal(areas.svg.getAttribute('tabindex'), '0');
  areas.svg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 300 });
  const press = (key) => areas.svg.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
  press('End');
  assert.equal(areas.chart.state.activePointIndex, 2);
  press('ArrowLeft');
  assert.equal(areas.chart.state.activePointIndex, 1);
  press('Home');
  assert.equal(areas.chart.state.activePointIndex, 0);

  areas.chart.onLegendClick({ target: areas.chart.$refs.legend.querySelector('.ax-chart-legend-item') });
  assert.equal(areas.fills().length, 2);
  assert.deepEqual(areas.edges('c'), [[2, 5], [0, 2], [0, 5]], 'hiding a series closes the space it took');
  areas.chart.unmount();

  // Two bands that share an edge draw it identically, in either direction.
  const band = [
    [0, 10, 40],
    [10, 5, 30],
    [20, 8, 35],
  ];
  assert.equal(generateBandPath(band, 'linear'), 'M 0,10 L 10,5 L 20,8 L 20,35 L 10,30 L 0,40 Z');
  assert.equal(
    generateBandPath(band, 'step'),
    'M 0,10 L 10,10 L 10,5 L 20,5 L 20,8 L 20,35 L 20,30 L 10,30 L 10,40 L 0,40 Z',
  );
  assert.match(generateBandPath(band, 'smooth'), /^M 0,10 C .* 20.00,8.00 L 20,35 C .* 0.00,40.00 Z$/);
  console.log('  ✅ Area charts passed!');

  // -------------------------------------------------------------------------
  // 9. Unmount & Cleanup
  // -------------------------------------------------------------------------
  console.log('  9. Testing component unmount and cleanup...');
  chartInstance.unmount();
  console.log('  ✅ Unmount and cleanup passed!');

  console.log('\n🎉 ALL AVENX CHARTS PLUGIN TESTS PASSED SUCCESSFULLY!\n');
}

runChartTests()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('❌ Test failure in Avenx Charts Plugin:');
    console.error(err);
    process.exit(1);
  });
