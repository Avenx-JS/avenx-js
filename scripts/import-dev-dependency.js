/**
 * @file import-dev-dependency.js
 * @description Imports a development dependency for a check script. When the
 * package is not installed, prints one sentence naming it and the command
 * that installs it, then exits with status 1, instead of Node's
 * module-resolution stack trace.
 */

/**
 * @param {string} name - Package to import, e.g. `typescript`.
 * @param {string} script - Name of the calling script, used in the message.
 * @returns {Promise<any>} The package's module namespace.
 */
export async function importDevDependency(name, script) {
  try {
    return await import(name);
  } catch (error) {
    if (error?.code === 'ERR_MODULE_NOT_FOUND' && error.message.includes(`'${name}'`)) {
      console.error(`❌ ${script} needs the "${name}" package, which is not installed.`);
      console.error('   Run "npm install" in the repository root.');
      process.exit(1);
    }
    throw error;
  }
}
