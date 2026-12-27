import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Client, Transport } from '@onething/client-next/client-next'
import { ContractError } from '@onething/contract/contract-define'
import { sessionContract } from '@onething/contract/session'
import type { FoldedAssistantMessage, FoldedUserMessage } from '@onething/contract/session-fold'
import { ROOT_BRANCH_ID, type SealedSessionRecord } from '@onething/contract/session-records'
import { COMPACTED_MESSAGE_ID_PREFIX } from '@onething/contract/stages'
import { defineExtension } from '@onething/backend-next/extension'
import { PART_CHUNK_SIGNAL, type PartChunkSignal } from '@onething/backend-next/provider-call'
import type { Session } from '../session-commands.js'
import { messagesOnBranch } from '@onething/contract/session-branch'
import { modelHistoryOf } from '../session-model-view.js'
import { buildWorld, turnWithSteering, type World } from './session-world.js'
import { sessionCoreTexts } from './session-core-texts.js'

const texts = await sessionCoreTexts()

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

let world: World
beforeEach(async () => { world = await buildWorld() })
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

const textsOf = (messages: readonly { role: string; content: readonly { kind: string; text?: string }[] }[], role: 'user' | 'assistant'): string[] =>
  messages.filter((m) => m.role === role).map((m) => m.content.map((p) => (p.kind === 'text' ? p.text ?? '' : '')).join(''))
const lastRequestUsers = (): string[] => textsOf(world.fake.requests.at(-1)?.messages ?? [], 'user')
const usersOf = (session: Session): FoldedUserMessage[] => session.fold().messages.filter((m): m is FoldedUserMessage => m.role === 'user')
const assistantsOf = (session: Session): FoldedAssistantMessage[] => session.fold().messages.filter((m): m is FoldedAssistantMessage => m.role === 'assistant')
const ofType = <T extends SealedSessionRecord['type']>(records: readonly SealedSessionRecord[], type: T) => records.filter((r): r is Extract<SealedSessionRecord, { type: T }> => r.type === type)

interface LandingStep {
  readonly through: string
  readonly summary: string
  readonly entered?: () => void
  readonly after?: Promise<void>
}

const landingPlan = new Map<string, LandingStep>()
const landingProbe = defineExtension({
  manifest: { id: 'landing-probe', name: '落点探针', version: '0.0.0', description: '测试用:按分支交一个事先定好的压缩落点,可以先停在变换里等别处先压。' },
  activate(api) {
    api.stages.transform('view', async (view, ctx) => {
      const branchId = (await api.sessions.get(ctx.sessionId)).messages.find((m) => m.role === 'assistant' && m.id === view.runId)?.branchId
      const step = branchId === undefined ? undefined : landingPlan.get(branchId)
      if (branchId === undefined || step === undefined) return undefined
      landingPlan.delete(branchId)
      step.entered?.()
      await step.after
      return { compact: { throughMessageId: step.through, summary: step.summary } }
    })
  },
})

async function requested(session: Session, runId: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if ((await session.records()).some((r) => r.type === 'request/recipe' && r.data.runId === runId)) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`等不到 ${runId} 发出请求`)
}

async function chat(session: Session, ...texts: string[]): Promise<void> {
  for (const text of texts) {
    await session.send({ text })
    expect((await session.idle())?.outcome).toBe('completed')
  }
}

describe('重试', () => {
  it('从一条用户消息(含)开新分支、不加新消息直接跑一轮:模型看到的历史到这条为止;原分支的回答与之后的消息都不动、恢复回去照旧接着聊;新分支上 send 接着重答的那一轮;流式块照常发', async () => {
    const session = await world.sessions.create({ id: 'retry' })
    await chat(session, '一', '二', '三')
    const [, second] = usersOf(session)
    const originalAnswer = assistantsOf(session)[1]
    const before = await session.records()
    const chunks: PartChunkSignal[] = []
    world.signals.on<PartChunkSignal>(PART_CHUNK_SIGNAL, (chunk) => { chunks.push(chunk) })

    const retried = await session.retry(second.id)
    expect(retried).toEqual({ branchId: expect.any(String), messageId: second.id, runId: expect.any(String) })
    expect((await session.idle(retried.branchId))?.outcome).toBe('completed')
    expect(retried.branchId).not.toBe(ROOT_BRANCH_ID)
    expect(lastRequestUsers()).toEqual(['一', '二'])
    expect(textsOf(world.fake.requests.at(-1)!.messages, 'assistant')).toEqual(['echo(1): 一'])
    const added = (await session.records()).slice(before.length)
    expect(added.map((r) => r.type).filter((type) => type === 'message/user')).toEqual([])
    expect(ofType(added, 'branch/created').map((r) => r.data)).toEqual([{ branchId: retried.branchId, parentBranchId: ROOT_BRANCH_ID, fromMessageId: second.id, current: true }])
    expect(ofType(added, 'run/start').map((r) => r.data)).toEqual([expect.objectContaining({ runId: retried.runId, branchId: retried.branchId, userMessageId: second.id, origin: { sessionId: 'retry', messageId: second.id } })])
    expect(chunks.some((chunk) => chunk.runId === retried.runId && chunk.text.length > 0)).toBe(true)

    const onBranch = messagesOnBranch(session.fold(), retried.branchId).map((m) => m.id)
    expect(onBranch).toEqual([usersOf(session)[0].id, assistantsOf(session)[0].id, second.id, retried.runId])
    expect(assistantsOf(session).find((m) => m.id === originalAnswer.id)).toEqual(originalAnswer)
    expect(messagesOnBranch(session.fold(), ROOT_BRANCH_ID).map((m) => m.id)).toEqual(before.flatMap((r) => (r.type === 'message/user' ? [r.data.id] : r.type === 'run/start' ? [r.data.runId] : [])))

    await session.restore(ROOT_BRANCH_ID)
    await chat(session, '四')
    expect(lastRequestUsers()).toEqual(['一', '二', '三', '四'])
    await session.restore(retried.branchId)
    await session.send({ text: '接着重答的聊' })
    expect((await session.idle(retried.branchId))?.outcome).toBe('completed')
    expect(lastRequestUsers()).toEqual(['一', '二', '接着重答的聊'])
    expect(textsOf(world.fake.requests.at(-1)!.messages, 'assistant')).toEqual(['echo(1): 一', 'echo(2): 二'])
  })

  it('只收用户消息:模型的回答答 NOT_A_USER_MESSAGE,不在、已删答 MESSAGE_NOT_FOUND,会话删了答 SESSION_NOT_FOUND;都不落账、不开分支', async () => {
    const session = await world.sessions.create({ id: 'retry-picky' })
    await chat(session, '一')
    const answer = assistantsOf(session)[0]
    const before = (await session.records()).length
    expect((await rejection(() => session.retry(answer.id))).code).toBe('NOT_A_USER_MESSAGE')
    expect((await rejection(() => session.retry('ghost'))).code).toBe('MESSAGE_NOT_FOUND')
    expect(await session.records()).toHaveLength(before)
    expect(Object.keys(session.fold().branches)).toEqual([ROOT_BRANCH_ID])

    const doomed = await world.sessions.create({ id: 'retry-doomed' })
    await chat(doomed, '一')
    const first = usersOf(doomed)[0].id
    await world.sessions.delete('retry-doomed')
    expect((await rejection(() => doomed.retry(first))).code).toBe('SESSION_NOT_FOUND')
  })

  it('一条分支上有一轮在跑:对这条分支上的消息重试一律答 SESSION_RUNNING、什么都不记(之前收了场的、正在答的、插进去的都一样);收场后再试就行', async () => {
    const session = await world.sessions.create({ id: 'retry-busy' })
    await chat(session, '一')
    const hung = await session.send({ text: '!hang' })
    await requested(session, hung.runId)
    const steered = await session.send({ text: '插一句' })
    expect(steered).toMatchObject({ runId: hung.runId, steered: true })
    const [first, hanging] = usersOf(session)
    const before = (await session.records()).length
    for (const messageId of [first.id, hanging.id, steered.messageId]) {
      const refused = await rejection(() => session.retry(messageId))
      expect(refused.code).toBe('SESSION_RUNNING')
      expect(refused.message).toContain(hung.runId)
      expect(refused.details).toEqual({ branchId: ROOT_BRANCH_ID, runId: hung.runId })
    }
    expect(await session.records()).toHaveLength(before)
    expect(Object.keys(session.fold().branches)).toEqual([ROOT_BRANCH_ID])

    expect(session.abort('user', ROOT_BRANCH_ID)).toBe(true)
    await session.idle(ROOT_BRANCH_ID)
    const later = await session.retry(steered.messageId)
    expect((await session.idle(later.branchId))?.outcome).toBe('completed')
    expect(lastRequestUsers()).toEqual(['一', '!hang', '插一句'])
  })

  it('旁支在跑不受影响:当前对话空闲时重试上面的消息照起,新分支与在跑的旁支各跑各的、runningBranches 两条;在跑那条旁支上的消息、当前对话在跑时的任何消息都答 SESSION_RUNNING', async () => {
    const session = await world.sessions.create({ id: 'retry-other-branch' })
    await chat(session, '一', '二')
    const [first, second] = usersOf(session)
    const side = await session.branch({ fromMessageId: second.id })
    const hung = await session.send({ text: '!hang', source: 'job:1', branchId: side.branchId })
    const sideMessage = usersOf(session).find((m) => m.branchId === side.branchId)!

    const fromRoot = await session.retry(first.id)
    expect(session.status()).toMatchObject({ running: true, runningBranches: [side.branchId, fromRoot.branchId] })
    expect((await session.idle(fromRoot.branchId))?.outcome).toBe('completed')
    expect(lastRequestUsers()).toEqual(['一'])

    const refused = await rejection(() => session.retry(sideMessage.id))
    expect(refused.code).toBe('SESSION_RUNNING')
    expect(refused.details).toEqual({ branchId: side.branchId, runId: hung.runId })
    expect(session.abort('user', side.branchId)).toBe(true)
    await session.idle(side.branchId)
    const current = await session.send({ text: '!hang' })
    expect((await rejection(() => session.retry(sideMessage.id))).details).toEqual({ branchId: fromRoot.branchId, runId: current.runId })
    session.abort('user')
    await session.idle()
    const later = await session.retry(sideMessage.id)
    expect(later).toEqual({ branchId: expect.any(String), messageId: sideMessage.id, runId: expect.any(String) })
    session.abort('user', later.branchId)
    expect((await session.idle(later.branchId))?.outcome).toBe('aborted')
  })

  it('排在别人那一轮后面、自己起了一轮的消息(队列开头):重试的新分支里它照样在这一轮之前,排在同一轮里的后续消息不跟过来', async () => {
    const session = await world.sessions.create({ id: 'retry-queued' })
    await chat(session, '一')
    await session.send({ text: '!hang' })
    const other = { sessionId: 'elsewhere', messageId: 'from-elsewhere' }
    const queued = await session.send({ text: '别处来的', origin: other })
    const follow = await session.send({ text: '别处又一句', origin: { sessionId: 'elsewhere', messageId: 'from-elsewhere-2' } })
    expect([queued.queued, follow.queued, follow.runId]).toEqual([true, true, queued.runId])
    session.abort('user')
    expect((await session.idle())?.outcome).toBe('completed')
    expect(assistantsOf(session).find((m) => m.id === queued.runId)?.status).toBe('completed')
    expect(lastRequestUsers()).toEqual(['一', '!hang', '别处来的', '别处又一句'])

    const retried = await session.retry(queued.messageId)
    expect((await session.idle(retried.branchId))?.outcome).toBe('completed')
    expect(lastRequestUsers()).toEqual(['一', '!hang', '别处来的'])
    const history = modelHistoryOf(session.fold(), retried.branchId, texts)
    expect(history.map((m) => m.id).slice(-2)).toEqual([queued.messageId, retried.runId])
  })

  it('重试插进那一轮的话(插话):新分支的历史截在这句话上,原来那一轮在它之后那一步的回答不跟过来;原分支的历史照旧', async () => {
    const session = await world.sessions.create({ id: 'retry-steered', workdir: world.workdir })
    const turn = await turnWithSteering(world, session)
    const retried = await session.retry(turn.steerId)
    expect((await session.idle(retried.branchId))?.outcome).toBe('completed')
    const shapeOf = (m: { role: string; content: readonly { kind: string; text?: string }[] }): string => `${m.role}:${m.content.map((p) => (p.kind === 'text' ? p.text : p.kind)).join('|')}`
    expect(world.fake.requests.at(-1)!.messages.filter((m) => m.role !== 'system').map(shapeOf)).toEqual(['user:开始', 'assistant:先做第一步|tool_use|tool_result', 'user:补充一句'])
    const idsOn = (branchId: string): string[] => modelHistoryOf(session.fold(), branchId, texts).filter((m) => m.role !== 'system').map((m) => m.id)
    expect(idsOn(retried.branchId)).toEqual([turn.openerId, turn.runId, turn.steerId, retried.runId])
    expect(idsOn(ROOT_BRANCH_ID)).toEqual([turn.openerId, `${turn.runId}#0`, turn.steerId, turn.runId])
  })

  it('这条消息带的图片会话现在的模型看不了:答 ATTACHMENT_UNSUPPORTED_BY_MODEL、不开分支;换回看得了的模型就能重试', async () => {
    const session = await world.sessions.create({ id: 'retry-image', settings: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    await session.send({ text: '看图', attachments: [{ name: 'shot.png', mime: 'image/png', data: PNG.toString('base64') }] })
    await session.idle()
    const withImage = usersOf(session)[0].id
    await session.configure({ set: { model: { providerId: 'fake', modelId: 'fake-1' } } })
    const before = (await session.records()).length
    expect((await rejection(() => session.retry(withImage))).code).toBe('ATTACHMENT_UNSUPPORTED_BY_MODEL')
    expect(await session.records()).toHaveLength(before)
    await session.configure({ set: { model: { providerId: 'fake', modelId: 'fake-counted' } } })
    const retried = await session.retry(withImage)
    expect((await session.idle(retried.branchId))?.outcome).toBe('completed')
    expect(world.fake.requests.at(-1)?.messages.at(-1)?.content.some((part) => part.kind === 'image')).toBe(true)
  })

  it('经 HTTP:session/retry 答 { branchId, messageId, runId },错误码照契约', async () => {
    await world.dispose()
    world = await buildWorld({ http: true })
    const overHttp = new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(sessionContract)
    const session = await world.sessions.create({ id: 'retry-http' })
    await chat(session, '一')
    const first = usersOf(session)[0].id
    const retried = await overHttp.commands.retry({ sessionId: 'retry-http', messageId: first })
    expect(retried).toEqual({ branchId: expect.any(String), messageId: first, runId: expect.any(String) })
    expect((await session.idle(retried.branchId))?.outcome).toBe('completed')
    await expect(overHttp.commands.retry({ sessionId: 'retry-http', messageId: assistantsOf(session)[0].id })).rejects.toMatchObject({ code: 'NOT_A_USER_MESSAGE' })
    await expect(overHttp.commands.retry({ sessionId: 'retry-http', messageId: 'ghost' })).rejects.toMatchObject({ code: 'MESSAGE_NOT_FOUND' })
    await expect(overHttp.commands.retry({ sessionId: 'nobody', messageId: first })).rejects.toMatchObject({ code: 'SESSION_NOT_FOUND' })
  })
})

describe('从会话开头开分支(第一条用户消息改了再发)', () => {
  it('branch 的 fromMessageId 写 null:父分支 main、记的落点是 null,分支历史是空的;往它 send 只带这一句,根分支不动;它上面照常再开分支;经 HTTP 也行,不写 fromMessageId 是入参错', async () => {
    await world.dispose()
    world = await buildWorld({ http: true })
    const overHttp = new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(sessionContract)
    const session = await world.sessions.create({ id: 'from-start' })
    await chat(session, '第一句', '第二句')
    const rootBefore = messagesOnBranch(session.fold(), ROOT_BRANCH_ID).map((m) => m.id)

    const { branchId } = await session.branch({ fromMessageId: null, title: '改第一句' })
    expect(session.fold().branches[branchId]).toEqual({ id: branchId, parentBranchId: ROOT_BRANCH_ID, fromMessageId: null, title: '改第一句', aside: true })
    expect(ofType(await session.records(), 'branch/created').at(-1)?.data).toEqual({ branchId, parentBranchId: ROOT_BRANCH_ID, fromMessageId: null, title: '改第一句', current: false })
    expect(messagesOnBranch(session.fold(), branchId)).toEqual([])
    expect(modelHistoryOf(session.fold(), branchId, texts)).toEqual([])

    await session.send({ text: '改过的第一句', source: 'job:1', branchId })
    expect((await session.idle(branchId))?.outcome).toBe('completed')
    expect(lastRequestUsers()).toEqual(['改过的第一句'])
    expect(textsOf(world.fake.requests.at(-1)!.messages, 'assistant')).toEqual([])
    await session.send({ text: '接着', source: 'job:1', branchId })
    await session.idle(branchId)
    expect(lastRequestUsers()).toEqual(['改过的第一句', '接着'])
    expect(messagesOnBranch(session.fold(), ROOT_BRANCH_ID).map((m) => m.id)).toEqual(rootBefore)

    const nested = await session.branch({ fromMessageId: usersOf(session).find((m) => m.branchId === branchId)!.id })
    await session.send({ text: '再改', source: 'job:1', branchId: nested.branchId })
    await session.idle(nested.branchId)
    expect(lastRequestUsers()).toEqual(['改过的第一句', '再改'])
    await chat(session, '第三句')
    expect(lastRequestUsers()).toEqual(['第一句', '第二句', '第三句'])

    const viaHttp = await overHttp.commands.branch({ sessionId: 'from-start', fromMessageId: null })
    expect(session.fold().branches[viaHttp.branchId]).toMatchObject({ parentBranchId: ROOT_BRANCH_ID, fromMessageId: null })
    await expect(overHttp.commands.branch({ sessionId: 'from-start' } as never)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('一条分支上有一轮在跑:从这条分支上的消息开分支答 SESSION_RUNNING、什么都不记;从开头开(fromMessageId null)看根分支;别的分支上的消息照开;经 HTTP 也一样;收场后再开就行', async () => {
    await world.dispose()
    world = await buildWorld({ http: true })
    const overHttp = new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(sessionContract)
    const session = await world.sessions.create({ id: 'branch-busy' })
    await chat(session, '一')
    const side = (await session.branch({ fromMessageId: assistantsOf(session)[0].id })).branchId
    await session.send({ text: '旁支一句', source: 'job:1', branchId: side })
    await session.idle(side)
    const hung = await session.send({ text: '!hang' })
    await requested(session, hung.runId)
    const [first] = usersOf(session)
    const before = (await session.records()).length
    for (const fromMessageId of [first.id, assistantsOf(session)[0].id, hung.messageId, hung.runId, null]) {
      const refused = await rejection(() => session.branch({ fromMessageId }))
      expect(refused.code).toBe('SESSION_RUNNING')
      expect(refused.details).toEqual({ branchId: ROOT_BRANCH_ID, runId: hung.runId })
    }
    await expect(overHttp.commands.branch({ sessionId: 'branch-busy', fromMessageId: first.id })).rejects.toMatchObject({ code: 'SESSION_RUNNING' })
    expect(await session.records()).toHaveLength(before)

    const sideMessage = usersOf(session).find((m) => m.branchId === side)!
    const nested = await session.branch({ fromMessageId: sideMessage.id })
    expect(session.fold().branches[nested.branchId]).toMatchObject({ parentBranchId: side, fromMessageId: sideMessage.id })

    session.abort('user', ROOT_BRANCH_ID)
    await session.idle(ROOT_BRANCH_ID)
    const later = await overHttp.commands.branch({ sessionId: 'branch-busy', fromMessageId: hung.runId })
    expect(session.fold().branches[later.branchId]).toMatchObject({ parentBranchId: ROOT_BRANCH_ID, fromMessageId: hung.runId })
  })

  it('空会话也能从开头开分支;会话删了答 SESSION_NOT_FOUND', async () => {
    const empty = await world.sessions.create({ id: 'from-start-empty' })
    const { branchId } = await empty.branch({ fromMessageId: null, current: true })
    await empty.send({ text: '头一句' })
    expect((await empty.idle(branchId))?.outcome).toBe('completed')
    expect(lastRequestUsers()).toEqual(['头一句'])
    await world.sessions.delete('from-start-empty')
    expect((await rejection(() => empty.branch({ fromMessageId: null }))).code).toBe('SESSION_NOT_FOUND')
  })
})

describe('带渠道的会话不重试、不开分支', () => {
  const peer = { kind: 'user' as const, id: 'peer-1', name: '小王' }

  it('卡片 channel 不为空的会话:retry 与 branch(落点是消息或 null)都答 CHANNEL_NO_BRANCH、什么都不记,空闲时也一样;经 HTTP 也一样;不带渠道的会话照常', async () => {
    await world.dispose()
    world = await buildWorld({ http: true })
    const overHttp = new Client(new Transport({ baseUrl: world.address!.baseUrl, token: world.address!.token })).of(sessionContract)
    const im = await world.sessions.create({ id: 'im-chat', channel: { id: 'im', peer } })
    await chat(im, '在吗')
    const [asked] = usersOf(im)
    const before = (await im.records()).length
    expect((await rejection(() => im.retry(asked.id))).code).toBe('CHANNEL_NO_BRANCH')
    expect((await rejection(() => im.branch({ fromMessageId: asked.id }))).code).toBe('CHANNEL_NO_BRANCH')
    expect((await rejection(() => im.branch({ fromMessageId: null }))).code).toBe('CHANNEL_NO_BRANCH')
    await expect(overHttp.commands.retry({ sessionId: 'im-chat', messageId: asked.id })).rejects.toMatchObject({ code: 'CHANNEL_NO_BRANCH' })
    await expect(overHttp.commands.branch({ sessionId: 'im-chat', fromMessageId: asked.id })).rejects.toMatchObject({ code: 'CHANNEL_NO_BRANCH' })
    expect(await im.records()).toHaveLength(before)
    expect(Object.keys(im.fold().branches)).toEqual([ROOT_BRANCH_ID])

    const plain = await world.sessions.create({ id: 'plain-chat' })
    await chat(plain, '在吗')
    const retried = await overHttp.commands.retry({ sessionId: 'plain-chat', messageId: usersOf(plain)[0].id })
    expect((await plain.idle(retried.branchId))?.outcome).toBe('completed')
  })
})

describe('会话外压一次(给扩展的 compact / history)', () => {
  const summaryOf = (messages: readonly { readonly id: string; readonly role: string; readonly content: readonly { kind: string; text?: string }[] }[]): string | null => {
    const first = messages.find((m) => m.role === 'user')
    return first !== undefined && first.id.startsWith(COMPACTED_MESSAGE_ID_PREFIX) ? first.content.map((p) => (p.kind === 'text' ? p.text ?? '' : '')).join('') : null
  }

  it('compact 落 session/compacted(带 reason),history 从此带摘要;有轮在跑答 SESSION_RUNNING;落点不在分支上或不比这条链上次的晚当程序错抛;都不落账', async () => {
    const session = await world.sessions.create({ id: 'compact-out-of-run' })
    await chat(session, '一', '二', '三')
    const [a1, a2] = assistantsOf(session)
    await session.compact({ branchId: ROOT_BRANCH_ID, throughMessageId: a1.id, summary: '摘要一', by: 'ext:probe', reason: 'manual', historySeq: session.fold().lastSeq })
    expect(ofType(await session.records(), 'session/compacted').map((r) => r.data)).toEqual([{ throughMessageId: a1.id, summary: '摘要一', by: 'ext:probe', reason: 'manual' }])
    const history = (await session.history(ROOT_BRANCH_ID)).messages
    expect(summaryOf(history)).toBe('摘要一')
    expect(textsOf(history, 'user').slice(1)).toEqual(['二', '三'])

    await expect(session.compact({ branchId: ROOT_BRANCH_ID, throughMessageId: a1.id, summary: '又一份', by: 'ext:probe', reason: 'manual', historySeq: session.fold().lastSeq })).rejects.toThrow(/落点只能比上一次压缩更晚/)
    await expect(session.compact({ branchId: ROOT_BRANCH_ID, throughMessageId: 'ghost', summary: '又一份', by: 'ext:probe', reason: 'manual', historySeq: session.fold().lastSeq })).rejects.toThrow(/落点不是这条分支上的消息/)
    await session.send({ text: '!hang' })
    expect((await rejection(() => session.compact({ branchId: ROOT_BRANCH_ID, throughMessageId: a2.id, summary: '又一份', by: 'ext:probe', reason: 'manual', historySeq: session.fold().lastSeq }))).code).toBe('SESSION_RUNNING')
    session.abort('user')
    await session.idle()
    expect(ofType(await session.records(), 'session/compacted')).toHaveLength(1)
    expect((await rejection(() => session.history('ghost'))).code).toBe('BRANCH_NOT_FOUND')
  })

  it('每条分支只用它自己那条链上看得见的压缩:压了别的分支(落点不在这条链上)不影响这条,压在共同前缀上的两边都用', async () => {
    const session = await world.sessions.create({ id: 'compact-per-branch' })
    await chat(session, '一', '二', '三', '四')
    const [, , third] = usersOf(session)
    const a4 = assistantsOf(session)[3]
    const retried = await session.retry(third.id)
    await session.idle(retried.branchId)
    await session.send({ text: '分支上又一句' })
    await session.idle(retried.branchId)
    const branchAnswer = assistantsOf(session).at(-1)!

    await session.compact({ branchId: ROOT_BRANCH_ID, throughMessageId: a4.id, summary: '根分支独有的摘要', by: 'ext:probe', reason: 'manual', historySeq: session.fold().lastSeq })
    expect(summaryOf(modelHistoryOf(session.fold(), ROOT_BRANCH_ID, texts))).toBe('根分支独有的摘要')
    expect(summaryOf(modelHistoryOf(session.fold(), retried.branchId, texts))).toBeNull()

    await session.compact({ branchId: retried.branchId, throughMessageId: branchAnswer.id, summary: '分支独有的摘要', by: 'ext:probe', reason: 'manual', historySeq: session.fold().lastSeq })
    expect(summaryOf(modelHistoryOf(session.fold(), retried.branchId, texts))).toBe('分支独有的摘要')
    expect(summaryOf(modelHistoryOf(session.fold(), ROOT_BRANCH_ID, texts))).toBe('根分支独有的摘要')
    await session.restore(ROOT_BRANCH_ID)
    await chat(session, '五')
    expect(lastRequestUsers()[0]).toBe('根分支独有的摘要')

    const shared = await world.sessions.create({ id: 'compact-shared-prefix' })
    await chat(shared, '一', '二', '三')
    const sharedRetry = await shared.retry(usersOf(shared)[2].id)
    await shared.idle(sharedRetry.branchId)
    await shared.compact({ branchId: sharedRetry.branchId, throughMessageId: assistantsOf(shared)[1].id, summary: '共同前缀的摘要', by: 'ext:probe', reason: 'manual', historySeq: shared.fold().lastSeq })
    expect(summaryOf(modelHistoryOf(shared.fold(), ROOT_BRANCH_ID, texts))).toBe('共同前缀的摘要')
    expect(summaryOf(modelHistoryOf(shared.fold(), sharedRetry.branchId, texts))).toBe('共同前缀的摘要')
  })

  it('落点照取历史时算得对、写账时因为会话有了新动静不合法了:答 COMPACT_STALE「会话刚有新动静,再压一次」、什么都不记;取历史时就不合法的照旧当程序错抛', async () => {
    const session = await world.sessions.create({ id: 'compact-stale' })
    await chat(session, '一', '二', '三', '四')
    const [, a2, a3] = assistantsOf(session)
    const { seq } = await session.history(ROOT_BRANCH_ID)
    await session.compact({ branchId: ROOT_BRANCH_ID, throughMessageId: a3.id, summary: '别处刚压过', by: 'ext:probe', reason: 'manual', historySeq: session.fold().lastSeq })
    const stale = await rejection(() => session.compact({ branchId: ROOT_BRANCH_ID, throughMessageId: a2.id, summary: '晚到的', by: 'ext:probe', reason: 'manual', historySeq: seq }))
    expect(stale.code).toBe('COMPACT_STALE')
    expect(stale.message).toMatch(/^会话刚有新动静,再压一次/)
    expect(stale.message).toContain('落点只能比上一次压缩更晚')
    const bug = session.compact({ branchId: ROOT_BRANCH_ID, throughMessageId: 'ghost', summary: '没有的落点', by: 'ext:probe', reason: 'manual', historySeq: seq })
    await expect(bug).rejects.not.toBeInstanceOf(ContractError)
    await expect(bug).rejects.toThrow(/ext:probe 交的压缩落点不合法:落点不是这条分支上的消息/)
    expect(ofType(await session.records(), 'session/compacted').map((r) => r.data.summary)).toEqual(['别处刚压过'])
  })

  it('一轮里的压缩也一样:分支 X 在变换里算落点时,分支 Y 在共同前缀上压到更靠后;X 这一轮按「压缩失败就停这一轮」以 COMPACT_STALE 的说法收场,Y 照常', async () => {
    await world.dispose()
    world = await buildWorld({ extensions: [landingProbe] })
    landingPlan.clear()
    const session = await world.sessions.create({ id: 'compact-stale-in-run' })
    await chat(session, '一', '二', '三')
    const [a1, a2, a3] = assistantsOf(session)
    const x = (await session.branch({ fromMessageId: a3.id })).branchId
    const y = (await session.branch({ fromMessageId: a3.id })).branchId
    let xEntered = (): void => {}
    const entered = new Promise<void>((resolve) => { xEntered = resolve })
    const compactedElsewhere = new Promise<void>((resolve) => {
      const off = world.sessions.onAppended((info) => { if (info.record.type === 'session/compacted') { off(); resolve() } })
    })
    landingPlan.set(x, { through: a1.id, summary: 'X 的摘要', entered: xEntered, after: compactedElsewhere })
    landingPlan.set(y, { through: a2.id, summary: 'Y 的摘要' })
    const xRun = await session.send({ text: '甲', source: 'job:1', branchId: x })
    await entered
    const yRun = await session.send({ text: '乙', source: 'job:1', branchId: y })
    await session.idle()
    const ends = ofType(await session.records(), 'run/end')
    expect(ends.find((r) => r.data.runId === xRun.runId)?.data).toMatchObject({ outcome: 'failed', error: { message: expect.stringMatching(/^会话刚有新动静,再压一次/) } })
    expect(ends.find((r) => r.data.runId === yRun.runId)?.data.outcome).toBe('completed')
    expect(ofType(await session.records(), 'session/compacted').map((r) => r.data.summary)).toEqual(['Y 的摘要'])
  })

  it('一条链上看得见好几次压缩时用落点最靠后的那次,不看落账先后:分支先压在自己的消息上,根分支后压在共同前缀上,分支照旧用自己的', async () => {
    const session = await world.sessions.create({ id: 'compact-furthest' })
    await chat(session, '一', '二', '三', '四')
    const [, , , fourth] = usersOf(session)
    const a3 = assistantsOf(session)[2]
    const retried = await session.retry(fourth.id)
    await session.idle(retried.branchId)
    const branchAnswer = assistantsOf(session).at(-1)!

    await session.compact({ branchId: retried.branchId, throughMessageId: branchAnswer.id, summary: '分支压到自己的回答', by: 'ext:probe', reason: 'manual', historySeq: session.fold().lastSeq })
    await session.compact({ branchId: ROOT_BRANCH_ID, throughMessageId: a3.id, summary: '根分支压在共同前缀上', by: 'ext:probe', reason: 'manual', historySeq: session.fold().lastSeq })
    expect(summaryOf(modelHistoryOf(session.fold(), retried.branchId, texts))).toBe('分支压到自己的回答')
    expect(summaryOf(modelHistoryOf(session.fold(), ROOT_BRANCH_ID, texts))).toBe('根分支压在共同前缀上')
  })
})
