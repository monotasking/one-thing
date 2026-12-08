import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ReactNode } from 'react'
import { act, render, screen } from '@testing-library/react'
import { ContextRing, MeterCard } from './MeterCard'
import { meterQuery, useMeterSource } from '../../data/meter-source'
import { ComposerSessionContext } from '../session-context'
import type { MeterFacts } from '../../data/meter-source'
import { prefsQuery, useModelsSource } from '../../data/models-source'
import { catalogKey, catalogQuery } from '../../providers/catalog-query'
import { openRouterModel, providerModelPrefs, servedByBackend } from '../../data/__fixtures__/models'
import type { OpenRouterModel } from '@shared/ipc/providers'
import { currentSpaceId } from '../../workspace/current'
import { useSessionsSource } from '../../data/sessions-source'
import { chatSources } from '../../data/chat-source'
import type { ChatSourceState } from '../../data/chat-source'
import { useStageStore } from '../../stage/store'
import type { SessionSummary } from '../../expose/types'


const NOW = 1_700_000_000_000

function session(over: Partial<SessionSummary> & { id: string }): SessionSummary {
  return {
    title: 's',
    kind: 'chat',
    isPinned: false,
    roomId: null,
    projectId: null,
    preview: '',
    digest: null,
    messageCount: null,
    updatedAt: NOW,
    model: null,
    provider: null,
    agentId: null,
    ...over,
  }
}

const TOKENS = {
  totalInputTokens: 48_200,
  totalOutputTokens: 12_600,
  totalTokens: 60_800,
  maxTokens: 0,
  lastInputTokens: 110_000,
  contextSize: 124_000,
}

const USAGE = {
  apiCostUSD: 0.87,
  subscriptionCostUSD: 0,
  turnCount: 3,
  usage: {
    inputTokens: 48_200,
    outputTokens: 12_600,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    totalTokens: 60_800,
  },
}

let shown = ''

const inComposer = (node: ReactNode) => (
  <ComposerSessionContext.Provider value={shown}>{node}</ComposerSessionContext.Provider>
)
const renderRing = () =>
  render(inComposer(<ContextRing onEnter={() => {}} onLeave={() => {}} />))
const renderCard = () => render(inComposer(<MeterCard open />))

function seedFacts(facts: MeterFacts): void {
  meterQuery.get(facts.sessionId).patch(facts)
}

function stage(window: number | null): void {
  useSessionsSource.setState({
    sessions: [session({ id: 's1', model: 'grok-4', provider: 'xai' })],
  })
  if (window !== null) catalogQuery.get(catalogKey('xai')).patch([openRouterModel('grok-4', window)])
  shown = 's1'
  seedFacts({ sessionId: 's1', tokens: TOKENS, usage: USAGE })
}

function stageOverride(window: number): void {
  useSessionsSource.setState({
    sessions: [session({ id: 's1', model: 'qwen-max', provider: 'my-llm' })],
  })
  prefsQuery.get(currentSpaceId()).patch({
    prefs: {
      defaultProvider: '',
      configs: {
        'my-llm': providerModelPrefs({ model: 'qwen-max', selectedModels: ['qwen-max'] }),
      },
    },
    custom: [{ id: 'my-llm', name: '自建' }],
  })
  const manual = { id: 'qwen-max', name: 'qwen-max', source: 'manual' } as OpenRouterModel
  catalogQuery
    .get(catalogKey('my-llm'))
    .patch(servedByBackend([manual], { contextLengthByModel: { 'qwen-max': window } }))
  shown = 's1'
  seedFacts({ sessionId: 's1', tokens: TOKENS, usage: USAGE })
}

function seedCompacting(status: string, progress?: { chunk: number; totalChunks: number }): void {
  const content = JSON.stringify({
    type: 'context-compact',
    status,
    summary: '',
    compactedMessageCount: 42,
    ...(progress ? { progress } : {}),
  })
  chatSources.ensure('s1').store.setState({
    messages: [{ id: 'm1', role: 'system', content, timestamp: NOW }],
  } as unknown as Partial<ChatSourceState>)
}

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  useModelsSource.getState().reset()
  catalogQuery.reset()
  useMeterSource.getState().reset()
  shown = ''
  useSessionsSource.setState({ sessions: [] })
  chatSources.resetAll()
})

afterEach(() => {
  act(() => {
    useModelsSource.getState().reset()
    catalogQuery.reset()
    useMeterSource.getState().reset()
    chatSources.resetAll()
  })
})

describe('读数环', () => {
  it('窗口不知道:底圈是点线,不画那一段弧;读屏软件听见的是「未知」', () => {
    stage(null)
    const { container } = renderRing()
    expect(screen.getByRole('img', { name: '上下文用量未知' })).toBeTruthy()
    const circles = container.querySelectorAll('circle')
    expect(circles).toHaveLength(1)
    expect(circles[0].getAttribute('stroke-dasharray')).toBeTruthy()
  })

  it('窗口知道:底圈实线 + 一段弧', () => {
    stage(200_000)
    const { container } = renderRing()
    expect(screen.getByRole('img', { name: '上下文用量' })).toBeTruthy()
    const circles = container.querySelectorAll('circle')
    expect(circles).toHaveLength(2)
    expect(circles[0].getAttribute('stroke-dasharray')).toBeNull()
  })

  it('没有会话:也是缺席态 —— 不画成 0%', () => {
    const { container } = renderRing()
    expect(screen.getByRole('img', { name: '上下文用量未知' })).toBeTruthy()
    expect(container.querySelectorAll('circle')).toHaveLength(1)
  })

  it('目录里没有但用户填过窗口:照旧画弧,读屏软件听不到「未知」', () => {
    stageOverride(200_000)
    const { container } = renderRing()
    const ring = screen.getByRole('img')
    expect(ring.getAttribute('aria-label')).toBe('上下文用量')
    expect(ring.getAttribute('aria-label')).not.toContain('未知')
    expect(container.querySelectorAll('circle')).toHaveLength(2)
  })

  it('压缩中:环带上 data-compacting,读屏软件也听见「正在压缩」', () => {
    stage(200_000)
    seedCompacting('compacting', { chunk: 2, totalChunks: 5 })
    const { container } = renderRing()
    expect(container.querySelector('[data-compacting]')).toBeTruthy()
    expect(screen.getByRole('img', { name: '上下文用量 · 正在压缩' })).toBeTruthy()
  })

  it('压完:那一格自己消失 —— 同一条 marker 的正文被刷成 completed', () => {
    stage(200_000)
    seedCompacting('completed')
    const { container } = renderRing()
    expect(container.querySelector('[data-compacting]')).toBeNull()
    expect(screen.getByRole('img', { name: '上下文用量' })).toBeTruthy()
  })
})

describe('明细卡', () => {
  it('窗口知道:上下文那行给出用量 / 窗口 / 百分比', () => {
    stage(200_000)
    renderCard()
    expect(screen.getByText('124k / 200k · 62%')).toBeTruthy()
  })

  it('窗口不知道:只说用量,并如实交代占比算不出来', () => {
    stage(null)
    renderCard()
    expect(screen.getByText('124k · 窗口未知')).toBeTruthy()
  })

  it('目录里没有但用户填过窗口:那一行给全三格,不写「窗口未知」', () => {
    stageOverride(200_000)
    renderCard()
    expect(screen.getByText('124k / 200k · 62%')).toBeTruthy()
    expect(screen.queryByText('124k · 窗口未知')).toBeNull()
  })

  it('缓存分母为 0(这条会话什么都还没送过):整行不画', () => {
    stage(200_000)
    seedFacts({
      sessionId: 's1',
      tokens: TOKENS,
      usage: { ...USAGE, usage: { ...USAGE.usage, inputTokens: 0, cacheReadTokens: 0 } },
    })
    renderCard()
    expect(screen.queryByText('缓存命中')).toBeNull()
  })

  it('送过但一次没命中:画 0% —— 那是**真值**,与「分母为 0」不是一件事', () => {
    stage(200_000)
    renderCard()
    expect(screen.getByText('缓存命中')).toBeTruthy()
    expect(screen.getByText('0%')).toBeTruthy()
  })

  it('缓存有读数:画出来,并且不带「省了多少钱」那半句(整仓无产地)', () => {
    stage(200_000)
    seedFacts({
      sessionId: 's1',
      tokens: TOKENS,
      usage: { ...USAGE, usage: { ...USAGE.usage, inputTokens: 1_000, cacheReadTokens: 9_000 } },
    })
    renderCard()
    expect(screen.getByText('缓存命中')).toBeTruthy()
    expect(screen.getByText('90%')).toBeTruthy()
    expect(screen.queryByText(/省/)).toBeNull()
  })

  it('厂商没报价:只有本地估算那一行', () => {
    stage(200_000)
    renderCard()
    expect(screen.getByText('$0.87')).toBeTruthy()
    expect(screen.queryByText('厂商报价')).toBeNull()
  })

  it('厂商报了价:多一行,**并存**不替换本地估算', () => {
    stage(200_000)
    seedFacts({ sessionId: 's1', tokens: TOKENS, usage: { ...USAGE, providerCostUSD: 1.5 } })
    renderCard()
    expect(screen.getByText('$0.87')).toBeTruthy()
    expect(screen.getByText('厂商报价')).toBeTruthy()
    expect(screen.getByText('$1.50')).toBeTruthy()
  })

  it('没有会话:一行「还没有读数」,不是一张写着 0 的卡', () => {
    renderCard()
    expect(screen.getByText('还没有读数')).toBeTruthy()
    expect(screen.queryByText(/%/)).toBeNull()
    expect(screen.queryByText(/\$/)).toBeNull()
  })

  it('手上这份读数不属于当前会话时当没有 —— 不画别人的账', () => {
    stage(200_000)
    shown = 's2'
    renderCard()
    expect(screen.getByText('还没有读数')).toBeTruthy()
  })

  it('压缩中多一行;多块带 k/N,单块不编「1 / 1」;不压缩时这一行不存在', () => {
    stage(200_000)
    const idle = renderCard()
    expect(idle.queryByText(/正在压缩/)).toBeNull()
    idle.unmount()

    seedCompacting('compacting', { chunk: 2, totalChunks: 5 })
    const many = renderCard()
    expect(many.getByText('正在压缩 · 2 / 5')).toBeTruthy()
    many.unmount()

    seedCompacting('compacting')
    const one = renderCard()
    expect(one.getByText('正在压缩')).toBeTruthy()
    expect(one.queryByText(/正在压缩 ·/)).toBeNull()
  })
})
