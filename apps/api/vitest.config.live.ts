import { defineConfig } from 'vitest/config';

// Live tests against a real Ollama. Opt-in: set OLLAMA_LIVE_URL (and optionally OLLAMA_LIVE_MODEL).
export default defineConfig({
  test: {
    globals: true,
    root: './',
    include: ['test/**/*.live-spec.ts'],
    setupFiles: ['reflect-metadata'],
    testTimeout: 300_000,
    hookTimeout: 300_000,
  },
});
