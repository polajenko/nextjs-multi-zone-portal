import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Next.js allows JSX in .js files; tell Vite's compiler to accept it too.
  oxc: { include: /\.js$/, exclude: /node_modules/, lang: 'jsx', jsx: { runtime: 'automatic' } },
  test: {
    environment: 'node', // browser-side tests opt in with `// @vitest-environment jsdom`
    include: ['**/*.test.js'],
    exclude: ['node_modules/**', '.next/**'],
    coverage: {
      provider: 'v8',
      include: ['app/**/*.js', 'lib/**/*.js', 'proxy.js'],
      exclude: ['**/*.test.js'],
      reporter: ['text'],
      // The test run fails if coverage drops below 90%.
      thresholds: { lines: 90, branches: 90, functions: 90, statements: 90 },
    },
  },
});
