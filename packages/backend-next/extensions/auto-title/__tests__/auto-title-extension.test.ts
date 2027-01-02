import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProviderStreamRequest } from '@onething/backend-next/extension'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { toolCallExtension } from '../../tool-call/tool-call-extension.js'
import { autoTitleExtension, cleanTitle, titleExcerpt, titleOrFallback, titleWithoutModel } from '../auto-title-extension.js'

type FakeScriptedResponse = Parameters<World['fake']['script']>[0][number]

let world: World
beforeEach(async () => { world = await buildWorld({ extensions: [toolCallExtension, autoTitleExtension] }) })
afterEach(async () => { await world.dispose() })

function isTitleRequest(request: ProviderStreamRequest): boolean {
  return request.system.includes('You name conversations')
}

function titleAnswer(text: string): FakeScriptedResponse {
  return { parts: [{ kind: 'text', text }] }
}

function titleTexts(requests: readonly ProviderStreamRequest[]): string[] {
  return requests.map((request) => request.messages.map((message) => message.content[0]).map((part) => (part?.kind === 'text' ? part.text : '')).join(''))
}

describe('自动标题扩展', () => {
  it('第一条消息发出去就异步起标题:回复还在流式时标题已经落名;第二轮与建会话时给了标题的都不再起', async () => {
    world.fake.respond((request) => (isTitleRequest(request) ? titleAnswer('「Hono 框架简介」') : undefined))
    world.fake.script([
      { parts: [{ kind: 'text', text: 'Hono 是个小而快的 Web 框架。', chunkSize: 100, paceMs: 1_000 }] },
      { parts: [{ kind: 'text', text: '第二轮回答' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    const { runId } = await session.send({ text: 'Hono 是什么' })

    // 主回复还停在节拍上(状态还是 streaming),标题已经落名 —— 不等这一轮回答完成。
    await vi.waitFor(() => expect(session.fold().meta.title).toBe('Hono 框架简介'))
    const running = session.fold().messages.find((m) => m.role === 'assistant' && m.id === runId)
    expect(running?.role === 'assistant' ? running.status : null).toBe('streaming')
    const titleRequests = world.fake.requests.filter(isTitleRequest)
    expect(titleRequests).toHaveLength(1)
    // 只有一条 user、里面只有 <user_message>;没有 assistant 角色。
    expect(titleRequests[0]?.messages.map((message) => message.role)).toEqual(['user'])
    expect(titleTexts(titleRequests)).toEqual(['<user_message>\nHono 是什么\n</user_message>'])
    expect(titleRequests[0]?.params.temperature).toBe(0.2)
    expect(titleRequests[0]?.params.thinking).toBe('off')
    expect((await session.records()).filter((r) => r.type === 'session/renamed').map((r) => r.data)).toEqual([
      { title: 'Hono 框架简介', by: 'ext:auto-title' },
    ])

    for (let attempt = 0; world.clock.pendingTimers() === 0; attempt++) {
      if (attempt > 400) throw new Error('主回复没停在节拍上')
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    world.clock.advance(1_000)
    expect((await session.idle())?.outcome).toBe('completed')
    await world.host.settled()
    expect(world.fake.requests.filter(isTitleRequest)).toHaveLength(1)

    await session.send({ text: '再说一句' })
    await session.idle()
    await world.host.settled()
    expect(world.fake.requests.filter(isTitleRequest)).toHaveLength(1)

    const titled = await world.sessions.create({ workdir: world.workdir, title: '我自己起的' })
    await titled.send({ text: '你好' })
    await titled.idle()
    await world.host.settled()
    expect(world.fake.requests.filter(isTitleRequest)).toHaveLength(1)
    expect(titled.fold().meta.title).toBe('我自己起的')
  })

  it('第一轮失败也不挡标题:发送时就落了名;之后从第一句开分支重问不再改', async () => {
    world.fake.respond((request) => (isTitleRequest(request) ? titleAnswer('Hono 框架简介') : undefined))
    world.fake.script([
      { fail: { name: 'ProviderHttpError', message: '503 忙' } },
      { parts: [{ kind: 'text', text: 'Hono 是个小而快的 Web 框架。' }] },
    ])
    const session = await world.sessions.create({ workdir: world.workdir })
    const { messageId: first } = await session.send({ text: 'Hono 是什么' })
    expect((await session.idle())?.outcome).toBe('failed')
    await vi.waitFor(() => expect(session.fold().meta.title).toBe('Hono 框架简介'))

    await session.branch({ fromMessageId: first, current: true })
    await session.send({ text: '换个问法:Hono 能做什么' })
    expect((await session.idle())?.outcome).toBe('completed')
    await world.host.settled()
    expect(session.fold().meta.title).toBe('Hono 框架简介')
    expect(world.fake.requests.filter(isTitleRequest)).toHaveLength(1)
  })

  it('模型报错就当场拿第一句话当标题,不再问第二次', async () => {
    world.fake.respond((request) => (isTitleRequest(request) ? { fail: { name: 'ProviderHttpError', message: '503 忙' } } : undefined))
    world.fake.script([{ parts: [{ kind: 'text', text: '第一轮回答' }] }, { parts: [{ kind: 'text', text: '第二轮回答' }] }])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: 'Hono 是什么' })
    await session.idle()
    await vi.waitFor(() => expect(session.fold().meta.title).toBe('Hono 是什么'))
    await session.send({ text: '再说一句' })
    await session.idle()
    await world.host.settled()
    expect(world.fake.requests.filter(isTitleRequest)).toHaveLength(1)
    expect(session.fold().meta.title).toBe('Hono 是什么')
  })

  it('模型一直不答:等满 8 秒就拿第一句话当标题', async () => {
    const waiting = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(waiting.signal)
    try {
      world.fake.respond((request) => (isTitleRequest(request) ? { parts: [{ kind: 'text', text: '来得太晚', chunkSize: 1, paceMs: 60_000 }] } : undefined))
      world.fake.script([{ parts: [{ kind: 'text', text: '回答' }] }])
      const session = await world.sessions.create({ workdir: world.workdir })
      await session.send({ text: 'Hono 是什么' })
      await vi.waitFor(() => expect(world.fake.requests.filter(isTitleRequest)).toHaveLength(1))
      expect(timeout).toHaveBeenCalledWith(8_000)
      expect(session.fold().meta.title).toBeNull()
      waiting.abort(new Error('timeout'))
      await vi.waitFor(() => expect(session.fold().meta.title).toBe('Hono 是什么'))
    } finally {
      timeout.mockRestore()
    }
  })

  it('启动时给说过话却没有标题的旧会话补标题,没说过话的不动,也不问模型', async () => {
    await world.host.deactivate('auto-title')
    world.fake.script([{ parts: [{ kind: 'text', text: '回答' }] }])
    const spoken = await world.sessions.create({ workdir: world.workdir })
    await spoken.send({ text: '旧会话的第一句话' })
    await spoken.idle()
    const silent = await world.sessions.create({ workdir: world.workdir })
    expect(spoken.fold().meta.title).toBeNull()
    await world.host.activate('auto-title')
    await vi.waitFor(() => expect(spoken.fold().meta.title).toBe('旧会话的第一句话'))
    expect(silent.fold().meta.title).toBeNull()
    expect(world.fake.requests.filter(isTitleRequest)).toHaveLength(0)
  })

  it('启用了工具调用模型时,标题请求的 provider / model / 思考档由它决定', async () => {
    await world.settings.patch('tool-call', { providerId: 'fake', modelId: 'fake-counted', thinking: 'low' }, 'default')
    world.fake.respond((request) => (isTitleRequest(request) ? titleAnswer('Hono 框架简介') : undefined))
    world.fake.script([{ parts: [{ kind: 'text', text: 'Hono 是个小而快的 Web 框架。' }] }])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: 'Hono 是什么' })
    expect((await session.idle())?.outcome).toBe('completed')
    await world.host.settled()
    await vi.waitFor(() => expect(session.fold().meta.title).toBe('Hono 框架简介'))

    const titleRequest = world.fake.requests.find(isTitleRequest)
    expect(titleRequest?.modelId).toBe('fake-counted')
    expect(titleRequest?.params.thinking).toBe('low')
  })

  it('设置关掉就不问模型,直接拿第一句话当标题;cleanTitle 去引号、取首行、按字数/词数截断;复读指令或空回答退回用户第一句', async () => {
    await world.settings.patch('auto-title', { enabled: false })
    world.fake.script([{ parts: [{ kind: 'text', text: '回答' }] }])
    const session = await world.sessions.create({ workdir: world.workdir })
    await session.send({ text: '你好' })
    await session.idle()
    await world.host.settled()
    expect(world.fake.requests).toHaveLength(1)
    await vi.waitFor(() => expect(session.fold().meta.title).toBe('你好'))

    expect(cleanTitle('  “一句话总结”。 ', 24)).toBe('一句话总结')
    expect(cleanTitle('第一行\n第二行', 24)).toBe('第一行')
    expect(cleanTitle('标题: Hono 框架简介', 24)).toBe('Hono 框架简介')
    expect(cleanTitle('一二三四五六七八九十', 4)).toBe('一二三四')
    expect(cleanTitle('PostgreSQL slow queries are expensive to debug', 24)).toBe('PostgreSQL slow queries')
    expect(cleanTitle('', 24)).toBe('')
    expect(titleOrFallback('我们需要回答中文标题,不超过24字,只答标题本身', 24, '帮我看看这个 bug')).toBe('帮我看看这个 bug')
    expect(titleOrFallback('Output one short title: PostgreSQL', 24, 'Fix the slow query')).toBe('Fix the slow query')
    expect(titleOrFallback('「Hono 框架简介」', 24, 'Hono 是什么')).toBe('Hono 框架简介')
    expect(titleOrFallback('', 24, 'Hono 是什么')).toBe('Hono 是什么')
  })

  it('标题材料:去引用 token、代码块折叠、超长取头尾', () => {
    expect(titleExcerpt('看 {{file:src/foo.ts}} 这个问题')).toBe('看 这个问题')
    expect(titleExcerpt('```ts\nconst x = 1\n``` 这段怎么修')).toBe('[code] 这段怎么修')
    const long = titleExcerpt(`${'头'.repeat(1_000)}\n${'尾'.repeat(1_000)}`)
    expect(long.length).toBeLessThanOrEqual(1_200)
    expect(long).toContain(' … ')
  })

  it('不靠模型的标题:有字就不空 —— 第一句话 → 引用的文件名 → 附件名 → 原样截断', () => {
    expect(titleWithoutModel('帮我看看导出', ['a.png'], 24)).toBe('帮我看看导出')
    expect(titleWithoutModel('{{file:src/foo.ts}}', [], 24)).toBe('foo.ts')
    expect(titleWithoutModel('', ['季度报告.pdf'], 24)).toBe('季度报告.pdf')
    expect(titleWithoutModel('???', [], 24)).toBe('???')
    expect(titleWithoutModel('', [], 24)).toBe('')
  })
})
