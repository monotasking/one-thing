import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TextValues } from '@onething/backend-next/extension'
import { readTool, type ToolContext } from '../toolkit.js'
import { toolResultText } from '../toolkit-tool-words.js'
import { READ_IMAGE_LIMIT_BYTES, READ_PDF_LIMIT_BYTES } from '../tools/toolkit-tool-read.js'
import { bareSystem } from './toolkit-bare-system.js'
import { coreTexts } from './toolkit-core-texts.js'

const texts = await coreTexts()
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

let workdir: string
beforeEach(async () => { workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-read-')) })
afterEach(async () => { await fs.rm(workdir, { recursive: true, force: true }) })

async function read(name: string, bytes: Buffer): Promise<{ readonly result: unknown; readonly kept: readonly string[] }> {
  await fs.writeFile(path.join(workdir, name), bytes)
  const kept: string[] = []
  const context = {
    workdir,
    sys: bareSystem(workdir),
    outputs: { markRead: () => Promise.resolve() },
    text: (key: string, values?: TextValues) => toolResultText(readTool, texts, key, values),
    keepMedia: (image: Uint8Array, mime: string) => { kept.push(mime); return Promise.resolve({ hash: 'h', bytes: image.length, mime }) },
  } as unknown as ToolContext
  return { result: await readTool.run(readTool.parse({ path: name }), context), kept }
}

const pdfOf = (pages: number): Buffer => Buffer.from(`%PDF-1.4\n${'<< /Type /Page >>\n'.repeat(pages)}%%EOF\n`)

describe('read 读 PDF', () => {
  it('整份存好带上,记下页数', async () => {
    const pdf = pdfOf(3)
    expect(await read('a.pdf', pdf)).toEqual({ kept: ['application/pdf'], result: { text: 'PDF a.pdf(3 页,1KB)', media: [{ name: 'a.pdf', ref: { hash: 'h', bytes: pdf.length, mime: 'application/pdf' }, pages: 3 }] } })
  })

  it('页数或字节过了上限、打不开的,都不带并说清楚', async () => {
    expect(await read('long.pdf', pdfOf(101))).toEqual({ kept: [], result: { text: 'long.pdf 太大了(2KB,101 页),PDF 最多 10.0MB、100 页;先用 bash 拆成几份再读,或者抽出文字' } })
    expect((await read('heavy.pdf', Buffer.concat([pdfOf(1), Buffer.alloc(READ_PDF_LIMIT_BYTES)]))).result).toMatchObject({ text: expect.stringContaining('heavy.pdf 太大了(10.0MB)') as unknown })
    expect(await read('half.pdf', pdfOf(3).subarray(0, 30))).toEqual({ kept: [], result: { text: 'half.pdf 没有给你看:这份 PDF 不完整,或者加了密码' } })
  })
})

describe('read 读图片', () => {
  it('按文件头认类型,不看扩展名;结果是一行说明加一份存好的图', async () => {
    expect(await read('shot.txt', PNG)).toEqual({ kept: ['image/png'], result: { text: '图片 shot.txt(image/png,1×1,1KB)', media: [{ name: 'shot.txt', ref: { hash: 'h', bytes: PNG.length, mime: 'image/png' } }] } })
  })

  it('没写完的图不带进请求', async () => {
    expect(await read('half.png', PNG.subarray(0, 40))).toEqual({ kept: [], result: { text: 'half.png 不是完整的图片,没有给你看' } })
  })

  it('字节或边长过了上限,说清楚并教它缩小', async () => {
    const heavy = await read('heavy.png', Buffer.concat([PNG, Buffer.alloc(READ_IMAGE_LIMIT_BYTES)]))
    expect(heavy.kept).toEqual([])
    expect(heavy.result).toMatchObject({ text: expect.stringContaining('heavy.png 太大了(3.8MB),图片最多 3.8MB、单边 8000 像素') as unknown })
    const wide = Buffer.from(PNG)
    wide.writeUInt32BE(9_000, 16)
    expect((await read('wide.png', wide)).result).toMatchObject({ text: expect.stringContaining(',9000×1)') as unknown })
  })
})
