/**
 * @file expressions.js
 * @description Template expression and identifier validation.
 */
import path from 'path';
import { getClosestKey } from '../../../config.js';
import { AvenxErrorCodes } from '../../../core/runtime/AvenxError.js';
import { EVENT_MODIFIERS } from '../../../core/events/modifiers.js';
import { getLineAndColumn } from '../../../core/utils/codeFrame.js';
import { tokenizeMarkup } from '../../../core/utils/markupLexer.js';
import { VALIDATION_RULE_NAMES, visitValidationRuleNames } from '../../../core/validation/validator.js';
import { validateElementAttributes } from './propBindings.js';
import { TemplateValidationError } from '../../errors/index.js';
import { readDeclarations } from '../../expressionParser.js';
import { parseForHeader } from '../../ir/build.js';
import { collectTemplateEvents } from '../../templateEvents.js';
import { eventModifierName, isTimingModifier, splitEventModifiers } from '../../utils/eventTiming.js';
import { reportWarning } from '../../utils/warningReporter.js';
import { parseHTML, scanTagEnd } from '../htmlTree.js';
import { loadAvenxConfig, getCustomVoidTags } from '../projectConfig.js';
import { EXCLUDED_IDENTIFIERS, extractRootIdentifiers } from '../identifiers.js';
import { locateTemplateIdentifier, templateOffsetToContentOffset } from './locations.js';
import { armsAt, collectConditionalArms, inExclusiveArms } from './conditionalArms.js';
import { isJavaScriptModule, reportUnterminatedInterpolations } from './frontEnd.js';
import { validateComponentTags, validateDeferTriggers, validateForTransitions, validateSwitchBlocks } from './structure.js';
import { formatDollarMemberSuggestion } from './dollarMembers.js';
import { validateAccessibility } from '../../rules/accessibility.js';

/**
 * Adds every name a `<@for>` header or a `data-ax-as` attribute binds to the
 * declared set.
 *
 * `index` is included for every loop, named or not, because that is how the
 * loop index has always been reached -- and reporting it as undeclared was a
 * warning on correct code, which is worse than no warning at all.
 *
 * `data-ax-as` is how a template names the per-item variable: the compiler
 * writes it itself when it lowers `<@for>`, and `<VirtualList>` documents it
 * for its row template. Either way the name is introduced by the attribute, not
 * read from the component, so it is declared here rather than reported as an
 * undeclared reference.
 * @param {object} node - A parsed template node.
 * @param {Set<string>} declared - The set to add to.
 */
function collectLoopBindings(node, declared) {
  if (!node || node.type !== 'element') return;

  if ((node.tagName || '').toLowerCase() === '@for') {
    declared.add('index');
    try {
      const parts = parseForHeader(node.rawAttrs);
      if (parts.item) declared.add(parts.item);
      for (const name of parts.destructure || []) declared.add(name);
    } catch {
      // A malformed header is reported by the IR builder, with a location and
      // a reason. Adding a second, vaguer complaint here would not help.
    }
  }

  const as = node.attrs && node.attrs['data-ax-as'];
  if (typeof as === 'string' && as.trim() !== '' && !as.includes('{{')) {
    declared.add('index');
    // `data-ax-as="row"` or a destructuring form such as `data-ax-as="[a, b]"`.
    for (const part of as.replace(/[[\]]/g, '').split(',')) {
      const name = part.trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) declared.add(name);
    }
  }

  for (const child of node.children || []) {
    collectLoopBindings(child, declared);
  }
}

/**
 * Finds every `<@fallback>` body and the names it introduces for its own
 * subtree, as source ranges.
 *
 * `<@deadlock>` exposes the boundary's `name` and the `as` alias (default
 * `error`) to its fallback. `<@errorBoundary>` exposes the `as` alias (default
 * `error`). `<@suspense>` exposes nothing. Both are read by the runtime when it
 * renders the fallback, so they are in scope there and nowhere else.
 * @param {string} template - The authored template.
 * @returns {Array<{start: number, end: number, names: string[]}>} One entry per
 *   fallback body that introduces names.
 */
function collectFallbackScopes(template) {
  const scopes = [];
  if (typeof template !== 'string' || !template.includes('@fallback')) return scopes;

  const tagRegex = /<(\/\s*)?@(deadlock|errorBoundary|suspense|fallback)\b/gi;
  const stack = [];
  let match;

  while ((match = tagRegex.exec(template)) !== null) {
    const tag = match[2].toLowerCase();

    if (!match[1]) {
      const end = scanTagEnd(template, match.index);
      if (end === -1) continue;
      const attrs = template.slice(match.index + match[0].length, end);
      tagRegex.lastIndex = end + 1;
      if (/\/\s*$/.test(attrs)) continue;
      stack.push({ tag, attrs, bodyStart: end + 1 });
      continue;
    }

    const at = stack.map((entry) => entry.tag).lastIndexOf(tag);
    if (at === -1) continue;
    const entry = stack[at];
    stack.splice(at, 1);
    if (tag !== 'fallback') continue;

    const parent = [...stack].reverse().find((candidate) => candidate.tag !== 'fallback');
    if (!parent || parent.tag === 'suspense') continue;

    const aliasMatch = entry.attrs.match(/\bas\s*=\s*"([^"]*)"/);
    const alias = aliasMatch ? aliasMatch[1].trim() : 'error';
    const names = [];
    if (parent.tag === 'deadlock') names.push('name');
    if (/^[A-Za-z_$][\w$]*$/.test(alias)) names.push(alias);

    scopes.push({ start: entry.bodyStart, end: match.index, names });
  }

  return scopes;
}

/**
 * Performs compile-time validation on template expressions to ensure
 * all referenced variables and methods are declared.
 * @param {string} template - The template string, before data-ax-bind is expanded.
 * @param {object} state - The extracted state keys.
 * @param {object} computed - The extracted computed keys.
 * @param {object} methods - The extracted method keys.
 * @param {object} [resources] - The extracted resources.
 * @param {string} filePath - The component file path.
 * @param {string} [name] - The component name, used for warning messages.
 * @param {string[]} [bridgeLocals] - Local names of imported bridges, which are in template scope.
 * @param {object} [options] - Parser state the check reads.
 * @param {object|null} [options.config] - The parser's explicit project configuration. When
 *   absent, the configuration is resolved from `filePath`.
 * @param {string[]} [options.customVoidTags] - Void tags configured on the parser itself.
 * @param {Map<string, Set<string>>|null} [options.routeParams] - Route parameters by page name.
 * @param {Set<string>|null} [options.componentNames] - Every registered component and page
 *   name; empty or absent disables the unresolved-component check.
 * @param {Set<string>|null} [options.validationRules] - Validation rules the application registers.
 * @param {string|null} [options.content] - Original component source for precise locations.
 * @param {string[]|Object<string, string>|null} [options.inject] - Injected declarations.
 * @param {string[]|null} [options.injectedKeys] - Explicit injected local key names.
 */
export function validateTemplate(
  template,
  state,
  computed,
  methods,
  resources,
  filePath,
  name,
  bridgeLocals = [],
  {
    config: parserConfig = null,
    customVoidTags = [],
    routeParams = null,
    componentNames = null,
    validationRules = null,
    content = null,
    inject = null,
    injectedKeys = null,
  } = {},
) {
  const config = parserConfig || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null);
  if (!template || template.trim() === '') {
    reportWarning(
      AvenxErrorCodes.COMPILER_EMPTY_TEMPLATE,
      new TemplateValidationError(AvenxErrorCodes.COMPILER_EMPTY_TEMPLATE, name),
      config,
    );
  } else if (isJavaScriptModule(template)) {
    const targetFile = filePath || (name ? `${name}.component.js` : 'Component');
    reportWarning(
      AvenxErrorCodes.COMPILER_JS_MODULE_AS_TEMPLATE,
      new TemplateValidationError(AvenxErrorCodes.COMPILER_JS_MODULE_AS_TEMPLATE, targetFile),
      config,
    );
    return;
  }

  let resolvedInjected = [];
  if (Array.isArray(injectedKeys)) {
    resolvedInjected = injectedKeys;
  } else if (Array.isArray(inject)) {
    resolvedInjected = inject;
  } else if (inject && typeof inject === 'object') {
    resolvedInjected = Object.keys(inject);
  } else if (typeof content === 'string') {
    const decls = readDeclarations(content);
    if (Array.isArray(decls.inject)) {
      resolvedInjected = decls.inject;
    } else if (decls.inject && typeof decls.inject === 'object') {
      resolvedInjected = Object.keys(decls.inject);
    }
  }

  const declared = new Set([
    ...Object.keys(state),
    ...Object.keys(computed),
    ...Object.keys(methods),
    ...Object.keys(resources || {}),
    ...bridgeLocals,
    ...resolvedInjected,
    // Names a plugin puts into every component's scope through app.mixin().
    // The compiler cannot see a runtime installation, so the project declares
    // them once in avenx.config.json — `@avenx/i18n`, for instance, publishes
    // t, tHtml, n, d, rel, locale and $i18n.
    ...((config && config.templateGlobals) || []),
    // Route parameters the router will assign into this page's state, and
    // `query` for any routed page. Empty for a component, and for a page no
    // route names.
    ...((routeParams && routeParams.get(name)) || []),
  ]);

  // Loop bindings. The header is read with the same parser the IR uses, so
  // the validator and the compiler agree about what a loop declares -- a
  // regex here disagreed with the IR about `[a, b] in pairs` and about any
  // list expression containing a `>`.
  for (const node of parseHTML(template, [...(customVoidTags || []), ...getCustomVoidTags(filePath)])) {
    collectLoopBindings(node, declared);
  }

  const slotPropsRegex = /data-slot-props="([^"]*)"/gi;
  let slotPropsMatch;
  while ((slotPropsMatch = slotPropsRegex.exec(template)) !== null) {
    declared.add(slotPropsMatch[1].trim());
  }

  reportUnterminatedInterpolations(template, filePath, name, config);
  validateDeferTriggers(template, content, filePath, name, { config, declared });
  validateForTransitions(template, content, filePath, name, { config });

  const events = collectTemplateEvents(template);

  const currentLoopVars = [];
  // Every static id seen so far, with the <@if> arms around each place it is
  // declared: the same id in two arms of one chain never renders twice.
  const seenIds = new Map();
  const conditionalArms = collectConditionalArms(template, [...(customVoidTags || []), ...getCustomVoidTags(filePath)]);
  const loopKeys = [];
  // The file line of a template offset, for naming the earlier declaration of
  // a repeated id. The template has the declarations stripped, so its own
  // line numbers are not the file's.
  let declarationRanges = null;
  const fileLine = (index) => {
    if (index < 0) return '?';
    if (typeof content !== 'string') return getLineAndColumn(template, index).line;
    declarationRanges = declarationRanges || readDeclarations(content).ranges || [];
    return getLineAndColumn(content, templateOffsetToContentOffset(index, content, declarationRanges)).line;
  };
  let loopDepth = 0;
  const emptyBranchDepths = [];

  const filename = filePath ? path.basename(filePath) : name || 'Component';
  const fallbackScopes = collectFallbackScopes(template);

  const fallbackNamesAt = (position) =>
    fallbackScopes.filter((scope) => position >= scope.start && position < scope.end).flatMap((scope) => scope.names);

  const checkIdentifiers = (expr, eventIndex = -1, eventLength = 0) => {
    const ids = extractRootIdentifiers(expr);
    const fallbackNames = fallbackNamesAt(eventIndex);

    for (const id of ids) {
      if (EXCLUDED_IDENTIFIERS.has(id)) {
        continue;
      }

      if (fallbackNames.includes(id)) {
        continue;
      }

      if (currentLoopVars.includes(id)) {
        continue;
      }

      if (!declared.has(id)) {
        if (id.startsWith('$')) {
          const suggestion = formatDollarMemberSuggestion(id);
          const loc = locateTemplateIdentifier(content, template, eventIndex, expr, id, filePath);
          const pos = getLineAndColumn(loc.source, loc.index);
          const templateContext = filename ? `template of ${filename}` : 'template';
          const err = new TemplateValidationError(
            AvenxErrorCodes.COMPILER_BARE_DOLLAR_MEMBER,
            id,
            templateContext,
            pos.line,
            suggestion,
          );

          if (loc.index >= 0) {
            err.setLocation({ source: loc.source, index: loc.index, filename: loc.filename, length: id.length });
          }

          reportWarning(AvenxErrorCodes.COMPILER_BARE_DOLLAR_MEMBER, err, config);
          continue;
        }

        const idx = eventIndex >= 0 ? eventIndex : template.indexOf(expr);
        const err = new TemplateValidationError(AvenxErrorCodes.COMPILER_UNDECLARED_REFERENCE, id, filename);

        if (idx >= 0) {
          // The location starts where the expression does, so its span is the
          // whole expression (`{{ … }}`, `@click="…"`, the block header).
          const span = eventIndex >= 0 && eventLength > 0 ? eventLength : String(expr || '').length;
          err.setLocation({
            source: template,
            index: idx,
            endIndex: span > 0 ? idx + span : undefined,
            filename: filePath || filename,
            length: id.length,
          });
        }

        reportWarning(AvenxErrorCodes.COMPILER_UNDECLARED_REFERENCE, err, config);
      }
    }
  };

  for (const ev of events) {
    if (ev.type === 'event') {
      for (const modifier of splitEventModifiers(ev.name)) {
        // A timing modifier with a bad argument is an error of its own (AVX_C40).
        if (EVENT_MODIFIERS.has(modifier) || isTimingModifier(modifier)) continue;
        const closest = getClosestKey(eventModifierName(modifier), [...EVENT_MODIFIERS]);
        const suggestion = closest ? ` Did you mean ".${closest}"?` : '';
        const err = new TemplateValidationError(
          AvenxErrorCodes.COMPILER_UNKNOWN_EVENT_MODIFIER,
          modifier,
          ev.name,
          filename,
          suggestion,
        );
        err.setLocation({
          source: template,
          index: ev.index,
          filename: filePath || filename,
          length: ev.name.length + 1,
        });
        reportWarning(AvenxErrorCodes.COMPILER_UNKNOWN_EVENT_MODIFIER, err, config);
      }
    }
    if (ev.type === 'loop_start') {
      checkIdentifiers(ev.list, ev.index, ev.length);
      currentLoopVars.push(ev.item);
      loopKeys.push(ev.key || (ev.item ? `${ev.item}.id` : ''));
      loopDepth++;
    } else if (ev.type === 'loop_end') {
      currentLoopVars.pop();
      loopKeys.pop();
      loopDepth = Math.max(0, loopDepth - 1);
    } else if (ev.type === 'empty_start') {
      emptyBranchDepths.push(loopDepth);
    } else if (ev.type === 'empty_end') {
      emptyBranchDepths.pop();
    } else if (ev.type === 'id_attribute') {
      // An id in a loop's <@empty> branch renders at most once, so it only
      // counts as repeated when it sits in the loop body itself.
      const inEmptyBranch =
        emptyBranchDepths.length > 0 && emptyBranchDepths[emptyBranchDepths.length - 1] === loopDepth;
      const inLoopBody = loopDepth > 0 && !inEmptyBranch;
      const idx = ev.index >= 0 ? ev.index : template.indexOf(`id="${ev.idValue}"`);
      const arms = idx >= 0 ? armsAt(conditionalArms, idx) : [];
      const previous = seenIds.get(ev.idValue) || [];
      // Arms of one <@if> chain are mutually exclusive, so an id repeated
      // there renders once. Without a location the arms are unknown, and the
      // repeat is reported as before.
      const earlier = previous.find((place) => idx < 0 || place.index < 0 || !inExclusiveArms(place.arms, arms));
      if (earlier || inLoopBody) {
        const line = (index) => fileLine(index);
        const key = loopKeys.length > 0 ? String(loopKeys[loopKeys.length - 1]).trim() : '';
        const detail = inLoopBody
          ? `It is inside a <@for> body, so every row renders an element with this id, and a for or aria-* ` +
            `reference to it reaches only the first row. Make the id depend on the row, for example ` +
            `:id="\`${ev.idValue}-\${${key || 'item.id'}}\`", and bind the references the same way.`
          : `It is declared at ${filename}:${line(earlier.index)} and again at ${filename}:${line(idx)}. ` +
            `Ids must be unique in the document, and a for or aria-* reference reaches only the first element.`;
        const err = new TemplateValidationError(
          AvenxErrorCodes.COMPILER_DUPLICATE_ID_ATTRIBUTE,
          ev.idValue,
          name || filename,
          detail,
        );
        if (idx >= 0) {
          const span = ev.index >= 0 && ev.length > 0 ? ev.length : `id="${ev.idValue}"`.length;
          err.setLocation({ source: template, index: idx, endIndex: idx + span, filename: filePath || filename });
        }
        reportWarning(AvenxErrorCodes.COMPILER_DUPLICATE_ID_ATTRIBUTE, err, config);
      }
      previous.push({ index: idx, arms });
      seenIds.set(ev.idValue, previous);
    } else if (
      ev.type === 'interpolation' ||
      ev.type === 'event' ||
      ev.type === 'directive' ||
      (ev.type === 'condition' && ev.name !== 'defer')
    ) {
      // 'condition' is the <@if>/<@elseif> header. It was never collected, so
      // a typo in a condition compiled silently and failed in the browser.
      checkIdentifiers(ev.expr, ev.index, ev.length);
    }
  }

  validateElementAttributes(template, state, computed, filePath, name, config);
  validateComponentTags(template, filePath, name, config, { componentNames, customVoidTags });
  validateSwitchBlocks(template, filePath, name, config);
  if (template.includes('data-ax-validate')) {
    const code = AvenxErrorCodes.COMPILER_UNKNOWN_VALIDATION_RULE;
    // The application's own rules: those registered in its source, and those
    // it declares because the compiler cannot see the registration.
    const custom = [...(validationRules || []), ...(config?.validationRules || [])];
    const registered = new Set(custom.map((rule) => rule.toLowerCase()));
    for (const token of tokenizeMarkup(template)) {
      if (token.type !== 'open' || token.unterminated) continue;
      for (const attr of token.attrs) {
        if (attr.name !== 'data-ax-validate' || !attr.value || attr.value.includes('{{')) continue;
        visitValidationRuleNames(attr.value, (rule, offset, length) => {
          if (VALIDATION_RULE_NAMES.has(rule) || registered.has(rule)) return;
          const closest = getClosestKey(rule, [...VALIDATION_RULE_NAMES, ...custom]);
          const suggestion = closest ? ` Did you mean "${closest}"?` : '';
          const err = new TemplateValidationError(code, rule, filename, suggestion);
          const index = attr.valueStart + offset;
          err.setLocation({ source: template, index, endIndex: index + length, length, filename: filePath || filename });
          reportWarning(code, err, config);
        });
      }
    }
  }
  validateAccessibility(template, filePath, name, config, '', componentNames);
}
