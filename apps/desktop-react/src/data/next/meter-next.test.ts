import type { ContractClient } from '@onething/client-next/client-next-client'
import type { CostContract, CostSummary } from '@onething/contract/cost'
import type { ModelCard } from '@onething/contract/models'
import type { SessionBudget, SessionContract } from '@onething/contract/session'
import type { SealedSessionRecord } from '@onething/contract/session-records'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { settleBackendKind } from '../../platform/backend-kind'
import { EMPTY_VIEW } from '../meter-backend'
import { useMeterSource, useMeterView } from '../meter-source'
import { useModelsSource } from '../models-source'
import type { NextStreamFeed } from './environment-next'
import { contextUsedOfBudget, costUsdOf, NextMeterBackend, nextMeterViewOf, withCostUpdate } from './meter-next'
import { connectNext, resetNextConnection } from './next-connection'
import { nextStream, type NextReadyListener, type NextRecordListener, type NextSignalListener } from './next-stream'

/**
 * 读数环与读数卡接新后端(S4-b 笔 8):上下文 = `session.budget` 比模型卡的 `contextWindow`,花费 = `cost.session`,
 * `cost.updated` 来了就地换数(不发请求),一轮收场 / 压缩过了再问;额度那一行不画。
 */

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function budgetOf(totalTokens: number, inputTokens: number | null): SessionBudget {
  return {
    runId: 'r1',
    requestIndex: 0,
    budget: { method: 'estimate', segments: [], totalChars: totalTokens * 4, totalTokens, calibration: 1 },
    usage: inputTokens === null ? null : { inputTokens, outputTokens: 12 },
  }
}

const cost = (usd: number, requests = 1, unpriced = 0): CostSummary => ({ usd, requests, unpriced, byPurpose: { turn: { usd, requests } } })

/* ── 纯判据 ────────────────────────────────────────────────────────────── */

describe('nextMeterViewOf —— 只画真拿得到的数', () => {
  it('上下文取估算与服务商报的输入里大的那个;还没发过请求就缺席', () => {
    expect(contextUsedOfBudget(budgetOf(4_000, 3_000))).toBe(4_000)
    expect(contextUsedOfBudget(budgetOf(2_000, 5_000))).toBe(5_000)
    expect(contextUsedOfBudget(budgetOf(2_000, null))).toBe(2_000)
    expect(contextUsedOfBudget(null)).toBeNull()
  })

  it('花费:一笔都没跑过是真的 0;有一笔没单价就缺席(总额会少算)', () => {
    expect(costUsdOf(cost(0, 0))).toBe(0)
    expect(costUsdOf(cost(0.42))).toBe(0.42)
    expect(costUsdOf(cost(0.42, 3, 1))).toBeNull()
    expect(costUsdOf(null)).toBeNull()
  })

  it('六格:窗口由调用方给;tokens ↑↓、厂商报价、缓存命中率在新契约里没有按会话的产地,一律缺席', () => {
    expect(nextMeterViewOf(null, 8_000)).toBe(EMPTY_VIEW)
    expect(nextMeterViewOf({ sessionId: 's1', budget: budgetOf(4_000, 3_000), cost: cost(0.5) }, 16_000)).toEqual({
      present: true, contextUsed: 4_000, contextMax: 16_000, tokensIn: null, tokensOut: null, costUsd: 0.5, providerCostUsd: null, cacheHitPct: null,
    })
    expect(nextMeterViewOf({ sessionId: 's1', budget: null, cost: null }, null)).toMatchObject({ present: false, contextUsed: null, contextMax: null, costUsd: null })
    expect(nextMeterViewOf({ sessionId: 's1', budget: null, cost: cost(0, 0) }, 0)).toMatchObject({ present: true, contextMax: null, costUsd: 0 })
  })

  it('cost.updated 的就地换数:总额换成信号里的绝对值,请求数与那一桶加一,没单价那一笔记进 unpriced', () => {
    const priced = withCostUpdate(cost(0.1), { sessionId: 's1', runId: 'r2', purpose: 'turn', usd: 0.05, totalUsd: 0.15 })
    expect(priced).toMatchObject({ usd: 0.15, requests: 2, unpriced: 0, byPurpose: { turn: { requests: 2 } } })
    expect(priced.byPurpose.turn.usd).toBeCloseTo(0.15)
    expect(withCostUpdate(cost(0.1), { sessionId: 's1', runId: 'r2', purpose: 'title', usd: null, totalUsd: 0.1 })).toMatchObject({
      usd: 0.1, requests: 2, unpriced: 1, byPurpose: { title: { usd: 0, requests: 1 } },
    })
  })
})

/* ── 实现(假的契约调用 + 假的流)────────────────────────────────────────── */

function fakeFeed() {
  const records = new Set<NextRecordListener>()
  const signals = new Map<string, Set<NextSignalListener>>()
  const readies = new Set<NextReadyListener>()
  const feed: NextStreamFeed = {
    onRecord: (listener) => {
      records.add(listener)
      return () => void records.delete(listener)
    },
    onSignal: (name, listener) => {
      const set = signals.get(name) ?? new Set<NextSignalListener>()
      set.add(listener)
      signals.set(name, set)
      return () => void set.delete(listener)
    },
    onReady: (listener) => {
      readies.add(listener)
      return () => void readies.delete(listener)
    },
  }
  return {
    feed,
    record: (sessionId: string, type: string) => {
      for (const listener of records) listener(sessionId, { seq: 1, time: 1, type, data: {} } as SealedSessionRecord)
    },
    signal: (name: string, payload: unknown) => {
      for (const listener of signals.get(name) ?? []) listener(payload)
    },
    ready: (first: boolean) => {
      for (const listener of readies) listener({ first })
    },
    listeners: () => records.size + [...signals.values()].reduce((n, set) => n + set.size, 0) + readies.size,
  }
}

function backendOver() {
  const state = { budget: budgetOf(4_000, 3_000) as SessionBudget | null, cost: cost(0.25) as CostSummary | null, costFails: false }
  const calls = { budget: 0, cost: 0 }
  const session = { queries: { budget: async () => (calls.budget++, state.budget) } } as unknown as ContractClient<SessionContract>
  const costApi = {
    queries: {
      session: async () => {
        calls.cost++
        if (state.costFails) throw new Error('cost 扩展没挂')
        return state.cost
      },
    },
  } as unknown as ContractClient<CostContract>
  const feed = fakeFeed()
  const backend = new NextMeterBackend({ session: async () => session, cost: async () => costApi, stream: () => feed.feed })
  return { backend, state, calls, feed }
}

describe('NextMeterBackend', () => {
  it('cost.updated 来了就地换数,一发请求都不发;没问过的会话不建格', async () => {
    const { backend, calls, feed } = backendOver()
    await backend.watch('s1', () => true)
    expect(backend.facts.get('s1').get().data?.cost?.usd).toBe(0.25)
    expect(calls).toEqual({ budget: 1, cost: 1 })

    feed.signal('cost.updated', { sessionId: 's1', runId: 'r2', purpose: 'turn', usd: 0.5, totalUsd: 0.75 })
    expect(backend.facts.get('s1').get().data?.cost).toMatchObject({ usd: 0.75, requests: 2, unpriced: 0 })
    expect(nextMeterViewOf(backend.facts.get('s1').get().data ?? null, 8_000).costUsd).toBe(0.75)
    feed.signal('cost.updated', { sessionId: 's1', runId: 'r3', purpose: 'title', usd: null, totalUsd: 0.75 })
    expect(nextMeterViewOf(backend.facts.get('s1').get().data ?? null, 8_000).costUsd).toBeNull()
    expect(calls).toEqual({ budget: 1, cost: 1 })

    feed.signal('cost.updated', { sessionId: 'other', runId: 'r9', purpose: 'turn', usd: 1, totalUsd: 1 })
    expect(backend.facts.keys()).toEqual(['s1'])
    backend.reset()
  })

  it('一轮收场 / 压缩过了 → 有人在看就后台补拉(不清屏);流断过又接上整族标脏;别的记录不问', async () => {
    const { backend, state, calls, feed } = backendOver()
    const query = backend.facts.get('s1')
    const off = query.subscribe(() => undefined)
    await backend.watch('s1', () => true)
    state.budget = budgetOf(6_000, 6_200)

    feed.record('s1', 'message/user')
    await tick()
    expect(calls.budget).toBe(1)

    feed.record('s1', 'run/end')
    await waitFor(() => expect(contextUsedOfBudget(query.get().data?.budget ?? null)).toBe(6_200))
    feed.record('s1', 'session/compacted')
    await waitFor(() => expect(calls.budget).toBe(3))
    feed.ready(false)
    await waitFor(() => expect(calls.budget).toBe(4))
    off()
    backend.reset()
  })

  it('两半各兜各的:花费那一口失败只让花费缺席,上下文照画;等的时候面板下场就不发', async () => {
    const { backend, state, calls } = backendOver()
    state.costFails = true
    await backend.watch('s1', () => true)
    const view = nextMeterViewOf(backend.facts.get('s1').get().data ?? null, 8_000)
    expect(view).toMatchObject({ present: true, contextUsed: 4_000, contextMax: 8_000, costUsd: null })

    await backend.watch('s2', () => false)
    expect(calls.budget).toBe(1)
    backend.reset()
  })

  it('推送整台一条:订过不再订,整台没人看了全退', async () => {
    const { backend, feed } = backendOver()
    await backend.watch('s1', () => true)
    const subscribed = feed.listeners()
    await backend.watch('s2', () => true)
    expect(feed.listeners()).toBe(subscribed)
    backend.unwatchAll()
    expect(feed.listeners()).toBe(0)
    backend.reset()
  })

  it('额度那几行不画:配额事实恒空', () => {
    const { backend } = backendOver()
    expect(backend.reads.useQuotaFacts('s1')).toEqual({ key: '', facts: null })
  })
})

/* ── 门面(开关开着时环与卡读到的):真 `Transport` + 真全局流打假后端 ────────── */

describe('meter-source 在新后端下', () => {
  afterEach(() => {
    cleanup()
    useMeterSource.getState().reset()
    useModelsSource.getState().reset()
    settleBackendKind('legacy')
  })

  afterAll(() => {
    nextStream().close()
    resetNextConnection()
  })

  it('环:上下文 = budget ÷ 那个空间模型卡的窗口;卡:花费 = cost.session,cost.updated 来了就地换', async () => {
    const encoder = new TextEncoder()
    let pushFrame: ((frame: unknown) => void) | undefined
    const hits: string[] = []
    const card: ModelCard = {
      providerId: 'fake', id: 'fake-counted', contextWindow: 16_000, maxOutputTokens: 1_000, pricePerMillionTokens: { input: 3, output: 6 },
      tokenizer: null, thinking: { levels: ['off', 'low', 'medium', 'high'], default: 'off', configured: null }, inputs: { image: true, document: true }, source: 'builtin', estimated: [],
    }
    const answers: Record<string, unknown> = {
      'session/environment': { sessionId: 's1', spaceId: 'default', providerId: 'fake', modelId: 'fake-counted', thinking: null },
      'models/list': { providers: [{ id: 'fake', capabilities: { tools: true, reasoning: true, imageOutput: false } }], models: [card] },
      'session/budget': budgetOf(4_000, 3_000),
      'cost/session': cost(0.012),
    }
    const fetch: typeof globalThis.fetch = async (url) => {
      const path = String(url).replace(/^.*\/api\//, '')
      hits.push(path)
      if (path.startsWith('stream')) {
        const body = new ReadableStream<Uint8Array>({
          start: (controller) => {
            pushFrame = (frame) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`))
            pushFrame({ kind: 'ready', pid: 1 })
          },
        })
        return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
      }
      return new Response(JSON.stringify(answers[path] ?? null), { status: 200 })
    }
    connectNext({ baseUrl: 'http://127.0.0.1:1', token: 't', fetch, follow: null })
    settleBackendKind('next')

    const { result } = renderHook(() => useMeterView('s1'))
    await act(async () => {
      await useMeterSource.getState().open('s1')
    })
    await waitFor(() => expect(result.current).toMatchObject({ present: true, contextUsed: 4_000, contextMax: 16_000, costUsd: 0.012 }))
    await waitFor(() => expect(pushFrame).toBeDefined())
    const costCalls = hits.filter((path) => path === 'cost/session').length

    act(() => pushFrame!({ kind: 'signal', name: 'cost.updated', payload: { sessionId: 's1', runId: 'r2', purpose: 'turn', usd: 0.02, totalUsd: 0.032 } }))
    await waitFor(() => expect(result.current.costUsd).toBe(0.032))
    expect(hits.filter((path) => path === 'cost/session').length).toBe(costCalls)
    useMeterSource.getState().close('s1')
  })
})
