/**
 * import 不做事(根 CLAUDE.md §4):import 新后端的任何模块都不许建目录、写文件、读设置。
 *
 * 做法:把 store 根指到一只空的临时目录,逐个动态 import 包里全部非测试模块(进程入口 `*-standalone-main.ts` 除外 ——
 * 它们本来就是「跑起来」的文件),然后断言临时目录里仍然一个文件都没有。模块要状态就在首次用到时经 `const` 持有器建。
 * 今天包里没有模块,这条测试空跑也绿;它的意义在 S0-1 之后。
 */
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
    if (/-standalone-main\.ts$/.test(entry.name)) continue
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
