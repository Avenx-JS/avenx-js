import fs from 'fs';
import path from 'path';
import { logger } from '../../../core/runtime/AvenxLogger.js';
import { pageChunkModule } from '../../modules.js';
import { wrapUnit } from './shared.js';

/**
 * Compiles pages and populates the supplied lazy page-chunk state in place.
 * @param {object} options
 * @param {string} options.srcDir
 * @param {string} options.rootDir
 * @param {object} options.config
 * @param {object} options.componentParser
 * @param {boolean} options.codeSplitting
 * @param {Map<string, object>} [options.pageChunks]
 * @param {Map<string, object>} options.moduleMeta
 * @param {Map<string, string>|null} [virtualModules]
 * @param {object[]|null} [registrations]
 * @param {Set<string>|null} [targetFiles]
 * @returns {void}
 */
export function processPages(options, virtualModules = null, registrations = null, targetFiles = null) {
  const { srcDir, rootDir, componentParser, codeSplitting, moduleMeta } = options;

  const pageDir = path.join(srcDir, 'pages');

  const scan = (dir) => {
    if (!fs.existsSync(dir)) return;

    fs.readdirSync(dir).forEach((file) => {
      const fullPath = path.join(dir, file);

      if (fs.statSync(fullPath).isDirectory()) {
        scan(fullPath);
        return;
      }
      if (!file.endsWith('.page.js')) return;
      if (targetFiles && !targetFiles.has(path.resolve(fullPath))) return;

      logger.info(`[Compiling Page] ${file}`);

      const name = path
        .basename(file, '.page.js')
        .split(/[-_]/)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join('');

      const compiled = componentParser.parse(fullPath, 'page');
      if (codeSplitting) {
        const relativeToPages = path.relative(pageDir, fullPath).split(path.sep).join('/');
        const chunkFileName = `pages/${relativeToPages}`;
        if (!options.pageChunks) {
          options.pageChunks = new Map();
        }
        const meta = moduleMeta.get(path.resolve(fullPath));
        const chunkSource = pageChunkModule({
          className: meta ? meta.className : name,
          body: compiled,
          imports: meta ? meta.imports : [],
          bridgeBindings: meta ? meta.bridgeBindings : [],
        });
        options.pageChunks.set(chunkFileName, {
          name,
          fullPath,
          source: chunkSource,
          chunkPath: `./${chunkFileName}`,
        });

        if (registrations) {
          registrations.push({
            name,
            file: path.resolve(fullPath),
            kind: 'page',
            lazy: true,
            chunkPath: `./${chunkFileName}`,
          });
        }
      } else {
        if (virtualModules) {
          virtualModules.set(path.resolve(fullPath), wrapUnit({ rootDir, moduleMeta }, fullPath, compiled));
        }
        if (registrations) {
          registrations.push({ name, file: path.resolve(fullPath), kind: 'page' });
        }
      }
    });
  };

  scan(pageDir);
}
