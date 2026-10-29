import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'

const root = import.meta.dirname
const repo = resolve(root, '../..')

export default {
  root,
  base: './',
  plugins: [react()],
  define: { __ONETHING_BROWSER_BACKEND__: JSON.stringify('legacy') },
  resolve: { alias: [{ find: '@shared', replacement: resolve(repo, 'packages/shared') }] },
  build: {
    outDir: resolve(repo, '.perm3-shots/web'),
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    modulePreload: false,
    rollupOptions: {
      input: resolve(root, '__perm3.html'),
      output: { format: 'iife', inlineDynamicImports: true, entryFileNames: 'app.js', assetFileNames: '[name][extname]' },
    },
  },
}
