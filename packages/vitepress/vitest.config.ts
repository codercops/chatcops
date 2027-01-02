import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // As in a build, where Vue is loaded for production.
    env: { NODE_ENV: 'production' },
    // A test builds a site once or twice, which takes CI about 5 seconds each time.
    testTimeout: 30_000,
  },
});
