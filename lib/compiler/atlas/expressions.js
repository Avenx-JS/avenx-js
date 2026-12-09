/**
 * @file expressions.js
 * @description Pure expression analysis for Atlas: resolves scanned references
 * into reads, writes, calls, and explicit unresolved records without mutating a
 * model directly.
 * @module lib/compiler/atlas/expressions
 */

import { AtlasEdgeKind, AtlasNodeKind, UnresolvedReason, nodeId } from './AppModel.js';
import { COLLECTION_METHODS, ELEMENT_METHODS, formatPath, resolveReference, scanReferences } from './resolve.js';
import { findDeferredWrites, findIrreversibleEffects } from '../rewind/effects.js';

/**
 * Maps a resolved target descriptor to a node id.
 * @param {object} target - `{kind, owner, name}` from resolveReference.
 * @returns {string} The node id.
 */
export function targetId(target) {
  if (target.kind === AtlasNodeKind.BRIDGE) {
    return nodeId(AtlasNodeKind.BRIDGE, null, target.name);
  }
  return nodeId(target.kind, target.owner, target.name);
}

/**
 * Builds the per-expression resolution scope, including local bindings and
 * collection/element aliases.
 * @param {object} baseScope - The caller's resolution scope.
 * @param {Iterable<string>} locals - Names bound inside the scanned body.
 * @param {Array<object>} localAliases - Alias descriptors from `scanReferences`.
 * @param {Iterable<string>} [extraLocals] - Names bound outside the body span.
 * @returns {object} The extended resolution scope.
 */
function buildExpressionScope(baseScope, locals, localAliases, extraLocals) {
  // The names this body binds are only known after scanning it, so the scope
  // used for resolution is the caller's scope plus those. Without this every
  // parameter and `const` would be reported as an unknown identifier.
  // `extraLocals` carries bindings declared outside the scanned text, which is
  // how a bridge action's parameter list reaches the analysis of its body.
  const bound = new Set(locals);
  for (const name of extraLocals || []) bound.add(name);
  const scope = { ...baseScope, locals: bound, aliases: new Map() };

  for (const alias of localAliases || []) {
    const resolution = resolveReference(
      { kind: 'read', root: alias.root, segments: alias.segments, dynamic: false, text: alias.name },
      scope,
    );
    if (!resolution.target) continue;
    // `items.find(...)` yields an element; `items.filter(...)` yields a
    // collection. Either way the trailing method is not part of the path.
    const resolvedPath = [...resolution.path];
    const last = resolvedPath[resolvedPath.length - 1];
    if (ELEMENT_METHODS.has(last)) {
      resolvedPath.pop();
      resolvedPath.push('[]');
    } else if (COLLECTION_METHODS.has(last)) {
      resolvedPath.pop();
    }
    scope.aliases.set(alias.name, { target: resolution.target, path: resolvedPath });
  }

  return scope;
}

/**
 * Resolves one reference and appends the resulting edge or unresolved record
 * into the categorized result buckets.
 * @param {object} ref - The scanned reference.
 * @param {string} kind - The initial edge kind.
 * @param {object} scope - The resolution scope.
 * @param {string} from - The owning expression site node id.
 * @param {object} loc - `{file, line, column?}` of the site.
 * @param {Function|undefined} getNodeKind - Optional `(id) => string|undefined` lookup.
 * @param {{reads: object[], writes: object[], calls: object[], edges: object[], unresolved: object[]}} buckets - Output collections.
 * @returns {void}
 */
function recordResolvedRef(ref, kind, scope, from, loc, getNodeKind, buckets) {
  const resolution = resolveReference(ref, scope);

  if (resolution.unresolved) {
    // A built-in method that resolved to nothing is not a finding: `push`
    // was already recorded as a write to its receiver.
    if (!ref.builtinMethod) {
      buckets.unresolved.push({
        reason: resolution.unresolved.reason,
        expr: resolution.unresolved.expr,
        name: resolution.unresolved.name,
        owner: from,
        loc,
      });
    }
    return;
  }

  if (!resolution.target) return;

  if (ref.dynamic) {
    buckets.unresolved.push({
      reason: UnresolvedReason.DYNAMIC_MEMBER,
      expr: ref.text,
      owner: from,
      loc,
    });
  }

  const to = targetId(resolution.target);
  const targetKind = getNodeKind ? getNodeKind(to) : undefined;

  // Only a callable target can be invoked. A chain that ends on state and is
  // called is something Atlas cannot follow, and says so.
  let edgeKind = kind;
  if (
    kind === AtlasEdgeKind.INVOKES &&
    targetKind &&
    targetKind !== AtlasNodeKind.ACTION &&
    targetKind !== AtlasNodeKind.INJECT
  ) {
    if (ref.builtinMethod) return;
    edgeKind = AtlasEdgeKind.READS;
  }

  const edge = {
    from,
    to,
    kind: edgeKind,
    confidence: resolution.confidence,
    loc,
    ...(resolution.path.length > 0 ? { path: formatPath(resolution.path) } : {}),
  };

  buckets.edges.push(edge);
  if (edgeKind === AtlasEdgeKind.READS) buckets.reads.push(edge);
  else if (edgeKind === AtlasEdgeKind.WRITES) buckets.writes.push(edge);
  else if (edgeKind === AtlasEdgeKind.INVOKES) buckets.calls.push(edge);
}

/**
 * Analyses one expression or body and returns the edges and unresolved entries
 * it implies.
 *
 * Shared by every expression site — computed, action, resource, template
 * binding, event handler, bridge member — so that a read means the same thing
 * wherever it was written.
 * @param {object} options - The analysis site.
 * @param {string} options.from - The node id the expression belongs to.
 * @param {string} options.code - The expression source.
 * @param {object} options.scope - The resolution scope.
 * @param {object} options.loc - `{file, line, column}` of the site.
 * @param {Iterable<string>} [options.extraLocals] - Names bound outside the body.
 * @param {boolean} [options.writeBack] - Treat reads as read-and-write, for
 *   two-way bindings.
 * @param {Function} [options.getNodeKind] - Optional `(id) => string|undefined` lookup.
 * @returns {{reads: object[], writes: object[], calls: object[], edges: object[], unresolved: object[]}}
 *   Categorized edges, scan-ordered edges, and unresolved entries.
 */
export function analyzeExpression(options) {
  const { from, code, loc, writeBack, extraLocals, getNodeKind } = options;
  const buckets = { reads: [], writes: [], calls: [], edges: [], unresolved: [] };
  if (!code || !code.trim()) return buckets;

  const { references, aliases, localAliases, locals, notes } = scanReferences(code);
  const scope = buildExpressionScope(options.scope, locals, localAliases, extraLocals);

  for (const note of notes) {
    buckets.unresolved.push({ reason: note.reason, expr: note.expr, owner: from, loc });
  }

  for (const ref of references) {
    if (ref.kind === 'invoke') {
      recordResolvedRef(ref, AtlasEdgeKind.INVOKES, scope, from, loc, getNodeKind, buckets);
    } else if (ref.kind === 'write') {
      recordResolvedRef(ref, AtlasEdgeKind.WRITES, scope, from, loc, getNodeKind, buckets);
      if (ref.alsoReads) {
        recordResolvedRef({ ...ref, kind: 'read' }, AtlasEdgeKind.READS, scope, from, loc, getNodeKind, buckets);
      }
    } else {
      recordResolvedRef(ref, AtlasEdgeKind.READS, scope, from, loc, getNodeKind, buckets);
      if (writeBack) {
        recordResolvedRef({ ...ref, kind: 'write' }, AtlasEdgeKind.WRITES, scope, from, loc, getNodeKind, buckets);
      }
    }
  }

  // `const { items } = cart` reads cart.items as surely as `cart.items` does.
  for (const alias of aliases) {
    recordResolvedRef(
      {
        kind: 'read',
        root: alias.root,
        segments: [...alias.segments, alias.member],
        dynamic: false,
        text: `${alias.root}.${alias.member}`,
      },
      AtlasEdgeKind.READS,
      scope,
      from,
      loc,
      getNodeKind,
      buckets,
    );
  }

  return buckets;
}

/**
 * Applies an expression analysis result to an explicit sink.
 * @param {object} sink - `{addEdge, addUnresolved}` callbacks.
 * @param {Function} sink.addEdge - Records a resolved edge.
 * @param {Function} sink.addUnresolved - Records an unresolved entry.
 * @param {{edges: object[], unresolved: object[]}} result - Output from `analyzeExpression`.
 * @returns {void}
 */
export function applyExpressionAnalysis(sink, result) {
  for (const entry of result.unresolved) {
    sink.addUnresolved(entry);
  }
  for (const edge of result.edges) {
    sink.addEdge(edge);
  }
}

/**
 * Records what a rewind of an atomic action could not undo.
 *
 * Scanned here, where the body is in hand, rather than in the diagnostics
 * pass: the findings are a few objects per atomic action, and keeping them on
 * the node means the diagnostic never has to re-read a file the compiler has
 * already read — and means the cached fragment carries them too.
 *
 * Only atomic actions are scanned. An ordinary action has nothing to report,
 * because nothing is claiming its effects will be undone.
 * @param {object|undefined} node - The action node.
 * @param {string} body - The action body source.
 * @param {number} baseLine - The line the body starts on in its file.
 * @returns {void}
 */
export function recordRewindEffects(node, body, baseLine) {
  if (!node || !node.atomic) return;

  const irreversible = findIrreversibleEffects(body, { baseLine });
  const deferred = findDeferredWrites(body, { baseLine });
  if (irreversible.length > 0) {
    node.irreversible = irreversible;
  }
  if (deferred.length > 0) {
    node.deferred = deferred;
  }
}
