import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'


const here = path.dirname(fileURLToPath(import.meta.url))
const srcRoot = path.resolve(here, '../..')

const PAINTERS = new Set(['content/FileGlyph.tsx', 'data/file-icons.ts'])

const PAINT_PRIMITIVES = ['brandVars', 'toneVar']

const GLYPH_PRODUCERS = new Set(['content/link-open.ts', 'references/kinds/file.ts'])

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name === 'node_modules' || name === '__tests__') continue
      walk(full, out)
      continue
    }
    if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full)
  }
  return out
}

describe('类型标识:判据一处、画法一处,行组件零改', () => {
  it('只有 FileGlyph 与 file-icons 碰得到色值原语(brandVars / toneVar)', () => {
    const offenders: string[] = []
    for (const file of walk(srcRoot)) {
      const rel = path.relative(srcRoot, file)
      if (PAINTERS.has(rel)) continue
      const source = readFileSync(file, 'utf-8')
      for (const token of PAINT_PRIMITIVES) {
        const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
        if (new RegExp(`\\b${token}\\b`).test(stripped)) offenders.push(`${rel} → ${token}`)
      }
    }
    expect(offenders).toEqual([])
  })

  it('拿到 glyph 的地方都把它转手给 FileGlyphMark,自己不拆那个联合', () => {
    const offenders: string[] = []
    for (const file of walk(srcRoot)) {
      const rel = path.relative(srcRoot, file)
      if (PAINTERS.has(rel) || GLYPH_PRODUCERS.has(rel)) continue
      const source = readFileSync(file, 'utf-8')
      if (!source.includes('glyphOf(')) continue
      if (!source.includes('<FileGlyphMark')) offenders.push(rel)
    }
    expect(offenders).toEqual([])
  })
})
