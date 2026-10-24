import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { backendKind, browserShellBackendKind, settleBackendKind } from './backend-kind'

/**
 * **`backendKind(` 只许出现在两处**(S4-b 笔 2 立,正本 `docs/design/rewrite-2026-10/desktop-data-layer.md` §2.4,零基线):
 * `data/backends.ts`(唯一的选择点)与 `platform/connection.ts`;外加定义它的 `platform/backend-kind.ts` 自己。测试文件不算。
 * 别处要「新后端下怎样」,一律经 `backends.ts` 挑实现。从前第三处是 `main.tsx` 的启动表 —— 笔 12 起它改读能力表
 * (`platform/backend-capabilities.ts`,每行自述要哪份契约),不再读这一格,白名单随之收窄。
 *
 * 扫的是原文(注释也算):在别处的注释里写它,同样会让下一个人以为那里可以读。
 */

const SRC = path.resolve(__dirname, '..')

const ALLOWED = new Set(['platform/backend-kind.ts', 'data/backends.ts', 'platform/connection.ts'])

const isTest = (rel: string) => /\.test\.tsx?$/.test(rel) || rel.split('/').includes('__tests__') || rel.startsWith('test/')

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) sourceFiles(full, out)
    else if (/\.tsx?$/.test(name)) out.push(full)
  }
  return out
}

/** 读了 `backendKind(` 却不在白名单上的文件(相对 src,`/` 分隔)。 */
function readersOutsideWhitelist(files: ReadonlyArray<{ rel: string; text: string }>): string[] {
  return files
    .filter(({ rel, text }) => !isTest(rel) && !ALLOWED.has(rel) && text.includes('backendKind('))
    .map(({ rel }) => rel)
}

describe('backendKind 白名单', () => {
  it('全壳源码里,读它的只有那两处(加定义处)', () => {
    const files = sourceFiles(SRC).map((full) => ({
      rel: path.relative(SRC, full).split(path.sep).join('/'),
      text: readFileSync(full, 'utf8'),
    }))
    expect(files.length).toBeGreaterThan(100)
    expect(readersOutsideWhitelist(files)).toEqual([])
    // 白名单上的几处今天确实在读(白名单不是空口许可)。
    const readers = files.filter(({ rel, text }) => ALLOWED.has(rel) && text.includes('backendKind(')).map(({ rel }) => rel)
    expect(readers.sort()).toEqual([...ALLOWED].sort())
  })

  it('反证:别处写一句就红,测试文件不算', () => {
    expect(
      readersOutsideWhitelist([
        { rel: 'content/kinds/chat.tsx', text: "if (backendKind() === 'next') return null" },
        { rel: 'data/next/foo.ts', text: '// backendKind() 在这里读' },
        { rel: 'data/next/foo.test.ts', text: "settle(backendKind())" },
        { rel: 'data/backends.ts', text: 'backendKind()' },
        { rel: 'main.tsx', text: "if (backendKind() === 'legacy') startLegacyOnlyServices()" },
      ]),
    ).toEqual(['content/kinds/chat.tsx', 'data/next/foo.ts', 'main.tsx'])
  })
})

describe('backendKind', () => {
  afterEach(() => settleBackendKind('legacy'))

  it('落定之前答 legacy;落定之后答落定的那一格', () => {
    expect(backendKind()).toBe('legacy')
    settleBackendKind('next')
    expect(backendKind()).toBe('next')
  })

  it('浏览器壳那一格来自 vite 的 define;测试环境是桌面模式,恒 legacy', () => {
    expect(browserShellBackendKind()).toBe('legacy')
  })
})
