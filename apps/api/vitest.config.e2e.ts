import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    root: './',
    setupFiles: ['reflect-metadata'],
    include: ['test/**/*.e2e-spec.ts'],
    // E2E tests run without a database: port 1 on loopback is closed, so connections fail fast.
    env: {
      DB_PASSWORD: 'e2e-unused',
      DB_PORT: '1',
      SESSION_SECRET: 'e2e-session-secret-0123456789abcdef0123456789',
    },
  },
});
