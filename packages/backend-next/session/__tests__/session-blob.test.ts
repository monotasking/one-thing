import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ContractError } from '@onething/contract/contract-define'
import { isRef, type Inline, type Ref } from '@onething/contract/shapes'
import { ROOT_BRANCH_ID } from '@onething/contract/session-records'
import { Client, Transport } from '@onething/client-next/client-next'
import { SessionLedger } from '../session-ledger.js'
import { buildWorld, type World } from './session-world.js'

let world: World
beforeEach(async () => { world = await buildWorld({ http: true }) })
afterEach(async () => { await world.dispose() })

async function rejection(run: () => Promise<unknown>): Promise<ContractError> {
  try {
    await run()
  } catch (err) {
    if (err instanceof ContractError) return err
    throw err
  }
  throw new Error('没有抛')
}

function client(): Client {
  const address = world.address
  if (address === null) throw new Error('no http')
  return new Client(new Transport({ baseUrl: address.baseUrl, token: address.token }))
}

function refOf(content: Inline): Ref {
  if (typeof content === 'string' || !isRef(content.ref)) throw new Error('应当是引用')
  return content.ref
}

const big = (seed: string): string => `${seed}:${'一二三四五六七八九十'.repeat(3000)}`

describe('session.blob:按哈希取会话里进了 blobs/ 的内容', () => {
  it('账本里引用过的读得到:超过 64KB 的用户消息进 blob,按引用的哈希答 text(mime text/plain、bytes 是字节数),经 HTTP 契约同样答', async () => {
    const session = await world.sessions.create({})
    const text = big('长消息')
    await session.send({ text })
    await session.idle()
    const user = session.fold().messages.find((m) => m.role === 'user')
    if (user?.role !== 'user') throw new Error('应当有用户消息')
    const ref = refOf(user.content)
    expect(await session.blob(ref.hash)).toEqual({ hash: ref.hash, bytes: Buffer.byteLength(text, 'utf8'), mime: 'text/plain', text })
    expect(await client().transport.call('session', 'blob', { sessionId: session.id, hash: ref.hash })).toEqual({ hash: ref.hash, bytes: ref.bytes, mime: 'text/plain', text })
  })

  it('没引用过的不给:随便一个哈希、以及在这个会话 blobs/ 里却没被账本引用的那一份,都答 BLOB_NOT_FOUND;哈希不是 64 位小写十六进制的(比如一段路径)在入参就拒', async () => {
    const session = await world.sessions.create({})
    await session.send({ text: '短的' })
    await session.idle()
    const stray = await world.storage.blobs(world.storage.pathOf('sessions', session.id, 'blobs')).put('没人引用的那一份', 'text/plain')
    expect((await rejection(() => session.blob('0'.repeat(64)))).code).toBe('BLOB_NOT_FOUND')
    expect((await rejection(() => session.blob(stray.hash))).code).toBe('BLOB_NOT_FOUND')
    await expect(client().transport.call('session', 'blob', { sessionId: session.id, hash: stray.hash })).rejects.toMatchObject({ code: 'BLOB_NOT_FOUND' })
    await expect(client().transport.call('session', 'blob', { sessionId: session.id, hash: '../ledger.jsonl' })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('别的会话的哈希不给:甲的大消息哈希拿去问乙答 BLOB_NOT_FOUND,问甲照常', async () => {
    const a = await world.sessions.create({})
    const b = await world.sessions.create({})
    await a.send({ text: big('甲') })
    await a.idle()
    await b.send({ text: '乙' })
    await b.idle()
    const user = a.fold().messages.find((m) => m.role === 'user')
    if (user?.role !== 'user') throw new Error('应当有用户消息')
    const { hash } = refOf(user.content)
    expect((await rejection(() => b.blob(hash))).code).toBe('BLOB_NOT_FOUND')
    await expect(client().transport.call('session', 'blob', { sessionId: b.id, hash })).rejects.toMatchObject({ code: 'BLOB_NOT_FOUND' })
    expect(await a.blob(hash)).toMatchObject({ hash, mime: 'text/plain' })
  })

  it('二进制按 base64 答:图片块的引用 mime 是 image/png,答 base64 与原字节相等;引用没写 mime 的同样答 base64、mime 为 null', async () => {
    const ledger = await SessionLedger.open(world.storage, 'with-image')
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
    const raw = Buffer.from([0, 1, 2, 3, 250])
    const image = await ledger.blobs.put(png, 'image/png')
    const bare = await ledger.blobs.put(raw)
    await ledger.append({ type: 'session/created', data: { kind: 'chat' } })
    await ledger.append({ type: 'message/user', data: { id: 'u1', branchId: ROOT_BRANCH_ID, content: '画一张', attachments: [], source: 'user' } })
    await ledger.append({ type: 'run/start', data: { runId: 'r1', branchId: ROOT_BRANCH_ID, userMessageId: 'u1', origin: { sessionId: 'with-image', messageId: 'u1' }, providerId: 'fake', modelId: 'fake-1', environmentHash: 'h', environment: { blocks: [] } } })
    await ledger.append({ type: 'part/end', data: { runId: 'r1', requestIndex: 0, partIndex: 0, kind: 'image', content: image, startedAt: 1, endedAt: 2 } })
    await ledger.append({ type: 'part/end', data: { runId: 'r1', requestIndex: 0, partIndex: 1, kind: 'image', content: bare, startedAt: 2, endedAt: 3 } })
    await ledger.append({ type: 'run/end', data: { runId: 'r1', outcome: 'completed' } })
    await ledger.close()
    world = await world.reopen()
    const session = await world.sessions.open('with-image')
    expect(await session.blob(image.hash)).toEqual({ hash: image.hash, bytes: png.length, mime: 'image/png', base64: png.toString('base64') })
    expect(await session.blob(bare.hash)).toEqual({ hash: bare.hash, bytes: raw.length, mime: null, base64: raw.toString('base64') })
  })
})
