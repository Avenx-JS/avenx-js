/**
 * @file emit.js
 * @description The expression code generator's node dispatcher and per-node emitters.
 *
 * Every function here takes an AST node, the names bound by enclosing arrow
 * parameters and the original source, and returns JavaScript source. None of
 * them parses, and none of them keeps state between calls: the only mode they
 * read is the ambient flag {@link module:lib/compiler/codegen/scope.withAmbientMode}
 * sets for the duration of one compile.
 *
 * This is where the build-time half of the security boundary is decided. A
 * restricted global, and a forbidden key written statically -- as a member
 * read, a method call, an object-literal key or an assignment target -- is
 * refused here with an {@link ExpressionCodegenError}. A key that is computed
 * is emitted through the runtime primitives instead, which apply the same check
 * to the resolved string, so `x['const' + 'ructor']` and `x.constructor` meet
 * one gate either way.
 *
 * The dispatcher lives with the emitters it dispatches to: each of them recurses
 * back into {@link emit}, so splitting them apart would be a circular import.
 * @module lib/compiler/codegen/emit
 */

import { RESTRICTED_GLOBALS, FORBIDDEN_KEYS, DYNAMIC_CODE_GLOBALS } from '../../core/expression/ops.js';
import {
  Bound,
  DIRECT_BINARY,
  DIRECT_UNARY,
  ExpressionCodegenError,
  RUNTIME_BINDINGS,
  describe,
  emitLiteral,
  identifierBindings,
  isAmbientMode,
  quote,
} from './scope.js';

/**
 * Generates JavaScript for one AST node.
 * @param {object} node - The AST node.
 * @param {Bound|null} bound - Names bound by enclosing arrow parameters.
 * @param {string} source - The original expression, for error messages.
 * @returns {string} JavaScript source for the node's value.
 * @throws {ExpressionCodegenError} When the node is refused or unsupported.
 */
export function emit(node, bound, source) {
  const B = RUNTIME_BINDINGS;

  switch (node.type) {
    case 'Literal':
      return emitLiteral(node.value);

    case 'Identifier': {
      if (bound && bound.has(node.name)) {
        return node.name;
      }
      // A restricted global can never resolve in a template, so refusing here
      // turns a runtime sandbox violation into a build error that names the
      // file and the line. An action body may name one; only the dynamic-code
      // constructors stay refused there.
      if (isAmbientMode() ? DYNAMIC_CODE_GLOBALS.has(node.name) : RESTRICTED_GLOBALS.has(node.name)) {
        throw new ExpressionCodegenError(
          isAmbientMode()
            ? `"${node.name}" constructs code from a string and cannot be used in an action body.`
            : `"${node.name}" is a restricted global and cannot be used in a template expression. ` +
                'Move the browser API into a component action and call that instead.',
          source,
        );
      }
      return `${identifierBindings().get}(${B.scope}, ${quote(node.name)})`;
    }

    case 'TemplateLiteral': {
      let out = '""';
      for (let i = 0; i < node.quasis.length; i++) {
        if (node.quasis[i] !== '') {
          out += ` + ${JSON.stringify(node.quasis[i])}`;
        }
        if (i < node.expressions.length) {
          out += ` + String(${emit(node.expressions[i], bound, source)})`;
        }
      }
      return `(${out})`;
    }

    case 'ArrayLiteral': {
      const items = node.elements.map((element) =>
        element.type === 'Spread'
          ? `...${emit(element.argument, bound, source)}`
          : emit(element, bound, source),
      );
      return `[${items.join(', ')}]`;
    }

    case 'ObjectLiteral': {
      const parts = [];
      for (const property of node.properties) {
        if (property.kind === 'spread') {
          parts.push(`...${emit(property.value, bound, source)}`);
          continue;
        }
        const value = emit(property.value, bound, source);
        if (property.key.computed) {
          // A computed key never sets the prototype, but the interpreter
          // refused a forbidden one outright and that behaviour is preserved.
          parts.push(`[${B.key}(${emit(property.key.node, bound, source)})]: ${value}`);
          continue;
        }
        const name = String(property.key.node.value);
        if (FORBIDDEN_KEYS.has(name)) {
          throw new ExpressionCodegenError(
            `Defining property "${name}" is blocked for security reasons.`,
            source,
          );
        }
        parts.push(`${quote(name)}: ${value}`);
      }
      return `({${parts.join(', ')}})`;
    }

    case 'Member': {
      const object = emit(node.object, bound, source);
      const key = node.computed
        ? emit(node.property, bound, source)
        : quote(node.property.value);
      if (!node.computed && FORBIDDEN_KEYS.has(String(node.property.value))) {
        throw new ExpressionCodegenError(
          `Access to property "${node.property.value}" is blocked for security reasons.`,
          source,
        );
      }
      return `${B.read}(${object}, ${key}, ${node.optional ? 'true' : 'false'})`;
    }

    case 'Chain':
      return emitChain(node.expression, bound, source);

    case 'Call':
      return emitCall(node, bound, source);

    case 'New': {
      const args = emitArguments(node.args, bound, source);
      return `${B.construct}(${emit(node.callee, bound, source)}, ${args}, ${quote(describe(node.callee))})`;
    }

    case 'Unary': {
      if (node.operator === 'typeof' && node.argument.type === 'Identifier' && !(bound && bound.has(node.argument.name))) {
        return `${identifierBindings().typeofName}(${B.scope}, ${quote(node.argument.name)})`;
      }
      const argument = emit(node.argument, bound, source);
      if (node.operator === 'typeof') {
        return `(typeof ${argument})`;
      }
      if (DIRECT_UNARY.has(node.operator)) {
        return `(${node.operator === 'void' ? 'void ' : node.operator}${argument})`;
      }
      throw new ExpressionCodegenError(`Unsupported operator "${node.operator}"`, source);
    }

    case 'Binary': {
      const left = emit(node.left, bound, source);
      const right = emit(node.right, bound, source);
      if (node.operator === 'in') {
        return `${B.hasIn}(${left}, ${right})`;
      }
      if (DIRECT_BINARY.has(node.operator)) {
        return `(${left} ${node.operator} ${right})`;
      }
      throw new ExpressionCodegenError(`Unsupported operator "${node.operator}"`, source);
    }

    case 'Logical':
      return `(${emit(node.left, bound, source)} ${node.operator} ${emit(node.right, bound, source)})`;

    case 'Conditional':
      return `(${emit(node.test, bound, source)} ? ${emit(node.consequent, bound, source)} : ${emit(node.alternate, bound, source)})`;

    case 'Assignment':
      return emitAssignment(node, bound, source);

    case 'Update':
      return emitUpdate(node, bound, source);

    case 'Arrow': {
      const inner = new Bound(bound, node.params);
      const body = emit(node.body, inner, source);
      return `((${node.params.join(', ')}) => ${body})`;
    }

    case 'Sequence':
      return `(${node.expressions.map((expression) => emit(expression, bound, source)).join(', ')})`;

    case 'Spread':
      throw new ExpressionCodegenError('A spread element is not valid here', source);

    default:
      throw new ExpressionCodegenError(`Unsupported expression node "${node.type}"`, source);
  }
}

/**
 * Emits an argument list, including spreads.
 * @param {object[]} args - Argument nodes.
 * @param {Bound|null} bound - Enclosing bindings.
 * @param {string} source - The original expression.
 * @returns {string} An array literal of the arguments.
 * @throws {ExpressionCodegenError} When an argument is refused or unsupported.
 */
export function emitArguments(args, bound, source) {
  const parts = args.map((arg) =>
    arg.type === 'Spread' ? `...${emit(arg.argument, bound, source)}` : emit(arg, bound, source),
  );
  return `[${parts.join(', ')}]`;
}

/**
 * Emits a member key, refusing a forbidden one written statically.
 * @param {object} node - The Member node whose key is wanted.
 * @param {Bound|null} bound - Enclosing bindings.
 * @param {string} source - The original expression.
 * @returns {string} JavaScript source for the key.
 * @throws {ExpressionCodegenError} When a static key is forbidden.
 */
export function emitMemberKey(node, bound, source) {
  if (node.computed) {
    return emit(node.property, bound, source);
  }
  if (FORBIDDEN_KEYS.has(String(node.property.value))) {
    throw new ExpressionCodegenError(
      `Access to property "${node.property.value}" is blocked for security reasons.`,
      source,
    );
  }
  return quote(node.property.value);
}

/**
 * Emits an optional chain as one expression.
 *
 * `?.` short-circuits the chain it belongs to, not merely the link that carries
 * it: when `user` is nullish, `user?.profile.name` is `undefined` because the
 * `name` read never happens. Emitting each link on its own cannot say that --
 * `axRead(axRead(user, "profile", true), "name", false)` still performs the
 * second read, on `undefined`, and throws. So a chain is emitted as one body
 * that returns at the link which short-circuits, leaving every link after it
 * unevaluated, arguments included.
 * @param {object} node - The outermost node of the chain.
 * @param {Bound|null} bound - Enclosing bindings.
 * @param {string} source - The original expression.
 * @returns {string} JavaScript source for the chain's value.
 * @throws {ExpressionCodegenError} When a link is refused or unsupported.
 */
export function emitChain(node, bound, source) {
  const B = RUNTIME_BINDINGS;

  // Walked from the outside in, so the links come out in evaluation order with
  // the chain's root -- the part that is not itself a link -- left over.
  const links = [];
  let root = node;
  for (;;) {
    if (root.type === 'Member') {
      links.unshift({ member: root, call: null });
      root = root.object;
      continue;
    }
    if (root.type === 'Call') {
      if (root.callee.type === 'Member') {
        links.unshift({ member: root.callee, call: root });
        root = root.callee.object;
      } else {
        links.unshift({ member: null, call: root });
        root = root.callee;
      }
      continue;
    }
    break;
  }

  const skip = (name) => `if (${name} === null || ${name} === undefined) return undefined;`;
  const steps = [`let $v = ${emit(root, bound, source)};`];

  for (const { member, call } of links) {
    if (!member) {
      if (call.optional) steps.push(skip('$v'));
      steps.push(
        `$v = ${B.call}($v, undefined, ${emitArguments(call.args, bound, source)}, ${quote(describe(call.callee))});`,
      );
      continue;
    }

    if (member.optional) steps.push(skip('$v'));
    const key = emitMemberKey(member, bound, source);
    const optional = member.optional ? 'true' : 'false';

    if (!call) {
      steps.push(`$v = ${B.read}($v, ${key}, ${optional});`);
      continue;
    }

    // The receiver is read once and used twice -- as the object of the member
    // read and as `this` -- so it is bound before either.
    const description = quote(
      member.computed
        ? `${describe(member.object)}[…]`
        : `${describe(member.object)}.${member.property.value}`,
    );
    const inner = [`const $o = $v;`, `const $f = ${B.read}($o, ${key}, ${optional});`];
    if (call.optional) inner.push(skip('$f'));
    inner.push(`$v = ${B.call}($f, $o, ${emitArguments(call.args, bound, source)}, ${description});`);
    steps.push(`{ ${inner.join(' ')} }`);
  }

  return `(() => { ${steps.join(' ')} return $v; })()`;
}

/**
 * Emits a call, preserving the receiver for a method call.
 *
 * The receiver has to be evaluated once and used twice — as the object of the
 * member read and as `this` — so a method call binds it to a temporary rather
 * than emitting the object expression twice, which would run its side effects
 * twice.
 * @param {object} node - The Call node.
 * @param {Bound|null} bound - Enclosing bindings.
 * @param {string} source - The original expression.
 * @returns {string} JavaScript source for the call.
 * @throws {ExpressionCodegenError} When the callee or an argument is refused.
 */
export function emitCall(node, bound, source) {
  const B = RUNTIME_BINDINGS;
  const { callee } = node;
  const args = emitArguments(node.args, bound, source);

  if (callee.type === 'Member') {
    const object = emit(callee.object, bound, source);
    const key = callee.computed
      ? emit(callee.property, bound, source)
      : quote(callee.property.value);
    if (!callee.computed && FORBIDDEN_KEYS.has(String(callee.property.value))) {
      throw new ExpressionCodegenError(
        `Access to property "${callee.property.value}" is blocked for security reasons.`,
        source,
      );
    }
    const description = quote(
      callee.computed ? `${describe(callee.object)}[…]` : `${describe(callee.object)}.${callee.property.value}`,
    );

    // `(o => …)(object)` keeps the receiver in one evaluation. The optional
    // chain short-circuits before the read, exactly as `?.` does.
    const short = callee.optional ? '$o === null || $o === undefined ? undefined : ' : '';
    const inner = `${B.call}(${B.read}($o, ${key}, ${callee.optional ? 'true' : 'false'}), $o, ${args}, ${description})`;
    const called = node.optional
      ? `(($f) => $f === null || $f === undefined ? undefined : ${B.call}($f, $o, ${args}, ${description}))(${B.read}($o, ${key}, ${callee.optional ? 'true' : 'false'}))`
      : inner;
    return `(($o) => ${short}${called})(${object})`;
  }

  const fn = emit(callee, bound, source);
  const description = quote(describe(callee));
  if (node.optional) {
    return `(($f) => $f === null || $f === undefined ? undefined : ${B.call}($f, undefined, ${args}, ${description}))(${fn})`;
  }
  return `${B.call}(${fn}, undefined, ${args}, ${description})`;
}

/**
 * Emits an assignment, routing writes through the guarded primitives.
 * @param {object} node - The Assignment node.
 * @param {Bound|null} bound - Enclosing bindings.
 * @param {string} source - The original expression.
 * @returns {string} JavaScript source for the assignment.
 * @throws {ExpressionCodegenError} When a static target key is forbidden.
 */
export function emitAssignment(node, bound, source) {
  const B = RUNTIME_BINDINGS;
  const { target, operator } = node;
  const value = emit(node.value, bound, source);

  if (target.type === 'Identifier') {
    if (bound && bound.has(target.name)) {
      // A lambda parameter is an ordinary JavaScript binding.
      return `(${target.name} ${operator} ${value})`;
    }
    const name = quote(target.name);
    const ids = identifierBindings();
    const current = `${ids.get}(${B.scope}, ${name})`;
    if (operator === '=') {
      return `${ids.set}(${B.scope}, ${name}, ${value})`;
    }
    if (operator === '&&=') {
      return `(($c) => $c ? ${ids.set}(${B.scope}, ${name}, ${value}) : $c)(${current})`;
    }
    if (operator === '||=') {
      return `(($c) => $c ? $c : ${ids.set}(${B.scope}, ${name}, ${value}))(${current})`;
    }
    if (operator === '??=') {
      return `(($c) => $c !== null && $c !== undefined ? $c : ${ids.set}(${B.scope}, ${name}, ${value}))(${current})`;
    }
    return `${ids.set}(${B.scope}, ${name}, (${current} ${operator.slice(0, -1)} ${value}))`;
  }

  const object = emit(target.object, bound, source);
  const key = target.computed ? emit(target.property, bound, source) : quote(target.property.value);
  if (!target.computed && FORBIDDEN_KEYS.has(String(target.property.value))) {
    throw new ExpressionCodegenError(
      `Writing to property "${target.property.value}" is blocked for security reasons.`,
      source,
    );
  }

  // Object and key are each evaluated once and reused, so `a[i++] += 1` does
  // not advance `i` twice.
  const current = `${B.read}($o, $k, false)`;
  if (operator === '=') {
    return `(($o, $k) => ${B.write}($o, $k, ${value}))(${object}, ${key})`;
  }
  if (operator === '&&=') {
    return `(($o, $k) => { const $c = ${current}; return $c ? ${B.write}($o, $k, ${value}) : $c; })(${object}, ${key})`;
  }
  if (operator === '||=') {
    return `(($o, $k) => { const $c = ${current}; return $c ? $c : ${B.write}($o, $k, ${value}); })(${object}, ${key})`;
  }
  if (operator === '??=') {
    return `(($o, $k) => { const $c = ${current}; return $c !== null && $c !== undefined ? $c : ${B.write}($o, $k, ${value}); })(${object}, ${key})`;
  }
  return `(($o, $k) => ${B.write}($o, $k, (${current} ${operator.slice(0, -1)} ${value})))(${object}, ${key})`;
}

/**
 * Emits `++` / `--`, preserving prefix and postfix value semantics.
 * @param {object} node - The Update node.
 * @param {Bound|null} bound - Enclosing bindings.
 * @param {string} source - The original expression.
 * @returns {string} JavaScript source for the update.
 * @throws {ExpressionCodegenError} When a static target key is forbidden.
 */
export function emitUpdate(node, bound, source) {
  const B = RUNTIME_BINDINGS;
  const { argument, operator, prefix } = node;
  const delta = operator === '++' ? '+ 1' : '- 1';

  if (argument.type === 'Identifier') {
    if (bound && bound.has(argument.name)) {
      return `(${prefix ? `${operator}${argument.name}` : `${argument.name}${operator}`})`;
    }
    const name = quote(argument.name);
    const ids = identifierBindings();
    return (
      `(($c) => { const $n = $c ${delta}; ${ids.set}(${B.scope}, ${name}, $n); return ${prefix ? '$n' : '$c'}; })` +
      `(Number(${ids.get}(${B.scope}, ${name})))`
    );
  }

  const object = emit(argument.object, bound, source);
  const key = argument.computed ? emit(argument.property, bound, source) : quote(argument.property.value);
  if (!argument.computed && FORBIDDEN_KEYS.has(String(argument.property.value))) {
    throw new ExpressionCodegenError(
      `Writing to property "${argument.property.value}" is blocked for security reasons.`,
      source,
    );
  }
  return (
    `(($o, $k) => { const $c = Number(${B.read}($o, $k, false)); const $n = $c ${delta}; ` +
    `${B.write}($o, $k, $n); return ${prefix ? '$n' : '$c'}; })(${object}, ${key})`
  );
}
