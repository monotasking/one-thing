import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildWorld, type World } from './session-world.js'

let world: World
beforeEach(async () => { world = await buildWorld() })
afterEach(async () => { await world.dispose() })

describe('一次性 run', () => {
  it('跑完同一套 loop，但不建会话、不落真账本', async () => {
    world.fake.script([{ parts: [{ kind: 'text', text: '研究结论' }] }])

    const result = await world.sessions.runOneShot({
      spaceId: 'default',
      system: '你是研究员',
      user: '查一下这件事',
      tools: [],
    })

    expect(result.outcome).toBe('completed')
    expect(result.text).toBe('研究结论')
    expect(result.records.map((record) => record.type)).toEqual([
      'message/user', 'run/start', 'request/recipe', 'part/end', 'request/response', 'run/end',
    ])
    // 没有 session/created，也不可能在列表里多出一条会话。
    expect(await world.sessions.cards()).toEqual([])
    // 折出来的历史仍与真会话同形：一条 user + 一条完成的 assistant。
    expect(result.messages.map((message) => message.role)).toEqual(['user', 'assistant'])
    expect(world.fake.requests).toHaveLength(1)
    expect(world.fake.requests[0]?.tools).toEqual([])
  })

  it('中止信号让这一轮收在 aborted，仍折完账再返回', async () => {
    world.fake.script([{ parts: [{ kind: 'text', text: '不该出现', chunkSize: 1, paceMs: 1_000 }] }])
    const controller = new AbortController()
    const pending = world.sessions.runOneShot({
      spaceId: 'default',
      system: '你是研究员',
      user: '慢慢说',
      tools: [],
      signal: controller.signal,
    })
    controller.abort()
    const result = await pending
    expect(result.outcome).toBe('aborted')
    expect(result.records.at(-1)?.type).toBe('run/end')
  })

  it('给了来处(在一次工具调用里被叫)就记成那个来处,不自己当来处', async () => {
    world.fake.script([{ parts: [{ kind: 'text', text: '好' }] }])
    const own = await world.sessions.runOneShot({ spaceId: 'default', system: 's', user: 'u', tools: [] })
    const ownUser = own.records.find((record) => record.type === 'message/user')
    expect(ownUser?.type === 'message/user' ? ownUser.data.origin?.sessionId : undefined).toMatch(/^oneshot-/)

    world.fake.script([{ parts: [{ kind: 'text', text: '好' }] }])
    const inherited = await world.sessions.runOneShot({ spaceId: 'default', system: 's', user: 'u', tools: [], origin: { sessionId: 'parent', messageId: 'm1' } })
    const inheritedUser = inherited.records.find((record) => record.type === 'message/user')
    expect(inheritedUser?.type === 'message/user' ? inheritedUser.data.origin : undefined).toEqual({ sessionId: 'parent', messageId: 'm1' })
    expect(inherited.outcome).toBe('completed')
  })
})
