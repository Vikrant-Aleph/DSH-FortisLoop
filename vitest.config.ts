import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: [
      'tests/unit/**/*.test.ts',
      'tests/integration/**/*.test.ts',
      'tests/release/**/*.test.ts',
      'tests/docs/**/*.test.ts',
    ],
    exclude: ['tests/host/**', 'node_modules/**', 'dist/**'],
    environment: 'node',
    testTimeout: 120_000,
    hookTimeout: 120_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'json-summary', 'html'],
      reportsDirectory: 'coverage',
      include: ['src/core/**/*.ts', 'scripts/release-lib.mjs'],
      exclude: ['src/core/types.ts'],
      thresholds: {
        lines: 90,
        branches: 90,
      },
    },
  },
})
