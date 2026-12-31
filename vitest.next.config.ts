import path from 'node:path'
import { defineConfig } from 'vitest/config'

const NEXT_ROOTS = ['packages/backend-next', 'packages/contract', 'packages/client-next', 'apps/cli-next', 'packages/extension-sdk']

const REAL_PROCESS_FILES = [
  'apps/cli-next/__tests__/cli-next.test.ts',
  'apps/cli-next/__tests__/cli-next-backend.test.ts',
  'packages/backend-next/__tests__/backend-standalone-main.test.ts',
  'packages/backend-next/extension/__tests__/extension-child.test.ts',
  'packages/backend-next/extensions/external/__tests__/external-extension.test.ts',
  'packages/backend-next/extensions/external/__tests__/external-takeover.test.ts',
  'packages/backend-next/extensions/external/__tests__/external-on-demand.test.ts',
  'packages/backend-next/extensions/external/__tests__/external-replace.test.ts',
  'packages/backend-next/extensions/external/__tests__/external-tool-ran.test.ts',
  'packages/backend-next/extensions/mcp/__tests__/mcp-stdio.test.ts',
  'packages/backend-next/extensions/terminal/__tests__/terminal-extension.test.ts',
  'packages/backend-next/process/__tests__/process-pty.test.ts',
]

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    setupFiles: [path.resolve(__dirname, 'vitest.setup.ts'), path.resolve(__dirname, 'vitest.next.setup.ts')],
    alias: {
      '@shared': path.resolve(__dirname, 'packages/shared'),
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'next',
          include: NEXT_ROOTS.map((root) => `${root}/**/*.test.ts`),
          exclude: ['**/node_modules/**', ...REAL_PROCESS_FILES],
        },
      },
      {
        extends: true,
        test: {
          name: 'next-real-processes',
          include: REAL_PROCESS_FILES,
          fileParallelism: false,
        },
      },
    ],
  },
})
