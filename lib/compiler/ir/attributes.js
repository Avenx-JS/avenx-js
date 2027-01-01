/**
 * @file attributes.js
 * @description The IR builder's attribute layer.
 *
 * Reads an element's attribute map into markup attributes, bindings and
 * events, and a child component's attribute map into props. Attributes that
 * need machinery the IR does not model are refused here by name.
 * @module lib/compiler/ir/attributes
 */

import { isBooleanAttribute, RESERVED_DIRECTIVE_NAMES } from '../../core/renderer/constants.js';
import { hasInterpolation, parseEventName, splitInterpolations, unwrapDirectiveValue } from './headers.js';
import { isPropBinding, propertyName } from '../utils/propBindings.js';
import { decodeEntities } from '../codegen/collect.js';
import { BindingKind, IRRefusal, RefusalReason } from './nodes.js';

/**
 * Attributes whose presence means the element needs machinery the IR does not
 * model, mapped to the reason reported.
 * @type {Array<string[]>}
 */
export const UNMODELLED_ATTRS = [
  ['data-ax-router-view', RefusalReason.ROUTER_VIEW],
  ['data-ax-dyn-attrs', RefusalReason.DYNAMIC_ATTR],
  ['data-avenx-comp-dynamic', RefusalReason.DYNAMIC_COMPONENT],
];

/**
 * Directive attributes that become bindings rather than markup.
 * @type {Map<string, string>}
 */
const DIRECTIVE_BINDINGS = new Map([
  ['data-ax-show', BindingKind.SHOW],
  ['data-ax-class', BindingKind.CLASS],
  ['data-ax-html', BindingKind.HTML],
  ['data-avenx-editable', BindingKind.EDITABLE],
  ['data-ax-style', BindingKind.STYLE],
]);

/**
 * Builds an element's bindings and events from its attribute map.
 * @param {object} node - The parsed HTML node.
 * @param {Function|null} [getLoc] - Location resolver.
 * @returns {{attrs: object, bindings: object[], events: object[]}} The element parts.
 * @throws {IRRefusal} When an attribute needs machinery the IR does not model.
 */
export function buildAttributes(node, getLoc = null) {
  const source = node.attrs || {};
  const attrs = {};
  const bindings = [];
  const events = [];

  for (const [name, reason] of UNMODELLED_ATTRS) {
    if (source[name] !== undefined) {
      throw new IRRefusal(reason, `<${node.tagName} ${name}>`);
    }
  }

  for (const [name, value] of Object.entries(source)) {
    if (name === 'data-ax-static' || name === 'data-ax-transition' || name === 'data-ax-transition-appear') continue;

    if (name.startsWith('@')) {
      const { event, modifiers } = parseEventName(name);
      events.push({ event, modifiers, expr: value });
      continue;
    }

    // `:prop="expr"` binds a value; `:[expr]="v"` binds an attribute *name*,
    // which has no fixed attribute for a program to address.
    if (name.startsWith(':')) {
      if (name.includes('[')) {
        throw new IRRefusal(RefusalReason.DYNAMIC_ATTR, `<${node.tagName} ${name}>`);
      }
      const binding = { type: BindingKind.ATTR, name: name.slice(1), expr: value };
      if (getLoc) binding.loc = getLoc(value, 'attr');
      bindings.push(binding);
      continue;
    }

    if (isPropBinding(name)) {
      const expr = decodeEntities(value).trim();
      const binding = { type: BindingKind.DOM_PROP, name: propertyName(name), expr };
      if (getLoc) binding.loc = getLoc(value.trim(), 'dom_prop');
      bindings.push(binding);
      continue;
    }

    if (hasInterpolation(name)) {
      throw new IRRefusal(RefusalReason.DYNAMIC_ATTR, `<${node.tagName}> interpolated attribute name`);
    }

    const directive = DIRECTIVE_BINDINGS.get(name);
    if (directive) {
      const expr = unwrapDirectiveValue(value);
      const binding = { type: directive, name, expr };
      if (getLoc) binding.loc = getLoc(expr, directive);
      bindings.push(binding);
      continue;
    }

    if (name.startsWith('data-ax-')) {
      const [directiveName, ...modifiers] = name.slice(8).split('.');
      if (directiveName && !RESERVED_DIRECTIVE_NAMES.has(directiveName)) {
        const expr = unwrapDirectiveValue(value);
        const binding = { type: BindingKind.CUSTOM, name: directiveName, modifiers, expr };
        if (getLoc) binding.loc = getLoc(expr, 'directive');
        // Which directives exist is only known at runtime, so an attribute no
        // directive claims has to reach the DOM as the string renderer leaves
        // it: a plain value in the skeleton, an interpolated one written by the
        // op. The op removes or skips it when a registered directive claims it.
        if (hasInterpolation(value)) binding.attr = name;
        else attrs[name] = value;
        bindings.push(binding);
        continue;
      }
    }

    if (!hasInterpolation(value)) {
      attrs[name] = value;
      continue;
    }

    const segments = splitInterpolations(value);
    if (segments.length === 1 && segments[0].expr !== null) {
      // One whole expression, so the value keeps its type: a boolean attribute
      // can be toggled and null can remove the attribute, neither of which
      // survives concatenation into a string.
      const binding = {
        type: isBooleanAttribute(name) ? BindingKind.BOOL : BindingKind.ATTR,
        name,
        expr: segments[0].expr,
      };
      if (getLoc) binding.loc = getLoc(segments[0].expr, 'interpolation');
      bindings.push(binding);
    } else {
      bindings.push({
        type: BindingKind.ATTR_PARTS,
        name,
        parts: segments.map((segment) => {
          if (segment.expr === null) return segment.value;
          const loc = getLoc ? getLoc(segment.expr, 'interpolation') : null;
          return loc ? { expr: segment.expr, loc } : { expr: segment.expr };
        }),
      });
    }
  }

  return { attrs, bindings, events };
}

/**
 * The attribute prefix that names a prop on a child component.
 * @type {string}
 */
const DATA_PROPS_PREFIX = 'data-props-';

/**
 * Builds the props of a child component from its attribute map.
 * @param {object} node - The parsed HTML node.
 * @returns {object[]} Prop descriptors.
 */
export function buildProps(node) {
  const props = [];
  for (const [name, value] of Object.entries(node.attrs || {})) {
    if (name === 'data-ax-transition' || name === 'data-ax-transition-appear') continue;
    if (name.startsWith('@')) {
      props.push({ name, kind: 'event', expr: value });
      continue;
    }

    // `data-props-<name>="<expression>"` is the prop form the templates guide
    // and both migration guides document, and the one the string renderer has
    // always implemented (see AvenxPage#mountChildComponents, which strips the
    // prefix and evaluates the value). The compiled path never learned it, so
    // the attribute fell through to the static branch below: the prop arrived
    // named `data-props-user` instead of `user`, carrying the *source text*
    // instead of the value. Both halves were wrong, silently -- the child read
    // `props.user` and got undefined, with a clean build and an empty console.
    const dataProp = name.startsWith(DATA_PROPS_PREFIX) ? name.slice(DATA_PROPS_PREFIX.length) : null;
    if (dataProp) {
      if (value === null || String(value).trim() === '') {
        // An empty attribute has no expression to evaluate. Passing the empty
        // string is what the attribute says, and is better than compiling a
        // syntax error.
        props.push({ name: dataProp, kind: 'static', value: '' });
      } else if (hasInterpolation(value)) {
        // Mixing the two prop forms -- `data-props-x="{{ y }}"` -- is an easy
        // mistake and the intent is unambiguous, so it is read the way the
        // plain attribute form reads it rather than refused.
        pushInterpolated(props, dataProp, value);
      } else {
        props.push({ name: dataProp, kind: 'bound', expr: value });
      }
      continue;
    }

    const bound = name.startsWith(':');
    const propName = bound ? name.slice(1) : name;
    if (bound) {
      props.push({ name: propName, kind: 'bound', expr: value });
    } else if (hasInterpolation(value)) {
      pushInterpolated(props, propName, value);
    } else {
      props.push({ name: propName, kind: 'static', value });
    }
  }
  return props;
}

/**
 * Records a prop whose attribute value contains interpolations.
 *
 * One interpolation and nothing else is a bound expression; anything mixed with
 * surrounding text is assembled from parts.
 * @param {object[]} props - The prop list being built.
 * @param {string} propName - The prop's name on the child.
 * @param {string} value - The attribute value as written.
 * @returns {void}
 */
function pushInterpolated(props, propName, value) {
  const segments = splitInterpolations(value);
  if (segments.length === 1 && segments[0].expr !== null) {
    props.push({ name: propName, kind: 'bound', expr: segments[0].expr });
    return;
  }
  props.push({
    name: propName,
    kind: 'parts',
    parts: segments.map((s) => (s.expr === null ? s.value : { expr: s.expr })),
  });
}

/**
 * Whether a tag name refers to a child component rather than an element.
 * @param {string} tag - The tag name as written.
 * @returns {boolean} True for a PascalCase reference.
 */
export function isComponentTag(tag) {
  return /^[A-Z][A-Za-z0-9_]*$/.test(tag);
}
