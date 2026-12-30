/**
 * Waiting for state that an asynchronous adapter is still reading.
 * @module @avenx/persistence/hydrated
 */

import { configError } from './diagnostics.js';
import { listControllers } from './registry.js';

/**
 * The mark every Avenx bridge carries. Taken from the symbol registry, which
 * needs no import and so works in the standalone build too.
 * @type {symbol}
 */
const IS_BRIDGE = Symbol.for('avenx.bridge');

/**
 * Waits until the stored state of asynchronous adapters is in the bridges.
 *
 * Without this a bridge shows its declared state first and changes when the
 * read is over. Mounting afterwards trades that flash for a later first paint.
 *
 * A bridge starts reading on first use, so the ones passed in are initialized
 * here. Every read under way is waited for, because a bridge that was in use
 * already does not tell which read is its own. A read that fails is over too:
 * it is reported like any other failure, and the application can start.
 * @param {...object} bridges - The persisted bridges the first render needs.
 * @returns {Promise<void>} Resolves when no read is under way. Rejects only
 *   when an argument is not a bridge, or a bridge's `setup()` throws.
 */
export async function whenHydrated(...bridges) {
  for (const bridge of bridges) {
    if (!bridge || bridge[IS_BRIDGE] !== true) {
      throw configError('whenHydrated() expects bridges, as in: whenHydrated(cart, prefs).');
    }
    // Listing the members is a use like any other, and runs setup().
    Reflect.ownKeys(bridge);
  }
  await Promise.all(listControllers().map((controller) => controller.hydrating));
}
