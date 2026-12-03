export const DEFAULT_MAX_TIMELINE_SIZE: number;

export function serializeSafe(value: unknown, depth?: number, seen?: WeakSet<object>): unknown;
export function buildComponentTree(): Record<string, unknown>[];
export function initInspector(): void;
export function recordTimelineEntry(entry: Record<string, unknown>): void;
export function getTimeline(limit?: number): Record<string, unknown>[];
export function clearTimeline(): void;
export function getInspectorData(): Record<string, unknown>;
export function highlightComponent(componentId: string): boolean;
export function clearComponentHighlight(): void;
