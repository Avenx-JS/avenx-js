import { AvenxGuard } from 'avenx-core/runtime';

/**
 * Takes a while to answer, so that the navigation can be seen in progress. It
 * refuses a route with `?deny=1`.
 */
export default class SlowGuard extends AvenxGuard {
  /**
   * @param {{hash: string}} to - The route being entered.
   * @returns {Promise<boolean>} The answer, after a delay.
   */
  async canActivate(to) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    return !String(to.hash).includes('deny');
  }
}
