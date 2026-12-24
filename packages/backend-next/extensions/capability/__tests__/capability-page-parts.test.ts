import { describe, expect, it } from 'vitest'
import { PageShelf, SHELF_KEEP_MS, SHELF_LIMIT_PAGES, partsOf } from '../capability-page-parts.js'

describe('partsOf', () => {
  it.each([
    ['短文', '一行\n两行', 100],
    ['中文', '中文内容一行\n'.repeat(50), 64],
    ['一行就超', `${'字😀'.repeat(200)}\n尾`, 50],
    ['空', '', 10],
  ])('%s:拼回去一字不差,每段不超', (_name, text, limit) => {
    const parts = partsOf(text, limit)
    expect(parts.join('')).toBe(text)
    expect(Math.max(...parts.map((part) => Buffer.byteLength(part)))).toBeLessThanOrEqual(limit)
    expect(parts.join('')).not.toContain('\ufffd')
  })

  it('在行尾断开', () => {
    expect(partsOf('aaaa\nbbbb\ncccc\n', 10)).toEqual(['aaaa\nbbbb\n', 'cccc\n'])
  })
})

describe('PageShelf', () => {
  it('按会话分开,过期不给,放满挤掉最早的', () => {
    let now = 0
    const shelf = new PageShelf(() => now)
    shelf.put('s1', 'u', { url: 'u', markdown: 'x' })
    expect(shelf.find('s1', 'u')?.parts).toEqual(['x'])
    expect(shelf.find('s2', 'u')).toBeNull()
    now = SHELF_KEEP_MS
    expect(shelf.find('s1', 'u')).toBeNull()
    for (let index = 0; index <= SHELF_LIMIT_PAGES; index++) shelf.put('s1', `u${index}`, { url: 'u', markdown: 'x' })
    expect(shelf.find('s1', 'u0')).toBeNull()
    expect(shelf.find('s1', 'u1')).not.toBeNull()
  })
})
