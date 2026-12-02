import { defineConfig } from 'vitest/config';

// Unit tests run by default and never touch the network.
// Integration tests (*.int.test.ts) talk to Concordium testnet and are opt-in: `pnpm test:int`.
export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: [
            'packages/*/test/**/*.test.ts',
            'apps/*/test/**/*.test.ts',
            'scripts/test/**/*.test.ts',
          ],
          exclude: ['**/*.int.test.ts', '**/node_modules/**'],
        },
      },
      {
        test: {
          name: 'integration',
          environment: 'node',
          include: [
            'packages/*/test/**/*.int.test.ts',
            'apps/*/test/**/*.int.test.ts',
            'scripts/test/**/*.int.test.ts',
          ],
          testTimeout: 180_000,
        },
      },
    ],
  },
});
