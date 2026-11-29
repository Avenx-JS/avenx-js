import fs from 'fs';
import path from 'path';
import { logger } from '../../../core/runtime/AvenxLogger.js';
import { replaceEnvVariables } from '../../../env.js';

/**
 * Registers guard source modules without rewriting imports.
 * @param {object} options
 * @param {string} options.rootDir
 * @param {string} options.srcDir
 * @param {object} options.config
 * @param {Map<string, string>} virtualModules
 * @returns {void}
 */
export function processGuards({ rootDir, srcDir, config }, virtualModules) {
  const scan = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.guard.js')) continue;
      const filePath = path.join(dir, file);
      const name =
        path
          .basename(file, '.guard.js')
          .split(/[-_]/)
          .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
          .join('') + 'Guard';
      logger.info(`[Guard] ${name}`);
      virtualModules.set(
        path.resolve(filePath),
        replaceEnvVariables(fs.readFileSync(filePath, 'utf-8'), path.relative(rootDir, filePath), config),
      );
    }
  };

  scan(path.join(srcDir, 'global'));
  scan(path.join(srcDir, 'guards'));
}
