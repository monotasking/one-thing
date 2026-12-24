import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TextValues } from '@onething/backend-next/extension'
import type { ToolContext } from '../toolkit.js'
import { editTool } from '../tools/toolkit-tool-edit.js'
import { toolResultText } from '../toolkit-tool-words.js'
import { bareSystem } from './toolkit-bare-system.js'
import { coreTexts } from './toolkit-core-texts.js'

const texts = await coreTexts()

let workdir: string
beforeEach(async () => { workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-edit-')) })
afterEach(async () => { await fs.rm(workdir, { recursive: true, force: true }) })

const context = (signal = new AbortController().signal): ToolContext => ({ workdir, signal, sys: bareSystem(workdir), text: (key: string, values?: TextValues) => toolResultText(editTool, texts, key, values) }) as unknown as ToolContext
const file = (): string => path.join(workdir, 'a.txt')
const edit = async (edits: unknown, target = 'a.txt'): Promise<unknown> => editTool.run(editTool.parse({ path: target, edits }), context())

async function untouched(content: string | Buffer, edits: unknown): Promise<string> {
  await fs.writeFile(file(), content)
  const error = await edit(edits).then(() => null, (err: Error) => err.message)
  expect(await fs.readFile(file())).toEqual(Buffer.from(content))
  return error ?? '没有拒'
}

describe('edit', () => {
  it('几处都按原文件找、一次写回,别处不动;结果说现在的行号', async () => {
    await fs.writeFile(file(), 'one\ntwo\nthree\nfour\nfive\n')
    expect(await edit([{ oldText: 'four', newText: 'two' }, { oldText: 'two\n', newText: 'x\ny\nz\n' }, { oldText: 'five\n', newText: '' }])).toEqual({ text: '已改 a.txt(3 处):现在的第 2–4、6、7 行' })
    expect(await fs.readFile(file(), 'utf8')).toBe('one\nx\ny\nz\nthree\ntwo\n')
  })

  it('CRLF 与 BOM 原样留着,模型只用写 LF;混着两种换行的文件只动改到的那一处', async () => {
    await fs.writeFile(file(), '\uFEFFa\r\nb\r\nc\r\n')
    await edit([{ oldText: 'a\nb', newText: 'a\nB\nB2' }])
    expect(await fs.readFile(file(), 'utf8')).toBe('\uFEFFa\r\nB\r\nB2\r\nc\r\n')
    await fs.writeFile(file(), 'a\r\nb\nc\nd\n')
    await edit([{ oldText: 'c\n', newText: 'C\nC2\n' }])
    expect(await fs.readFile(file(), 'utf8')).toBe('a\r\nb\nC\nC2\nd\n')
  })

  it('newText 里的 $& 之类照字面写', async () => {
    await fs.writeFile(file(), 'price')
    await edit([{ oldText: 'price', newText: '$& $1' }])
    expect(await fs.readFile(file(), 'utf8')).toBe('$& $1')
  })

  it('对不上就整次不写,并说是哪一处、为什么', async () => {
    expect(await untouched('a\nb\na\n', [{ oldText: 'b', newText: 'B' }, { oldText: 'a', newText: 'A' }])).toBe('第 2 处的 oldText 在 a.txt 里出现了 2 次(第 1、3 行),文件没有改;多带几行前后文,让它只对上一处')
    expect(await untouched('abc', [{ oldText: 'zzz', newText: 'y' }])).toBe('第 1 处的 oldText 在 a.txt 里找不到,文件没有改')
    expect(await untouched('x\n  if (a) {\n    go()\n', [{ oldText: 'if (a) {\n  go()', newText: 'y' }])).toContain('第 2–3 行只差空白')
    expect(await untouched('one\ntwo\n', [{ oldText: '1\tone\n2\ttwo', newText: 'y' }])).toContain('带着 read 的行号')
    expect(await untouched('abcdef', [{ oldText: 'cde', newText: 'x' }, { oldText: 'abc', newText: 'y' }])).toBe('第 2 处和第 1 处重叠了,文件没有改;合成一处')
    expect(await untouched('aaa', [{ oldText: 'aa', newText: 'b' }])).toContain('出现了 2 次')
  })

  it('不存在的文件、目录、不是 UTF-8 文本的都不改', async () => {
    await expect(edit([{ oldText: 'a', newText: 'b' }], 'none.txt')).rejects.toThrow('没有 none.txt 这个文件;新建用 write')
    await expect(edit([{ oldText: 'a', newText: 'b' }], '.')).rejects.toThrow('不是文件')
    expect(await untouched(Buffer.from([0x61, 0xff, 0xfe]), [{ oldText: 'a', newText: 'b' }])).toContain('不是 UTF-8 文本')
    expect(await untouched(Buffer.from([0x61, 0x00]), [{ oldText: 'a', newText: 'b' }])).toContain('不是 UTF-8 文本')
  })

  it('参数:edits 写成 JSON 字符串、单个对象、摊在外层都认;空的、没变化的、#名字 拒', () => {
    const one = [{ oldText: 'a', newText: 'b' }]
    for (const args of [{ edits: one }, { edits: JSON.stringify(one) }, { edits: one[0] }, one[0]]) expect(editTool.parse({ path: 'a.txt', ...args })).toEqual({ path: 'a.txt', edits: one })
    expect(() => editTool.parse({ path: 'a.txt', edits: [] })).toThrow('至少要有一处')
    expect(() => editTool.parse({ path: 'a.txt', edits: '[' })).toThrow('不是合法的 JSON')
    expect(() => editTool.parse({ path: 'a.txt', edits: [null] })).toThrow('都要是字符串')
    expect(() => editTool.parse({ path: 'a.txt', edits: [{ oldText: '', newText: 'b' }] })).toThrow('oldText 是空的')
    expect(() => editTool.parse({ path: 'a.txt', edits: [{ oldText: 'a\r\n', newText: 'a\n' }] })).toThrow('没有要改的')
    expect(() => editTool.parse({ path: '#T1', edits: one })).toThrow('写给 #T1 用 write')
  })

  it('已经中止就不写', async () => {
    const args = editTool.parse({ path: 'a.txt', edits: [{ oldText: 'a', newText: 'b' }] })
    await fs.writeFile(file(), 'a')
    await expect(editTool.run(args, context(AbortSignal.abort()))).rejects.toThrow()
    expect(await fs.readFile(file(), 'utf8')).toBe('a')
  })
})
