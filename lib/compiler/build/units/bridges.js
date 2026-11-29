import fs from 'fs';
import path from 'path';
import { logger } from '../../../core/runtime/AvenxLogger.js';
import { AvenxErrorCodes } from '../../../core/runtime/AvenxError.js';
import { BuildError } from '../../errors/index.js';
import { reportWarning } from '../../utils/warningReporter.js';
import {
  analyzeBridgeFile,
  findBridgeImports,
  declaredMembers,
  extractSubscriptions,
  suggestName,
} from '../../BridgeParser.js';
import { replaceEnvVariables } from '../../../env.js';
import { addBridgeUnit } from '../../atlas/build.js';
import { bridgeModule } from '../../modules.js';
import { findBridgeFiles, findBridgeConsumerFiles, readBridgeConsumer } from '../discovery.js';

/**
 * Discovers bridges, records Atlas units and emits reachable bridge modules.
 * @param {object} options
 * @param {string} options.rootDir
 * @param {string} options.srcDir
 * @param {object|null} options.model
 * @param {object} options.config
 * @param {import('../discovery.js').ConsumerCache} options.consumerCache
 * @param {Map<string, string>|null} [virtualModules]
 * @param {object[]|null} [registrations]
 * @returns {{bridges: Map<string, object>}}
 */
export function processBridges(
  { rootDir, srcDir, model, config, consumerCache },
  virtualModules = null,
  registrations = null,
) {
  /** @type {Map<string, object>} */
  const bridges = new Map();

  for (const filePath of findBridgeFiles(srcDir)) {
    const descriptor = analyzeBridgeFile(filePath, replaceEnvVariables);
    if (!descriptor) {
      throw new BuildError(AvenxErrorCodes.COMPILER_BRIDGE_INVALID_MODULE, path.relative(rootDir, filePath));
    }

    bridges.set(path.resolve(filePath), descriptor);
  }

  // Every bridge enters the model, reachable or not: `avenx atlas` should
  // describe the project as written, and a bridge omitted from the bundle
  // for having no importer is exactly what `inspect` needs to report.
  if (model) {
    for (const descriptor of bridges.values()) {
      addBridgeUnit(model, descriptor, {
        rootDir: rootDir,
        source: replaceEnvVariables(fs.readFileSync(descriptor.filePath, 'utf-8')),
        bridges,
      });
    }
  }

  // Bridge names become identifiers in the bundle, so they have to be unique.
  const byName = new Map();
  for (const descriptor of bridges.values()) {
    if (!byName.has(descriptor.name)) {
      byName.set(descriptor.name, []);
    }
    byName.get(descriptor.name).push(descriptor.filePath);
  }
  const duplicates = [...byName.entries()].filter(([, paths]) => paths.length > 1);
  if (duplicates.length > 0) {
    const details = duplicates
      .map(([name, paths]) => `  "${name}":\n${paths.map((item) => `    - ${item}`).join('\n')}`)
      .join('\n');
    throw new BuildError(AvenxErrorCodes.COMPILER_BRIDGE_DUPLICATE_NAME, details);
  }

  // Reachability: a modern bridge ships only when something imports it,
  // directly or through another bridge.
  const reachable = new Set();
  const visit = (resolvedPath) => {
    const key = path.resolve(resolvedPath);
    if (reachable.has(key)) return;
    const descriptor = bridges.get(key);
    if (!descriptor) return;
    reachable.add(key);
    for (const entry of descriptor.bridgeImports) {
      visit(entry.resolved);
    }
  };

  for (const consumer of findBridgeConsumerFiles(srcDir, consumerCache)) {
    const source = readBridgeConsumer(consumer, consumerCache);
    for (const entry of findBridgeImports(consumer, source)) {
      if (!bridges.has(path.resolve(entry.resolved))) {
        throw new BuildError(
          AvenxErrorCodes.COMPILER_BRIDGE_NOT_FOUND,
          entry.specifier,
          path.relative(rootDir, consumer),
          entry.resolved,
          [...bridges.values()].map((item) => item.name).join(', ') || 'none',
        );
      }
      visit(entry.resolved);
    }
  }

  // Emission order and cycle detection are the bundler's job now: it orders
  // the whole graph topologically and reports a cycle that carries a binding
  // which cannot cross it, rather than every cycle regardless of what it
  // carries. A bridge module is generated for each reachable bridge and the
  // graph decides the rest.
  for (const key of reachable) {
    const descriptor = bridges.get(key);
    if (!descriptor) continue;
    logger.info(`[Bridge] ${descriptor.name}`);

    if (virtualModules) {
      const source = replaceEnvVariables(
        fs.readFileSync(descriptor.filePath, 'utf-8'),
        path.relative(rootDir, descriptor.filePath),
        config,
      );
      virtualModules.set(
        path.resolve(descriptor.filePath),
        bridgeModule({ name: descriptor.name, binding: descriptor.binding, source }),
      );
    }
    if (registrations) {
      registrations.push({ name: descriptor.name, file: path.resolve(descriptor.filePath), kind: 'bridge' });
    }
  }

  const unused = [...bridges.values()].filter((item) => !reachable.has(path.resolve(item.filePath)));
  for (const descriptor of unused) {
    logger.info(`[Bridge] ${descriptor.name} — not imported anywhere, omitted from the bundle`);
  }

  return { bridges };
}

/**
 * Reports undeclared bridge members and events in consumer traversal order.
 * @param {object} options
 * @param {string} options.rootDir
 * @param {string} options.srcDir
 * @param {object} options.config
 * @param {import('../discovery.js').ConsumerCache} options.consumerCache
 * @param {Map<string, object>} bridges
 * @returns {void}
 */
export function validateBridgeUsage({ rootDir, srcDir, config, consumerCache }, bridges) {
  if (bridges.size === 0) return;

  for (const consumer of findBridgeConsumerFiles(srcDir, consumerCache)) {
    const source = readBridgeConsumer(consumer, consumerCache);
    const imports = findBridgeImports(consumer, source);
    if (imports.length === 0) continue;

    const relative = path.relative(rootDir, consumer);
    // Scan the body only: an import specifier such as './auth.bridge.js'
    // would otherwise look like a member access on `auth`.
    const body = source.replace(/^[ \t]*import\s+(?:[\s\w$,{}*]*?\s+from\s+)?['"][^'"]*['"];?[ \t]*\r?\n?/gm, '');
    const byLocal = new Map();
    for (const entry of imports) {
      const descriptor = bridges.get(path.resolve(entry.resolved));
      if (descriptor) {
        byLocal.set(entry.local, descriptor);
      }
    }

    for (const [local, descriptor] of byLocal) {
      const members = declaredMembers(descriptor);
      const accessRegex = new RegExp(`\\b${local}\\s*(?:\\?\\.|\\.)\\s*([A-Za-z_$][\\w$]*)`, 'g');
      const reported = new Set();
      let match;
      while ((match = accessRegex.exec(body)) !== null) {
        const member = match[1];
        if (members.includes(member) || reported.has(member)) continue;
        reported.add(member);
        reportWarning(
          AvenxErrorCodes.COMPILER_BRIDGE_UNKNOWN_MEMBER,
          new BuildError(
            AvenxErrorCodes.COMPILER_BRIDGE_UNKNOWN_MEMBER,
            descriptor.name,
            member,
            relative,
            suggestName(member, members),
            members.join(', '),
          ),
          config,
        );
      }
    }

    for (const { target, event } of extractSubscriptions(body)) {
      const descriptor = byLocal.get(target);
      if (!descriptor || descriptor.events.includes(event)) continue;
      reportWarning(
        AvenxErrorCodes.COMPILER_BRIDGE_UNKNOWN_EVENT,
        new BuildError(
          AvenxErrorCodes.COMPILER_BRIDGE_UNKNOWN_EVENT,
          descriptor.name,
          event,
          relative,
          suggestName(event, descriptor.events),
          descriptor.events.join(', ') || 'none',
        ),
        config,
      );
    }
  }
}
