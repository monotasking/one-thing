import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { configureIconPackPort, resetIconPackSource } from '../../data/icon-pack-source'
import { DIRECTORY_GLYPH, ICON_SLOTS, fileGlyphOf } from '../../data/file-icons'
import { FileGlyphMark } from '../FileGlyph'

afterEach(() => {
  cleanup()
  resetIconPackSource()
})

const IMAGE = 'data:image/png;base64,AAAA'

describe('FileGlyphMark:包覆盖与兜底', () => {
  it('包给了这个槽位就画包;没给的槽位仍走原来的字标 / lucide', async () => {
    configureIconPackPort({
      start: (onPack) => {
        onPack({ id: 'demo', name: '演示', slots: { [ICON_SLOTS.folder]: { kind: 'image', src: IMAGE } } })
        return Promise.resolve(() => {})
      },
    })
    const dir = render(<FileGlyphMark glyph={DIRECTORY_GLYPH} className="slot" />)
    await waitFor(() => expect(dir.container.querySelector('img')?.getAttribute('src')).toBe(IMAGE))

    const ts = render(<FileGlyphMark glyph={fileGlyphOf('a.ts')} className="slot" />)
    expect(ts.container.querySelector('img')?.getAttribute('src')).toMatch(/^data:image\/svg\+xml;base64,/)
    expect(ts.container.querySelector('[data-ext]')).toBeNull()

    // 包里没有的长尾语言仍落回 lucide。
    const zig = render(<FileGlyphMark glyph={fileGlyphOf('a.zig')} className="slot" />)
    expect(zig.container.querySelector('svg')).toBeTruthy()
    expect(zig.container.querySelector('img')).toBeNull()
  })

  it('没有包时落回 lucide(第三方库),不是空白、也不是手写 SVG', () => {
    const dir = render(<FileGlyphMark glyph={DIRECTORY_GLYPH} className="slot" />)
    expect(dir.container.querySelector('svg')).toBeTruthy()
    expect(dir.container.querySelector('img')).toBeNull()
    expect(dir.container.querySelector('span span')?.getAttribute('style') ?? '').not.toContain('mask-image')
  })
})
