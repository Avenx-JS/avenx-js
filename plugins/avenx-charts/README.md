# @avenx/charts

Official, declarative, reactive charting plugin for [Avenx.js](https://github.com/avenx-js/avenx-js).

`@avenx/charts` provides first-class charting components that feel native to Avenx.js, automatically re-rendering when reactive state shifts without requiring manual imperative setup or external charting wrappers.

---

## Features

- **Declarative Syntax**: Use `<chart.line ... />`, `<chart.bar ... />` or `<chart.area ... />` in your Avenx templates.
- **Deep Avenx Reactivity**: Automatically tracks Avenx reactive state and array mutations (e.g. `this.state.sales.push(...)`).
- **Smooth Vector Graphics**: Pure SVG rendering with responsive `viewBox` scaling, Catmull-Rom cubic Bezier curve smoothing, and gradient area fills.
- **Interactive Tooltips**: High-performance pointer tracking and hit-testing displaying nearest series values with crosshair guides.
- **Configurable Axes & Grid**: Automatic "nice" tick calculation, formatted labels, and customizable gridlines.
- **Extensible Base Architecture**: Built on `BaseChart` extending `AvenxComponent`, designed for future chart types (`chart.pie`, `chart.donut`, `chart.scatter`).

---

## Installation & Setup

### 1. Install Plugin in Avenx Application

In your `src/main.app.js`:

```javascript
import { AvenxApp } from 'avenx-core/runtime';
import { avenxCharts } from '@avenx/charts';

const app = new AvenxApp({ target: '#app' });

// Install official charts plugin
app.use(avenxCharts);
```

### 2. Configure Compiler Preprocessor (Optional)

To enable `<chart.line ... />` syntax in Single-File Components and templates, configure the preprocessor in `avenx.config.json`:

```json
{
  "preprocessors": {
    "template": "@avenx/charts/preprocessor"
  }
}
```

Or import `chartsPreprocessor` in your code:

```javascript
import { chartsPreprocessor } from '@avenx/charts';
```

---

## Usage Example

```html
<!-- src/pages/dashboard.page.js -->
<div class="dashboard-card">
  <h2>Monthly Sales</h2>

  <chart.line
    data={sales}
    x="month"
    y="value"
    title="Monthly sales"
    grid
    legend
    tooltip
  />
</div>
```

```javascript
export class DashboardPage extends AvenxPage {
  constructor(bridges, componentRegistry) {
    super(
      {
        sales: [
          { month: 'Jan', value: 120 },
          { month: 'Feb', value: 240 },
          { month: 'Mar', value: 310 },
          { month: 'Apr', value: 450 },
        ],
      },
      {},
      bridges,
      template,
      {},
      componentRegistry
    );
  }

  // Any reactive update triggers an automatic redraw:
  addPoint(month, value) {
    this.state.sales.push({ month, value });
  }
}
```

---

## Component Properties (`<chart.line />`)

| Property | Type | Default | Description |
|---|---|---|---|
| `data` | `Array<object>` | `[]` | Reactive dataset array. |
| `x` | `string` | `'x'` | Key in dataset objects for X-axis categories. |
| `y` | `string \| Array<string>` | `'value'` | Key(s) in dataset objects for Y-axis numerical values. |
| `grid` | `boolean` | `false` | Enables horizontal grid lines. |
| `legend` | `boolean` | `false` | Enables series legend with interactive toggles. |
| `tooltip` | `boolean` | `false` | Enables interactive hover crosshair and tooltip card. |
| `curve` | `'smooth' \| 'linear' \| 'step'` | `'smooth'` | Line interpolation curve type. |
| `fill` | `boolean` | `false` | Enables subtle gradient area fill underneath the line. |
| `dots` | `boolean` | `false` | Displays circular markers on data points. |
| `theme` | `'light' \| 'dark' \| object` | `'light'` | Theme preset or custom theme overrides. |
| `colors` | `string \| Array<string>` | `'default'` | Named color palette (`'default'`, `'modern'`, `'neon'`) or array of hex codes. |
| `title` | `string` | none | Names the chart for screen readers. Not drawn. |
| `summary` | `string` | none | Describes the chart for screen readers. Not drawn. |
| `data-table` | `boolean` | `false` | Adds a visually hidden table of the data (at most 100 points and 20 series). |
| `keyboard` | `boolean` | automatic | Switches keyboard navigation between points on or off. By default it follows from `@point-click`, `@click` and `@hover` handlers. |
| `width` | `number` | `600` | SVG viewBox width. |
| `height` | `number` | `320` | SVG viewBox height. |

---

## Point Clicks and the Keyboard

`@point-click` receives `{ index, data, x, series, value }`. A chart that handles it is one tab stop: the arrow keys, Home, End, Page Up and Page Down move between points and series, and Enter or Space fires the same event.

```html
<chart.line data={sales} x="month" y="value" title="Monthly sales" @point-click="open(event.detail)" />
```

The key map is in the [charts guide](https://avenx-js.com/guides/charts/#keyboard-navigation).

---

## Multi-Series Line Charts

Plot multiple series simultaneously by providing an array of keys to `y`:

```html
<chart.line
  data={metrics}
  x="month"
  title="Revenue, profit and expenses"
  y="['revenue', 'profit', 'expenses']"
  grid
  legend
  tooltip
/>
```

---

## Area Charts

`<chart.area />` takes the props of `<chart.line />` and fills each series down to zero. Add `stacked` to put several series on top of each other:

```html
<chart.area data={traffic} x="month" y={['desktop', 'mobile']} title="Visits by device" stacked legend tooltip />
```

---

## Architecture & Adding New Chart Types

All charts inherit from `BaseChart` (`AvenxComponent`), which manages:
- Responsive `ResizeObserver` container sizing.
- Reactive `this.props` change detection and lifecycle teardown.
- Coordinate transformation (`createLinearScale`, `createPointScale`, `createBandScale`).
  Use `pointScale.positionAt(index)` to get a pixel coordinate by zero-based row index when labels repeat.
- Interactive overlay rendering and DOM tooltip positioning.

To create a new chart type (e.g. `ChartBar`):

```javascript
import { BaseChart } from '@avenx/charts';

export class ChartBar extends BaseChart {
  renderPlot(layout, xScale, yScale) {
    // Custom bar rendering logic using this.plotData and layout metrics
    return '<g class="ax-chart-bars">...</g>';
  }
}
```

---

## License

MIT © [Avenx Team](https://avenx-js.com/)
