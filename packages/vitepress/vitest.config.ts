import { defineConfig } from 'vitest/config';

export default defineConfig({
  // As in a build, where Vue is loaded for production.
  test: { include: ['tests/**/*.test.ts'], env: { NODE_ENV: 'production' } },
});
