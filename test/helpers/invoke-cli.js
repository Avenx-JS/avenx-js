/**
 * @file invoke-cli.js
 * @description Runs a CLI command in the test's own process.
 *
 * For a test file with many CLI calls: starting Node for each of them can take
 * the file past the runner's 60 s limit. What only a process has, such as its
 * real exit status, needs a start of `bin/avenx.js`.
 */

import { format } from 'node:util';
import { AvenxCLI } from '../../bin/cli.js';
import { setColorEnabled } from '../../bin/colors.js';
import { reportFatal } from '../../bin/fatal.js';
import { defaultFormatter, logger } from '../../lib/core/runtime/AvenxLogger.js';

/**
 * Runs a CLI command in a given project, in this process. A build that fails
 * with an Avenx code is reported as `bin/avenx.js` does it. Any other error is
 * a bug and is passed on.
 * @param {string} cwd - Project directory.
 * @param {string} command - The command.
 * @param {...string} args - Its arguments.
 * @returns {Promise<{status: number, output: string}>} Exit status and combined output.
 */
export async function invokeCli(cwd, command, ...args) {
  const { log, info, debug, warn, error } = console;
  const { exit, exitCode } = process;
  let stdout = '';
  let stderr = '';
  let exited;
  console.log = (...values) => {
    stdout += `${format(...values)}\n`;
  };
  console.info = console.debug = console.log;
  console.error = (...values) => {
    stderr += `${format(...values)}\n`;
  };
  console.warn = console.error;
  // An exit would end the test file early, and the runner counts exit code 0 as a pass.
  // It is kept, because the command may catch what is thrown here.
  process.exit = (code) => {
    exited ??= new Error(`avenx ${command} called process.exit(${code}):\n${stdout}${stderr}`);
    throw exited;
  };
  // As in a started CLI, and left that way: no colors, no terminal to ask a
  // question in, and a logger that no earlier build has silenced.
  setColorEnabled(false);
  process.stdin.isTTY = false;
  logger.configure({ level: 'info', silent: false, formatter: defaultFormatter });
  process.exitCode = undefined;
  try {
    await new AvenxCLI({ baseDir: cwd }).run(command, args).catch((error) => {
      if (command !== 'build' || !String(error?.code).startsWith('AVX_')) throw error;
      reportFatal(error);
    });
    if (exited) throw exited;
    return { status: process.exitCode ?? 0, output: stdout + stderr };
  } finally {
    process.exitCode = exitCode;
    process.exit = exit;
    Object.assign(console, { log, info, debug, warn, error });
  }
}
