import type { ContractClient } from '@onething/client-next/client-next-client'
import type { AgentCard, AgentContract } from '@onething/contract/agent'
import { describe, expect, it } from 'vitest'
import { ruleUsableFor } from '../agent-rules-backend'
import { fakeFeed, tick } from './__fixtures__/settings-fakes'
import { NextAgentRulesBackend } from './agent-rules-next'

/** 「对话规则」的新后端那一套(10-26):读一个工作区、换一条乐观上屏、失败回滚、别处改了对账。 */

const card = (name: string, extra: Partial<AgentCard> = {}): AgentCard => ({
  name, builtin: false, file: `/store/ext/agent/truth/${name}.md`, kinds: ['chat', 'coding', 'project', 'thread', 'channel'], providerId: null, modelId: null, tools: null, unknown: [], instructions: '…', problems: [], ...extra,
})

function fakeAgent(fail = false) {
  const active = { chat: null as string | null, coding: null, project: null, thread: null, channel: null }
  const calls: unknown[] = []
  const agent = {
    queries: { list: async (input: unknown) => (calls.push(['list', input]), { dir: '/store/ext/agent/truth', active: { ...active }, agents: [card('chat', { builtin: true, file: null, kinds: ['chat'] }), card('writer'), card('broken', { problems: ['不认识的 kind:foo'] })] }) },
    commands: {
      activate: async (input: { kind: 'chat'; name: string | null }) => {
        calls.push(['activate', input])
        if (fail) throw new Error('AGENT_INVALID')
        active[input.kind] = input.name
        return { active }
      },
      reload: async () => (calls.push(['reload']), { agents: [] }),
    },
  } as unknown as ContractClient<AgentContract>
  return { agent, calls }
}

describe('对话规则(新后端)', () => {
  it('读一个工作区:规则卡只留界面要的几格;有问题的或种类不对的不能启用', async () => {
    const fake = fakeAgent()
    const feed = fakeFeed()
    const backend = new NextAgentRulesBackend({ agent: async () => fake.agent, stream: () => feed.feed })
    const view = backend.view('work')
    await view.ensure()
    expect(fake.calls[0]).toEqual(['list', { spaceId: 'work' }])
    const rules = view.get().data!.rules
    expect(rules.map((rule) => rule.name)).toEqual(['chat', 'writer', 'broken'])
    expect(ruleUsableFor(rules[1]!, 'chat')).toBe(true)
    expect(ruleUsableFor(rules[2]!, 'chat')).toBe(false)
    expect(ruleUsableFor(rules[0]!, 'coding')).toBe(false)
    backend.close()
  })

  it('换一条:乐观上屏、调 activate、对账;失败回滚、原话在 error;settings.changed(agent)对账', async () => {
    const fake = fakeAgent()
    const feed = fakeFeed()
    const backend = new NextAgentRulesBackend({ agent: async () => fake.agent, stream: () => feed.feed })
    const view = backend.view('default')
    const off = view.subscribe(() => undefined)
    await view.ensure()
    const run = backend.activate.run({ kind: 'chat', name: 'writer', spaceId: 'default' })
    expect(view.get().data!.active.chat).toBe('writer')
    await run
    expect(fake.calls).toContainEqual(['activate', { kind: 'chat', name: 'writer', spaceId: 'default' }])
    const before = fake.calls.length
    feed.signal('settings.changed', { id: 'agent', keys: ['active'], spaceId: 'default' })
    feed.signal('settings.changed', { id: 'wechat', keys: ['enabled'], spaceId: null })
    await tick()
    await tick()
    expect(fake.calls.slice(before).filter((call) => (call as unknown[])[0] === 'list')).toHaveLength(1)
    off()
    backend.close()

    const failing = fakeAgent(true)
    const second = new NextAgentRulesBackend({ agent: async () => failing.agent, stream: () => feed.feed })
    const q = second.view('default')
    await q.ensure()
    await second.activate.run({ kind: 'chat', name: 'writer', spaceId: 'default' })
    expect(q.get().data!.active.chat).toBeNull()
    expect(second.activate.get().error).toContain('AGENT_INVALID')
    second.close()
  })
})
