import fs from 'fs';
import path from 'path';
import { logger } from '../../../core/runtime/AvenxLogger.js';
import { AvenxErrorCodes } from '../../../core/runtime/AvenxError.js';
import { BuildError } from '../../errors/index.js';
import { reportWarning } from '../../utils/warningReporter.js';
import { wrapUnit } from './shared.js';

/**
 * Compiles components in the existing dependency traversal order.
 * @param {object} options
 * @param {string} options.srcDir
 * @param {string} options.rootDir
 * @param {object} options.config
 * @param {object} options.componentParser
 * @param {Map<string, object>} options.moduleMeta
 * @param {Map<string, string>|null} [virtualModules]
 * @param {Set<string>|null} [targetFiles]
 * @returns {void}
 */
export function processComponents(
  { srcDir, rootDir, config, componentParser, moduleMeta },
  virtualModules = null,
  targetFiles = null,
) {
  const compDir = srcDir;
  const classNameMap = new Map();
  const pathToClassName = new Map();

  const toClassName = (fileName) =>
    path
      .basename(fileName, '.component.js')
      .split(/[-_]/)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join('');

  const scan = (dir) => {
    if (!fs.existsSync(dir)) return;

    fs.readdirSync(dir).forEach((file) => {
      const fullPath = path.join(dir, file);

      if (fs.statSync(fullPath).isDirectory()) {
        scan(fullPath);
      } else if (file.endsWith('.component.js')) {
        const className = toClassName(file);

        if (!classNameMap.has(className)) {
          classNameMap.set(className, []);
        }

        classNameMap.get(className).push(fullPath);
        pathToClassName.set(path.resolve(fullPath), className);
      }
    });
  };

  scan(compDir);

  const duplicates = [...classNameMap.entries()].filter(([, paths]) => paths.length > 1);

  if (duplicates.length > 0) {
    const details = duplicates
      .map(([className, paths]) => `  "${className}":\n${paths.map((p) => `    - ${p}`).join('\n')}`)
      .join('\n');

    throw new BuildError(AvenxErrorCodes.COMPILER_DUPLICATE_COMPONENT_NAME, details);
  }

  // Build dependency graph for components
  const graph = new Map();
  classNameMap.forEach((paths, className) => {
    const fullPath = paths[0];
    const deps = new Set();
    if (fs.existsSync(fullPath)) {
      const content = fs.readFileSync(fullPath, 'utf-8');

      // Extract dependencies from JS import statements
      const importRegex = /import\s+(?:[\s\w$,{}*]*?\s+from\s+['"](.*?)['"]|['"](.*?)['"]);?/g;
      let match;
      while ((match = importRegex.exec(content)) !== null) {
        const importSpecifier = match[1] || match[2];
        if (importSpecifier && importSpecifier.startsWith('.')) {
          let resolved = path.resolve(path.dirname(fullPath), importSpecifier);
          if (!resolved.endsWith('.js')) {
            if (fs.existsSync(`${resolved}.component.js`)) {
              resolved = `${resolved}.component.js`;
            } else if (fs.existsSync(`${resolved}.js`)) {
              resolved = `${resolved}.js`;
            }
          }
          const targetClassName = pathToClassName.get(resolved);
          if (targetClassName && targetClassName !== className) {
            deps.add(targetClassName);
          }
        }
      }

      // Extract dependencies from HTML template tags (e.g. <ChildComp />)
      const tagRegex = /<([A-Z][a-zA-Z0-9]*)\b/g;
      while ((match = tagRegex.exec(content)) !== null) {
        const tagName = match[1];
        if (classNameMap.has(tagName) && tagName !== className) {
          deps.add(tagName);
        }
      }
    }
    graph.set(className, Array.from(deps));
  });

  // Cycle detection & topological sort using DFS
  const visited = new Set();
  const visiting = new Map();
  const reportedCycles = new Set();
  const orderedClasses = [];

  const dfs = (className, stack = []) => {
    if (visited.has(className)) return;
    if (visiting.has(className)) {
      const startIndex = stack.indexOf(className);
      const cyclePath = stack.slice(startIndex).concat(className);
      const cycleStr = cyclePath.join(' -> ');
      if (!reportedCycles.has(cycleStr)) {
        reportedCycles.add(cycleStr);
        reportWarning(
          AvenxErrorCodes.COMPILER_CIRCULAR_DEPENDENCY,
          new BuildError(AvenxErrorCodes.COMPILER_CIRCULAR_DEPENDENCY, cycleStr),
          config,
        );
      }
      return;
    }

    visiting.set(className, stack.length);
    stack.push(className);

    const deps = graph.get(className) || [];
    for (const dep of deps) {
      dfs(dep, stack);
    }

    stack.pop();
    visiting.delete(className);
    visited.add(className);
    orderedClasses.push(className);
  };

  classNameMap.forEach((_, className) => {
    if (!visited.has(className)) {
      dfs(className);
    }
  });

  orderedClasses.forEach((className) => {
    const paths = classNameMap.get(className);
    if (!paths || paths.length === 0) return;
    const fullPath = paths[0];
    if (targetFiles && !targetFiles.has(path.resolve(fullPath))) return;
    logger.info(`[Compiling] ${path.basename(fullPath)}`);
    const compiled = componentParser.parse(fullPath);
    if (virtualModules) {
      virtualModules.set(path.resolve(fullPath), wrapUnit({ rootDir, moduleMeta }, fullPath, compiled));
    }
  });
}
