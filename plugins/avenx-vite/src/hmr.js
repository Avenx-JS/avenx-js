import { isAvenxFile } from './utils.js';

/**
 * Handles Hot Module Replacement for Avenx files.
 * @param {import('vite').HmrContext} ctx
 * @param {(...args: any[]) => void} [log] - Debug logger; a no-op by default.
 * @returns {Array<never>|undefined}
 */
export function handleAvenxHotUpdate(ctx, log = () => {}) {
  const { file, server } = ctx;

  if (!isAvenxFile(file)) {
    return;
  }

  log('HMR', file);

  server.ws.send({
    type: 'full-reload',
  });

  return [];
}