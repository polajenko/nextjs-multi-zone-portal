import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node', // browser-side tests opt in with `// @vitest-environment jsdom`
    include: ['**/*.test.{js,jsx}'],
    exclude: ['node_modules/**', '.next/**'],
    coverage: {
      provider: 'v8',
      include: ['app/**/*.{js,jsx}', 'lib/**/*.js', 'access/**/*.js', 'proxy.js', 'instrumentation.js', 'next.config.mjs'],
      exclude: ['**/*.test.{js,jsx}'],
      reporter: ['text'],
      // The test run fails if coverage drops below 90%.
      thresholds: { lines: 90, branches: 90, functions: 90, statements: 90 },
    },
  },
});
