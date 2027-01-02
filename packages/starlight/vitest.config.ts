import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // A test builds a site, which takes CI several seconds each time.
    testTimeout: 60_000,
  },
});
