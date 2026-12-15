import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      // `server-only` throws outside React Server bundles; tests run server modules directly.
      'server-only': path.resolve(__dirname, './node_modules/server-only/empty.js'),
    },
  },
});
