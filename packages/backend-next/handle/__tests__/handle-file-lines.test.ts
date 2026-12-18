import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { earlierFileOf, fileLinesSource, segmentFirstLine } from '../handle-file-lines.js'
import type { HandleRow } from '../handle-source.js'

let dir: string
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'handle-file-lines-')) })
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }) })

const rowOf = (file: string | null): HandleRow => ({ name: '2', source: { kind: 'log', ref: 'x' }, label: 'x', file, from: null, note: null })
const lines = (from: number, to: number): string => Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}`).join('\n')

describe('按行读的文件来源', () => {
  it('一个文件:行号从 1 数,读到的就是那几行', async () => {
    const file = path.join(dir, 'out.log')
    await fs.writeFile(file, `${lines(1, 5)}\n`)
    const source = fileLinesSource({ kind: 'log', defaultLimit: 400, segmented: false })
    expect(await source.extent(rowOf(file))).toEqual({ first: 1, last: 5 })
    expect(await source.read(rowOf(file), 2, 2)).toEqual([{ number: 2, text: 'line 2' }, { number: 3, text: 'line 3' }])
  })

  it('换过段:行号跨段接着数,第一行的说明不算一行;再往前的段没了时从留下的第一行起', async () => {
    const file = path.join(dir, 'bg-2.log')
    await fs.writeFile(earlierFileOf(file), `${lines(1, 4)}\n`)
    await fs.writeFile(file, `${segmentFirstLine(5, earlierFileOf(file))}\n${lines(5, 7)}\n`)
    const source = fileLinesSource({ kind: 'log', defaultLimit: 400, segmented: true })
    expect(await source.extent(rowOf(file))).toEqual({ first: 1, last: 7 })
    expect((await source.read(rowOf(file), 3, 4)).map((item) => item.text)).toEqual(['line 3', 'line 4', 'line 5', 'line 6'])

    await fs.writeFile(earlierFileOf(file), `${segmentFirstLine(5, path.join(dir, 'older.log'))}\n${lines(5, 7)}\n`)
    await fs.writeFile(file, `${segmentFirstLine(8, earlierFileOf(file))}\n${lines(8, 9)}\n`)
    expect(await source.extent(rowOf(file))).toEqual({ first: 5, last: 9 })
    expect(await source.read(rowOf(file), 7, 10)).toEqual([{ number: 7, text: 'line 7' }, { number: 8, text: 'line 8' }, { number: 9, text: 'line 9' }])
  })

  it('文件不在了或没有文件:extent 为 null', async () => {
    const source = fileLinesSource({ kind: 'log', defaultLimit: 400, segmented: true })
    expect(await source.extent(rowOf(path.join(dir, 'none.log')))).toBeNull()
    expect(await source.extent(rowOf(null))).toBeNull()
  })
})
