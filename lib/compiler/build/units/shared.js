import path from 'path';
import { AvenxErrorCodes } from '../../../core/runtime/AvenxError.js';
import { BuildError } from '../../errors/index.js';
import { componentModule } from '../../modules.js';

/**
 * Frames a parsed component or page as an ES module.
 * @param {object} options
 * @param {string} options.rootDir
 * @param {Map<string, object>} options.moduleMeta
 * @param {string} filePath
 * @param {string} compiled
 * @returns {string}
 */
export function wrapUnit({ rootDir, moduleMeta }, filePath, compiled) {
  const meta = moduleMeta.get(path.resolve(filePath));
  if (!meta) {
    throw new BuildError(
      AvenxErrorCodes.COMPILER_MODULE_UNREADABLE,
      path.relative(rootDir, filePath),
      'the compiler produced no module information for this unit',
    );
  }
  return componentModule({
    className: meta.className,
    body: compiled,
    isPage: meta.isPage,
    imports: meta.imports,
    bridgeBindings: meta.bridgeBindings,
  });
}
