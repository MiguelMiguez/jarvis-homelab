import { defineConfig } from 'vitest/config';

// Integration tests: real PostgreSQL in a disposable Docker container (requires Docker).
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.int-spec.ts'],
    globalSetup: ['test/support/postgres.global-setup.ts'],
    setupFiles: ['reflect-metadata', 'test/support/database-env.setup.ts'],
    env: {
      SESSION_SECRET: 'int-session-secret-0123456789abcdef0123456789',
      // No Ollama during integration tests: closed loopback port, fast failures.
      OLLAMA_BASE_URL: 'http://127.0.0.1:1',
    },
    hookTimeout: 120_000,
    testTimeout: 30_000,
  },
});
