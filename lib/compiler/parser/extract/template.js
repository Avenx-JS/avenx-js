/**
 * @file template.js
 * @description Extracts, preprocesses, validates, and desugars component templates
 * and action modifiers.
 * @module lib/compiler/parser/extract/template
 */

import path from 'path';
import { AvenxErrorCodes } from '../../../core/runtime/AvenxError.js';
import { tokenizeMarkup, applyEdits } from '../../../core/utils/markupLexer.js';
import { BuildError } from '../../errors/index.js';
import ExpressionParser, { readDeclarations } from '../../expressionParser.js';
import { reportWarning } from '../../utils/warningReporter.js';
import * as directives from '../directives/index.js';
import { parseHTML } from '../htmlTree.js';
import { loadAvenxConfig, getCustomVoidTags } from '../projectConfig.js';
import * as validate from '../validate.js';
import { collectStaticPortalTargets } from '../validate/structure.js';

/**
 * Removes HTML comments from a template by lexer span.
 *
 * Only real comments are removed. `title="<!-- x -->"` is an attribute value,
 * and an unterminated `<!--` is left for {@link validate.assertWellFormedTemplate}
 * to report rather than silently deleting the rest of the template.
 * @param {string} template - The template.
 * @returns {string} The template without comments.
 */
function stripTemplateComments(template) {
  if (typeof template !== 'string' || !template.includes('<!--')) return template;
  const edits = tokenizeMarkup(template)
    .filter((token) => token.type === 'comment' && !token.unterminated)
    .map((token) => ({ start: token.start, end: token.end, text: '' }));
  return applyEdits(template, edits);
}

/**
 * Runs one independent step; when `collect` is set, records any thrown error
 * and returns `fallback`.
 * @template T
 * @param {null|function(Error): void} collect - Error collector, or null.
 * @param {function(): T} step - The work to run.
 * @param {T} fallback - Fallback value when `collect` catches an error.
 * @returns {T} Step result or fallback.
 */
function attemptWith(collect, step, fallback) {
  if (!collect) return step();
  try {
    return step();
  } catch (error) {
    collect(error);
    return fallback;
  }
}

/**
 * Computes the effective custom void tag list for a unit path.
 * @param {string} filePath - Component file path.
 * @param {string[]} customVoidTags - Parser-configured void tags.
 * @param {boolean} explicitConfig - Whether configuration was passed explicitly.
 * @returns {string[]} Lowercase custom void tag names.
 */
function resolveVoidTags(filePath, customVoidTags, explicitConfig) {
  const configured = customVoidTags || [];
  return explicitConfig ? [...configured] : [...configured, ...getCustomVoidTags(filePath)];
}

/**
 * Extracts Avenx Rewind modifiers declared on the component's `<action>` tags.
 * @param {string} content - The content of the component file.
 * @param {object} [options] - Extraction options.
 * @param {ExpressionParser|null} [options.expressionParser] - Expression parser instance.
 * @returns {Object<string, {atomic: boolean, onConflict: string=}>} Modifiers by action name.
 */
export function extractActionModifiers(content, { expressionParser = null } = {}) {
  return (expressionParser || new ExpressionParser()).parseActionModifiers(content);
}

/**
 * Preprocesses a raw template string using configured template preprocessor hooks.
 * Supports custom filter functions (e.g. Pug -> HTML) before HTML parsing.
 * @param {string} rawTemplate - The raw template content.
 * @param {string} [filePath] - Absolute path to component file.
 * @param {object} [options] - Preprocessor options.
 * @param {object|null} [options.config] - Explicit project configuration.
 * @returns {string} Preprocessed template string.
 */
export function preprocessTemplate(rawTemplate, filePath = '', { config: parserConfig = null } = {}) {
  if (!rawTemplate || typeof rawTemplate !== 'string') return rawTemplate;

  const config = parserConfig || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null);
  if (!config || !config.preprocessors) {
    return rawTemplate;
  }

  const preprocessors = config.preprocessors;
  let templateContent = rawTemplate;
  let lang = null;

  // Check if the template is wrapped in <template lang="...">...</template> or <template>...</template>
  const templateTagMatch = rawTemplate.match(/^<template(?:\s+lang=['"]?([\w-]+)['"]?)?\s*>([\s\S]*?)<\/template>$/i);
  if (templateTagMatch) {
    lang = templateTagMatch[1] ? templateTagMatch[1].toLowerCase() : null;
    templateContent = templateTagMatch[2];
  }

  let filterFn = null;

  if (typeof preprocessors === 'function') {
    filterFn = preprocessors;
  } else if (typeof preprocessors === 'object' && preprocessors !== null) {
    if (lang) {
      filterFn = preprocessors[lang] || preprocessors['.' + lang];
    }
    if (!filterFn) {
      filterFn = preprocessors.template || preprocessors.html || preprocessors.default;
    }
    if (!filterFn && Object.keys(preprocessors).length === 1) {
      filterFn = Object.values(preprocessors)[0];
    }
  }

  if (typeof filterFn === 'function') {
    try {
      const meta = { filePath, lang };
      const result = filterFn(templateContent, meta);
      if (typeof result === 'string') {
        return result;
      }
    } catch (err) {
      reportWarning(
        AvenxErrorCodes.COMPILER_INVALID_CONFIG,
        new BuildError(
          AvenxErrorCodes.COMPILER_INVALID_CONFIG,
          filePath || 'template',
          `Preprocessor execution error: ${err.message}`,
        ),
      );
    }
  }

  return templateContent;
}

/**
 * Extracts the HTML template, processes internal styles, runs validation, and
 * desugars structural directives.
 * @param {string} content - The content of the component file.
 * @param {object} desBlocks - The previously extracted design blocks.
 * @param {string} name - The name of the component for style hashing.
 * @param {string} [filePath] - The component file path.
 * @param {object} [state] - The extracted state keys.
 * @param {object} [computed] - The extracted computed keys.
 * @param {object} [methods] - The extracted method keys.
 * @param {object} [resources] - The extracted resources.
 * @param {string[]} [bridgeLocals] - Local names of imported bridges and module imports in template scope.
 * @param {string[]|Object<string, string>|null} [inject] - Injected dependency declarations.
 * @param {object} [options] - Explicit compiler collaborators and configuration.
 * @param {object|null} [options.styleProcessor] - Style processor instance.
 * @param {object|null} [options.config] - Explicit project configuration.
 * @param {string[]} [options.customVoidTags] - Configured void tags.
 * @param {boolean} [options.explicitConfig] - Whether configuration was passed explicitly.
 * @param {boolean} [options.production] - Whether compiling in production mode.
 * @param {string|null} [options.rootDir] - Project root directory.
 * @param {Map<string, Set<string>>|null} [options.routeParams] - Route parameters by page name.
 * @param {Set<string>|null} [options.componentNames] - Registered component and page names.
 * @param {Set<string>|null} [options.validationRules] - Validation rules the application registers.
 * @param {null|function(Error): void} [options.collect] - Error collector, or null to throw.
 * @param {null|function(string): void} [options.onSemanticTemplate] - Receives semantic template before structural rewrites.
 * @param {Array<object>|null} [options.portalChecks] - Accumulator for static `<@portal>` targets.
 * @param {Array<object[]>|null} [options.templateTrees] - Accumulator for parsed template trees used by portal target validation.
 * @returns {string|null} The cleaned and processed HTML template; null when errors are collected and parsing stops early.
 */
export function extractTemplate(
  content,
  desBlocks,
  name,
  filePath,
  state,
  computed,
  methods,
  resources = {},
  bridgeLocals = [],
  inject = null,
  {
    styleProcessor = null,
    config = null,
    customVoidTags = [],
    explicitConfig = false,
    production = false,
    rootDir = null,
    routeParams = null,
    componentNames = null,
    validationRules = null,
    collect = null,
    onSemanticTemplate = null,
    portalChecks = null,
    templateTrees = null,
  } = {},
) {
  let template = readDeclarations(content).template;

  // ES imports are declarations, not markup.
  template = template.replace(/^[ \t]*import\s+(?:[\s\w$,{}*]*?\s+from\s+)?['"][^'"]*['"];?[ \t]*\r?\n?/gm, '');
  template = stripTemplateComments(template).trim();

  template = preprocessTemplate(template, filePath, { config });
  try {
    validate.assertWellFormedTemplate(template, content, filePath, name);
  } catch (error) {
    if (!collect) throw error;
    collect(error);
    return null;
  }
  template = attemptWith(
    collect,
    () => validate.normalizePropBindings(template, content, filePath, name),
    template,
  );
  validate.validateReconciliationMarkers(template, content, filePath, name, { config });

  const isPage = filePath && filePath.endsWith('.page.js');
  const desPath = filePath
    ? filePath.replace(isPage ? '.page.js' : '.component.js', isPage ? '.page.css' : '.component.css')
    : '';

  const voidTags = resolveVoidTags(filePath, customVoidTags, explicitConfig);
  const staticRuntime = !/<action\b|<script\b|\bimport\s/.test(content);
  template = styleProcessor.process(template, desBlocks, name, desPath, voidTags, { staticRuntime });
  validate.reportFrontEndDiagnostics(styleProcessor.lastDiagnostics, template, content, filePath, {
    config,
    collect,
  });

  // Validated as written, before `data-ax-bind` is expanded.
  const authoredTemplate = template;
  if (filePath && (portalChecks || templateTrees)) {
    if (portalChecks) {
      const checks = collectStaticPortalTargets(authoredTemplate, { filePath, name });
      if (checks.length > 0) {
        portalChecks.push(...checks);
      }
    }
    if (templateTrees) {
      try {
        templateTrees.push(parseHTML(authoredTemplate, voidTags));
      } catch {
        /* ignore malformed template for portal target matching */
      }
    }
  }
  attemptWith(collect, () => validate.validateBindModifiers(template, content, filePath, name), undefined);
  template = attemptWith(collect, () => directives.processBindDirectives(template), template);
  attemptWith(collect, () => validate.assertFrontEndComplete(template, content, filePath, name), undefined);

  if (filePath && state && computed && methods) {
    attemptWith(
      collect,
      () =>
        validate.validateTemplate(authoredTemplate, state, computed, methods, resources, filePath, name, bridgeLocals, {
          config,
          customVoidTags,
          routeParams,
          componentNames,
          validationRules,
          content,
          inject,
        }),
      undefined,
    );
  }

  if (typeof onSemanticTemplate === 'function') {
    onSemanticTemplate(template);
  }
  attemptWith(
    collect,
    () => validate.validateEventHandlerAttributes(template, content, filePath, name, { config }),
    undefined,
  );
  attemptWith(collect, () => validate.validateConflictingEventModifiers(template, content, filePath, name), undefined);
  attemptWith(collect, () => validate.validateEventTimingModifiers(template, content, filePath, name), undefined);
  attemptWith(collect, () => validate.validateDynamicAttributeBindings(template, content, filePath, name), undefined);

  try {
    template = directives.desugarStructuralDirectives(template, {
      filePath,
      componentName: name,
      config,
      customVoidTags,
      production: production === true,
      rootDir,
      source: content,
    });
  } catch (error) {
    if (!collect) throw error;
    collect(error);
    return null;
  }

  return template
    .split('\n')
    .filter((line) => line.trim() !== '')
    .join('\n');
}
