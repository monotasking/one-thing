import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { configureChatPort, type ChatPort } from '../../data/chat-port'
import { configureMeterPort } from '../../data/meter-port'
import { configureModelsPort } from '../../data/models-port'
import { meterQuery, useMeterSource } from '../../data/meter-source'
import { prefsQuery, providersQuery, useModelsSource } from '../../data/models-source'
import { catalogQuery } from '../../providers/catalog-query'
import { currentSpaceId } from '../../workspace/current'
import { chatSources } from '../../data/chat-source'
import { seedSessionsSource } from '../../data/__fixtures__/sessions'
import { useSessionsSource } from '../../data/sessions-source'
import { useExposeStore } from '../../expose/store'
import { initialExposeState } from '../../expose/transitions'
import { useStageStore } from '../../stage/store'
import { panelRef } from '../../stage/panel-ref'
import { NOTIFICATIONS_ITEM_ID } from '../../stage/items'
import { CenterRegion } from '../../workbench/CenterRegion'
import { CENTER_REGION } from '../../workbench/regions'
import { useWorkbenchStore } from '../../workbench/store'
import { leavesOf } from '../../workbench/tree'
import '../kinds'
import { startSessionProjection, stopSessionProjection } from '../session-projection'
import { sessionRefOf } from '../session-ref'
import type { SessionStreamPayload } from '@shared/events/envelope'


const T0 = 1_700_000_000_000
const A = 'os-expose'
const B = 'os-compact'

type Ledger = { seq: number; time: number; type: string; data: unknown }

const createdIn = (seq: number, sessionId: string): Ledger => ({
  seq,
  time: T0,
  type: 'session/created',
  data: { sessionId },
})
const userMessage = (seq: number, id: string, content: string): Ledger => ({
  seq,
  time: T0,
  type: 'user/message',
  data: { message: { id, role: 'user', content, timestamp: T0 } },
})
const runStart = (seq: number, runId: string, assistantMessageId: string): Ledger => ({
  seq,
  time: T0,
  type: 'run/start',
  data: { runId, kind: 'chat', assistantMessageId, timestamp: T0 },
})

const stamped = (messageId: string, charOffset: number, text: string) => ({
  type: 'text-delta',
  text,
  messageId,
  stamp: {
    messageId,
    runId: 'r1',
    requestIndex: 0,
    partIndex: 0,
    kind: 'text' as const,
    charOffset,
    gen: 0,
  },
})

let emitStream: (payload: SessionStreamPayload) => void = () => undefined

function port(ledgers: Record<string, Ledger[]>): ChatPort {
  const streamSubs = new Set<(payload: SessionStreamPayload) => void>()
  emitStream = (payload) => streamSubs.forEach((fn) => fn(payload))
  return {
    ready: async () => undefined,
    listRaw: async (sessionId: string) => ({ events: [...(ledgers[sessionId] ?? [])] as never }),
    readBlob: async () => ({}),
    onSessionEvent: () => () => undefined,
    onSessionStream: (fn: (payload: SessionStreamPayload) => void) => {
      streamSubs.add(fn)
      return () => void streamSubs.delete(fn)
    },
    sendMessage: async () => ({ success: true }),
    abort: async () => ({ success: true }),
    retryMessage: async () => ({ success: true }),
  } as unknown as ChatPort
}

async function push(emit: () => void): Promise<void> {
  await act(async () => {
    emit()
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

const center = () => useWorkbenchStore.getState().regions[CENTER_REGION]
const leaves = () => leavesOf(center())
const layerOf = (id: string) => document.querySelector(`[data-pane-tab="${id}"]`)

async function mountTwoLeaves() {
  configureChatPort(
    port({
      [A]: [createdIn(1, A), userMessage(2, 'ua', '甲问'), runStart(3, 'r1', 'a1')],
      [B]: [createdIn(1, B), userMessage(2, 'ub', '乙问'), runStart(3, 'r1', 'b1')],
    }),
  )
  const first = leaves()[0].id
  useWorkbenchStore.getState().replaceRef(first, sessionRefOf(''), sessionRefOf(A))
  useWorkbenchStore.getState().openRef(sessionRefOf(B))
  startSessionProjection()

  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(<CenterRegion />)
  })
  await waitFor(() => {
    expect(chatSources.get(A)?.getState().status).toBe('ready')
    expect(chatSources.get(B)?.getState().status).toBe('ready')
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30))
  })
  return view
}

function silencePanelPorts(): void {
  configureMeterPort({
    ready: async () => undefined,
    getSessionUsage: async () => ({ apiCostUSD: 0, subscriptionCostUSD: 0, turnCount: 0 }) as never,
    getTokenUsage: async () => ({ success: false, error: '这一族不量读数' }) as never,
    getQuota: async () => ({ quota: { kind: 'unsupported' } }),
    getMonthlyUsage: async () => ({ granularity: 'month', buckets: [], totalApiCostUSD: 0, totalSubscriptionCostUSD: 0 }) as never,
    onQuotaPush: () => () => {},
  })
  configureModelsPort({
    ready: async () => undefined,
    listProviders: async () => ({ success: true, providers: [] }),
    readProviderSettings: async () => ({ success: false, error: '这一族不量模型' }) as never,
    readSettings: async () => ({ success: true, settings: {} as never }),
    updateSessionModel: async () => ({ success: true }) as never,
  })
  providersQuery.patch([])
  prefsQuery.get(currentSpaceId()).patch({ prefs: { defaultProvider: '', configs: {} }, custom: [] })
  for (const id of ['', A, B]) meterQuery.get(id).patch({ sessionId: id, tokens: null, usage: null })
}

beforeEach(() => {
  useStageStore.setState({ locale: 'zh' })
  silencePanelPorts()
  seedSessionsSource()
  useExposeStore.setState({ ...initialExposeState })
  useWorkbenchStore.getState().reset()
  useWorkbenchStore.getState().seed()
})

afterEach(async () => {
  await act(async () => {
    stopSessionProjection()
    chatSources.resetAll()
    useSessionsSource.getState().reset()
    useMeterSource.getState().reset()
    useModelsSource.getState().reset()
    catalogQuery.reset()
  })
  configureChatPort(undefined)
  configureMeterPort(undefined)
  configureModelsPort(undefined)
})

describe('两条会话同时在屏:各画各的,各收各的流', () => {
  it('两格同时挂着,各自画的是自己那条会话的正文', async () => {
    await mountTwoLeaves()
    expect(leaves()).toHaveLength(1)
    expect(leaves()[0].tabs).toHaveLength(2)
    expect(screen.getByText('甲问')).toBeTruthy()
    expect(screen.getByText('乙问')).toBeTruthy()
  })

  it('A 流式期间 B 那棵树一个字都不动(末帧 = 各自冷加载的样子)', async () => {
    await mountTwoLeaves()
    await push(() => emitStream({ sessionId: A, chunk: stamped('a1', 0, '甲答') as never }))
    const bodyText = () => document.body.textContent ?? ''
    await waitFor(() => expect(bodyText()).toContain('甲答'), { timeout: 3000 })
    expect(bodyText()).not.toContain('乙答')

    await push(() => emitStream({ sessionId: B, chunk: stamped('b1', 0, '乙答') as never }))
    await waitFor(() => expect(bodyText()).toContain('乙答'), { timeout: 3000 })
    expect(bodyText()).toContain('甲答')
    expect(chatSources.get(A)!.getState().messages.map((m) => m.id)).toEqual(['ua', 'a1'])
    expect(chatSources.get(B)!.getState().messages.map((m) => m.id)).toEqual(['ub', 'b1'])
  })

  it('**零重挂**:原位换会话,另一格的 DOM 节点前后是同一个', async () => {
    await mountTwoLeaves()
    const leaf = leaves()[0]
    const siblingBefore = layerOf(`session:${B}`)
    expect(siblingBefore).toBeTruthy()

    await act(async () => {
      useWorkbenchStore.getState().replaceRef(leaf.id, sessionRefOf(A), sessionRefOf('another'))
    })

    expect(leaves()[0].id).toBe(leaf.id)
    expect(layerOf(`session:${B}`)).toBe(siblingBefore)
    expect(screen.getByText('乙问')).toBeTruthy()
  })
})

describe('输入框属于会话叶:有几片叶就有几块,别的内容一块都没有', () => {
  const docks = () => screen.queryAllByTestId('composer-dock')
  const hostOf = (dock: Element) =>
    dock.closest('[data-pane-tab]')?.getAttribute('data-pane-tab') ?? null

  it('两片会话叶 → 恰好两块,各在各自那一格里', async () => {
    await mountTwoLeaves()
    expect(docks()).toHaveLength(2)
    expect(new Set(docks().map(hostOf))).toEqual(new Set([`session:${A}`, `session:${B}`]))
  })

  it('还没绑会话的空叶:输入框停在舞台中央,角色扶着它,消息流不再另说一句', async () => {
    await act(async () => {
      render(<CenterRegion />)
    })
    const dock = screen.getByTestId('composer-dock')
    expect(dock.hasAttribute('data-composer-empty')).toBe(true)
    expect(screen.getByTestId('composer-companion')).toBeTruthy()
    expect(screen.queryByText('还没有选中会话')).toBeNull()
  })

  it('非会话那一格里一块都没有(而且总数一块没多)', async () => {
    await mountTwoLeaves()
    await act(async () => {
      useWorkbenchStore.getState().openRef(panelRef(NOTIFICATIONS_ITEM_ID))
    })
    const panelLayer = layerOf(`panel:${NOTIFICATIONS_ITEM_ID}`)
    expect(panelLayer).toBeTruthy()
    expect(panelLayer!.querySelector('[data-testid="composer-dock"]')).toBeNull()
    expect(docks()).toHaveLength(2)
  })
})
