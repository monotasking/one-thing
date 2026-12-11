import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LANGUAGES, languageIdOfExtension } from './languages'
import { langOfPath } from './files-source'


const here = path.dirname(fileURLToPath(import.meta.url))

describe('语言表:单产地', () => {
  it('每一行都说得出 id、至少一个扩展名、一个 grammar thunk', () => {
    for (const lang of LANGUAGES) {
      expect(lang.id).toBeTruthy()
      expect(lang.exts.length).toBeGreaterThan(0)
      expect(typeof lang.grammar).toBe('function')
      for (const ext of lang.exts) expect(ext).toBe(ext.toLowerCase().replace(/^\./, ''))
    }
  })

  it('扩展名不许被两门语言抢(抢了就是「谁排后面谁输」的静默 bug)', () => {
    const seen = new Map<string, string>()
    for (const lang of LANGUAGES) {
      for (const ext of lang.exts) {
        expect(seen.has(ext), `${ext} 被 ${seen.get(ext)} 与 ${lang.id} 同时认领`).toBe(false)
        seen.set(ext, lang.id)
      }
    }
  })

  it('`langOfPath` 只是这张表的一条委托(两处口径逐字相同)', () => {
    expect(langOfPath('/a/x.ts')).toBe('typescript')
    expect(langOfPath('/a/x.TSX')).toBe('tsx')
    expect(langOfPath('/a/Makefile')).toBeNull()
    expect(langOfPath('/a/x.weird')).toBeNull()
    for (const lang of LANGUAGES) {
      for (const ext of lang.exts) {
        expect(langOfPath(`/a/file.${ext}`)).toBe(lang.id)
        expect(languageIdOfExtension(ext)).toBe(lang.id)
      }
    }
  })

  it('高亮器的 langs 那一列**取自这张表**,不是第二份手写清单', () => {
    const source = readFileSync(
      path.join(here, '../content/code/highlight.ts'),
      'utf-8',
    )
    expect(source).toMatch(/langs: LANGUAGES\.map\(/)
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    expect(stripped).not.toMatch(/import\('shiki\/langs\//)
  })
})
