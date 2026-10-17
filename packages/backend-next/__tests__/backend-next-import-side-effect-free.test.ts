import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function listModules(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__' || entry.name.startsWith('.')) continue
    const absolute = path.join(dir, entry.name)
    if (entry.isDirectory()) { listModules(absolute, out); continue }
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.d.ts') || entry.name.endsWith('.test.ts')) continue
    if (/-(standalone-main|worker)\.ts$/.test(entry.name)) continue
    out.push(absolute)
  }
  return out.sort()
}

describe('import 不做事', () => {
  it('import 全部模块后,store 根仍然是空目录', async () => {
    const store = fs.mkdtempSync(path.join(os.tmpdir(), 'onething-next-import-'))
    process.env.ONETHING_NEXT_STORE_PATH = store
    try {
      const modules = listModules(packageRoot)
      for (const file of modules) await import(file)
      expect(fs.readdirSync(store)).toEqual([])
    } finally {
      fs.rmSync(store, { recursive: true, force: true })
      delete process.env.ONETHING_NEXT_STORE_PATH
    }
  })
})
