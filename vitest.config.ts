import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, 'frontend/src'),
      '@twiggy/core': resolve(__dirname, 'backend/src/core/index.ts'),
      '@twiggy/backend': resolve(__dirname, 'backend/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    include: [
      'backend/**/*.test.ts',
      'frontend/**/*.test.ts',
      'evals/**/*.test.ts',
      'tests/**/*.test.ts',
    ],
    exclude: ['**/node_modules/**', '**/.next/**', '**/dist/**'],
  },
});
