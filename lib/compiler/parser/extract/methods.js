/**
 * @file methods.js
 * @description Extracts and validates `<action />` declarations from component sources.
 * @module lib/compiler/parser/extract/methods
 */

import path from 'path';
import { AvenxErrorCodes } from '../../../core/runtime/AvenxError.js';
import { RESERVED_INSTANCE_METHOD_KEYS } from '../../../core/runtime/AvenxComponent.js';
import { findTagEnd } from '../../../core/utils/markupLexer.js';
import { TemplateValidationError } from '../../errors/index.js';
import ExpressionParser from '../../expressionParser.js';
import { reportWarning } from '../../utils/warningReporter.js';
import { loadAvenxConfig } from '../projectConfig.js';
import { validateActionBareDollarMembers } from '../validate.js';

/**
 * Extracts actions (methods) from the component's `<action />` tags and validates method names.
 * @param {string} content - The content of the component file.
 * @param {string} [name] - Component name.
 * @param {string} [filePath] - Component file path.
 * @param {object|null} [config] - Explicit per-call project configuration override.
 * @param {object} [options] - Parser configuration and collaborators.
 * @param {object|null} [options.config] - Parser-level project configuration fallback.
 * @param {ExpressionParser|null} [options.expressionParser] - Expression parser instance.
 * @returns {Object<string, string>} A map of method names to their stringified bodies.
 */
export function extractMethods(
  content,
  name = '',
  filePath = '',
  config = null,
  { config: parserConfig = null, expressionParser = null } = {},
) {
  const activeConfig = config || parserConfig || (filePath ? loadAvenxConfig(path.dirname(filePath)) : null);
  const methods = (expressionParser || new ExpressionParser(activeConfig)).parseMethods(content);
  if (methods && typeof methods === 'object') {
    for (const methodName of Object.keys(methods)) {
      if (RESERVED_INSTANCE_METHOD_KEYS.includes(methodName)) {
        const actionMatchIdx = content.search(new RegExp(`<action\\s+[^>]*name=["']${methodName}["']`));
        const err = new TemplateValidationError(
          AvenxErrorCodes.COMPONENT_METHOD_RESERVED_KEY_COLLISION,
          methodName,
          name || (filePath ? path.basename(filePath) : 'Component'),
        );
        if (actionMatchIdx >= 0) {
          const tagEnd = findTagEnd(content, actionMatchIdx);
          err.setLocation({
            source: content,
            index: actionMatchIdx,
            endIndex: tagEnd >= 0 ? tagEnd + 1 : undefined,
            filename: filePath,
          });
        }
        reportWarning(AvenxErrorCodes.COMPONENT_METHOD_RESERVED_KEY_COLLISION, err, activeConfig);
      }
    }
  }
  validateActionBareDollarMembers(content, filePath, name, activeConfig);
  return methods;
}
