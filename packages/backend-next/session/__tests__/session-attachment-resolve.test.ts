import { promises as fs } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ContractError } from '@onething/contract/contract-define'
import { INLINE_LIMIT_BYTES } from '@onething/contract/shapes'
import type { RequestBudget } from '@onething/contract/session-records'
import type { HistoryMessage, ModelMessage } from '@onething/contract/stages'
import { historyCompactExtension } from '../../extensions/history-compact/history-compact-extension.js'
import { resolveAttachments } from '../session-attachment-resolve.js'
import { ATTACHMENT_OTHER_TEXT_MAX_BYTES } from '../session-attachments.js'
import { buildWorld, type World } from './session-world.js'
import { sessionCoreTexts } from './session-core-texts.js'

const texts = await sessionCoreTexts()

let world: World | null = null
afterEach(async () => { await world?.dispose(); world = null })

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n%%EOF\n')
const SEES_ATTACHMENTS = { settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } } as const
const TEXT_ONLY = { settings: { model: { providerId: 'fake', modelId: 'fake-1' } } } as const

const textBody = (name: string, mime: string, content: string): string => `<attachment name="${name}" mime="${mime}">\n${content}\n</attachment>\n`

async function writeFile(w: World, name: string, content: Buffer | string): Promise<string> {
  const dir = path.join(w.root, 'attachments')
  await fs.mkdir(dir, { recursive: true })
  const file = path.join(dir, name)
  await fs.writeFile(file, content)
  return file
}

function sentMessage(w: World, request: number, messageId: string): ModelMessage | undefined {
  return w.fake.requests[request]?.messages.find((message) => message.id === messageId)
}

async function outcomes(session: { records(): Promise<readonly { type: string; data: unknown }[]> }): Promise<unknown[]> {
  return (await session.records()).filter((record) => record.type === 'run/end').map((record) => (record.data as { outcome: string }).outcome)
}

describe('附件:解析步把引用换成模型看得到的内容', () => {
  it('图片 / PDF / 文本各一个:假服务商收到的用户消息是 [image 字节段, document 字节段, 文本附件段, 正文],字节段 base64 解码后等于文件字节', async () => {
    world = await buildWorld()
    const png = await writeFile(world, 'shot.png', PNG)
    const pdf = await writeFile(world, 'report.pdf', PDF)
    const txt = await writeFile(world, 'notes.txt', '一行字\n')
    const session = await world.sessions.create(SEES_ATTACHMENTS)
    const { messageId } = await session.send({ text: '看附件', attachments: [{ path: png }, { path: pdf }, { path: txt }] })
    expect((await session.idle())?.outcome).toBe('completed')

    const content = sentMessage(world, 0, messageId)?.content ?? []
    expect(content.map((part) => part.kind)).toEqual(['image', 'document', 'text', 'text'])
    expect(content).toEqual([
      { kind: 'image', mime: 'image/png', name: 'shot.png', data: PNG.toString('base64') },
      { kind: 'document', mime: 'application/pdf', name: 'report.pdf', data: PDF.toString('base64') },
      { kind: 'text', text: textBody('notes.txt', 'text/plain', '一行字\n') },
      { kind: 'text', text: '看附件' },
    ])
    const [image, document] = content
    expect(image.kind === 'image' ? Buffer.from(image.data, 'base64') : null).toEqual(PNG)
    expect(document.kind === 'document' ? Buffer.from(document.data, 'base64') : null).toEqual(PDF)
  })

  it('类型不在三类里的不拒:记成 application/octet-stream;发给模型是 <attachment name path mime bytes truncated> 加前 16KB 文本(在字边界截),有 0 字节的只给名字与路径', async () => {
    world = await buildWorld()
    const script = '#!/bin/bash\necho 启动\n'
    const command = await writeFile(world, 'launch.command', script)
    const makefile = await writeFile(world, 'Makefile', 'all:\n\techo hi\n')
    const long = '中'.repeat(6_000)
    const unknown = await writeFile(world, 'big.unknown', long)
    const zip = await writeFile(world, 'archive.zip', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]))
    const session = await world.sessions.create(SEES_ATTACHMENTS)
    const { messageId } = await session.send({
      text: '看',
      attachments: [{ path: command }, { path: makefile }, { path: unknown }, { path: zip }, { name: 'fake.png', mime: 'image/png', data: Buffer.from('hello').toString('base64') }],
    })
    expect((await session.idle())?.outcome).toBe('completed')

    const attachments = (await session.records()).flatMap((record) => (record.type === 'message/user' ? record.data.attachments : []))
    expect(attachments.map((attachment) => attachment.mime)).toEqual(Array(5).fill('application/octet-stream'))
    const stored = attachments[4].path
    const kept = '中'.repeat(Math.floor(ATTACHMENT_OTHER_TEXT_MAX_BYTES / 3))
    expect(sentMessage(world, 0, messageId)?.content).toEqual([
      { kind: 'text', text: `<attachment name="launch.command" path="${command}" mime="application/octet-stream" bytes="${Buffer.byteLength(script)}" truncated="false">\n${script}\n</attachment>\n` },
      { kind: 'text', text: `<attachment name="Makefile" path="${makefile}" mime="application/octet-stream" bytes="14" truncated="false">\nall:\n\techo hi\n\n</attachment>\n` },
      { kind: 'text', text: `<attachment name="big.unknown" path="${unknown}" mime="application/octet-stream" bytes="${Buffer.byteLength(long)}" truncated="true">\n${kept}\n</attachment>\n` },
      { kind: 'text', text: `<attachment name="archive.zip" path="${zip}" mime="application/octet-stream" bytes="6" binary="true" />\n` },
      { kind: 'text', text: `<attachment name="fake.png" path="${stored}" mime="application/octet-stream" bytes="5" truncated="false">\nhello\n</attachment>\n` },
      { kind: 'text', text: '看' },
    ])
  })

  it('每次请求都按路径重读并比 sha256:两轮字节相同;改了文件第三轮带「已改过」行与新内容;删了文件第四轮是「已不存在」行;四轮都 completed', async () => {
    world = await buildWorld()
    const png = await writeFile(world, 'shot.png', PNG)
    const txt = await writeFile(world, 'notes.txt', '第一版\n')
    const session = await world.sessions.create(SEES_ATTACHMENTS)
    const { messageId } = await session.send({ text: '看', attachments: [{ path: png }, { path: txt }] })
    await session.idle()
    await session.send({ text: '再看' })
    await session.idle()
    expect(JSON.stringify(sentMessage(world, 1, messageId))).toBe(JSON.stringify(sentMessage(world, 0, messageId)))

    await fs.writeFile(txt, '第二版\n')
    await session.send({ text: '改过了' })
    await session.idle()
    expect(sentMessage(world, 2, messageId)?.content.slice(1)).toEqual([
      { kind: 'text', text: '[附件 notes.txt 在发送后被改过,以下是当前内容]\n' },
      { kind: 'text', text: textBody('notes.txt', 'text/plain', '第二版\n') },
      { kind: 'text', text: '看' },
    ])

    await fs.rm(txt)
    await session.send({ text: '删掉了' })
    await session.idle()
    expect(sentMessage(world, 3, messageId)?.content.slice(1)).toEqual([
      { kind: 'text', text: '[附件 notes.txt 已不存在]\n' },
      { kind: 'text', text: '看' },
    ])
    expect(sentMessage(world, 3, messageId)?.content[0]).toEqual({ kind: 'image', mime: 'image/png', name: 'shot.png', data: PNG.toString('base64') })
    expect(await outcomes(session)).toEqual(['completed', 'completed', 'completed', 'completed'])
  })

  it('模型不收图 / PDF:send 当场拒 ATTACHMENT_UNSUPPORTED_BY_MODEL,不记消息、不开轮;文本照收', async () => {
    world = await buildWorld()
    const png = await writeFile(world, 'shot.png', PNG)
    const pdf = await writeFile(world, 'report.pdf', PDF)
    const txt = await writeFile(world, 'notes.txt', '字\n')
    const session = await world.sessions.create(TEXT_ONLY)
    for (const file of [png, pdf]) {
      const error = await session.send({ text: '看', attachments: [{ path: txt }, { path: file }] }).then(() => null, (err: unknown) => err)
      expect(error).toBeInstanceOf(ContractError)
      expect((error as ContractError).code).toBe('ATTACHMENT_UNSUPPORTED_BY_MODEL')
      expect((error as ContractError).message).toContain('fake/fake-1')
    }
    expect((await session.records()).filter((record) => record.type === 'message/user' || record.type === 'run/start')).toEqual([])
    expect(world.fake.requests).toEqual([])

    await session.send({ text: '文本可以', attachments: [{ path: txt }] })
    expect((await session.idle())?.outcome).toBe('completed')
  })

  it('不认识的模型:send 当作图片与 PDF 都不收', async () => {
    world = await buildWorld()
    const png = await writeFile(world, 'shot.png', PNG)
    const session = await world.sessions.create({})
    await session.appendMeta({ type: 'session/configured', data: { set: { model: { providerId: 'fake', modelId: 'no-such-model' } }, by: 'user' } })
    await expect(session.send({ text: '看', attachments: [{ path: png }] })).rejects.toMatchObject({ code: 'ATTACHMENT_UNSUPPORTED_BY_MODEL' })
  })

  it('发了图与 PDF 之后会话换成不收的模型:下一轮那两段是「这个模型看不了」占位行,轮 completed', async () => {
    world = await buildWorld()
    const png = await writeFile(world, 'shot.png', PNG)
    const pdf = await writeFile(world, 'report.pdf', PDF)
    const session = await world.sessions.create(SEES_ATTACHMENTS)
    const { messageId } = await session.send({ text: '看', attachments: [{ path: png }, { path: pdf }] })
    expect((await session.idle())?.outcome).toBe('completed')
    await session.appendMeta({ type: 'session/configured', data: { set: TEXT_ONLY.settings, by: 'user' } })
    await session.send({ text: '换了模型再看' })
    expect((await session.idle())?.outcome).toBe('completed')
    expect(world.fake.requests[1].modelId).toBe('fake-1')
    expect(sentMessage(world, 1, messageId)?.content).toEqual([
      { kind: 'text', text: '[图片 shot.png,这个模型看不了]\n' },
      { kind: 'text', text: '[文件 report.pdf,这个模型看不了]\n' },
      { kind: 'text', text: '看' },
    ])
  })

  it('超过 64KB 的用户文本与助手文本:账本里是 { ref },下一次请求里是正文,不含 [blob', async () => {
    world = await buildWorld()
    const long = `开头${'长'.repeat(INLINE_LIMIT_BYTES / 3 + 10)}结尾`
    const longReply = `回答${'答'.repeat(INLINE_LIMIT_BYTES / 3 + 10)}完`
    world.fake.script([{ parts: [{ kind: 'text', text: longReply, chunkSize: 4_096 }] }])
    const session = await world.sessions.create({})
    const { messageId } = await session.send({ text: long })
    await session.idle()
    const records = await session.records()
    const user = records.find((record) => record.type === 'message/user')
    expect(typeof (user?.data as { content: unknown }).content).toBe('object')
    const reply = records.find((record) => record.type === 'part/end')
    expect(typeof (reply?.data as { content: unknown }).content).toBe('object')

    await session.send({ text: '下一句' })
    await session.idle()
    const second = world.fake.requests[1]
    expect(sentMessage(world, 0, messageId)?.content).toEqual([{ kind: 'text', text: long }])
    expect(sentMessage(world, 1, messageId)?.content).toEqual([{ kind: 'text', text: long }])
    expect(second.messages.find((message) => message.role === 'assistant')?.content).toEqual([{ kind: 'text', text: longReply }])
    expect(JSON.stringify(second.messages)).not.toContain('[blob')
  })

  it('超过 64KB 的思考(没签名的那种)账本里是 { ref },下一次请求里是思考全文,不是占位', async () => {
    world = await buildWorld()
    const longThought = `想${'想'.repeat(INLINE_LIMIT_BYTES / 3 + 10)}完`
    world.fake.script([{ parts: [{ kind: 'reasoning', text: longThought, chunkSize: 4_096 }, { kind: 'text', text: '答' }] }])
    const session = await world.sessions.create({})
    await session.send({ text: '想一想' })
    await session.idle()
    const thought = (await session.records()).find((record) => record.type === 'part/end' && (record.data as { kind: string }).kind === 'reasoning')
    expect(typeof (thought?.data as { content: unknown }).content).toBe('object')
    await session.send({ text: '下一句' })
    await session.idle()
    const replayed = world.fake.requests[1].messages.find((message) => message.role === 'assistant')?.content ?? []
    expect(replayed.filter((part) => part.kind === 'reasoning')).toEqual([{ kind: 'reasoning', text: longThought }])
    expect(JSON.stringify(replayed)).not.toContain('[blob')
  })

  it('read 读图片:图存成会话 blob,看得了图的模型在同一轮的下一次请求里收到它;换成看不了图的只收到一句说明,换回来又看得到;文件后来改了,历史里仍是当时那张', async () => {
    world = await buildWorld()
    const png = await writeFile(world, 'shot.png', PNG)
    const session = await world.sessions.create({ ...SEES_ATTACHMENTS, workdir: path.dirname(png) })
    world.fake.script([{ toolCalls: [{ id: 'c1', name: 'read', args: { path: 'shot.png' } }] }, { parts: [{ kind: 'text', text: '看到了' }] }])
    await session.send({ text: '看截图' })
    expect((await session.idle())?.outcome).toBe('completed')
    const resultIn = (request: number): unknown => world?.fake.requests[request]?.messages.flatMap(({ content }) => content).find((part) => part.kind === 'tool_result')
    const seen = { kind: 'tool_result', toolUseId: 'c1', content: '图片 shot.png(image/png,1×1,1KB)', isError: false, media: [{ kind: 'image', mime: 'image/png', name: 'shot.png', data: PNG.toString('base64') }] }
    expect(resultIn(1)).toEqual(seen)
    expect(JSON.stringify(await session.records())).not.toContain(PNG.toString('base64'))

    await fs.writeFile(png, '不是图了')
    await session.configure({ set: { model: { providerId: 'fake', modelId: 'fake-1' } } })
    await session.send({ text: '再说说' })
    await session.idle()
    expect(resultIn(2)).toEqual({ kind: 'tool_result', toolUseId: 'c1', isError: false, content: `${seen.content}\n[图片 shot.png 没有给你看:当前模型看不了图片。别猜图里有什么;非看不可就告诉用户换一个看得了图片的模型]` })

    await session.configure({ set: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    await session.send({ text: '换回来了' })
    await session.idle()
    expect(resultIn(3)).toEqual(seen)
  })

  it('工具读的 PDF:看得了的模型收到整份,只看得了图片的收到一句说明;总页数、总字节、半个上下文窗口都是上限,留最新的', async () => {
    const pdf = (id: string, pages: number, bytes = 1_000): HistoryMessage['content'][number] => ({ kind: 'tool_result', toolUseId: id, content: id, isError: false, media: [{ name: `${id}.pdf`, ref: { hash: id, bytes, mime: 'application/pdf' }, pages }] })
    const resolved = async (parts: HistoryMessage['content'], contextWindow = 1_000_000, document = true): Promise<ModelMessage['content']> =>
      (await resolveAttachments([{ id: 'a', role: 'assistant', content: parts }], { readFile: async () => null, readBlob: async () => PDF, inputs: { image: true, document }, contextWindow, maxImages: Number.POSITIVE_INFINITY, reference: null, texts }))[0].content
    const shown = (content: ModelMessage['content']): readonly boolean[] => content.map((part) => part.kind === 'tool_result' && part.media !== undefined)

    expect(await resolved([pdf('x', 2)])).toEqual([{ kind: 'tool_result', toolUseId: 'x', content: 'x', isError: false, media: [{ kind: 'document', mime: 'application/pdf', name: 'x.pdf', data: PDF.toString('base64') }] }])
    expect(await resolved([pdf('x', 2)], 1_000_000, false)).toEqual([{ kind: 'tool_result', toolUseId: 'x', isError: false, content: 'x\n[PDF x.pdf 没有给你看:当前模型看不了 PDF。别猜里面写了什么;可以用 bash 抽出文字,或者告诉用户换一个看得了 PDF 的模型]' }])
    expect(shown(await resolved([pdf('x', 60), pdf('y', 60)]))).toEqual([false, true])
    expect(shown(await resolved([pdf('x', 1, 6 * 1024 * 1024), pdf('y', 1, 6 * 1024 * 1024)]))).toEqual([false, true])
    expect(await resolved([pdf('x', 51)], 200_000)).toMatchObject([{ content: 'x\n[PDF x.pdf 没有带上:PDF 太多,当前模型一次放不下;只要其中几页就用 bash 拆出来另存再读]' }])
    expect(shown(await resolved([pdf('x', 50)], 200_000))).toEqual([true])
  })

  describe('一次请求带多少张工具读的图', () => {
    const ANSWERED = { kind: 'text', text: '看过了' } as const
    const pngOf = (hash: string): Buffer => {
      const [width, height] = hash.split('#')[0].split('x').map(Number)
      const head = Buffer.alloc(24)
      PNG.copy(head, 0, 0, 16)
      head.writeUInt32BE(width, 16)
      head.writeUInt32BE(height, 20)
      return head
    }
    const io = { readFile: async () => null, readBlob: async (hash: string) => pngOf(hash), inputs: { image: true, document: true }, contextWindow: 1_000_000, maxImages: Number.POSITIVE_INFINITY, reference: null, texts }
    const reads = (count: number, size = '100x100', bytes = 10): HistoryMessage['content'] => Array.from({ length: count }, (_, i) => ({ kind: 'tool_result' as const, toolUseId: `c${i}`, content: 'x', isError: false, media: [{ name: `${i}.png`, ref: { hash: `${size}#${i}`, bytes, mime: 'image/png' } }] }))
    const sent = async (content: HistoryMessage['content'], over: Partial<typeof io> = {}, before: HistoryMessage[] = []): Promise<ModelMessage['content']> =>
      (await resolveAttachments([...before, { id: 'a', role: 'assistant', content }], { ...io, ...over })).at(-1)?.content.filter((part) => part.kind === 'tool_result') ?? []
    const marks = (content: ModelMessage['content']): string => content.map((part) => (part.kind === 'tool_result' && part.media !== undefined ? '1' : '0')).join('')
    const missing = (count: number, shown: number): string => `${'0'.repeat(count)}${'1'.repeat(shown)}`

    it('刚读回来、模型还没答过的图一张不少地带上:一次读 32 张,下一次请求 32 张都在', async () => {
      expect(marks(await sent(reads(32, '540x540')))).toBe('1'.repeat(32))
    })

    it('超过 100 张:先让位的是答过的旧图,从最早的起一次让 5 张;刚读回来的只在自己就超了时才少,少到刚好', async () => {
      expect(marks(await sent([...reads(100), ANSWERED]))).toBe('1'.repeat(100))
      expect(marks(await sent([...reads(101), ANSWERED]))).toBe(missing(5, 96))
      expect(marks(await sent([...reads(3), ANSWERED, ...reads(99)]))).toBe(missing(3, 99))
      expect(marks(await sent(reads(101)))).toBe(missing(1, 100))
    })

    it('合计 20MB 与半个上下文窗口也是上限', async () => {
      expect(marks(await sent([...reads(7, '100x100', 3.75 * 1024 * 1024), ANSWERED]))).toBe(missing(5, 2))
      expect(marks(await sent(reads(7, '100x100', 3.75 * 1024 * 1024)))).toBe(missing(2, 5))
      expect(marks(await sent(reads(50, '1568x1568'), { contextWindow: 128_000 }))).toBe(missing(10, 40))
    })

    it('带着单边超过 3000 像素或量不出尺寸的图时最多 20 张(Claude 超过 20 张就拒收这么大的);大图让位之后恢复 100 张', async () => {
      expect(marks(await sent(reads(30, '3000x100')))).toBe('1'.repeat(30))
      expect(marks(await sent(reads(30, '3001x100')))).toBe(missing(10, 20))
      expect(marks(await sent(reads(30, '0x0')))).toBe(missing(10, 20))
      expect(marks(await sent([...reads(1, '100x4000'), ...reads(29), ANSWERED]))).toBe(missing(5, 25))
    })

    it('用户附的图占同一份张数,尺寸也一起看', async () => {
      const asked = (size: string): HistoryMessage[] => [{ id: 'u', role: 'user', content: [{ kind: 'image_ref', ref: { hash: size, bytes: 10, mime: 'image/png' } }] }]
      expect(marks(await sent(reads(100), {}, asked('100x100')))).toBe(missing(1, 99))
      expect(marks(await sent(reads(20), {}, asked('4000x100')))).toBe(missing(1, 19))
    })

    it('模型自己声明的张数更小就按它的', async () => {
      expect(marks(await sent(reads(5), { maxImages: 3 }))).toBe(missing(2, 3))
    })

    it('没带上的图换成一句说明:只说带不下的界限和谁先让位,不叫模型再读一次', async () => {
      const said = (limit: number): string => `x\n[图片 0.png 没有随这次请求带上。一次请求最多带 ${limit} 张图,工具读的图合计不超过 20MB、不超过上下文的一半;带不下时早先看过的先让位]`
      expect((await sent(reads(101)))[0]).toMatchObject({ content: said(100) })
      expect((await sent(reads(21, '4000x100')))[0]).toMatchObject({ content: said(20) })
      expect((await sent(reads(5), { maxImages: 3 }))[0]).toMatchObject({ content: said(3) })
    })

    it('走一遍真会话:一轮里 read 32 张图,紧接着那次请求 32 张都在', async () => {
      world = await buildWorld()
      const files = await Promise.all(Array.from({ length: 32 }, (_, i) => writeFile(world as World, `f_${i}.png`, PNG)))
      const session = await world.sessions.create({ ...SEES_ATTACHMENTS, workdir: path.dirname(files[0]) })
      world.fake.script([{ toolCalls: files.map((file, i) => ({ id: `c${i}`, name: 'read', args: { path: path.basename(file) } })) }, { parts: [{ kind: 'text', text: '都看到了' }] }])
      await session.send({ text: '看这些帧' })
      expect((await session.idle())?.outcome).toBe('completed')
      expect(marks((world.fake.requests[1]?.messages ?? []).flatMap(({ content }) => content).filter((part) => part.kind === 'tool_result'))).toBe('1'.repeat(32))
    })
  })

  it('解析步单测:text_blob、reasoning_blob(签名原样带上)与 tool_result_blob 按 hash 读回正文,别的段原样', async () => {
    const blobs = new Map([['h1', Buffer.from('外置的正文')], ['h2', Buffer.from('外置的工具输出')], ['h3', Buffer.from('外置的思考')]])
    const io = { readFile: async () => null, readBlob: async (hash: string) => blobs.get(hash) ?? Buffer.alloc(0), inputs: { image: false, document: false }, contextWindow: 8_000, maxImages: Number.POSITIVE_INFINITY, reference: null, texts }
    const messages: HistoryMessage[] = [
      { id: 'u', role: 'user', content: [{ kind: 'text_blob', ref: { hash: 'h1', bytes: 15 } }] },
      { id: 'a', role: 'assistant', content: [{ kind: 'reasoning_blob', ref: { hash: 'h3', bytes: 15 }, signature: 'sig' }, { kind: 'tool_use', id: 't', name: 'read', input: {} }, { kind: 'tool_result_blob', toolUseId: 't', ref: { hash: 'h2', bytes: 21 }, isError: false }, { kind: 'text', text: '好' }] },
    ]
    expect(await resolveAttachments(messages, io)).toEqual([
      { id: 'u', role: 'user', content: [{ kind: 'text', text: '外置的正文' }] },
      { id: 'a', role: 'assistant', content: [{ kind: 'reasoning', text: '外置的思考', signature: 'sig' }, { kind: 'tool_use', id: 't', name: 'read', input: {} }, { kind: 'tool_result', toolUseId: 't', content: '外置的工具输出', isError: false }, { kind: 'text', text: '好' }] },
    ])
  })

  it('视频(按扩展名认)只发一行 markdown 链接 [名字](绝对路径):不发字节,也不发那枚 binary="true" 空标签', async () => {
    world = await buildWorld()
    const clip = await writeFile(world, 'CleanShot 2026-12-03 at 10.28.31.mp4', Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]))
    const session = await world.sessions.create(SEES_ATTACHMENTS)
    const { messageId } = await session.send({ text: '分析这个视频。', attachments: [{ path: clip }] })
    expect((await session.idle())?.outcome).toBe('completed')
    const content = sentMessage(world, 0, messageId)?.content ?? []
    expect(content).toEqual([
      { kind: 'text', text: `[CleanShot 2026-12-03 at 10.28.31.mp4](${clip})\n` },
      { kind: 'text', text: '分析这个视频。' },
    ])
  })

  it('解析步单测:助手产的 image_ref 按 hash 读回 blob,变成 image 字节段(mime 取 ref 的,名字是 hash);ref 没写 mime 时是 application/octet-stream', async () => {
    const io = { readFile: async () => null, readBlob: async (hash: string) => (hash === 'png' ? PNG : Buffer.from('raw')), inputs: { image: false, document: false }, contextWindow: 8_000, maxImages: Number.POSITIVE_INFINITY, reference: null, texts }
    const messages: HistoryMessage[] = [
      { id: 'a', role: 'assistant', content: [{ kind: 'text', text: '画好了' }, { kind: 'image_ref', ref: { hash: 'png', bytes: PNG.length, mime: 'image/png' } }, { kind: 'image_ref', ref: { hash: 'raw', bytes: 3 } }] },
    ]
    expect(await resolveAttachments(messages, io)).toEqual([
      { id: 'a', role: 'assistant', content: [
        { kind: 'text', text: '画好了' },
        { kind: 'image', mime: 'image/png', name: 'png', data: PNG.toString('base64') },
        { kind: 'image', mime: 'application/octet-stream', name: 'raw', data: Buffer.from('raw').toString('base64') },
      ] },
    ])
  })

  it('预算:request/recipe 的 budget 里图片与 PDF 各一段 group=attachments、名字是附件名;历史段不把 base64 当字数', async () => {
    world = await buildWorld()
    const png = await writeFile(world, 'shot.png', PNG)
    const pdf = await writeFile(world, 'report.pdf', PDF)
    const session = await world.sessions.create(SEES_ATTACHMENTS)
    await session.send({ text: '看图', attachments: [{ path: png }, { path: pdf }] })
    await session.idle()
    const recipe = (await session.records()).find((record) => record.type === 'request/recipe')
    const budget = (recipe?.data as { budget: RequestBudget }).budget
    expect(budget.segments.filter((segment) => segment.group === 'attachments')).toEqual([
      { group: 'attachments', name: 'shot.png', chars: PNG.toString('base64').length, tokens: 1 },
      { group: 'attachments', name: 'report.pdf', chars: PDF.toString('base64').length, tokens: Math.ceil((PDF.length / (100 * 1024)) * 3_000) },
    ])
    expect(budget.segments.find((segment) => segment.group === 'history' && segment.name === 'user')?.chars).toBe('看图'.length)
  })
})

describe('附件:压缩在解析之后,看到真正文,字节段按名字渲染', () => {
  it('第一轮带图的会话被压缩:摘要请求的转录里有 [附件 shot.png],没有路径、没有 base64', async () => {
    world = await buildWorld({ extensions: [historyCompactExtension] })
    await world.settings.patch('history-compact', { threshold: 0.5 })
    // 1120×1120 的图折满 1600 token(按尺寸估),第一轮滚出去时才压得起来;1×1 的图只折 1 token
    const big = Buffer.from(PNG)
    big.writeUInt32BE(1_120, 16)
    big.writeUInt32BE(1_120, 20)
    const png = await writeFile(world, 'shot.png', big)
    world.fake.script(Array.from({ length: 24 }, () => ({ parts: [{ kind: 'text' as const, text: 'ok' }] })))
    const session = await world.sessions.create(SEES_ATTACHMENTS)
    await session.send({ text: '先看这张图', attachments: [{ path: png }] })
    await session.idle()
    const summaries = () => (world as World).fake.requests.filter((request) => request.system.startsWith('你把一段对话压成摘要'))
    for (let n = 2; n <= 12 && summaries().length === 0; n++) {
      await session.send({ text: `第${n}轮 ${'x'.repeat(600)}` })
      expect((await session.idle())?.outcome).toBe('completed')
    }
    expect(summaries()).toHaveLength(1)
    const transcript = JSON.stringify(summaries()[0].messages)
    expect(transcript).toContain('[附件 shot.png]')
    expect(transcript).toContain('先看这张图')
    expect(transcript).not.toContain(png)
    expect(transcript).not.toContain(big.toString('base64'))
  })

  it('超过 64KB 的用户文本被压缩:摘要请求的转录里是正文,不是 text_blob 的 JSON', async () => {
    world = await buildWorld({ extensions: [historyCompactExtension] })
    await world.settings.patch('history-compact', { threshold: 0.5 })
    const long = `开头${'长'.repeat(INLINE_LIMIT_BYTES / 3 + 10)}结尾`
    const reply = (text: string, inputTokens = 1) => ({ parts: [{ kind: 'text' as const, text }], usage: { inputTokens, outputTokens: 1 } })
    world.fake.script([reply('ok1'), reply('ok2'), reply('ok3'), reply('ok4'), reply('ok5', 20_000), reply('S1'), reply('ok6')])
    const session = await world.sessions.create({})
    for (const text of ['先说一句', long, '三', '四', '五', '六']) {
      await session.send({ text })
      expect((await session.idle())?.outcome).toBe('completed')
    }
    expect(typeof ((await session.records()).filter((record) => record.type === 'message/user')[1]?.data as { content: unknown }).content).toBe('object')
    const summaries = world.fake.requests.filter((request) => request.system.startsWith('你把一段对话压成摘要'))
    expect(summaries).toHaveLength(1)
    const transcript = summaries[0].messages[0].content.map((part) => (part.kind === 'text' ? part.text : '')).join('')
    expect(transcript).toContain(long)
    expect(transcript).not.toContain('text_blob')
  })
})
