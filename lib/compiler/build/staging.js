import fs from 'fs';
import path from 'path';
import { AvenxErrorCodes } from '../../core/runtime/AvenxError.js';
import { BuildError } from '../errors/index.js';

/**
 * Writes every artifact to staging on the destination filesystem.
 * @param {string} distDir - Output directory.
 * @param {Map<string, string>} outputs - Artifact names and contents.
 * @returns {string} The result.
 */
export function writeStaging(distDir, outputs) {
  const staging = path.join(distDir, `.avenx-staging-${process.pid}`);

  try {
    fs.rmSync(staging, { recursive: true, force: true });
    fs.mkdirSync(staging, { recursive: true });

    for (const [fileName, contents] of outputs) {
      const dest = path.join(staging, fileName);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, contents);
    }
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw new BuildError(AvenxErrorCodes.COMPILER_DIST_CREATION_FAILED, `${distDir} (${err.message})`);
  }

  return staging;
}

/**
 * Renames staged artifacts into place in the supplied order.
 * @param {string} distDir - Output directory.
 * @param {string} staging - Staging directory.
 * @param {string[]} files - Artifact names.
 * @returns {void} The result.
 */
export function promoteStaging(distDir, staging, files) {
  for (const fileName of files) {
    const from = path.join(staging, fileName);
    const to = path.join(distDir, fileName);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    try {
      fs.renameSync(from, to);
    } catch (err) {
      throw new BuildError(AvenxErrorCodes.COMPILER_DIST_CREATION_FAILED, `${to} (${err.message})`);
    }
  }
}
