import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { SESSION_EVENT_TYPES } from '@shared/events/session-events'
import type { SessionEventEnvelope } from '@shared/events/envelope'
import type { GetSessionUsageResponse } from '@shared/ipc/usage'
import { configureChatPort } from './chat-port'
import { markFirstScreenLanded, markFirstScreenPending, resetFirstScreen } from './first-screen'
import { configureMeterPort } from './meter-port'
import {
  EMPTY_VIEW,
  cacheHitPctOf,
  contextUsedOf,
  isMeterInvalidation,
  meterQuery,
  meterViewOf,
  monthlyProviderCostOf,
  quotaQuery,
  quotaQueryKey,
  useMeterSource,
  useMeterView,
} from './meter-source'
import type { ProviderQuotaPushPayload } from '@shared/contracts/quota'
import type { ProviderQuotaResponse } from '@shared/ipc/providers'
import type { GetUsageSummaryResponse } from '@shared/ipc/usage'
import { prefsQuery, useModelsSource } from './models-source'
import { providerModelPrefs, servedByBackend } from './__fixtures__/models'
import { catalogKey, catalogQuery } from '../providers/catalog-query'
import type { OpenRouterModel } from '@shared/ipc/providers'
import { currentSpaceId } from '../workspace/current'


function usageResponse(over: Partial<GetSessionUsageResponse['usage']> = {}): GetSessionUsageResponse {
  return {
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
      ...over,
    },
  }
}

let fetches: { usage: number; tokens: number }
let emit: ((envelope: SessionEventEnvelope) => void) | undefined
let usageThrows = false
let quotaAnswer: () => ProviderQuotaResponse = () => ({ quota: { kind: 'unsupported' } })
let monthly: () => GetUsageSummaryResponse = () => ({ granularity: 'month', buckets: [], totalApiCostUSD: 0, totalSubscriptionCostUSD: 0 }) as unknown as GetUsageSummaryResponse
let quotaPush: ((push: ProviderQuotaPushPayload) => void) | undefined

let gate: Promise<void> | undefined
let openGate: (() => void) | undefined

function shutGate(): void {
  gate = new Promise<void>((resolve) => {
    openGate = () => {
      gate = undefined
      resolve()
    }
  })
}

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await Promise.resolve()
}

function watch(sessionId: string): () => void {
  return meterQuery.get(sessionId).subscribe(() => undefined)
}

function ledger(sessionId: string, type: string): SessionEventEnvelope {
  return {
    sessionId,
    event: { type: SESSION_EVENT_TYPES.SESSION_LEDGER_EVENT, record: { type } },
  } as unknown as SessionEventEnvelope
}

beforeEach(() => {
  quotaAnswer = () => ({ quota: { kind: 'unsupported' } })
  quotaPush = undefined
  fetches = { usage: 0, tokens: 0 }
  usageThrows = false
  emit = undefined
  gate = undefined
  openGate = undefined
  useMeterSource.getState().reset()
  resetFirstScreen()

  configureChatPort({
    ready: async () => undefined,
    readPage: () => Promise.reject(new Error('no page in this fake port')),
    readToolResult: () => Promise.resolve(undefined),
    listRaw: async () => ({ events: [] }),
    readBlob: async () => ({}),
    onSessionEvent: (callback) => {
      emit = callback
      return () => {
        emit = undefined
      }
    },
    onSessionStream: () => () => undefined,
    sendMessage: async () => ({ success: true }),
    abort: async () => ({ success: true }),
    retryMessage: async () => ({ success: true }),
    listPendingPermissions: async () => ({ success: true, pending: [] }),
    respondPermission: async () => ({ success: true }),
  })

  configureMeterPort({
    ready: async () => undefined,
    getSessionUsage: async () => {
      fetches.usage += 1
      if (gate) await gate
      if (usageThrows) throw new Error('账本答不上话')
      return usageResponse()
    },
    getTokenUsage: async () => {
      fetches.tokens += 1
      return {
        success: true,
        usage: {
          totalInputTokens: 48_200,
          totalOutputTokens: 12_600,
          totalTokens: 60_800,
          maxTokens: 0,
          lastInputTokens: 110_000,
          contextSize: 124_000,
        },
      }
    },
    getQuota: async () => quotaAnswer(),
    getMonthlyUsage: async () => monthly(),
    onQuotaPush: (callback) => {
      quotaPush = callback
      return () => {
        quotaPush = undefined
      }
    },
  })
})

afterEach(() => {
  configureChatPort(undefined)
  configureMeterPort(undefined)
  useMeterSource.getState().reset()
  resetFirstScreen()
})

describe('这一轮送进去多少', () => {
  it('取 contextSize 与 lastInputTokens 里大的那个(与 core 的 providerInputTokens 同口径)', () => {
    expect(contextUsedOf({ contextSize: 124_000, lastInputTokens: 110_000 } as never)).toBe(124_000)
    expect(contextUsedOf({ contextSize: 0, lastInputTokens: 110_000 } as never)).toBe(110_000)
    expect(contextUsedOf(null)).toBeNull()
  })
})

describe('缓存命中', () => {
  it('分母为 0 → null(整行不画),不是「命中率 0%」', () => {
    expect(cacheHitPctOf(usageResponse({ inputTokens: 0, cacheReadTokens: 0 }))).toBeNull()
    expect(cacheHitPctOf(null)).toBeNull()
  })

  it('有读缓存就按 读/(读+输入) 取整', () => {
    expect(cacheHitPctOf(usageResponse({ inputTokens: 1_000, cacheReadTokens: 9_000 }))).toBe(90)
  })
})

describe('四行的缺席态', () => {
  const facts = {
    sessionId: 's1',
    tokens: {
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalTokens: 0,
      maxTokens: 0,
      lastInputTokens: 110_000,
      contextSize: 124_000,
    },
    usage: usageResponse(),
  }

  it('窗口不知道 → contextMax 为 null(用量照画)', () => {
    const view = meterViewOf(facts, null)
    expect(view.contextUsed).toBe(124_000)
    expect(view.contextMax).toBeNull()
  })

  it('窗口知道 → 原样带出来', () => {
    expect(meterViewOf(facts, 200_000).contextMax).toBe(200_000)
  })

  it('厂商没报价 → 那一格不出现;报了才有', () => {
    expect(meterViewOf(facts, null).providerCostUsd).toBeNull()
    const quoted = { ...facts, usage: { ...usageResponse(), providerCostUSD: 1.5 } }
    expect(meterViewOf(quoted, null).providerCostUsd).toBe(1.5)
    const zero = { ...facts, usage: { ...usageResponse(), providerCostUSD: 0 } }
    expect(meterViewOf(zero, null).providerCostUsd).toBeNull()
  })

  it('没有会话(草稿态)→ 整份缺席,一个数都不编', () => {
    expect(meterViewOf(null, 200_000)).toEqual(EMPTY_VIEW)
  })

  it('两口都没答上话 → present 为 false', () => {
    expect(meterViewOf({ sessionId: 's1', tokens: null, usage: null }, 200_000).present).toBe(false)
  })
})

describe('窗口:手填模型的用户覆盖', () => {
  it('目录一条都没有,但设置里填过窗口 → contextMax 是那个数,环不再是缺席态', () => {
    useModelsSource.getState().reset()
    prefsQuery.get(currentSpaceId()).patch({
      prefs: {
        defaultProvider: 'my-llm',
        configs: {
          'my-llm': providerModelPrefs({ model: 'qwen-max', selectedModels: ['qwen-max'] }),
        },
      },
      custom: [{ id: 'my-llm', name: '自建' }],
    })
    const manual = { id: 'qwen-max', name: 'qwen-max', source: 'manual' } as OpenRouterModel
    catalogQuery
      .get(catalogKey('my-llm'))
      .patch(servedByBackend([manual], { contextLengthByModel: { 'qwen-max': 200_000 } }))
    meterQuery.get('s1').patch({
      sessionId: 's1',
      tokens: {
        totalInputTokens: 48_200,
        totalOutputTokens: 12_600,
        totalTokens: 60_800,
        maxTokens: 0,
        lastInputTokens: 110_000,
        contextSize: 124_000,
      },
      usage: usageResponse(),
    })

    const { result, unmount } = renderHook(() => useMeterView('s1'))
    expect(result.current.contextMax).toBe(200_000)
    expect(result.current.contextUsed).toBe(124_000)
    expect(result.current.present).toBe(true)
    unmount()
    act(() => {
      useModelsSource.getState().reset()
      catalogQuery.reset()
    })
  })
})

describe('刷新时机', () => {
  it('开一条会话拉一次;两口各拉各的', async () => {
    await useMeterSource.getState().open('s1')
    expect(fetches).toEqual({ usage: 1, tokens: 1 })
    expect(meterQuery.get('s1').get().data?.sessionId).toBe('s1')
  })

  it('页在飞的时候一发不发,页落地才拉(工单 6 ①)', async () => {
    markFirstScreenPending('s1')
    const opening = useMeterSource.getState().open('s1')
    await flush()
    expect(fetches).toEqual({ usage: 0, tokens: 0 })

    markFirstScreenLanded('s1')
    await opening
    expect(fetches).toEqual({ usage: 1, tokens: 1 })
  })

  it('让路的那一段里那块面板下场了:这一发作废', async () => {
    markFirstScreenPending('s1')
    const opening = useMeterSource.getState().open('s1')
    await flush()
    useMeterSource.getState().close('s1')
    markFirstScreenLanded('s1')
    await opening
    expect(fetches).toEqual({ usage: 0, tokens: 0 })
  })

  it('run/end 与 session/compacted 再拉;别的账本行不拉', async () => {
    await useMeterSource.getState().open('s1')
    const stop = watch('s1')
    emit?.(ledger('s1', 'assistant/chunks'))
    await flush()
    expect(fetches.usage).toBe(1)

    emit?.(ledger('s1', 'run/end'))
    await flush()
    expect(fetches.usage).toBe(2)

    emit?.(ledger('s1', 'session/compacted'))
    await flush()
    expect(fetches.usage).toBe(3)
    stop()
  })

  it('别人家的会话事件不理会 —— 一发请求都不发', async () => {
    await useMeterSource.getState().open('s1')
    emit?.(ledger('s2', 'run/end'))
    await flush()
    expect(fetches.usage).toBe(1)
  })

  it('别人家的会话跑完一轮:当场只标脏;回到那条会话时才补拉', async () => {
    await useMeterSource.getState().open('s1')
    await useMeterSource.getState().open('s2')
    expect(fetches.usage).toBe(2)

    emit?.(ledger('s1', 'run/end'))
    await flush()
    expect(fetches.usage).toBe(2)

    await useMeterSource.getState().open('s1')
    expect(fetches.usage).toBe(3)
  })

  it('什么都没发生时回到旧会话:不白问一次(ensure 是「确保问过」不是「再问」)', async () => {
    await useMeterSource.getState().open('s1')
    await useMeterSource.getState().open('s2')
    await useMeterSource.getState().open('s1')
    expect(fetches.usage).toBe(2)
    expect(meterQuery.get('s1').get().data?.sessionId).toBe('s1')
  })

  it('换一条会话不串值:两格各记各的(键控)', async () => {
    await useMeterSource.getState().open('s1')
    await useMeterSource.getState().open('s2')
    expect(meterQuery.get('s1').get().data?.sessionId).toBe('s1')
    expect(meterQuery.get('s2').get().data?.sessionId).toBe('s2')
    expect(meterQuery.keys()).toEqual(['s1', 's2'])
  })

  it('重拉期间旧读数一直在屏上,骨架判据不退回首载(律②)', async () => {
    await useMeterSource.getState().open('s1')
    const before = meterQuery.get('s1').get().data
    expect(before?.tokens?.contextSize).toBe(124_000)

    shutGate()
    const inflight = useMeterSource.getState().refresh('s1')
    await flush()

    const during = meterQuery.get('s1').get()
    expect(during.inflight).toBe(true)
    expect(during.phase).toBe('ready')
    expect(during.data).toBe(before)

    openGate?.()
    await inflight
    expect(meterQuery.get('s1').get().inflight).toBe(false)
  })

  it('账本一响:后台补拉的那一程,旧读数仍然在屏上(不清屏)', async () => {
    await useMeterSource.getState().open('s1')
    const before = meterQuery.get('s1').get().data
    const stop = watch('s1')

    shutGate()
    emit?.(ledger('s1', 'run/end'))
    await flush()

    expect(fetches.usage).toBe(2)
    expect(meterQuery.get('s1').get().inflight).toBe(true)
    expect(meterQuery.get('s1').get().data).toBe(before)

    openGate?.()
    await flush()
    expect(meterQuery.get('s1').get().inflight).toBe(false)
    stop()
  })

  it('悬停开卡再拉一次 —— 那一眼要是最新的', async () => {
    await useMeterSource.getState().open('s1')
    await useMeterSource.getState().refresh('s1')
    expect(fetches.usage).toBe(2)
  })

  it('没有会话:不订不拉,读数是缺席态', async () => {
    await useMeterSource.getState().open(null)
    expect(fetches).toEqual({ usage: 0, tokens: 0 })
    expect(meterQuery.get('').get().data).toBeUndefined()
    await useMeterSource.getState().refresh('')
    expect(fetches.usage).toBe(0)
  })

  it('一半失败不该把另一半也抹掉', async () => {
    usageThrows = true
    await useMeterSource.getState().open('s1')
    const facts = meterQuery.get('s1').get().data
    expect(facts?.usage).toBeNull()
    expect(facts?.tokens?.contextSize).toBe(124_000)
  })

  it('两块面板并排:两条会话各读各的,引用账各记各的', async () => {
    await useMeterSource.getState().open('s1')
    await useMeterSource.getState().open('s2')
    expect(useMeterSource.getState().watching).toEqual({ s1: 1, s2: 1 })
    expect(meterQuery.get('s1').get().data?.sessionId).toBe('s1')
    expect(meterQuery.get('s2').get().data?.sessionId).toBe('s2')

    const stop = watch('s1')
    emit?.(ledger('s1', 'run/end'))
    await flush()
    expect(fetches.usage).toBe(3)
    stop()

    useMeterSource.getState().close('s1')
    expect(useMeterSource.getState().watching).toEqual({ s2: 1 })
    const stop2 = watch('s2')
    emit?.(ledger('s2', 'run/end'))
    await flush()
    expect(fetches.usage).toBe(4)
    stop2()
  })

  it('同一条会话两块面板:引用计数,先下场那一块不掐掉另一块', async () => {
    await useMeterSource.getState().open('s1')
    await useMeterSource.getState().open('s1')
    expect(useMeterSource.getState().watching).toEqual({ s1: 2 })
    expect(fetches.usage).toBe(1)

    useMeterSource.getState().close('s1')
    expect(useMeterSource.getState().watching).toEqual({ s1: 1 })
    const stop = watch('s1')
    emit?.(ledger('s1', 'run/end'))
    await flush()
    expect(fetches.usage).toBe(2)
    stop()

    useMeterSource.getState().close('s1')
    expect(useMeterSource.getState().watching).toEqual({})
    expect(emit, '整台一份都不剩 → 那条订阅退掉了').toBeUndefined()
  })

  it('只认账本活事件那条推送', () => {
    expect(isMeterInvalidation({ type: 'session:stream', record: { type: 'run/end' } })).toBe(false)
    expect(
      isMeterInvalidation({ type: SESSION_EVENT_TYPES.SESSION_LEDGER_EVENT, record: { type: 'run/end' } }),
    ).toBe(true)
    expect(isMeterInvalidation(null)).toBe(false)
  })
})

describe('配额(批 5 §8.4)', () => {
  const NOW = new Date(2026, 8, 26, 12).getTime()
  const bucket = {
    bucketKey: '2026-09',
    startTs: new Date(2026, 8, 1).getTime(),
    endTs: new Date(2026, 9, 1).getTime(),
    byProvider: [{ key: 'zhipu', apiCostUSD: 4.12 }],
  }

  it('本月本地估算:落在此刻那个桶、按 provider 过滤;这家没记录 = 0;没有桶 = null', () => {
    const summary = { buckets: [bucket] } as unknown as GetUsageSummaryResponse
    expect(monthlyProviderCostOf(summary, 'zhipu', NOW)).toBe(4.12)
    expect(monthlyProviderCostOf(summary, 'gemini', NOW)).toBe(0)
    expect(monthlyProviderCostOf({ buckets: [] } as unknown as GetUsageSummaryResponse, 'zhipu', NOW)).toBeNull()
  })

  it('unsupported 时才问账本;支持时不问', async () => {
    monthly = () => ({ buckets: [{ ...bucket, startTs: 0, endTs: Number.MAX_SAFE_INTEGER }] }) as unknown as GetUsageSummaryResponse
    await quotaQuery.get(quotaQueryKey('default', 'zhipu')).ensure()
    expect(quotaQuery.get(quotaQueryKey('default', 'zhipu')).get().data?.localMonthUsd).toBe(4.12)
    quotaAnswer = () => ({ quota: { kind: 'balance', currency: 'CNY', available: 5, fetchedAt: 1 }, credentialId: 'k1' })
    await quotaQuery.get(quotaQueryKey('default', 'deepseek')).ensure()
    expect(quotaQuery.get(quotaQueryKey('default', 'deepseek')).get().data).toMatchObject({ credentialId: 'k1', localMonthUsd: null })
  })

  it('推送:凭证对得上才换那一格;429 不换', async () => {
    quotaAnswer = () => ({ quota: { kind: 'balance', currency: 'CNY', available: 5, fetchedAt: 1 }, credentialId: 'k1' })
    await useMeterSource.getState().open('s1')
    const key = quotaQueryKey('default', 'deepseek')
    await quotaQuery.get(key).ensure()
    const next = { kind: 'balance' as const, currency: 'CNY' as const, available: 3, fetchedAt: 2 }
    quotaPush?.({ providerId: 'deepseek', credentialId: 'k2', quota: next })
    expect(quotaQuery.get(key).get().data?.quota).toMatchObject({ available: 5 })
    quotaPush?.({ providerId: 'deepseek', credentialId: 'k1', quota: { kind: 'error', reason: 'rate-limited', message: '429', fetchedAt: 3 } })
    expect(quotaQuery.get(key).get().data?.quota).toMatchObject({ available: 5 })
    quotaPush?.({ providerId: 'deepseek', credentialId: 'k1', quota: next })
    expect(quotaQuery.get(key).get().data?.quota).toEqual(next)
    useMeterSource.getState().close('s1')
    expect(quotaPush, '最后一块面板下场 → 配额推送也退订').toBeUndefined()
  })
})
