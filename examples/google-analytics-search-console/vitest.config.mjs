import path from 'node:path';
import {fileURLToPath} from 'node:url';

import react from '@vitejs/plugin-react';
import {defineConfig} from 'vitest/config';

const cwd = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Mirrors vite.backend.config.mjs so `@shared/*` resolves the same way under test.
    alias: {
      '@shared': path.resolve(cwd, 'src/shared'),
    },
  },
  test: {
    // Backend tests need nothing but Node. The sidebar test opts into jsdom with a
    // `@vitest-environment` docblock, which avoids splitting this into two projects.
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: [path.resolve(cwd, 'test/setup.ts')],
    server: {
      deps: {
        // Axiom ships vanilla-extract `.css` files that Node's loader cannot read. Inlining the
        // package routes them through Vite, which stubs them out under test.
        inline: [/@optiaxiom\//],
      },
    },
    restoreMocks: true,
    unstubGlobals: true,
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      // Type-only files carry no statements and would otherwise report as 0%; the tests are the
      // measure, not part of what is measured.
      exclude: ['src/**/*.d.ts', 'src/**/*.test.{ts,tsx}'],
      reporter: ['text', 'html'],
      thresholds: {
        lines: 100,
        functions: 100,
        branches: 100,
        statements: 100,
      },
    },
  },
});
