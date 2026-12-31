// Type definitions for @avenx/charts
// Project: Avenx-JS
// Definitions by: Avenx Team

export type Point = [number, number];

/** A point whose y is null where the data has no value. */
export type GapPoint = [number, number | null];

export interface AvenxApp {
  register(name: string, component: typeof BaseChart): void;
  components: {
    has(name: string): boolean;
  };
}

export interface AvenxPlugin {
  install(app: AvenxApp, options?: Record<string, unknown>): void;
}

/* -------------------------------------------------------------------------- */
/* Plugin                                                                      */
/* -------------------------------------------------------------------------- */

export interface AvenxChartsPlugin extends AvenxPlugin {
  options?: Record<string, unknown>;
}

export const CHART_TYPES: {
  line: typeof ChartLine;
  bar: typeof ChartBar;
  area: typeof ChartArea;
};

export const avenxCharts: AvenxChartsPlugin;

export function createAvenxCharts(
  options?: Record<string, unknown>
): AvenxPlugin;

export default avenxCharts;

/* -------------------------------------------------------------------------- */
/* Components                                                                  */
/* -------------------------------------------------------------------------- */

/** Detail of the `hover` event. */
export interface ChartHoverDetail {
  index: number;
  /** The row of the data. */
  data: unknown;
  /** The label of the row. */
  x: string;
}

/** Detail of the `point-click` event. */
export interface ChartPointDetail extends ChartHoverDetail {
  /** Key of the series. */
  series: string;
  value: number;
}

export interface MarkBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export class BaseChart {
  constructor(
    bridges?: Record<string, unknown>,
    props?: Record<string, unknown>
  );

  onMount(): void;
  onUpdate(): void;
  onUnmount(): void;
  onDestroy(): void;

  initResizeObserver(): void;
  attachEventListeners(): void;
  detachEventListeners(): void;

  onPointerMove(event: MouseEvent | TouchEvent): void;
  onPointerLeave(): void;
  onLegendClick(event: MouseEvent): void;
  onChartMouseDown(): void;
  onChartClick(event: MouseEvent): void;
  onChartKeyDown(event: KeyboardEvent): void;
  onChartFocus(): void;
  onChartBlur(): void;

  isPropTrue(propName: string): boolean;
  getData(): unknown[];
  getLayout(): Record<string, number | object>;

  render(): string;
  renderChart(): void;
  protected buildPlotModel(
    data: unknown[],
    layout: unknown
  ): { plotData: unknown[]; xScale?: unknown; yScale?: unknown; xCategories?: string[] };
  protected getDefaultLabel(): string;
  protected updateAccessibility(points: unknown[]): void;
  protected wantsDataTable(): boolean;
  /** Whether Enter and Space activate a point. */
  protected isSelectable(): boolean;
  /** Whether the points can be reached from the keyboard. */
  protected isNavigable(): boolean;
  /** Whether the arrow keys move the tooltip of a chart nobody listens to. */
  protected hasTooltipKeys(): boolean;
  /** Whether the categories run from top to bottom, which swaps the arrow keys. */
  protected isHorizontal(): boolean;
  /** Where a point is drawn, in SVG units, or null when its value is missing. */
  protected getMarkBounds(index: number, key: string): MarkBounds | null;
  protected renderGrid(layout: unknown, xScale: unknown, yScale: unknown): string;
  protected findPointerIndex(clientX: number, clientY: number, rect: DOMRect): number;
  renderDefs(layout: unknown, seriesList: unknown[]): string;
  renderAxes(
    layout: unknown,
    xScale: unknown,
    yScale: unknown,
    xCategories: string[]
  ): string;
  renderPlot(...args: unknown[]): string;
  renderInteractiveOverlayMarkup(layout: unknown): string;
  updateInteractiveOverlay(): void;
  updateTooltipDOM(
    activeItem: unknown,
    mouseX: number,
    mouseY: number
  ): void;
}

export class ChartBar extends BaseChart {
  constructor(
    bridges?: Record<string, unknown>,
    props?: Record<string, unknown>
  );
}

export class ChartLine extends BaseChart {
  constructor(
    bridges?: Record<string, unknown>,
    props?: Record<string, unknown>
  );

  renderPlot(layout: unknown): string;
  protected renderFill(
    series: unknown,
    index: number,
    rows: unknown[],
    layout: unknown
  ): string;
}

/** A line chart filled down to zero, or down to the series below when `stacked`. */
export class ChartArea extends ChartLine {
  constructor(
    bridges?: Record<string, unknown>,
    props?: Record<string, unknown>
  );
}

/* -------------------------------------------------------------------------- */
/* Preprocessor                                                                */
/* -------------------------------------------------------------------------- */

/** @internal */
export function parseChartAttributes(
  attrStr: string
): Record<string, string>;

export function chartsPreprocessor(template: string): string;

/* -------------------------------------------------------------------------- */
/* Scales                                                                      */
/* -------------------------------------------------------------------------- */

export interface LinearScale {
  (value: number): number;
  domain: number[];
  range: number[];
  invert(value: number): number;
  ticks(count?: number): number[];
}

export interface PointScale<T = string | number> {
  positionAt(index: number): number;
  (value: T): number;
  domain: T[];
  range: number[];
  step(): number;
  ticks(): T[];
}

export interface BandScale<T = string | number> {
  (value: T): number;
  domain: T[];
  range: number[];
  bandwidth(): number;
  step(): number;
  ticks(): T[];
}

export interface LinearScaleOptions {
  clamp?: boolean;
  nice?: boolean;
  tickCount?: number;
}

export interface PointScaleOptions {
  padding?: number;
}

export interface BandScaleOptions {
  paddingInner?: number;
  paddingOuter?: number;
}

/** @internal */
export function niceNum(
  x: number,
  round?: boolean
): number;

export function generateLinearTicks(
  min: number,
  max: number,
  tickCount?: number
): number[];

export function createLinearScale(
  domain: number[],
  range: number[],
  options?: LinearScaleOptions
): LinearScale;

export function createPointScale<T extends string | number>(
  domain: T[],
  range: number[],
  options?: PointScaleOptions
): PointScale<T>;

export function createBandScale<T extends string | number>(
  domain: T[],
  range: number[],
  options?: BandScaleOptions
): BandScale<T>;

export function getExtent(
  data: Record<string, unknown>[],
  keys: string | string[],
  options?: {
    includeZero?: boolean;
  }
): [number, number];

/* -------------------------------------------------------------------------- */
/* Shapes                                                                      */
/* -------------------------------------------------------------------------- */

/** @internal */
export function generateLinearPath(
  points: GapPoint[]
): string;

/** @internal */
export function generateSmoothPath(
  points: GapPoint[],
  tension?: number
): string;

/** @internal */
export function generateStepPath(
  points: GapPoint[],
  stepPosition?: 'after' | 'before' | 'middle'
): string;

/** @internal */
export function generateAreaPath(
  points: GapPoint[],
  baselineY: number,
  curve?: 'smooth' | 'linear' | 'step'
): string;

/** @internal */
export function generateBandPath(
  points: Array<[number, number | null, number]>,
  curve?: 'smooth' | 'linear' | 'step',
  stepPosition?: 'after' | 'before' | 'middle'
): string;

/** @internal */
export function generateGridLines(
  xCoords: number[],
  yCoords: number[],
  xRange: [number, number],
  yRange: [number, number],
  options?: {
    horizontal?: boolean;
    vertical?: boolean;
  }
): string;

/* -------------------------------------------------------------------------- */
/* Theme                                                                       */
/* -------------------------------------------------------------------------- */

export const PALETTES: Record<string, string[]>;

export interface Theme {
  background: string;
  textColor: string;
  textMuted: string;
  gridColor: string;
  axisColor: string;
  tooltipBg: string;
  tooltipText: string;
  tooltipBorder: string;
  tooltipShadow: string;
  crosshairColor: string;
  fontFamily: string;
  fontSize: string;
  /** Opacity of the fill in area charts, from 0 to 1. */
  areaOpacity: number;
  mode?: string;
  [key: string]: unknown;
}

export const THEMES: {
  light: Theme;
  dark: Theme;
};

export function getColor(
  palette: string[] | string,
  index?: number
): string;

export function resolveTheme(
  theme?: string | Partial<Theme>
): Theme;

export function formatValue(
  value: number,
  options?: {
    prefix?: string;
    suffix?: string;
    precision?: number;
  }
): string;

/* -------------------------------------------------------------------------- */
/* Legend                                                                      */
/* -------------------------------------------------------------------------- */

export interface SeriesConfig {
  key: string;
  name?: string;
  color?: string;
  hidden?: boolean;
}

export function normalizeSeries(
  rawSeries: string | string[] | SeriesConfig[],
  palette?: string[] | string
): SeriesConfig[];

/** @internal */
export function renderLegendHtml(
  seriesList: SeriesConfig[],
  theme?: Partial<Theme>
): string;

/* -------------------------------------------------------------------------- */
/* Tooltip                                                                     */
/* -------------------------------------------------------------------------- */

export interface TooltipPoint {
  xCoord: number;
  [key: string]: unknown;
}

/** @internal */
export function findNearestIndex(
  mouseX: number,
  points: TooltipPoint[]
): number;

export interface TooltipItem {
  name: string;
  value: unknown;
  color: string;
}

export interface TooltipInfo {
  title: string | number;
  items: TooltipItem[];
}

/** @internal */
export function renderTooltipContent(
  info: TooltipInfo,
  theme?: Partial<Theme>
): string;

/** @internal */
export function calculateTooltipPosition(
  targetX: number,
  targetY: number,
  containerWidth: number,
  containerHeight: number,
  tooltipWidth?: number,
  tooltipHeight?: number
): {
  left: number;
  top: number;
};