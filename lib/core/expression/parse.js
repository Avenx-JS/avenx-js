/**
 * @file parse.js
 * @description The syntactic half of Avenx's template expression parser.
 *
 * Consumes the token stream produced by
 * {@link module:lib/core/expression/tokenizer} and builds the AST used by
 * {@link module:lib/core/expression/evaluator} and
 * {@link module:lib/compiler/codegen/expression}.
 * @module lib/core/expression/parse
 */

import {
  ExpressionParseError,
  BINARY_PRECEDENCE,
  ASSIGNMENT_OPERATORS,
  LITERAL_KEYWORDS,
  UNARY_OPERATORS,
  RESERVED_KEYWORDS,
  tokenize,
  escapeLength,
  unescapeChar,
  findHoleEnd,
} from './tokenizer.js';

/**
 * A recursive-descent parser over a token stream.
 */
export class Parser {
  /**
   * @param {string} source - The expression source.
   */
  constructor(source) {
    /** @type {string} */
    this.source = source;
    /** @type {Array<object>} */
    this.tokens = tokenize(source);
    /** @type {number} */
    this.index = 0;
    // Grouping affects operator syntax but does not add nodes to the public AST.
    this.parenthesized = new WeakSet();
  }

  /**
   * The token at the cursor.
   * @returns {object} The current token.
   */
  peek() {
    return this.tokens[this.index];
  }

  /**
   * Advances past the current token.
   * @returns {object} The token consumed.
   */
  next() {
    return this.tokens[this.index++];
  }

  /**
   * Whether the current token is a given punctuator.
   * @param {string} value - The punctuator.
   * @returns {boolean} True when it matches.
   */
  atPunct(value) {
    const token = this.peek();
    return token.type === 'punct' && token.value === value;
  }

  /**
   * Whether the current token is a given keyword.
   * @param {string} value - The keyword.
   * @returns {boolean} True when it matches.
   */
  atName(value) {
    const token = this.peek();
    return token.type === 'name' && token.value === value;
  }

  /**
   * Consumes a punctuator if present.
   * @param {string} value - The punctuator.
   * @returns {boolean} Whether it was consumed.
   */
  eat(value) {
    if (this.atPunct(value)) {
      this.index++;
      return true;
    }
    return false;
  }

  /**
   * Consumes a punctuator, or fails.
   * @param {string} value - The punctuator.
   * @throws {ExpressionParseError} When the token does not match.
   */
  expect(value) {
    if (!this.eat(value)) {
      const token = this.peek();
      throw new ExpressionParseError(
        `Expected "${value}" but found ${token.type === 'eof' ? 'end of expression' : `"${token.value}"`}`,
        token.start,
        this.source,
      );
    }
  }

  /**
   * Asserts the token stream is exhausted.
   * @throws {ExpressionParseError} When tokens remain.
   */
  expectEnd() {
    const token = this.peek();
    if (token.type !== 'eof') {
      throw new ExpressionParseError(`Unexpected "${token.value}"`, token.start, this.source);
    }
  }

  /**
   * Parses a full expression, including the comma operator.
   * @returns {object} The AST node.
   */
  parseExpressionStatement() {
    const first = this.parseAssignment();
    if (!this.atPunct(',')) {
      return first;
    }
    const expressions = [first];
    while (this.eat(',')) {
      expressions.push(this.parseAssignment());
    }
    return { type: 'Sequence', expressions };
  }

  /**
   * Parses an assignment, arrow function or conditional.
   * @returns {object} The AST node.
   */
  parseAssignment() {
    const arrow = this.tryParseArrow();
    if (arrow) {
      return arrow;
    }

    const left = this.parseConditional();
    const token = this.peek();
    if (token.type === 'punct' && ASSIGNMENT_OPERATORS.has(token.value)) {
      if (left.type !== 'Identifier' && left.type !== 'Member') {
        throw new ExpressionParseError('Invalid assignment target', token.start, this.source);
      }
      this.next();
      const right = this.parseAssignment();
      return { type: 'Assignment', operator: token.value, target: left, value: right };
    }
    return left;
  }

  /**
   * Attempts to parse an arrow function at the cursor.
   *
   * Speculative because `(a, b)` is ambiguous until `=>` is or is not found.
   * The cursor is restored when the guess is wrong, which is cheap: the token
   * stream is already materialised.
   * @returns {object|null} The arrow node, or null when this is not one.
   */
  tryParseArrow() {
    const start = this.index;

    // `x => …`
    const token = this.peek();
    if (
      token.type === 'name' &&
      !Object.prototype.hasOwnProperty.call(LITERAL_KEYWORDS, token.value) &&
      !RESERVED_KEYWORDS.has(token.value)
    ) {
      const after = this.tokens[this.index + 1];
      if (after && after.type === 'punct' && after.value === '=>') {
        this.next();
        this.next();
        return { type: 'Arrow', params: [token.value], body: this.parseArrowBody() };
      }
    }

    // `(a, b) => …`
    if (this.atPunct('(')) {
      const params = [];
      this.next();
      let valid = true;
      if (!this.atPunct(')')) {
        for (;;) {
          const param = this.peek();
          if (param.type !== 'name') {
            valid = false;
            break;
          }
          params.push(param.value);
          this.next();
          if (this.eat(',')) continue;
          break;
        }
      }
      if (valid && this.eat(')') && this.atPunct('=>')) {
        this.next();
        return { type: 'Arrow', params, body: this.parseArrowBody() };
      }
      this.index = start;
    }

    return null;
  }

  /**
   * Parses a parenthesised parameter name list.
   * @returns {string[]} The parameter names.
   */
  parseParameterList() {
    this.expect('(');
    const params = [];
    if (!this.atPunct(')')) {
      for (;;) {
        const param = this.next();
        if (param.type !== 'name') {
          throw new ExpressionParseError('Expected a parameter name', param.start, this.source);
        }
        params.push(param.value);
        if (this.eat(',')) continue;
        break;
      }
    }
    this.expect(')');
    return params;
  }

  /**
   * Parses an arrow function's body.
   *
   * A braced body is supported only when it is a single `return`; anything more
   * is a statement list, which belongs to the statement evaluator rather than
   * here.
   * @returns {object} The body expression.
   */
  parseArrowBody() {
    if (this.atPunct('{')) {
      this.next();
      if (this.atName('return')) {
        this.next();
        const value = this.parseAssignment();
        this.eat(';');
        this.expect('}');
        return value;
      }
      if (this.eat('}')) {
        return { type: 'Literal', value: undefined };
      }
      const token = this.peek();
      throw new ExpressionParseError(
        'An arrow function body must be an expression or a single return statement',
        token.start,
        this.source,
      );
    }
    return this.parseAssignment();
  }

  /**
   * Parses a conditional expression.
   * @returns {object} The AST node.
   */
  parseConditional() {
    const test = this.parseBinary(0);
    if (this.eat('?')) {
      const consequent = this.parseAssignment();
      this.expect(':');
      const alternate = this.parseAssignment();
      return { type: 'Conditional', test, consequent, alternate };
    }
    return test;
  }

  /**
   * Parses a binary expression using precedence climbing.
   * @param {number} minPrecedence - The lowest precedence to accept.
   * @returns {object} The AST node.
   */
  parseBinary(minPrecedence) {
    let left = this.parseUnary();

    for (;;) {
      const token = this.peek();
      const operator =
        token.type === 'punct' || (token.type === 'name' && (token.value === 'in' || token.value === 'instanceof'))
          ? token.value
          : null;
      const precedence = operator ? BINARY_PRECEDENCE[operator] : undefined;
      if (precedence === undefined || precedence < minPrecedence) {
        break;
      }
      if (operator === '**' && left.type === 'Unary' && !this.parenthesized.has(left)) {
        throw new ExpressionParseError(
          'Use parentheses around the unary operand or the power, e.g. (-2) ** 2 or -(2 ** 2)',
          token.start,
          this.source,
        );
      }
      this.next();
      // `**` is right-associative; everything else is left-associative.
      const right = this.parseBinary(operator === '**' ? precedence : precedence + 1);
      // Both && and || bind more tightly than ??, so a mix meets at the ?? node.
      if (operator === '??') {
        for (const operand of [left, right]) {
          if (operand.type === 'Logical' && operand.operator !== '??' && !this.parenthesized.has(operand)) {
            const example = operand === left ? `(a ${operand.operator} b) ?? c` : `a ?? (b ${operand.operator} c)`;
            throw new ExpressionParseError(
              `Use parentheses when mixing ?? and ${operand.operator}, e.g. ${example}`,
              token.start,
              this.source,
            );
          }
        }
      }
      const type = operator === '&&' || operator === '||' || operator === '??' ? 'Logical' : 'Binary';
      left = { type, operator, left, right };
    }

    return left;
  }

  /**
   * Parses a prefix expression.
   * @returns {object} The AST node.
   */
  parseUnary() {
    const token = this.peek();

    if (token.type === 'punct' && (token.value === '++' || token.value === '--')) {
      this.next();
      const argument = this.parseUnary();
      if (argument.type !== 'Identifier' && argument.type !== 'Member') {
        throw new ExpressionParseError('Invalid update target', token.start, this.source);
      }
      return { type: 'Update', operator: token.value, prefix: true, argument };
    }

    if ((token.type === 'punct' || token.type === 'name') && UNARY_OPERATORS.has(token.value)) {
      this.next();
      return { type: 'Unary', operator: token.value, argument: this.parseUnary() };
    }

    return this.parsePostfix();
  }

  /**
   * Parses a postfix update.
   * @returns {object} The AST node.
   */
  parsePostfix() {
    const argument = this.parseCallMember();
    const token = this.peek();
    if (token.type === 'punct' && (token.value === '++' || token.value === '--')) {
      if (argument.type !== 'Identifier' && argument.type !== 'Member') {
        throw new ExpressionParseError('Invalid update target', token.start, this.source);
      }
      this.next();
      return { type: 'Update', operator: token.value, prefix: false, argument };
    }
    return argument;
  }

  /**
   * Parses the constructor of a `new` expression: member access only, no calls.
   * @returns {object} The AST node.
   */
  parseNewCallee() {
    let node = this.parsePrimary();
    for (;;) {
      if (this.eat('.')) {
        const name = this.next();
        if (name.type !== 'name') {
          throw new ExpressionParseError('Expected a property name after "."', name.start, this.source);
        }
        node = {
          type: 'Member',
          object: node,
          property: { type: 'Literal', value: name.value },
          computed: false,
          optional: false,
        };
        continue;
      }
      if (this.eat('[')) {
        const property = this.parseExpressionStatement();
        this.expect(']');
        node = { type: 'Member', object: node, property, computed: true, optional: false };
        continue;
      }
      break;
    }
    return node;
  }

  /**
   * Parses member access and calls, left to right.
   *
   * A chain that contains a `?.` anywhere is wrapped in a `Chain` node, because
   * `?.` short-circuits the *whole* chain and not just the link that carries
   * it: `user?.profile.name` is `undefined` when `user` is nullish, rather than
   * a read of `name` on `undefined`. The wrapper marks where that short circuit
   * lands, which is the one thing the links themselves cannot say.
   * @returns {object} The AST node.
   */
  parseCallMember() {
    let node = this.parsePrimary();
    let optionalChain = false;

    for (;;) {
      if (this.eat('.')) {
        const name = this.next();
        if (name.type !== 'name') {
          throw new ExpressionParseError('Expected a property name after "."', name.start, this.source);
        }
        node = {
          type: 'Member',
          object: node,
          property: { type: 'Literal', value: name.value },
          computed: false,
          optional: false,
        };
        continue;
      }

      if (this.atPunct('?.')) {
        this.next();
        optionalChain = true;
        if (this.atPunct('(')) {
          node = { type: 'Call', callee: node, args: this.parseArguments(), optional: true };
          continue;
        }
        if (this.atPunct('[')) {
          this.next();
          const property = this.parseExpressionStatement();
          this.expect(']');
          node = { type: 'Member', object: node, property, computed: true, optional: true };
          continue;
        }
        const name = this.next();
        if (name.type !== 'name') {
          throw new ExpressionParseError('Expected a property name after "?."', name.start, this.source);
        }
        node = {
          type: 'Member',
          object: node,
          property: { type: 'Literal', value: name.value },
          computed: false,
          optional: true,
        };
        continue;
      }

      if (this.eat('[')) {
        const property = this.parseExpressionStatement();
        this.expect(']');
        node = { type: 'Member', object: node, property, computed: true, optional: false };
        continue;
      }

      if (this.atPunct('(')) {
        node = { type: 'Call', callee: node, args: this.parseArguments(), optional: false };
        continue;
      }

      break;
    }

    return optionalChain ? { type: 'Chain', expression: node } : node;
  }

  /**
   * Parses a parenthesised argument list.
   * @returns {Array<object>} The argument nodes.
   */
  parseArguments() {
    this.expect('(');
    const args = [];
    if (!this.atPunct(')')) {
      for (;;) {
        if (this.eat('...')) {
          args.push({ type: 'Spread', argument: this.parseAssignment() });
        } else {
          args.push(this.parseAssignment());
        }
        if (this.eat(',')) continue;
        break;
      }
    }
    this.expect(')');
    return args;
  }

  /**
   * Parses a primary expression.
   * @returns {object} The AST node.
   */
  parsePrimary() {
    const token = this.peek();

    if (token.type === 'number' || token.type === 'string') {
      this.next();
      return { type: 'Literal', value: token.value };
    }

    if (token.type === 'template') {
      this.next();
      return this.parseTemplateParts(token.value);
    }

    if (token.type === 'name') {
      if (Object.prototype.hasOwnProperty.call(LITERAL_KEYWORDS, token.value)) {
        this.next();
        return { type: 'Literal', value: LITERAL_KEYWORDS[token.value] };
      }
      if (token.value === 'function') {
        // A function expression used as a callback -- `items.map(function (i) {
        // return i.label; })` -- is ordinary template code, and refusing it
        // would push the expression onto a path that no longer exists. The body
        // is parsed on the same terms as an arrow's: an expression, or a single
        // return.
        this.next();
        if (this.peek().type === 'name') {
          this.next();
        }
        const params = this.parseParameterList();
        return { type: 'Arrow', params, body: this.parseArrowBody(), isFunction: true };
      }

      if (token.value === 'new') {
        this.next();
        // The constructor is a member expression *without* calls: in
        // `new Date().getTime()` the `new` binds to `Date`, and `.getTime()`
        // applies to the instance. Parsing the whole call chain first and then
        // unwrapping it gets that backwards.
        const callee = this.parseNewCallee();
        const args = this.atPunct('(') ? this.parseArguments() : [];
        return { type: 'New', callee, args };
      }
      if (RESERVED_KEYWORDS.has(token.value)) {
        throw new ExpressionParseError(`Unexpected keyword "${token.value}"`, token.start, this.source);
      }
      this.next();
      return { type: 'Identifier', name: token.value, start: token.start };
    }

    if (this.atPunct('(')) {
      this.next();
      const inner = this.parseExpressionStatement();
      this.expect(')');
      this.parenthesized.add(inner);
      return inner;
    }

    if (this.atPunct('[')) {
      this.next();
      const elements = [];
      if (!this.atPunct(']')) {
        for (;;) {
          if (this.atPunct(']')) break;
          if (this.eat('...')) {
            elements.push({ type: 'Spread', argument: this.parseAssignment() });
          } else {
            elements.push(this.parseAssignment());
          }
          if (this.eat(',')) continue;
          break;
        }
      }
      this.expect(']');
      return { type: 'ArrayLiteral', elements };
    }

    if (this.atPunct('{')) {
      this.next();
      const properties = [];
      if (!this.atPunct('}')) {
        for (;;) {
          if (this.atPunct('}')) break;
          if (this.eat('...')) {
            properties.push({ kind: 'spread', value: this.parseAssignment() });
            if (this.eat(',')) continue;
            break;
          }
          const key = this.parseObjectKey();
          if (this.eat(':')) {
            properties.push({ kind: 'init', key, value: this.parseAssignment() });
          } else if (key.computed) {
            throw new ExpressionParseError('A computed key needs a value', this.peek().start, this.source);
          } else {
            // Shorthand: `{ count }`.
            properties.push({
              kind: 'init',
              key,
              value: { type: 'Identifier', name: key.node.value },
            });
          }
          if (this.eat(',')) continue;
          break;
        }
      }
      this.expect('}');
      return { type: 'ObjectLiteral', properties };
    }

    throw new ExpressionParseError(
      token.type === 'eof' ? 'Unexpected end of expression' : `Unexpected "${token.value}"`,
      token.start,
      this.source,
    );
  }

  /**
   * Parses an object literal key.
   * @returns {{computed: boolean, node: object}} The key description.
   */
  parseObjectKey() {
    if (this.eat('[')) {
      const node = this.parseAssignment();
      this.expect(']');
      return { computed: true, node };
    }
    const token = this.next();
    if (token.type === 'name' || token.type === 'string' || token.type === 'number') {
      return { computed: false, node: { type: 'Literal', value: String(token.value) } };
    }
    throw new ExpressionParseError('Expected a property name', token.start, this.source);
  }

  /**
   * Splits a template literal into its static and interpolated parts.
   * @param {string} raw - The text between the backticks.
   * @returns {object} A TemplateLiteral node.
   */
  parseTemplateParts(raw) {
    const quasis = [];
    const expressions = [];
    let text = '';
    let i = 0;

    while (i < raw.length) {
      if (raw[i] === '\\') {
        text += unescapeChar(raw, i);
        i += escapeLength(raw, i);
        continue;
      }
      if (raw[i] === '$' && raw[i + 1] === '{') {
        const close = findHoleEnd(raw, i + 2);
        const j = close === -1 ? raw.length : close;
        quasis.push(text);
        text = '';
        const hole = new Parser(raw.slice(i + 2, j));
        const expr = hole.parseExpressionStatement();
        hole.expectEnd();
        expressions.push(expr);
        i = j + 1;
        continue;
      }
      text += raw[i];
      i++;
    }

    quasis.push(text);
    return { type: 'TemplateLiteral', quasis, expressions };
  }
}
