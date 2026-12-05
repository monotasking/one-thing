import type { ContractClient } from '@onething/client-next/client-next-client'
import type { ExtensionsContract } from '@onething/contract/extensions'
import type { SessionBudget, SessionContract } from '@onething/contract/session'
import type { SessionEnvironment } from '@onething/contract/stages'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { t } from '../../i18n'
import type { ToolCatalog } from '../tool-catalog'
import { fakeStreamFeed } from './__fixtures__/stream-fakes'
import { NextEnvironments } from './environment-next'
import { NextSessionContext, sessionContextViewOf, type NextContextFacts } from './session-context-next'
import { NextToolCatalog } from './tool-catalog-next'

/**
 * 「上下文明细」接新后端(10-26):说明原文与来源(`environmentSources`)+ 上一次请求的预算 + 扩展清单声明的名字 + 对话规则,
 * 摆成五块;没发过请求时各块照列、没有数。
 *
 * 反证(拆掉即红,10-26 逐条试过):名字不读清单声明 →「名字是扩展声明的」红;工具不按来源分组 →「内置在前」红;
 * 每轮块不按「token / 字」估 →「每轮块估数」红;不认 `run/end` →「一轮收场重读」红。
 */

afterEach(() => cleanup())

const facts = (budget: SessionBudget | null): NextContextFacts => ({
  sources: {
    system: [
      { id: 'agent', text: '你是写代码的助手。', by: 'ext:agent' },
      { id: 'tools', text: '<tool-usage>…</tool-usage>', by: 'core' },
      { id: 'project', text: '<project-instructions>\n先读再改\n</project-instructions>', by: 'ext:project-instructions' },
    ],
    turn: [{ key: 'cwd', by: 'ext:workspace' }, { key: 'date', by: 'ext:workspace' }, { key: 'skills', by: 'ext:skills' }],
  },
  budget,
  extensions: [
    { id: 'agent', name: 'agent 定义', environment: { system: { agent: '对话规则' } } },
    { id: 'project-instructions', name: '项目说明', environment: { system: { project: '项目说明' } } },
    { id: 'workspace', name: '工作区', environment: { turn: { cwd: '当前目录', date: '日期' } } },
    { id: 'mcp', name: 'MCP 服务器' },
  ] as unknown as NextContextFacts['extensions'],
  rules: { name: 'coding', builtin: true },
})

const BUDGET: SessionBudget = {
  runId: 'r1',
  requestIndex: 0,
  usage: { inputTokens: 1200, outputTokens: 40 },
  budget: {
    method: 'estimate',
    calibration: 1,
    totalChars: 4000,
    totalTokens: 1000,
    segments: [
      { group: 'system', name: 'agent', chars: 400, tokens: 100 },
      { group: 'system', name: 'tools', chars: 200, tokens: 50 },
      { group: 'system', name: 'project', chars: 200, tokens: 50 },
      { group: 'tools', name: 'bash', chars: 400, tokens: 100, origin: 'core' },
      { group: 'tools', name: 'mcp__echo__a', chars: 200, tokens: 50, origin: 'ext:mcp' },
      { group: 'environment', name: 'r0#environment', chars: 100, tokens: 25 },
      { group: 'environment', name: 'r1#environment', chars: 100, tokens: 50 },
      { group: 'history', name: 'user', chars: 1200, tokens: 300 },
      { group: 'history', name: 'assistant', chars: 800, tokens: 200 },
      { group: 'attachments', name: 'a.png', chars: 10, tokens: 75 },
    ],
  },
}

const ENVIRONMENT = { promptTurn: [{ key: 'cwd', text: '/repo(macOS,zsh)' }, { key: 'date', text: '2026-10-26' }, { key: 'skills', text: 'review' }] } as unknown as SessionEnvironment

const CATALOG: ToolCatalog = {
  loadable: true,
  items: [
    { name: 'bash', kind: 'tool', description: '跑命令', origin: 'core', members: [], onDemand: false, onSurface: true, loaded: false },
    { name: 'mcp:echo', kind: 'set', description: '', origin: 'ext:mcp', members: ['mcp__echo__a'], onDemand: true, onSurface: true, loaded: true },
    { name: 'mcp__echo__a', kind: 'tool', description: '回显', origin: 'ext:mcp', members: [], onDemand: true, onSurface: true, loaded: true },
    { name: 'mcp__echo__b', kind: 'tool', description: '没加载', origin: 'ext:mcp', members: [], onDemand: true, onSurface: false, loaded: false },
  ],
}

describe('sessionContextViewOf', () => {
  it('system 各段:名字是扩展清单声明的(核心的工具用法段叫「工具用法」),来自谁写扩展的名字(与扩展页同一句:字典优先、清单兜底)或「内置」,token 按预算同名那一段,原文照搬', () => {
    const view = sessionContextViewOf(facts(BUDGET), ENVIRONMENT, CATALOG, t)
    expect(view.system.map((row) => [row.name, row.source, row.tokens])).toEqual([
      ['对话规则', t('extension.agent.name'), 100],
      [t('sessionContext.toolUsage'), t('sessionContext.builtin'), 50],
      ['项目说明', t('extension.project-instructions.name'), 50],
    ])
    expect(view.system[2].text).toBe('<project-instructions>\n先读再改\n</project-instructions>')
    expect([view.measured, view.usedTokens, view.estimatedTokens, view.systemTokens]).toEqual([true, 1200, 1000, 200])
    expect(view.rules).toEqual({ name: 'coding', builtin: true })
  })

  it('每轮块:原文在环境里;一块估多少 = 那一行的字数 × 最后那份现况的 token / 字;整节是全部现况之和;清单没声明的用 key、来源不认识的写扩展 id', () => {
    const view = sessionContextViewOf(facts(BUDGET), ENVIRONMENT, CATALOG, t)
    expect(view.turn.map((row) => [row.name, row.source, row.text])).toEqual([
      ['当前目录', t('extension.workspace.name'), '/repo(macOS,zsh)'],
      ['日期', t('extension.workspace.name'), '2026-10-26'],
      ['skills', 'skills', 'review'],
    ])
    expect(view.turn[0].tokens).toBe(Math.ceil('cwd: /repo(macOS,zsh)'.length * 0.5))
    expect(view.turnTokens).toBe(75)
  })

  it('工具:工具面上的每一只按来源分组、内置在前,token 按预算同名那一只;不在面上的、集合不列', () => {
    const view = sessionContextViewOf(facts(BUDGET), ENVIRONMENT, CATALOG, t)
    expect(view.tools.map((group) => [group.source, group.tokens, group.tools.map((tool) => [tool.name, tool.description, tool.tokens])])).toEqual([
      [t('sessionContext.builtin'), 100, [['bash', '跑命令', 100]]],
      [t('extension.mcp.name'), 50, [['mcp__echo__a', '回显', 50]]],
    ])
    expect(view.toolsTokens).toBe(150)
    expect(sessionContextViewOf(facts(BUDGET), ENVIRONMENT, undefined, t).tools.map((group) => group.tools.map((tool) => tool.name))).toEqual([['bash'], ['mcp__echo__a']])
  })

  it('对话历史:按角色两行加图片与文件一行,不可展开;整节含附件', () => {
    const view = sessionContextViewOf(facts(BUDGET), ENVIRONMENT, CATALOG, t)
    expect(view.history.map((row) => [row.name, row.tokens, row.text])).toEqual([
      [t('sessionContext.historyUser'), 300, null],
      [t('sessionContext.historyAssistant'), 200, null],
      [t('sessionContext.attachments'), 75, null],
    ])
    expect(view.historyTokens).toBe(575)
  })

  it('还没发过请求:各块照列、没有数,对话历史是空的', () => {
    const view = sessionContextViewOf(facts(null), ENVIRONMENT, CATALOG, t)
    expect([view.measured, view.usedTokens, view.estimatedTokens, view.systemTokens, view.turnTokens, view.toolsTokens, view.historyTokens]).toEqual([false, null, null, null, null, null, null])
    expect(view.system.every((row) => row.tokens === null)).toBe(true)
    expect(view.turn.every((row) => row.tokens === null)).toBe(true)
    expect(view.tools.map((group) => group.tokens)).toEqual([null, null])
    expect(view.history).toEqual([])
  })
})

describe('NextSessionContext', () => {
  function setup() {
    const calls = { sources: 0, budget: 0, list: 0, agent: 0, preview: 0 }
    const preview = { text: '第一版', gate: null as Promise<void> | null }
    const session = {
      queries: {
        requestPreview: async () => {
          calls.preview += 1
          const text = preview.text
          if (preview.gate) await preview.gate
          return { text }
        },
        environmentSources: async () => {
          calls.sources += 1
          return facts(null).sources
        },
        budget: async () => {
          calls.budget += 1
          return BUDGET
        },
        environment: async () => ENVIRONMENT,
        tools: async () => ({ loadable: true, items: [] }),
      },
    } as unknown as ContractClient<SessionContract>
    const extensions = { queries: { list: async () => { calls.list += 1; return facts(null).extensions } } } as unknown as ContractClient<ExtensionsContract>
    const feed = fakeStreamFeed()
    const environments = new NextEnvironments(async () => session)
    const catalog = new NextToolCatalog({ session: async () => session, stream: () => feed.feed })
    const backend = new NextSessionContext({
      session: async () => session,
      extensions: async () => extensions,
      agent: () => null,
      stream: () => feed.feed,
      environments: () => environments,
      toolCatalog: () => catalog,
    })
    const hook = renderHook(({ active }) => backend.context.useContext('s', active), { initialProps: { active: false } })
    return { calls, feed, backend, hook, preview }
  }

  it('收着不问;开着问一次(说明、预算、扩展清单并行;没挂 agent 不问对话规则),交出五块', async () => {
    const { calls, hook } = setup()
    expect(hook.result.current.phase).toBe('initial')
    expect(calls.sources).toBe(0)
    hook.rerender({ active: true })
    await waitFor(() => expect(hook.result.current.phase).toBe('ready'))
    expect([calls.sources, calls.budget, calls.list]).toEqual([1, 1, 1])
    expect(hook.result.current.view?.rules).toBeNull()
    await waitFor(() => expect(hook.result.current.view?.turn[0].text).toBe('/repo(macOS,zsh)'))
  })

  it('说明变了、一轮收场、流重连:都重读', async () => {
    const { calls, feed, hook } = setup()
    hook.rerender({ active: true })
    await waitFor(() => expect(calls.sources).toBe(1))
    act(() => feed.signal('session.environment-changed', { sessionId: 's' }))
    await waitFor(() => expect(calls.sources).toBe(2))
    act(() => feed.record('s', 'run/end'))
    await waitFor(() => expect(calls.sources).toBe(3))
    act(() => feed.ready(false))
    await waitFor(() => expect(calls.sources).toBe(4))
  })

  it('全文:收着不问;开着问一次,交出后端拼好的那一份', async () => {
    const { calls, backend } = setup()
    const full = renderHook(({ active }) => backend.context.useRequestPreview('s', active), { initialProps: { active: false } })
    expect(full.result.current).toEqual({ phase: 'initial', text: undefined, error: undefined })
    expect(calls.preview).toBe(0)
    full.rerender({ active: true })
    await waitFor(() => expect(full.result.current).toEqual({ phase: 'ready', text: '第一版', error: undefined }))
    expect(calls.preview).toBe(1)
  })

  it('全文:说明变了、一轮收场、加载了工具、流重连都重读;重读期间旧字留在屏上', async () => {
    const { calls, feed, backend, preview } = setup()
    const full = renderHook(() => backend.context.useRequestPreview('s', true))
    await waitFor(() => expect(full.result.current.text).toBe('第一版'))
    let release = () => {}
    preview.text = '第二版'
    preview.gate = new Promise<void>((resolve) => { release = resolve })
    act(() => feed.signal('session.environment-changed', { sessionId: 's' }))
    await waitFor(() => expect(calls.preview).toBe(2))
    expect(full.result.current).toEqual({ phase: 'ready', text: '第一版', error: undefined })
    act(() => release())
    await waitFor(() => expect(full.result.current.text).toBe('第二版'))
    preview.gate = null
    act(() => feed.record('s', 'run/end'))
    await waitFor(() => expect(calls.preview).toBe(3))
    act(() => feed.record('s', 'tools/loaded'))
    await waitFor(() => expect(calls.preview).toBe(4))
    act(() => feed.ready(false))
    await waitFor(() => expect(calls.preview).toBe(5))
    act(() => feed.signal('session.environment-changed', { sessionId: 'other' }))
    act(() => feed.record('other', 'tools/loaded'))
    expect(calls.preview).toBe(5)
  })
})
