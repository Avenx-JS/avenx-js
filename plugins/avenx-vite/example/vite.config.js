import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import avenxPlugin from '../src/index.js';

export default defineConfig({
  plugins: [avenxPlugin()],

  resolve: {
    alias: [
      {
        find: /^avenx-core\/core$/,
        replacement: fileURLToPath(new URL('../../../lib/core/index.js', import.meta.url)),
      },
      {
        find: /^avenx-core\/runtime$/,
        replacement: fileURLToPath(new URL('../../../lib/core/index.js', import.meta.url)),
      },
      {
        find: /^avenx-core\/runtime\/router$/,
        replacement: fileURLToPath(new URL('../../../lib/core/runtime/installRouter.js', import.meta.url)),
      },
    ],
  },
});
