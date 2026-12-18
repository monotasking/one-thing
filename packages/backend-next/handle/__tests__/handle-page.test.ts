import { describe, expect, it } from 'vitest'
import { readPage, type PageRequest } from '../handle-page.js'
import type { HandleItem, HandleRow, HandleSource } from '../handle-source.js'

const row: HandleRow = { name: '1', source: { kind: 'list', ref: 'x' }, label: 'x', file: null, from: null, note: null }

function listSource(texts: readonly string[], first = 1): HandleSource {
  return {
    kind: 'list',
    unit: '条',
    defaultLimit: 3,
    extent: () => Promise.resolve({ first, last: first + texts.length - 1 }),
    read: (_row, from, count) => Promise.resolve(texts.slice(from - first, from - first + count).map((text, i): HandleItem => ({ number: from + i, text }))),
  }
}

const goneSource: HandleSource = { kind: 'list', unit: '条', defaultLimit: 3, extent: () => Promise.resolve(null), read: () => Promise.resolve([]) }

const request = (patch: Partial<PageRequest> = {}): PageRequest => ({ offset: null, limit: null, readThrough: null, budgetBytes: 10_000, ...patch })
const numbers = (page: Awaited<ReturnType<typeof readPage>>): number[] => (page.kind === 'items' ? page.items.map((item) => item.number) : [])

describe('读一页(打开表的翻页)', () => {
  const ten = listSource(Array.from({ length: 10 }, (_, i) => `第${i + 1}条`))

  it('不写 offset:没读过从头读缺省条数,读过从上次读到的下一条接着读;读到的最后一条记作 through', async () => {
    const first = await readPage(ten, row, request())
    expect(numbers(first)).toEqual([1, 2, 3])
    expect(first).toMatchObject({ through: 3, skipped: 0 })
    const next = await readPage(ten, row, request({ readThrough: 3 }))
    expect(numbers(next)).toEqual([4, 5, 6])
    expect(next).toMatchObject({ through: 6 })
  })

  it('读到头之后再读:答没有新的,带上从哪里起、一共到第几条', async () => {
    expect(await readPage(ten, row, request({ readThrough: 10 }))).toEqual({ kind: 'nothing', extent: { first: 1, last: 10 }, from: 11, skipped: 0 })
  })

  it('写 offset:正数从第几条起,负数是最后几条;through 为 null,不动位置', async () => {
    const middle = await readPage(ten, row, request({ offset: 5, limit: 2, readThrough: 9 }))
    expect(numbers(middle)).toEqual([5, 6])
    expect(middle).toMatchObject({ through: null })
    const tail = await readPage(ten, row, request({ offset: -3, limit: 20 }))
    expect(numbers(tail)).toEqual([8, 9, 10])
    expect(tail).toMatchObject({ through: null })
    expect(numbers(await readPage(ten, row, request({ offset: -30 })))).toEqual([1, 2, 3])
  })

  it('前面的已经没了:从还在的第一条起读,skipped 说跳过了几条', async () => {
    const rolled = listSource(['第8条', '第9条'], 8)
    expect(await readPage(rolled, row, request({ offset: 2, limit: 3 }))).toMatchObject({ kind: 'items', skipped: 6, items: [{ number: 8 }, { number: 9 }] })
    expect(await readPage(rolled, row, request({ readThrough: 4 }))).toMatchObject({ skipped: 3, through: 9 })
  })

  it('一页按字节封顶:装不下的那条不给;第一条就装不下时截到封顶,fullBytes 记原长', async () => {
    const wide = listSource(['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)])
    const page = await readPage(wide, row, request({ budgetBytes: 90 }))
    expect(numbers(page)).toEqual([1, 2])
    expect(page).toMatchObject({ through: 2 })
    const clipped = await readPage(listSource(['字'.repeat(100)]), row, request({ budgetBytes: 31 }))
    expect(clipped).toMatchObject({ kind: 'items', items: [{ number: 1, text: '字'.repeat(10), fullBytes: 300 }], through: 1 })
  })

  it('来源说它没了:答 gone', async () => {
    expect(await readPage(goneSource, row, request())).toEqual({ kind: 'gone' })
  })
})
