---
title: 'Charts (@avenx/charts)'
description: 'Declarative, reactive SVG line, bar and area charts for Avenx applications.'
---

`@avenx/charts` is the official charts plugin for Avenx. Its line, bar and area charts render SVG from a reactive array and redraw whenever that array changes.

The package exports `ChartLine`, `ChartBar` and `ChartArea`. `BaseChart` is their shared base class and the extension point for custom charts. Other chart types such as pie are not implemented yet.

---

## Installation

`avenx add charts` sets the plugin up in one step:

<!-- avenx-build-skip: Shell command. -->

```bash
npx avenx add charts
```

It installs the package, registers it in `src/main.app.js` with the string
renderer it needs, turns `AVX_W46` off in `avenx.config.json`, then prints what
is left for you to fill in. See
[`avenx add`](/cli-reference/commands/#20-avenx-add) for what it edits and when
it prints the code instead. Until the package is on npm the command cannot
download it: install it as described below, then run the command to do the
wiring. The rest of this page covers the same steps by hand.

`@avenx/charts` is not on npm yet, so `npm install @avenx/charts` fails with a
404. Until a release publishes it, build it from a checkout of the Avenx
repository and install the result. These commands assume the checkout sits next
to your project, in the same parent folder:

<!-- avenx-build-skip: Shell setup and package installation. -->

```bash
# Once: get the repository and the tools its packages build with
git clone https://github.com/avenx-js/avenx-js.git
cd avenx-js
npm ci

# Pack the core and the plugin. Each command prints the .tgz file it wrote.
npm pack
npm pack ./plugins/avenx-charts

# In your project
cd ../my-app
npm install ../avenx-js/avenx-core-<version>.tgz ../avenx-js/avenx-charts-<version>.tgz
```

Replace `<version>` with the version in the file names `npm pack` printed.
Install `avenx-core` from the same checkout as the plugin: the plugin requires
`avenx-core` at its own version as a peer dependency, because it is built
against the core beside it.

Your imports are the same either way. Once the package is on npm, this step
becomes `npm install @avenx/charts` and nothing else changes.

## Register the plugin

Install the plugin on your application with `app.use`:

<!-- avenx-build-skip: Bundler fragment using an existing app. -->

```js
import { avenxCharts } from '@avenx/charts';

app.use(avenxCharts);
```

The plugin registers line charts as `chart.line`, `ChartLine` and `chart-line`, bar charts as `chart.bar`, `ChartBar` and `chart-bar`, and area charts as `chart.area`, `ChartArea` and `chart-area`. It also registers `BaseChart` for custom chart types.

You can also install the plugin with `createAvenxCharts`. `avenxCharts` is the plugin object itself. `createAvenxCharts(options)` is a function that returns a plugin, which is the form to use when you want to pass options:

<!-- avenx-build-skip: Bundler fragment using an existing app. -->

```js
import { createAvenxCharts } from '@avenx/charts';

app.use(createAvenxCharts());
```

The current version keeps these options but does not read them, so they have no effect on charts. You can call it without arguments.

If your application is compiled with the Avenx CLI rather than a bundler, it needs two additions, which `avenx add charts` makes for you. See [Using the global script build](#using-the-global-script-build).

## Add a chart to a page

Bind the chart to reactive state with the `ChartLine` tag:

```html avenx-build=charts kind=page name=dashboard
<state
    sales="[
        { month: 'Jan', value: 120 },
        { month: 'Feb', value: 240 },
        { month: 'Mar', value: 180 }
    ]"
/>

<ChartLine :data="sales" x="month" y="value" title="Sales by month" grid dots fill legend tooltip />
```

`:data="sales"` is a reactive binding. When an action gives `sales` a new value, the chart redraws. `x` and `y` name the keys to read from each row, and the bare attributes `grid dots fill legend tooltip` switch features on. `title` names the chart for screen readers and is not drawn; see [Accessibility](#accessibility).

To pass an array or an object, use the bound form:

<!-- avenx-build-skip: Template fragment using the surrounding metrics state. -->

```html
<ChartLine :data="metrics" x="month" :y="['revenue', 'profit']" legend />
```

:::note
Assign a new array instead of pushing into the old one, for example `sales = [...sales, point]`. The new value is what triggers the redraw.
:::

### Bar charts

Use `ChartBar` to compare categories. Give it the same reactive `data`, category key
`x`, and value key or series `y` as a line chart. Its value axis always includes
zero. Negative values extend in the opposite direction to positive values.

- `orientation` is `vertical` by default. Set it to `horizontal` to place categories
  on the vertical axis, for example when labels are long.
- Multiple series are grouped by default. Set `stacked` to stack positives and
  negatives separately from zero.
- `bar-padding` controls the gap between categories; the default is `0.2`.
- `title` names the chart for assistive technology; see
  [Accessibility](#accessibility). With `tooltip` set,
  focus the chart and use arrow keys, Home, or End to inspect categories. A chart
  whose events you handle has more keys; see [Keyboard navigation](#keyboard-navigation).

`grid`, `legend` and `tooltip` work like their line chart equivalents. The
preprocessor accepts the `chart.bar` shorthand wherever it accepts
`chart.line`.

This page uses the runtime-registered `ChartBar` component. The compiler emits
`AVX_W46` because it cannot see runtime registration; the charts example app
shows the matching configuration.

```html avenx-build kind=page name=bar-chart expect=AVX_W46
<state revenue="[{ region: 'East', total: 120 }, { region: 'West', total: 80 }]" />
<ChartBar :data="revenue" x="region" y="total" orientation="horizontal"
    title="Revenue by region" grid tooltip />
```

### Area charts

Use `ChartArea` to show how a total develops. It takes the same props and emits
the same events as a line chart, and fills the space between the line and zero.

- **Overlapping or stacked.** Several series overlap by default, each measured
  from zero, and a later series is drawn over an earlier one. Set `stacked` to
  put each series on top of the ones before it, so the upper edge is the total.
- **Negative values** fill upwards to zero. When stacked, positive and negative
  values are stacked separately from zero, as in a stacked bar chart, so stacks
  read best when each series keeps one sign.
- **The baseline is zero.** If `zero` is `false` and zero is outside the axis, the
  fill ends at the edge of the plot.
- **Missing values** break the area into separate parts, as in a line chart, and
  `connect-gaps` joins them. In a stack, a missing value adds nothing at that
  point, so the series above it moves down.
- `title` names the chart for assistive technology; see
  [Accessibility](#accessibility). With `tooltip` set,
  focus the chart and use the left and right arrow keys, Home, or End to inspect
  the points. A chart whose events you handle has more keys; see
  [Keyboard navigation](#keyboard-navigation).

The opacity of the fill is the theme value `areaOpacity`. This page stacks two
series:

```html avenx-build kind=page name=area-chart expect=AVX_W46
<state traffic="[
    { month: 'Jan', desktop: 120, mobile: 60 },
    { month: 'Feb', desktop: 150, mobile: 95 },
    { month: 'Mar', desktop: 140, mobile: 130 }
]" />

<ChartArea :data="traffic" x="month" :y="['desktop', 'mobile']" stacked
    title="Visits by device" data-table grid legend tooltip />
```

### The `<chart.line />` shorthand

The plugin also ships a shorthand that a template preprocessor expands at build time. Under a bundler this is handled by `@avenx/vite`:

<!-- avenx-build-skip: Bundler-specific chart shorthand using surrounding state. -->

```html
<chart.line data={sales} x="month" y={['revenue','profit']} grid legend />
```

The preprocessor turns each chart tag into a placeholder element that carries its props as `data-props-*` attributes:

<!-- avenx-build-skip: Generated placeholder shown for reference. -->

```html
<div data-avenx-comp="chart.line" data-props-data="sales" data-props-x="'month'" data-props-y="['revenue','profit']" data-props-grid="true" data-props-legend="true"></div>
```

How each attribute is rewritten:

| In the template | Becomes | Meaning |
|---|---|---|
| `data={sales}` | `sales` | A brace expression is passed through as an expression. |
| `x="month"` | `'month'` | A quoted value is a string literal. |
| `grid` | `true` | A bare attribute is a boolean `true`. |

:::caution
**Pass arrays and objects in braces.** `y={['revenue','profit']}` gives two series. The quoted form `y="['revenue','profit']"` is a plain string, so it is treated as one series whose key is that whole text. Nothing in your data has that key, so the chart draws a single flat line at 0.
:::

The shorthand is optional. The `ChartLine` tag above compiles under every build setup and needs no preprocessor.

## Props

| Prop | Type | Default | Description |
|---|---|---|---|
| `data` | `Array<object>` | `[]` | The dataset. Reactive arrays are supported. With no rows, the chart shows "No data available". |
| `x` | `string` | `'x'` | Key in each row used for the X axis categories. A row without that key is labelled `Point N`. |
| `y` (alias `series`) | `string`, `string[]` or `object[]` | `'value'` | Key or keys to plot, one line per key. See [Series](#series). |
| `curve` | `'smooth'`, `'linear'` or `'step'` | `'smooth'` | Line shape. Any other value falls back to `'smooth'`. |
| `stepPosition` | `'after'`, `'before'` or `'middle'` | `'after'` | Where each step happens. Used only when `curve="step"`. |
| `strokeWidth` (or `stroke-width`) | `number` | `2.5` | Line thickness. |
| `fill` | `boolean` | `false` | Fills the area under each line with a gradient. `gradient` and `area` are aliases. |
| `dots` | `boolean` | `false` | Draws a dot on every data point. |
| `connect-gaps` | `boolean` | `false` | Line and area charts only. Joins the points on either side of a [missing value](#missing-values). |
| `grid` | `boolean` | `false` | Draws horizontal gridlines. |
| `legend` | `boolean` | `false` | Shows a legend above the chart. Clicking an entry hides or shows that series. |
| `tooltip` | `boolean` | `false` | Shows a tooltip and a crosshair while the pointer or finger is over the chart. |
| `zero` | `boolean` | `true` | Includes 0 in the Y axis range. Pass `false` to fit the axis to the data. |
| `title` | `string` | none | Names the chart for screen readers. It is not drawn. See [Accessibility](#accessibility). |
| `summary` | `string` | none | Describes what the chart shows, read after its name. It is not drawn. |
| `data-table` | `boolean` | `false` | Adds a visually hidden table of the data for screen readers. Bind it as `:data-table`. |
| `keyboard` | `boolean` | automatic | Switches [keyboard navigation](#keyboard-navigation) on or off yourself. By default it follows from the events you handle. |
| `theme` | `'light'`, `'dark'` or `object` | `'light'` | See [Theming](#theming). |
| `width` | `number` | container width, or 600 | Chart width in pixels. By default the chart follows its container. |
| `height` | `number` | `320` | Chart height in pixels. |
| `margin` | `object` | `{ top: 24, right: 24, bottom: 38, left: 52 }` | Plot margins. You can override only some sides. |

Boolean props (`fill`, `dots`, `connect-gaps`, `grid`, `legend`, `tooltip`, `data-table`, `keyboard`) are switched on by `true`, `'true'`, `1`, `'1'` or a bare attribute.

### Missing values

A value that is `null`, `undefined` or not a finite number, such as `"N/A"`, is missing. A line chart leaves a gap there and draws no dot, and a bar chart draws no bar. A real `0` is still drawn at zero. Add `connect-gaps` to a line chart to join the points on either side of a gap instead.

### Series

`y` accepts three forms:

<!-- avenx-build-skip: Individual attribute alternatives. -->

```js
y="value"                           // one series
y={['revenue', 'profit']}           // several series
y={[
  { key: 'revenue', name: 'Revenue', color: '#6366f1' },
  { key: 'profit', label: 'Profit', hidden: true },
]}                                   // full control
```

An object can set `key` (or `y`), `name` (or `label`), `color` and `hidden`. When no name is given, it is the key with the first letter capitalised and camelCase split into words, so `netProfit` is labelled "Net Profit".

If a row has no value for a series key, that point is plotted as 0.

### Colors

Series colors cycle through six defaults: `#6366f1`, `#10b981`, `#f59e0b`, `#ec4899`, `#06b6d4` and `#8b5cf6`. To choose a color yourself, give that series a `color` in the object form of `y`.

The package also exports `PALETTES`, a set of named color lists (`default`, `modern`, `neon` and `monochrome`), and `getColor(palette, index)`, which returns the color at a position in a list. `palette` is a name from `PALETTES` or an array of colors. The index wraps around, so index 5 of a five-color list returns the first color. An unknown name falls back to `default`.

The chart's automatic colors do not read `PALETTES`, so changing it does not recolor a chart. Use these exports to pick colors yourself, then give each series its `color`. To extend a palette, copy it and add to the copy:

```js avenx-build=charts
import { PALETTES, getColor } from '@avenx/charts';

const brand = [...PALETTES.default, '#0f766e'];

const keys = ['revenue', 'profit', 'refunds'];
const y = keys.map((key, i) => ({ key, color: getColor(brand, i) }));
```

Pass `y` to the chart in the object form shown above.

### Events

The chart emits standard component events with `$emit`, so you listen with the `@` syntax described in [Events](/core-concepts/events).

| Event | Payload | When |
|---|---|---|
| `point-click` | `{ index, data, x, series, value }` | A data point is clicked, or activated with Enter or Space. `data` is the row, `x` its label and `series` the key of the series. |
| `hover` | `{ index, data, x }` | The pointer or the keyboard moves to a new category. Only fires when `tooltip` is on. |
| `leave` | `{}` | The pointer or the keyboard focus leaves the chart. |
| `series-toggle` | `{ key, hidden }` | A legend entry is clicked. |

<!-- avenx-build-skip: Template fragment requiring surrounding state and action handlers. -->

```html
<ChartLine :data="sales" x="month" y="value" tooltip legend @hover="onHover()" @series-toggle="onToggle()" />
```

Use `point-click` to filter a table, open a detail panel or drill down. A click does
not have to hit the point exactly: it selects the category the tooltip would show, and
in it the closest series that has a value. A category without any value does nothing.

```html avenx-build kind=page name=chart-drill-down expect=AVX_W46
<state sales="[
    { month: 'Jan', north: 1200, south: 800 },
    { month: 'Feb', north: 2400, south: 950 }
]" picked="'Nothing selected'" />

<action name="pick">
    const { x, series, value } = args[0];
    picked = x + ', ' + series + ': ' + value;
</action>

<ChartBar :data="sales" x="month" :y="['north', 'south']" title="Sales by region"
    @point-click="pick(event.detail)" />
<p>{{ picked }}</p>
```

The chart above can be operated from the keyboard without further work. See
[Keyboard navigation](#keyboard-navigation).

## Accessibility

To a screen reader a chart is one image: its SVG has `role="img"`, so the axis
labels and shapes inside it are not read. A chart whose events you handle is a control
instead, see [Keyboard navigation](#keyboard-navigation), and its labels are not read
either. The words that replace them are yours to write:

```html avenx-build=charts kind=page name=accessible-chart
<state sales="[
    { month: 'Jan', north: 1200, south: 800 },
    { month: 'Feb', north: 2400, south: null }
]" />

<ChartBar :data="sales" x="month" :y="['north', 'south']"
    title="Sales by region"
    summary="Sales in the north doubled in February. The south has not reported yet."
    data-table />
```

This is announced as "Sales by region, image", followed by the summary, and a
table with the numbers comes after the chart.

**What the plugin does**

- `title` is the accessible name and `summary` the accessible description. Neither
  is drawn, so add a visible heading yourself if the page needs one.
- A chart has one name. `aria-labelledby` wins over `aria-label`, which wins over
  `title`. Use `aria-labelledby` to reuse the id of a heading that is already on the
  page. `aria-describedby` is read together with `summary`.
- `data-table` adds a table that sighted users do not see. It has one row per series
  and one column per point, and `aria-details` ties it to the chart. It lists what is
  drawn: a series switched off in the legend is left out. The table is off by default.
- The table formats values like the axis labels and the tooltip, so `2543` reads
  "2.5k". A [missing value](#missing-values) reads "No data", never 0.
- **Large series.** The table lists at most the first 100 points of the first 20
  series. When it leaves something out the caption says so, for example "Sales
  (first 100 of 5000 points)".
- A chart without rows adds "No data available" to its description.

**What remains your job**

- Name every chart. Without a name a screen reader announces only "Line chart", "Bar
  chart" or "Area chart". The compiler reports it as
  [`AVX_W95`](/troubleshooting/errors/#avx_w95--compiler_a11y_chart_name).
- Write a summary that says what the chart shows, not how it looks, and keep it true
  when the data changes: bind it with `:summary`.
- For more than 100 points, pass aggregated data to the chart or link to the full
  figures.
- Choose series colors with enough contrast, and do not rely on color alone.
- Legend entries respond to a click only. Do not make them the only way to reach
  information.

Pass a value that changes with the bound form, such as `:title="heading"` or
`:data-table="showTable"`.

### Keyboard navigation

A chart becomes a control with keyboard navigation when your template listens to
`@point-click` or `@click` on it, or to `@hover` while `tooltip` is on. It is then a
single tab stop. Inside it, these keys move between the points:

| Key | What it does |
|---|---|
| <kbd>←</kbd> <kbd>→</kbd> | Previous or next point of the same series. |
| <kbd>↑</kbd> <kbd>↓</kbd> | Previous or next series at the same position. |
| <kbd>Home</kbd> <kbd>End</kbd> | First or last point. |
| <kbd>Page Up</kbd> <kbd>Page Down</kbd> | Back or forward by a tenth of the points, and by at least 10. |
| <kbd>Enter</kbd> <kbd>Space</kbd> | Activates the point: `point-click` with the payload a click gives, and a native `click`. |

The order of the points depends on the chart:

- **Line and area charts** follow the rows of the data, from left to right.
- **Bar charts** go from category to category, and stay in the same series. Up and Down
  reach the other bars of the group or the stack.
- **Horizontal bar charts** swap the arrow keys, because their categories run
  downwards: Up and Down move between categories, Left and Right between series.
- **Custom charts** built on `BaseChart` work like a line chart. If yours draws
  something other than a point at `xCoord` and `yCoord`, override
  `getMarkBounds(index, key)`, and `isHorizontal()` if its categories run downwards.

Series follow the order of `y`. Series switched off in the legend are skipped. The
keys stop at the ends and do not wrap around.

- **What is announced.** Each move reads the series, the label and the value, such as
  "North, Feb: 2.5k". The name of the chart is read once, when it gets the focus.
- **Missing values** are not skipped, so that the series stay comparable. They read "No
  data", and Enter does nothing on them.
- **What is shown.** A ring in two contrasting colors surrounds the point. It uses system
  colors, so it follows the user's palette in forced-colors mode. With `tooltip`, the
  tooltip opens on the point as well.
- **New data.** The chart keeps the focus and the position. If the point is gone, the
  focus moves to the last one that is left, which is announced. A new value of the same
  point is not announced.
- **Dense series.** Page Up and Page Down cross a series of any length in about ten
  presses. For hundreds of points that is still slow, so pass aggregated data, or offer
  the same action in a list or a search field.
- **The data table** adds no tab stop. It is for reading, the chart is for acting.
- Shortcuts with Ctrl, Alt, Shift or Cmd are left to the browser, and so are Up and Down
  in a chart with one series.

A chart nobody listens to stays an image and is not a tab stop. Bar and area charts
with `tooltip` are the exception: they can be focused to move the tooltip with the arrow
keys, Home and End.

The chart reads the handlers from the template. If you add a listener with
`addEventListener`, or handle the event on a parent element, add `keyboard` to the chart.
`:keyboard="false"` switches the navigation off, for example when `@click` has nothing to
do with the points. Enter and Space then no longer reach the handler, so offer the same
action elsewhere.

## Theming

`theme` takes a built-in name, `'light'` or `'dark'`. An unknown name falls back to light.

To customise, pass an object. It is merged over the light theme, or over the dark theme when it contains `mode: 'dark'`:

<!-- avenx-build-skip: Single template attribute. -->

```js
theme={{ mode: 'dark', gridColor: 'rgba(148, 163, 184, 0.2)', fontSize: '12px' }}
```

Keys you can override: `background`, `textColor`, `textMuted`, `gridColor`, `axisColor`, `tooltipBg`, `tooltipText`, `tooltipBorder`, `tooltipShadow`, `crosshairColor`, `fontFamily`, `fontSize` and `areaOpacity` (the fill of area charts, `0.35` by default).

The two built-in themes are exported as `THEMES`, an object with a `light` entry and a `dark` entry. Start from one of them and change only the values you want:

```js avenx-build=charts
import { THEMES } from '@avenx/charts';

const myTheme = { ...THEMES.dark, gridColor: 'rgba(148, 163, 184, 0.2)' };
```

`resolveTheme(theme)` returns the full set of theme values for a name or an object, using the rules above. An unknown name returns the light theme.

## Scale helpers

The scale and extent helpers that the charts are built on are exported from `@avenx/charts`, so you can use them for your own SVG.

| Helper | Description |
|---|---|
| `createLinearScale(domain, range, options)` | Maps numbers to a range. Options: `clamp` (default `false`), `nice` (default `true`, extends the domain to round numbers) and `tickCount` (default `5`). The returned function also has `.domain`, `.range`, `.ticks(count)` and `.invert(value)`. A domain with equal ends is widened so the scale never divides by zero. |
| `createPointScale(domain, range, options)` | Maps categories to evenly spaced points. Option: `padding` (default `0.5`). The returned function has `.step()` and `.ticks()`. |
| `createBandScale(domain, range, options)` | Maps categories to bands. Options: `paddingInner` (default `0.2`) and `paddingOuter` (default `0.1`). Adds `.bandwidth()`. |
| `generateLinearTicks(min, max, count)` | Returns round tick values covering `min` to `max`, aiming for `count` of them (default `5`). Equal bounds return `[min]`. |
| `getExtent(data, keys, options)` | Returns `[min, max]` across one or more keys. Option: `includeZero` (default `true`). Empty or non-numeric data returns `[0, 100]`. |

A category that is not in the domain maps to the first position of a point or band scale.

## Chart helpers

These helpers are exported from `@avenx/charts`. Use them with your own SVG or with a chart built on `BaseChart`.

| Helper | Description |
|---|---|
| `CHART_TYPES` | Maps `line` to `ChartLine`, `bar` to `ChartBar` and `area` to `ChartArea`. The plugin registers three tag names for each type. |
| `normalizeSeries(rawSeries, palette)` | Turns the value you give `y` into a list of series objects, each with `key`, `name`, `color` and `hidden`. It accepts one key, an array of keys, or an array of objects. A string key gets a readable name, so `netProfit` becomes "Net Profit". A `color` you set is kept. A series without one gets one of the six default colors. |
| `formatValue(value, options)` | Formats a number for labels and tooltips. Without `precision`, thousands end in `k` and millions in `M`, so `2500` gives `2.5k`, and other numbers show at most one decimal. Options: `prefix` and `suffix` (both default to empty) and `precision` (a fixed number of decimals). A missing or non-numeric value returns `–`. |

## Using the global script build

:::caution
**Toolchain.** With a bundler (Vite via `@avenx/vite`, Rollup, webpack) the imports above are all you need. The **Avenx CLI compiler** bundles the same imports, with the two additions listed at the end of this section. The plugin can also be loaded from a script tag instead of being imported. For that, build the standalone plugin bundle with `npm run build` in `plugins/avenx-charts`, which writes `dist/avenx-charts.global.js` and a minified `dist/avenx-charts.global.min.js`. Load it from `index.html` **before** the application bundle, then call `app.use(AvenxCharts.avenxCharts)` in your app entry.
:::

<!-- avenx-build-skip: Script tags for index.html. -->

```html
<script src="path/to/avenx-charts.global.js"></script>
<script src="dist/bundle.js"></script>
```

The plugin script goes first so that `AvenxCharts` exists when the application calls `app.use`. The chart classes find the Avenx runtime when the first chart is built, after the application bundle has published it. If the runtime is missing, that first chart throws an error saying the Avenx runtime was not found.

Two more things are needed in a CLI-compiled application:

- **Import the string renderer.** The chart components come from the plugin, not from your `src/`, so they render through Avenx's string renderer at runtime. A compiled application drops that renderer unless you ask for it. The import adds about 87 KB and is only needed because the chart comes from a plugin.
- **Silence warning `AVX_W46`.** `ChartLine` is registered at runtime, so the compiler cannot see it and reports an unresolved component. Turn that one warning off in `avenx.config.json`.

```json avenx-build kind=config
{
  "warnings": {
    "AVX_W46": "off"
  }
}
```

## Complete example

A page with a reactive `sales` array and two actions that change it.

```html avenx-build=charts kind=page name=dashboard
<state
    sales="[
        { month: 'Jan', value: 120 },
        { month: 'Feb', value: 240 },
        { month: 'Mar', value: 180 },
        { month: 'Apr', value: 410 }
    ]"
    next="5"
/>

<action name="addPoint">
    const month = 'M' + next;
    const value = 80 + Math.round(Math.random() * 420);
    sales = [...sales, { month, value }];
    next = next + 1;
</action>

<action name="reset">
    sales = [
        { month: 'Jan', value: 120 },
        { month: 'Feb', value: 240 },
        { month: 'Mar', value: 180 },
        { month: 'Apr', value: 410 }
    ];
    next = 5;
</action>

<div>
    <h1>Monthly sales</h1>
    <p>{{ sales.length }} points. Add one and watch the line redraw.</p>

    <ChartLine :data="sales" x="month" y="value" title="Monthly sales" data-table
        grid dots fill legend tooltip />

    <button @click="addPoint()">Add a point</button>
    <button @click="reset()">Reset</button>
</div>
```

The application entry installs the plugin. This version is for the CLI build with the global script:

```js avenx-build=charts
import { AvenxApp } from 'avenx-core/runtime';
import 'avenx-core/runtime/string-renderer';

/* global AvenxCharts -- loaded from a <script> tag */

const app = new AvenxApp({ target: '#app' });

app.use(AvenxCharts.avenxCharts);

app.initRouter({ '/': 'Dashboard' });
```

With a bundler, drop the script tag and the global, and import the plugin instead:

<!-- avenx-build-skip: Bundler fragment using an existing app. -->

```js
import { avenxCharts } from '@avenx/charts';

app.use(avenxCharts);
```

The full runnable version lives in `plugins/avenx-charts/example`. Its README explains how to build and serve it.
