// Type definitions for Avenx-JS build-time tooling
// Import from 'avenx-core/tooling'. Node only: these helpers read from disk.

export interface InvalidComponentTagIssue {
    tagName: string;
    expectedName: string;
    index: number;
}

export function componentNameFromFile(fileName: string): string;
export function findRegisteredComponents(
  projectRoot: string,
  componentsDir?: string,
  options?: { maxAgeMs?: number },
): Set<string>;
/** Clears the cached component registries, e.g. between tests. */
export function clearRegistryCache(): void;
export function extractLintableTemplate(source: string): string;
export function findInvalidComponentTags(source: string, registeredComponents: Set<string>): InvalidComponentTagIssue[];
export function findProjectRoot(filePath: string, fallbackRoot: string): string;

/** ESLint rule that flags component tags whose casing does not match the file. */
export const componentTagNamingRule: {
    meta: Record<string, any>;
    create(context: any): Record<string, any>;
};

/** ESLint rule enforcing static accessibility lint rules in Avenx SFC templates. */
export const templateAccessibilityRule: {
    meta: Record<string, any>;
    create(context: any): Record<string, any>;
};

export function findAccessibilityIssues(
    templateOrNodes: string | any[],
    options?: { componentName?: string; filePath?: string; customVoidTags?: string[] }
): Array<{
    code: string;
    ruleId: string;
    element: string;
    componentName: string;
    remedy: string;
    message: string;
    line: number;
    column: number;
    length: number;
}>;

/** ESLint parser that exposes the JavaScript regions of a component template. */
export const avenxTemplateParser: {
    parseForESLint(code: string, options?: any): any;
};

/**
 * Compiles a single `.component.js` or `.page.js` into a usable class.
 *
 * Avenx component files are not JavaScript modules, so a test cannot import
 * one. This runs the same ComponentParser the build uses, which is what lets a
 * generated regression test mount the component the application ships.
 */
export function loadComponent(
    filePath: string,
    options?: { type?: 'component' | 'page'; config?: Record<string, any> }
): new (bridges?: any, props?: any) => any;

/** The class name the compiler emits for a component file. */
export function classNameFor(filePath: string): string;

// ---------------------------------------------------------------------------
// Editor APIs. They read only the text they are given and never throw.
// ---------------------------------------------------------------------------

/**
 * A structured diagnostic record (diagnostic.schema.json, also exported as
 * `avenx-core/schema/diagnostic.schema.json`).
 */
export interface AvenxDiagnosticRecord {
    file: string | null;
    code: string;
    severity: 'warning' | 'error';
    message: string;
    /** 1-based line, where known. */
    line?: number;
    /** 1-based column in UTF-16 code units, where known. */
    column?: number;
    /** 1-based line of the end of the span (exclusive with endColumn), where known. */
    endLine?: number;
    /** 1-based column just past the span, in UTF-16 code units, where known. */
    endColumn?: number;
    frame?: string;
}

export type AvenxSourceKind = 'component' | 'page' | 'componentCss' | 'pageCss';

export interface CheckSourceOptions {
    /** Absolute path of the file. Used for the component name, messages and relative imports; never read. */
    filePath: string;
    /** What the text is. Defaults to what the file name says. */
    kind?: AvenxSourceKind;
    /** Parsed avenx.config.json with defaults applied. Read from `rootDir` when omitted. */
    config?: Record<string, any>;
    /** The project root. Found from `filePath` when omitted. */
    rootDir?: string;
    /** Registered component and page names, so the unknown-tag check needs no directory scan. */
    componentNames?: Iterable<string>;
    /** Names registered with `app.validationRule()`. Read from the source directory when both this and `componentNames` are omitted. */
    validationRules?: Iterable<string>;
    /** Text of the matching .component.css / .page.css, when the editor has it. Never read from disk. */
    companionCss?: string | null;
}

/**
 * Checks one unsaved file in memory with the same validation `avenx check`
 * runs for a unit, collecting every independent problem instead of stopping
 * at the first. Never throws; writes and logs nothing. Positions refer to
 * `source`. Codes that need the whole project are listed in
 * PROJECT_DIAGNOSTIC_CODES and are only produced by `avenx check`.
 */
export function checkSource(source: string, options: CheckSourceOptions): AvenxDiagnosticRecord[];

/** Codes only `avenx check` produces, because they need the whole project or a build. */
export const PROJECT_DIAGNOSTIC_CODES: ReadonlySet<string>;

/** A half-open range of 0-based UTF-16 offsets into the source: `source.slice(start, end)`. */
export interface OutlineRange {
    start: number;
    end: number;
}

export interface OutlineNamed extends OutlineRange {
    name: string;
    /** The name's own range, where it differs from the whole declaration. */
    nameStart?: number;
    nameEnd?: number;
}

export interface OutlineStateKey extends OutlineNamed {
    nameStart: number;
    nameEnd: number;
    /** The value as the compiler reads it (numbers, booleans, JSON coerced). */
    value: any;
    /** The value as written, or null for a valueless attribute. */
    valueText: string | null;
    valueStart?: number;
    valueEnd?: number;
}

export interface OutlineComputed extends OutlineNamed {
    nameStart: number;
    nameEnd: number;
    expression: string | null;
    expressionStart: number | null;
    expressionEnd: number | null;
}

export interface OutlineAction extends OutlineNamed {
    nameStart: number;
    nameEnd: number;
    modifiers: { atomic: boolean; onConflict?: string };
    /** Always empty: an action declares no parameter list; arguments are read from the implicit `args`. */
    params: string[];
    bodyStart: number;
    bodyEnd: number;
}

export interface OutlineAttribute extends OutlineNamed {
    nameStart: number;
    nameEnd: number;
    /** The value as written; absent for a valueless attribute. */
    value?: string | null;
    valueStart?: number;
    valueEnd?: number;
}

export interface OutlineResource extends OutlineNamed {
    nameStart: number;
    nameEnd: number;
    attributes: OutlineAttribute[];
    bodyStart?: number;
    bodyEnd?: number;
}

export interface OutlineContract {
    /** The `<contract>` tag, or null when the component has none. */
    start: number | null;
    end: number | null;
    /** Compiler contracts declared on it: static, pure, deterministic, isolated, and so on. */
    contracts: OutlineNamed[];
    /** Props the component reads (`props.name`), at their first use. */
    props: OutlineNamed[];
    /** Events it emits (`$emit("name")`), at their first use. */
    events: OutlineNamed[];
    /** Slots it renders (`<slot>`, `<slot name="…">`); `default` for an unnamed one. */
    slots: OutlineNamed[];
}

export interface OutlineTemplateNode extends OutlineNamed {
    kind: 'element' | 'component' | 'block';
    nameStart: number;
    nameEnd: number;
    /** Offset just past the opening tag's `>`. */
    openEnd: number;
    closeStart?: number;
    closeEnd?: number;
    selfClosing: boolean;
    attributes: OutlineAttribute[];
    /** The expression header of `<@if …>`, `<@elseif …>`, `<@for …>`. */
    header?: OutlineRange & { text: string };
    children: OutlineTemplateNode[];
}

export interface OutlineExpression extends OutlineRange {
    kind:
        | 'interpolation'
        | 'rawInterpolation'
        | 'percentInterpolation'
        | 'event'
        | 'directive'
        | 'binding'
        | 'blockHeader'
        | 'deferTrigger'
        | 'dynamicAttributeName'
        | 'dynamicAttributeValue';
    /** The expression text: `source.slice(start, end)`. */
    text: string;
    /** For interpolations: the range including the braces. */
    outerStart?: number;
    outerEnd?: number;
    /** For attribute expressions: the attribute name. */
    attribute?: string;
    /** For block headers: the block name. */
    block?: string;
}

export interface OutlineStyleBlock extends OutlineRange {
    /** `css` / `global` for a `<@css>` / `<@global>` block, `block` for a named block inside `<@css>`. */
    kind: 'css' | 'global' | 'block';
    name: string | null;
    nameStart?: number;
    nameEnd?: number;
    bodyStart: number;
    bodyEnd: number;
}

export interface OutlineProblem extends OutlineRange {
    message: string;
}

export interface OutlineDeclarations {
    state: OutlineStateKey[];
    computed: OutlineComputed[];
    actions: OutlineAction[];
    resources: OutlineResource[];
    contract: OutlineContract | null;
    provide: OutlineNamed[];
    inject: Array<OutlineNamed & { from?: string }>;
}

export interface OutlineResult {
    kind: AvenxSourceKind;
    declarations: OutlineDeclarations;
    template: OutlineRange & { nodes: OutlineTemplateNode[]; expressions: OutlineExpression[] };
    /** For .component.css / .page.css. */
    styles: OutlineStyleBlock[];
    /** What could not be read; outline never throws. */
    problems: OutlineProblem[];
}

/**
 * Declarations, template structure and style blocks of one source, with
 * 0-based, half-open UTF-16 offset ranges. Incomplete source yields everything
 * before the point it breaks, plus problems.
 */
export function outline(source: string, options?: { filePath?: string; kind?: AvenxSourceKind }): OutlineResult;

/** Only the declarations of a component: the cheap part of outline(). */
export function outlineDeclarations(source: string): { declarations: OutlineDeclarations; problems: OutlineProblem[] };

/** Line start offsets of a source, for positionAt(). */
export function lineIndex(source: string): number[];

/** A 0-based offset as a 1-based line and column (UTF-16 code units). */
export function positionAt(lineStarts: number[], offset: number): { line: number; column: number };

/** The language metadata published as `avenx-core/language-metadata.json`. */
export function buildLanguageMetadata(): Record<string, any>;

/** Returns bridge names imported by a component or page file. */
export function bridgeDependencies(filePath: string): string[];

/** Builds the runtime import statement emitted by the compiler for generated modules. */
export function runtimeImportStatement(base: string, specifier?: string, opsSpecifier?: string): string;
