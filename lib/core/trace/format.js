/**
 * @file format.js
 * @description Renders a trace as a readable causal tree.
 *
 * The output is deliberately a text tree rather than a graphical inspector.
 * A causal trace is a tree of short lines — that is its natural shape — and a
 * tree in a terminal is diffable, pasteable into an issue, greppable, and
 * available the moment a developer wants it.
 *
 * Reading order follows causality, not time: each node is printed under the
 * thing that caused it, so the answer to "why did this DOM node change" is
 * always the line above it.
 * @module lib/core/trace/format
 */

import { formatCaptured } from './capture.js';
import { formatNodeRef } from './dom.js';
import { findContractViolations, formatViolation } from './contracts.js';
import {
  TraceNodeType,
  Determinism,
  NonDeterminismReason,
  groupChildren,
  indexNodes,
  rootNodes,
} from './schema.js';

/**
 * Human-readable explanations for each {@link NonDeterminismReason}.
 *
 * These live here rather than in `schema.js` because they are presentation,
 * not structure — and because `schema.js` is in the runtime's import graph,
 * where a block of prose no application will ever render would be dead weight
 * in every bundle.
 * @type {Object<string, string>}
 */
export const REASON_DESCRIPTIONS = {
  [NonDeterminismReason.UNATTRIBUTED_WRITE]:
    'State changed with no recorded input to explain it. A timer, an outside event listener or async code outside a <resource> mutated state.',
  [NonDeterminismReason.POLLING_RESOURCE]:
    'A <resource> declares a pollInterval, so how many times it settled depends on wall-clock time.',
  [NonDeterminismReason.UNSERIALIZABLE_VALUE]:
    'A recorded value could not be represented in JSON (a DOM node, a class instance or a cycle), so replay cannot restore it exactly.',
  [NonDeterminismReason.REDACTED_INPUT]:
    'A redaction rule removed a value replay would have to feed back in. The trace is safe to share but cannot be replayed faithfully.',
  [NonDeterminismReason.TRUNCATED]:
    'The recording buffer filled up and dropped its oldest nodes, so the trace does not start at the beginning of the session.',
  [NonDeterminismReason.UNSANDBOXED_GLOBAL]:
    'Code outside a template expression read a non-deterministic global (Date, Math.random, crypto). Bridge and imported module code is not sandboxed, so this value was not recorded.',
};


/**
 * Renders one node as a single line, without its children.
 * @param {object} node - The node.
 * @returns {string} The line.
 */
export function formatNode(node) {
  switch (node.type) {
    case TraceNodeType.EVENT: {
      const target = formatNodeRef(node.target);
      const where = node.component ? ` ${node.component}` : '';
      const value = node.value !== undefined ? ` value=${JSON.stringify(node.value)}` : '';
      return `${node.eventType} ${target}${where}${value}`;
    }
    case TraceNodeType.ACTION: {
      // The source location comes from the build's sidecar, when one exists.
      // A trace records the action's source text; only the compiler knows the
      // file and line it came from.
      const where = node.loc && node.loc.line ? `  ${node.loc.file}:${node.loc.line}` : '';
      return `action ${node.component ? `${node.component}.` : ''}${node.name}()${where}`;
    }
    case TraceNodeType.BRIDGE_ACTION: {
      const args = Array.isArray(node.args) ? node.args.map(formatCaptured).join(', ') : '';
      return `bridge ${node.bridge} · ${node.name}(${args})`;
    }
    case TraceNodeType.BRIDGE_EMIT:
      return `emit ${node.bridge}:${node.event} → ${node.listeners} listener${node.listeners === 1 ? '' : 's'}`;
    case TraceNodeType.WRITE: {
      if (node.op && node.to === undefined && node.from === undefined) {
        return `write ${node.path} (${node.op}, size ${node.size})`;
      }
      const suffix = node.op ? ` (${node.op})` : '';
      return `write ${node.path} ${formatCaptured(node.from)} → ${formatCaptured(node.to)}${suffix}`;
    }
    case TraceNodeType.WATCHER:
      return `woke ${node.name}`;
    case TraceNodeType.COMPUTED: {
      const ownerName = node.kind === 'getter' ? node.bridge : node.component;
      const owner = ownerName ? `${ownerName}.` : '';
      const expr = node.expression ? `  [${node.expression}]` : '';
      return `${node.kind === 'getter' ? 'getter' : 'computed'} ${owner}${node.name} ${formatCaptured(
        node.from,
      )} → ${formatCaptured(node.to)}${expr}`;
    }
    case TraceNodeType.DOM: {
      const target = formatNodeRef(node.target);
      if (node.op === 'text') {
        return `patched ${target} text ${formatCaptured(node.from)} → ${formatCaptured(node.to)}`;
      }
      if (node.op === 'attr') {
        return `patched ${target} @${node.name} ${formatCaptured(node.from)} → ${formatCaptured(node.to)}`;
      }
      if (node.op === 'remove-attr') {
        return `patched ${target} removed @${node.name}`;
      }
      return `patched ${target} ${node.op}`;
    }
    case TraceNodeType.RESOURCE:
      if (node.phase === 'pending') {
        return `resource ${node.name} requested`;
      }
      return node.status === 'rejected'
        ? `resource ${node.name} failed: ${node.error ? node.error.message : 'unknown'}`
        : `resource ${node.name} resolved ${formatCaptured(node.value)}`;
    case TraceNodeType.DEFER: {
      const label = node.name ? `defer ${node.name}` : 'defer';
      const where = node.component ? ` ${node.component}` : '';
      const trigger = node.trigger ? `  [${node.trigger}]` : '';
      return `${label}${where}${trigger}`;
    }
    case TraceNodeType.NAVIGATION:
      return `navigate ${node.from || '(none)'} → ${node.to}  [${node.page}]`;
    case TraceNodeType.GLOBAL:
      return `read ${node.source}`;
    case TraceNodeType.ERROR:
      return `error ${node.name}: ${node.message}`;
    case TraceNodeType.CONTRACT:
      return `contract ${node.contract}: ${node.detail}`;
    case TraceNodeType.REWIND: {
      const conflicts = node.conflicts > 0 ? `, ${node.conflicts} conflicted` : '';
      return `rewind ${node.action} — ${node.restored} restored${conflicts}  [${node.policy}]`;
    }
    default:
      return node.type;
  }
}

/**
 * Renders the subtree under a node using box-drawing connectors.
 * @param {object} node - The node to render.
 * @param {Map<number|null, object[]>} children - Children keyed by parent id.
 * @param {string} prefix - The accumulated indent.
 * @param {boolean} isLast - Whether this node is its parent's last child.
 * @param {string[]} out - Lines collected so far.
 * @param {Set<number>} seen - Guards against a malformed trace with a parent cycle.
 * @param {Set<number>|null} kept - The ids a filtered view keeps, or null to render every node.
 */
function renderSubtree(node, children, prefix, isLast, out, seen, kept) {
  if (seen.has(node.id)) {
    return;
  }
  seen.add(node.id);

  const connector = prefix === '' ? '▸ ' : `${isLast ? '└─ ' : '├─ '}`;
  out.push(`${prefix}${connector}${formatNode(node)}`);

  const kids = (children.get(node.id) || []).filter((child) => !kept || kept.has(child.id));
  const childPrefix = prefix === '' ? '  ' : `${prefix}${isLast ? '   ' : '│  '}`;
  kids.forEach((child, index) => {
    renderSubtree(child, children, childPrefix, index === kids.length - 1, out, seen, kept);
  });
}

/**
 * Picks the nodes a filtered view keeps: each node that matches, and every
 * ancestor of one, so the causal chain that led to a match stays readable.
 *
 * A node matches `text` when its rendered line contains it, ignoring case, so
 * what the reader types is matched against what the tree prints. It matches
 * `component` when it belongs to that component. Given both, a node has to
 * match both. A match counts only when the tree can draw it, so the count and
 * the tree agree.
 * @param {object} trace - The trace.
 * @param {string} [text] - Text to look for in each node's line.
 * @param {string} [component] - The component whose nodes to keep.
 * @returns {{kept: Set<number>, matched: number}} The ids to render, and how many matches they hold.
 */
function selectNodes(trace, text, component) {
  const needle = text ? text.toLowerCase() : null;
  const owner = component ? component.toLowerCase() : null;
  const byId = indexNodes(trace);
  const kept = new Set();
  let matched = 0;

  for (const node of trace.nodes) {
    if (needle && !formatNode(node).toLowerCase().includes(needle)) {
      continue;
    }
    if (owner && (typeof node.component !== 'string' || node.component.toLowerCase() !== owner)) {
      continue;
    }

    // Walk up to a root (a node whose parent is not in the trace) or to a node
    // already kept, whose ancestors are kept too. In a malformed trace whose
    // parent pointers loop, the walk comes back to itself instead: the tree
    // cannot draw that chain, so it is neither kept nor counted.
    const chain = new Set();
    let current = node;
    while (current && !kept.has(current.id) && !chain.has(current)) {
      chain.add(current);
      current = byId.get(current.parent);
    }
    if (current && !kept.has(current.id)) {
      continue;
    }
    for (const link of chain) {
      kept.add(link.id);
    }
    matched++;
  }

  return { kept, matched };
}

/**
 * Says how many nodes a filtered view matched, so an empty result reads as
 * empty rather than as a blank tree.
 * @param {number} matched - How many nodes matched.
 * @param {number} total - How many nodes the trace holds.
 * @param {string} [text] - The text filter.
 * @param {string} [component] - The component filter.
 * @returns {string} The line.
 */
function describeMatches(matched, total, text, component) {
  const one = matched === 1;
  let line = `${matched} of ${total} node${total === 1 ? '' : 's'} `;
  if (text) {
    line += `${one ? 'matches' : 'match'} ${JSON.stringify(text)}${component ? ` in ${component}` : ''}`;
  } else {
    line += `${one ? 'belongs' : 'belong'} to ${component}`;
  }
  return matched === 0 ? `${line}, so there is nothing to show.` : line;
}

/**
 * Renders a whole trace as a causal tree, with a determinism summary.
 * @param {object} trace - The trace.
 * @param {object} [options] - Rendering options.
 * @param {number} [options.maxRoots] - How many causal roots to render, counted after filtering.
 * @param {string} [options.filter] - Keep only the branches with a node whose line contains this text (any case).
 * @param {string} [options.component] - Keep only the branches with a node that belongs to this component.
 * @returns {string} The rendered trace.
 */
export function formatTrace(trace, options = {}) {
  const out = [];
  const selection = options.filter || options.component ? selectNodes(trace, options.filter, options.component) : null;
  const kept = selection ? selection.kept : null;
  const roots = rootNodes(trace).filter((node) => !kept || kept.has(node.id));
  const children = groupChildren(trace);
  const seen = new Set();
  const maxRoots = options.maxRoots || roots.length;

  out.push(`Trace ${trace.id}  ·  ${trace.nodes.length} nodes  ·  recorded ${trace.createdAt || 'unknown'}`);
  if (trace.meta && trace.meta.url) {
    out.push(`  ${trace.meta.url}`);
  }
  if (selection) {
    out.push(describeMatches(selection.matched, trace.nodes.length, options.filter, options.component));
    if (selection.matched === 0 && options.component) {
      // A misspelt component name is the likely cause, so say which ones exist.
      const names = [...new Set(trace.nodes.map((node) => node.component).filter((name) => typeof name === 'string'))];
      out.push(
        names.length > 0
          ? `Components in this trace: ${names.sort().join(', ')}`
          : 'No node in this trace belongs to a component.',
      );
    }
  }
  out.push('');

  const shown = roots.slice(0, maxRoots);
  shown.forEach((root, index) => {
    renderSubtree(root, children, '', true, out, seen, kept);
    if (index < shown.length - 1) {
      out.push('');
    }
  });

  if (roots.length > shown.length) {
    out.push('', `… ${roots.length - shown.length} more root${roots.length - shown.length === 1 ? '' : 's'} not shown`);
  }

  const violations = findContractViolations(trace);
  if (violations.length > 0) {
    out.push('', 'Contract violations observed during this trace:');
    for (const violation of violations) {
      out.push(`  ⚠ ${formatViolation(violation)}`);
    }
  }

  out.push('', formatDeterminism(trace));
  return out.join('\n');
}

/**
 * Renders a trace's determinism verdict and, when relevant, why it was
 * downgraded.
 * @param {object} trace - The trace.
 * @returns {string} The summary.
 */
export function formatDeterminism(trace) {
  const determinism = trace.determinism || { status: Determinism.DETERMINISTIC, reasons: [] };
  if (determinism.status === Determinism.DETERMINISTIC) {
    if (trace.redacted) {
      return `Determinism: partially verifiable — replay skips withheld values and cannot fully verify this trace as a regression test.\n  • redacted: ${(trace.redactions || []).join(', ')}`;
    }
    return 'Determinism: deterministic — this trace can be exported as a regression test.';
  }

  const lines = ['Determinism: best-effort — this trace cannot be replayed faithfully.'];
  for (const entry of determinism.reasons || []) {
    lines.push(`  • ${entry.reason}${entry.detail ? `: ${entry.detail}` : ''}`);
    const description = REASON_DESCRIPTIONS[entry.reason];
    if (description) {
      lines.push(`    ${description}`);
    }
  }
  if (trace.redacted) {
    lines.push(`  • redacted: ${(trace.redactions || []).join(', ')}`);
  }
  return lines.join('\n');
}

/**
 * Summarises a trace for a listing row.
 * @param {object} trace - The trace.
 * @returns {{id: string, events: number, components: number, status: string, createdAt: string}}
 */
export function summarizeTrace(trace) {
  const nodes = trace.nodes || [];
  const components = new Set();
  let events = 0;

  for (const node of nodes) {
    if (node.component) {
      components.add(node.component);
    }
    if (node.type === TraceNodeType.EVENT || node.type === TraceNodeType.NAVIGATION) {
      events++;
    }
  }

  return {
    id: trace.id,
    events,
    components: components.size,
    status: (trace.determinism && trace.determinism.status) || Determinism.DETERMINISTIC,
    createdAt: trace.createdAt,
  };
}
