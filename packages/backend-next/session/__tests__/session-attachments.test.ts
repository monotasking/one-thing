import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ContractError } from '@onething/contract/contract-define'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_TEXT_INLINE_MAX_BYTES, type AttachmentInput } from '../session-attachments.js'
import { buildWorld, type World } from './session-world.js'

let world: World | null = null
afterEach(async () => { await world?.dispose(); world = null })

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const PDF = '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n%%EOF\n'
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00])

const sha256 = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex')
const bytesOf = (content: Buffer | string): number => (typeof content === 'string' ? Buffer.byteLength(content) : content.length)
const base64 = (content: Buffer | string): string => Buffer.from(content).toString('base64')
const exists = (file: string): Promise<boolean> => fs.stat(file).then(() => true, () => false)

function userAttachments(records: readonly SealedSessionRecord[]): unknown[] {
  return records.flatMap((record) => (record.type === 'message/user' ? [record.data.attachments] : []))
}

async function writeFile(w: World, name: string, content: Buffer | string): Promise<string> {
  const dir = path.join(w.root, 'attachments')
  await fs.mkdir(dir, { recursive: true })
  const file = path.join(dir, name)
  await fs.writeFile(file, content)
  return file
}

const SEES_ATTACHMENTS = { providerId: 'fake', modelId: 'fake-counted' } as const
const textBody = (name: string, mime: string, content: string): string => `<attachment name="${name}" mime="${mime}">\n${content}\n</attachment>\n`

describe('附件:send 收引用', () => {
  it('路径附件 png / pdf / txt / ts:各记一条引用,mime 按文件头或扩展名,bytes 与 sha256 当场算;模型收到的用户消息里四个附件段在正文之前(图片与 PDF 是字节段,文本是 <attachment> 正文段)', async () => {
    world = await buildWorld()
    const png = await writeFile(world, 'shot.png', PNG)
    const pdf = await writeFile(world, 'report.pdf', PDF)
    const txt = await writeFile(world, 'notes.txt', '第一行\n第二行\n')
    const ts = await writeFile(world, 'a.ts', 'export const a = 1\n')
    world.fake.script([{ parts: [{ kind: 'text', text: '看到了' }] }])
    const session = await world.sessions.create(SEES_ATTACHMENTS)
    await session.send({ text: '看附件', attachments: [{ path: png }, { path: pdf }, { path: txt }, { path: ts }] })
    await session.idle()

    expect(userAttachments(await session.records())).toEqual([[
      { path: png, name: 'shot.png', mime: 'image/png', bytes: PNG.length, sha256: sha256(PNG) },
      { path: pdf, name: 'report.pdf', mime: 'application/pdf', bytes: bytesOf(PDF), sha256: sha256(PDF) },
      { path: txt, name: 'notes.txt', mime: 'text/plain', bytes: bytesOf('第一行\n第二行\n'), sha256: sha256('第一行\n第二行\n') },
      { path: ts, name: 'a.ts', mime: 'text/x-typescript', bytes: bytesOf('export const a = 1\n'), sha256: sha256('export const a = 1\n') },
    ]])
    const user = world.fake.requests[0].messages.find((message) => message.role === 'user')
    expect(user?.content).toEqual([
      { kind: 'image', mime: 'image/png', name: 'shot.png', data: base64(PNG) },
      { kind: 'document', mime: 'application/pdf', name: 'report.pdf', data: base64(PDF) },
      { kind: 'text', text: textBody('notes.txt', 'text/plain', '第一行\n第二行\n') },
      { kind: 'text', text: textBody('a.ts', 'text/x-typescript', 'export const a = 1\n') },
      { kind: 'text', text: '看附件' },
    ])
  })

  it('mime:文件头嗅出来的为准(.txt 里装的是 png 记成 image/png);嗅不出按扩展名;两者都没有时客户端给的文本 mime 才作兜底', async () => {
    world = await buildWorld()
    const disguised = await writeFile(world, 'photo.txt', PNG)
    const session = await world.sessions.create(SEES_ATTACHMENTS)
    await session.send({ text: '看', attachments: [{ path: disguised }, { name: 'clip', mime: 'text/plain', data: base64('剪贴板里的字') }] })
    await session.idle()
    const [[sniffed, claimed]] = userAttachments(await session.records()) as { mime: string }[][]
    expect(sniffed.mime).toBe('image/png')
    expect(claimed.mime).toBe('text/plain')
  })

  it('文本内联上限是边界:正好 256KB 收,多一个字节拒', async () => {
    world = await buildWorld()
    const atLimit = await writeFile(world, 'at-limit.txt', 'a'.repeat(ATTACHMENT_TEXT_INLINE_MAX_BYTES))
    const overLimit = await writeFile(world, 'over-limit.txt', 'a'.repeat(ATTACHMENT_TEXT_INLINE_MAX_BYTES + 1))
    const session = await world.sessions.create({})
    await session.send({ text: '收', attachments: [{ path: atLimit }] })
    await session.idle()
    await expect(session.send({ text: '拒', attachments: [{ path: overLimit }] })).rejects.toMatchObject({ code: 'ATTACHMENT_TEXT_TOO_LARGE' })
    expect(userAttachments(await session.records())).toHaveLength(1)
  })

  it('无路径附件:写一次进 sessions/<id>/files/<sha256 前 12 位>-<name>(name 只取 basename),记录里是路径引用、data 不进账本;同样的字节再发不重写', async () => {
    world = await buildWorld()
    const session = await world.sessions.create(SEES_ATTACHMENTS)
    const data = PNG.toString('base64')
    await session.send({ text: '截图', attachments: [{ name: '../../evil/shot.png', mime: 'image/png', data }] })
    await session.idle()
    const filesDir = world.storage.pathOf('sessions', session.id, 'files')
    const stored = path.join(filesDir, `${sha256(PNG).slice(0, 12)}-shot.png`)
    expect(await fs.readdir(filesDir)).toEqual([path.basename(stored)])
    expect(await fs.readFile(stored)).toEqual(PNG)
    const firstWrite = (await fs.stat(stored)).mtimeMs

    await session.send({ text: '再发一次', attachments: [{ name: 'shot.png', mime: 'image/png', data }] })
    await session.idle()
    expect(await fs.readdir(filesDir)).toEqual([path.basename(stored)])
    expect((await fs.stat(stored)).mtimeMs).toBe(firstWrite)

    const reference = { path: stored, name: 'shot.png', mime: 'image/png', bytes: PNG.length, sha256: sha256(PNG) }
    const records = await session.records()
    expect(userAttachments(records)).toEqual([[reference], [reference]])
    expect(JSON.stringify(records)).not.toContain(data)
  })

  it('每条拒绝各一例:都是 ContractError、错误码对;被拒时不记 message/user、不开 run、不请求模型,files/ 里也没写', async () => {
    world = await buildWorld()
    const directory = path.join(world.root, 'attachments', 'a-directory')
    await fs.mkdir(directory, { recursive: true })
    const big = await writeFile(world, 'big.txt', '')
    await fs.truncate(big, ATTACHMENT_MAX_BYTES + 1)
    const zip = await writeFile(world, 'archive.zip', ZIP)
    const longText = await writeFile(world, 'long.md', 'b'.repeat(ATTACHMENT_TEXT_INLINE_MAX_BYTES + 1))
    const missing = path.join(world.root, 'attachments', 'missing.txt')
    const cases: readonly (readonly [string, readonly AttachmentInput[], string])[] = [
      ['相对路径', [{ path: 'notes.txt' }], 'ATTACHMENT_PATH_NOT_ABSOLUTE'],
      ['~ 开头', [{ path: '~/notes.txt' }], 'ATTACHMENT_PATH_NOT_ABSOLUTE'],
      ['不存在', [{ path: missing }], 'ATTACHMENT_NOT_FOUND'],
      ['是目录', [{ path: directory }], 'ATTACHMENT_IS_DIRECTORY'],
      ['超过 32MB(稀疏文件,不读内容)', [{ path: big }], 'ATTACHMENT_TOO_LARGE'],
      ['zip:模型看不了', [{ path: zip }], 'ATTACHMENT_TYPE_UNSUPPORTED'],
      ['不是普通文件', [{ path: '/dev/null' }], 'ATTACHMENT_TYPE_UNSUPPORTED'],
      ['客户端说是 png、字节不是:客户端的 mime 只兜底文本', [{ name: 'fake.png', mime: 'image/png', data: base64('hello') }], 'ATTACHMENT_TYPE_UNSUPPORTED'],
      ['文本超过 256KB', [{ path: longText }], 'ATTACHMENT_TEXT_TOO_LARGE'],
      ['一项合格一项不合格:整条拒,合格的那项也不落盘', [{ name: 'ok.png', mime: 'image/png', data: PNG.toString('base64') }, { path: missing }], 'ATTACHMENT_NOT_FOUND'],
    ]
    const session = await world.sessions.create({})
    for (const [label, attachments, code] of cases) {
      const error = await session.send({ text: label, attachments }).then(() => null, (err: unknown) => err)
      expect(error, label).toBeInstanceOf(ContractError)
      expect((error as ContractError).code, label).toBe(code)
    }
    const records = await session.records()
    expect(records.filter((record) => record.type === 'message/user' || record.type === 'run/start')).toEqual([])
    expect(world.fake.requests).toEqual([])
    expect(await exists(world.storage.pathOf('sessions', session.id, 'files'))).toBe(false)
  })
})
