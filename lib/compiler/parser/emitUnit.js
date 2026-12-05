/**
 * @file emitUnit.js
 * @description Emits a compiled component or page class and records unit-level
 * trace, Atlas, expression-gap, and module metadata.
 * @module lib/compiler/parser/emitUnit
 */

import path from 'path';
import { parseExpressionProgram } from '../../core/expression/parser.js';
import { addCachedComponentUnit } from '../atlas/cache.js';
import ContractValidator from '../ContractValidator.js';
import { collectExpressions } from '../codegen/collect.js';
import { buildExpressionTable, buildProgramTables } from '../codegen/table.js';
import { collectImportStatements } from '../modules.js';
import { collectLocations } from '../sourceMapTrace.js';
import { validateComponentExpressions } from '../validateExpressions.js';
import { toResourceBody } from './resourceBody.js';

/**
 * The executable source of each declared resource, keyed by name.
 * @param {object} resources - The parsed resource declarations.
 * @returns {Object<string, string>} Handler sources by resource name.
 */
export function resourceBodies(resources) {
  const bodies = {};
  for (const [name, definition] of Object.entries(resources || {})) {
    const handler = definition && typeof definition === 'object' ? definition.handler : definition;
    if (typeof handler !== 'string' || handler.trim() === '') continue;
    bodies[name] = toResourceBody(handler);
  }
  return bodies;
}

/**
 * The action an inline handler statement calls, when the statement is a single
 * bare call to a declared action (`save()`, `save(item.id)`).
 * @param {string} statement - The handler statement source.
 * @param {Object<string, string>} actions - The declared actions, keyed by name.
 * @returns {string|null} The action name, or null for any other statement.
 */
export function actionCalledBy(statement, actions) {
  let program;
  try {
    program = parseExpressionProgram(statement);
  } catch {
    return null;
  }
  if (program.body.length !== 1) return null;
  const node = program.body[0];
  if (node.type !== 'Call' || node.callee?.type !== 'Identifier') return null;
  return Object.hasOwn(actions || {}, node.callee.name) ? node.callee.name : null;
}

/**
 * The local names a component's own imports bind, excluding bridges and the runtime entry.
 * @param {string} source - The component source.
 * @param {string[]} bridgeLocals - Local names already bound as bridges.
 * @returns {string[]} Local binding names, in source order.
 */
export function collectImportBindings(source, bridgeLocals) {
  const bridges = new Set(bridgeLocals);
  const names = [];

  for (const statement of collectImportStatements(source)) {
    const match = statement.match(/^import\s+([\s\S]*?)\s+from\s*['"]([^'"]*)['"]/);
    if (!match || /^(avenx-core(\/(runtime|core))?)$/.test(match[2])) continue;

    const clause = match[1].trim();
    const braceStart = clause.indexOf('{');
    const head = (braceStart === -1 ? clause : clause.slice(0, braceStart)).replace(/,\s*$/, '').trim();
    const star = head.match(/^(?:([A-Za-z_$][\w$]*)\s*,\s*)?\*\s+as\s+([A-Za-z_$][\w$]*)$/);
    if (star) {
      if (star[1]) names.push(star[1]);
      names.push(star[2]);
    } else if (/^[A-Za-z_$][\w$]*$/.test(head)) {
      names.push(head);
    }

    if (braceStart !== -1) {
      const close = clause.indexOf('}', braceStart);
      const inner = close === -1 ? clause.slice(braceStart + 1) : clause.slice(braceStart + 1, close);
      for (const part of inner.split(',')) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        const aliased = trimmed.split(/\s+as\s+/);
        const local = (aliased[1] || aliased[0]).trim();
        if (/^[A-Za-z_$][\w$]*$/.test(local)) names.push(local);
      }
    }
  }

  return names.filter((name) => !bridges.has(name) && !names.includes(name, names.indexOf(name) + 1));
}

/**
 * Builds the atomic descriptor the generated constructor carries.
 * @param {Object<string, {atomic: boolean, onConflict: string=}>} modifiers - Parsed modifiers.
 * @param {Object<string, string>} methods - The component's action bodies.
 * @returns {Object<string, object>|null} The descriptor, or null when there is nothing to emit.
 */
export function buildAtomicSpec(modifiers, methods) {
  if (!modifiers) return null;
  /** @type {Object<string, object>} */
  const spec = {};
  let found = false;
  for (const name of Object.keys(modifiers).sort()) {
    if (!Object.prototype.hasOwnProperty.call(methods || {}, name)) continue;
    const modifier = modifiers[name];
    if (!modifier || !modifier.atomic) continue;
    spec[name] = modifier.onConflict ? { onConflict: modifier.onConflict } : {};
    found = true;
  }
  return found ? spec : null;
}

/**
 * Validates unit contracts and (when `validateOnly` is true) template expressions.
 * @param {Array<object>} astNodes - Parsed template AST nodes.
 * @param {string} template - Processed template HTML.
 * @param {object} unit - Unit declarations and file metadata.
 * @param {object} options - Validation behavior callbacks.
 * @param {boolean} options.validateOnly - Stop after validation without emitting.
 * @param {((error: Error) => void)|null} options.collect - Error collector, or null.
 * @param {(error: Error) => void} options.raise - Error raiser callback.
 * @returns {boolean} True when validation-only mode completed and compilation should stop.
 */
export function validateUnitContracts(astNodes, template, unit, { validateOnly, collect, raise }) {
  const { name, filePath, content, contracts, state, computed, methods, resources, config } = unit;
  const target = { name, filePath, contracts, state, computed, methods, resources, config };
  let validation = { valid: true, errors: [], warnings: [] };
  if (!collect) {
    validation = ContractValidator.validate(astNodes, target);
  } else {
    try {
      validation = ContractValidator.validate(astNodes, target);
    } catch (error) {
      collect(error);
    }
  }
  if (!validation.valid && validation.errors.length > 0) {
    for (const error of collect ? validation.errors : validation.errors.slice(0, 1)) raise(error);
  }
  if (!validateOnly) return false;
  for (const error of validateComponentExpressions({ name, filePath, content, template, computed })) raise(error);
  return true;
}

/**
 * Records trace locations and Atlas unit metadata for a parsed unit.
 * @param {object} unit - Parsed unit descriptors.
 * @param {object} targets - Explicit retention targets.
 * @param {Map<string, object>} targets.locations - Trace locations map.
 * @param {object|null} targets.model - Active Atlas model, or null.
 * @param {Map<string, object>} targets.bridges - Bridge descriptors map.
 * @param {Array<object>} targets.atlasUnits - Accumulated Atlas units list.
 * @returns {object} The `atlasInput` descriptor for incremental caching.
 */
export function recordUnitMetadata(unit, { locations, model, bridges, atlasUnits }) {
  const { name, kind, filePath, rootDir, content, computed, methods, resources, contracts } = unit;
  locations.set(name, collectLocations({ name, filePath, rootDir, content, computed, methods, resources, contracts }));

  const atlasInput = { ...unit };
  delete atlasInput.isPage;

  if (model) {
    const atlasUnit = addCachedComponentUnit(model, { ...atlasInput, bridges });
    atlasUnits.push({ name, filePath, content, kind, masked: atlasUnit.masked, starts: atlasUnit.starts });
  }

  return atlasInput;
}

/**
 * Emits the compiled JavaScript class and records module metadata, render
 * fallbacks, and expression gaps on explicit output containers.
 * @param {object} unit - Parsed and lowered unit data.
 * @param {object} outputs - Explicit output containers.
 * @param {Array<object>} outputs.renderFallbacks - Render fallback sink.
 * @param {Array<object>} outputs.expressionGaps - Expression gap sink.
 * @param {Map<string, object>} outputs.moduleMeta - Module metadata map.
 * @returns {string} The emitted JavaScript class source.
 */
export function emitUnit(unit, { renderFallbacks, expressionGaps, moduleMeta }) {
  const {
    name,
    isPage,
    filePath,
    content,
    displayPath,
    state,
    computed,
    methods,
    resources,
    styles,
    contracts,
    actionModifiers,
    provide,
    inject,
    importedLocals,
    bridgeBindings,
    template,
    templateDeps,
    exprLocations,
    rendered,
    voidTags,
    production,
  } = unit;

  const prodExprLocations = exprLocations ? { locations: exprLocations.locations } : null;
  const shipTemplate = !rendered.program || !production;
  const templateLiteral = JSON.stringify(shipTemplate ? template : '');

  const optionParts = [];
  if (importedLocals.length > 0) optionParts.push(`imports: { ${importedLocals.join(', ')} }`);
  const contractsList = Array.from(contracts || []);
  if (contractsList.length > 0) optionParts.push(`contracts: ${JSON.stringify(contractsList)}`);
  const atomicSpec = buildAtomicSpec(actionModifiers, methods);
  if (atomicSpec) optionParts.push(`atomic: ${JSON.stringify(atomicSpec)}`);
  if (templateDeps !== undefined) optionParts.push(`templateDeps: ${JSON.stringify(templateDeps)}`);
  if (exprLocations) {
    optionParts.push(`exprLocations: ${JSON.stringify(production ? prodExprLocations : exprLocations)}`);
    if (!production) optionParts.push(`__filename: ${JSON.stringify(displayPath || '')}`);
  }

  let programStatic = '';
  if (rendered.program) {
    const programTables = buildProgramTables(name, rendered.expressions, rendered.statements);
    if (programTables.failure) {
      renderFallbacks.push({
        name,
        reason: 'an expression the code generator could not compile',
        detail: `${programTables.failure.source} (${programTables.failure.reason})`,
      });
      rendered.program = null;
    } else {
      optionParts.push(`program: ${name}.__axProgram`);
      let debugStatic = '';
      if (rendered.expressions.length > 0) {
        debugStatic += `${name}.__axProgramExprSrc = ${JSON.stringify(rendered.expressions)};\n`;
      }
      if (!production) {
        if (rendered.statements.length > 0) {
          debugStatic += `${name}.__axProgramStmtSrc = ${JSON.stringify(rendered.statements)};\n`;
        }
      } else {
        const stmtActions = rendered.statements.map((statement) => actionCalledBy(statement, methods));
        if (stmtActions.some((action) => action !== null)) {
          debugStatic += `${name}.__axProgramStmtActions = ${JSON.stringify(stmtActions)};\n`;
        }
      }
      programStatic = `\n${name}.__axProgram = ${JSON.stringify(rendered.program)};\n${programTables.source}${debugStatic}`;
    }
  }

  const collected = collectExpressions({ template, computed, program: rendered.program, voidTags });
  collected.actions = methods;
  collected.resources = resourceBodies(resources);
  const table = buildExpressionTable(name, collected);
  if (table.refusals.length > 0 || table.gaps.length > 0) {
    const lineOf = (source) => {
      const index = typeof source === 'string' ? content.indexOf(source) : -1;
      return index >= 0 ? content.slice(0, index).split('\n').length : null;
    };
    expressionGaps.push({
      name,
      filePath,
      refusals: table.refusals,
      gaps: table.gaps.map((gap) => ({ ...gap, line: lineOf(gap.source) })),
    });
  }
  const expressionStatic = table.source;

  const methodStrings = Object.entries(methods)
    .map(([key, body]) => {
      const drop = production && table.compiledActions && table.compiledActions.has(key);
      return `${JSON.stringify(key)}: ${JSON.stringify(drop ? '' : body)}`;
    })
    .join(',\n        ');
  const contractsParam = optionParts.length > 0 ? `, { ${optionParts.join(', ')} }` : '';

  moduleMeta.set(path.resolve(filePath), {
    importedLocals,
    className: name,
    isPage,
    imports: collectImportStatements(content),
    bridgeBindings,
  });

  const bridgesExpr =
    bridgeBindings.length > 0
      ? `{ ...bridges, ${bridgeBindings.map((entry) => `${JSON.stringify(entry.local)}: ${entry.binding}`).join(', ')} }`
      : 'bridges';

  let locationStatics = '';
  if (exprLocations) {
    locationStatics += `\n${name}.__axExprLocations = ${JSON.stringify(
      production ? prodExprLocations : exprLocations,
    )};`;
  }
  if (!production) locationStatics += `\n${name}.__source = ${JSON.stringify(content)};`;

  let instanceFields = '';
  if (Array.isArray(provide) && provide.length > 0) instanceFields += `\n    provide = ${JSON.stringify(provide)};`;
  if (
    (Array.isArray(inject) && inject.length > 0) ||
    (inject && typeof inject === 'object' && !Array.isArray(inject) && Object.keys(inject).length > 0)
  ) {
    instanceFields += `\n    inject = ${JSON.stringify(inject)};`;
  }
  if (instanceFields) instanceFields += '\n';

  const baseClass = isPage ? 'AvenxPage' : 'AvenxComponent';
  const kindLabel = isPage ? 'Page component' : 'Component';
  const ctorParams = isPage ? 'bridges, componentRegistry, props' : 'bridges, props';
  const registryDoc = isPage ? '\n     * @param {Object} componentRegistry - Registry of components.' : '';
  const propsDoc = isPage ? 'Page properties.' : 'Component properties.';
  const registryArg = isPage ? 'componentRegistry, props' : 'props';

  return `
/**
 * ${kindLabel} representing ${name}.
 */
class ${name} extends ${baseClass} {${instanceFields}
    /**
     * @param {Object} bridges - Mapped bridges.${registryDoc}
     * @param {Object} props - ${propsDoc}
     */
    constructor(${ctorParams}) {
        super(${JSON.stringify(state)}, ${JSON.stringify(computed)}, ${bridgesExpr}, ${templateLiteral}, { ${methodStrings} }, ${registryArg}, ${JSON.stringify(styles)}, ${JSON.stringify(resources)}${contractsParam});
    }
}
${programStatic}${expressionStatic}${locationStatics}`;
}
