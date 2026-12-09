/**
 * @file expressions.js
 * @description Scans and resolves expressions into Atlas read, write, invoke, and unresolved records.
 * @module lib/compiler/atlas/expressions
 */

import { AtlasEdgeKind, AtlasNodeKind, UnresolvedReason, nodeId } from './AppModel.js';
import {
  COLLECTION_METHODS,
  ELEMENT_METHODS,
  formatPath,
  resolveReference,
  scanReferences,
} from './resolve.js';

/**
 * Maps a resolved target descriptor to a node id.
 * @param {object} target - `{kind, owner, name}` from resolveReference.
 * @returns {string} The node id.
 */
function targetId(target) {
  if (target.kind === AtlasNodeKind.BRIDGE) {
    return nodeId(AtlasNodeKind.BRIDGE, null, target.name);
  }
  return nodeId(target.kind, target.owner, target.name);
}

/**
 * Records the edges one scanned expression implies.
 *
 * Shared by every expression site — computed, action, resource, template
 * binding, event handler, bridge member — so that a read means the same thing
 * wherever it was written.
 * @param {object} model - The AppModel being built.
 * @param {object} options - The analysis site.
 * @param {string} options.from - The node id the expression belongs to.
 * @param {string} options.code - The expression source.
 * @param {object} options.scope - The resolution scope.
 * @param {object} options.loc - `{file, line, column}` of the site.
 * @param {Array<string>} [options.extraLocals] - Bindings declared outside the scanned text.
 * @param {boolean} [options.writeBack] - Treat reads as read-and-write, for
 *   two-way bindings.
 * @returns {void}
 */
export function analyzeExpression(model, options) {
  const { from, code, loc, writeBack } = options;
  if (!code || !code.trim()) return;

  const { references, aliases, localAliases, locals, notes } = scanReferences(code);

  // The names this body binds are only known after scanning it, so the scope
  // used for resolution is the caller's scope plus those. Without this every
  // parameter and `const` would be reported as an unknown identifier.
  // `extraLocals` carries bindings declared outside the scanned text, which is
  // how a bridge action's parameter list reaches the analysis of its body.
  const bound = new Set(locals);
  for (const name of options.extraLocals || []) bound.add(name);
  const scope = { ...options.scope, locals: bound, aliases: new Map() };

  for (const alias of localAliases || []) {
    const resolution = resolveReference(
      { kind: 'read', root: alias.root, segments: alias.segments, dynamic: false, text: alias.name },
      scope,
    );
    if (!resolution.target) continue;
    // `items.find(...)` yields an element; `items.filter(...)` yields a
    // collection. Either way the trailing method is not part of the path.
    const path = [...resolution.path];
    const last = path[path.length - 1];
    if (ELEMENT_METHODS.has(last)) {
      path.pop();
      path.push('[]');
    } else if (COLLECTION_METHODS.has(last)) {
      path.pop();
    }
    scope.aliases.set(alias.name, { target: resolution.target, path });
  }

  for (const note of notes) {
    model.addUnresolved({ reason: note.reason, expr: note.expr, owner: from, loc });
  }

  /**
   * Records one resolved relationship.
   * @param {object} ref - The scanned reference.
   * @param {string} kind - The edge kind.
   * @returns {void}
   */
  const record = (ref, kind) => {
    const resolution = resolveReference(ref, scope);

    if (resolution.unresolved) {
      // A built-in method that resolved to nothing is not a finding: `push`
      // was already recorded as a write to its receiver.
      if (!ref.builtinMethod) {
        model.addUnresolved({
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
      model.addUnresolved({
        reason: UnresolvedReason.DYNAMIC_MEMBER,
        expr: ref.text,
        owner: from,
        loc,
      });
    }

    const to = targetId(resolution.target);
    const node = model.getNode(to);

    // Only a callable target can be invoked. A chain that ends on state and is
    // called is something Atlas cannot follow, and says so.
    let edgeKind = kind;
    if (
      kind === AtlasEdgeKind.INVOKES &&
      node &&
      node.kind !== AtlasNodeKind.ACTION &&
      node.kind !== AtlasNodeKind.INJECT
    ) {
      if (ref.builtinMethod) return;
      edgeKind = AtlasEdgeKind.READS;
    }

    model.addEdge({
      from,
      to,
      kind: edgeKind,
      confidence: resolution.confidence,
      loc,
      ...(resolution.path.length > 0 ? { path: formatPath(resolution.path) } : {}),
    });
  };

  for (const ref of references) {
    if (ref.kind === 'invoke') {
      record(ref, AtlasEdgeKind.INVOKES);
    } else if (ref.kind === 'write') {
      record(ref, AtlasEdgeKind.WRITES);
      if (ref.alsoReads) record({ ...ref, kind: 'read' }, AtlasEdgeKind.READS);
    } else {
      record(ref, AtlasEdgeKind.READS);
      if (writeBack) record({ ...ref, kind: 'write' }, AtlasEdgeKind.WRITES);
    }
  }

  // `const { items } = cart` reads cart.items as surely as `cart.items` does.
  for (const alias of aliases) {
    record(
      {
        kind: 'read',
        root: alias.root,
        segments: [...alias.segments, alias.member],
        dynamic: false,
        text: `${alias.root}.${alias.member}`,
      },
      AtlasEdgeKind.READS,
    );
  }
}
