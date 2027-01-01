import { useEffect } from 'react'
import { create } from 'zustand'
import type { ResourceOutcomeView, ResourceReadView } from '@shared/ipc/resources'
import { createMutation, createQuery } from './kernel'
import type { Mutation, Rollback } from './kernel'
import { browserPort } from './browser-port'
import type { BrowserResourceEvent } from './browser-port'
import {
  browserDownloadFact,
  browserPermissionRequested,
  browserPermissionResolved,
  forgetBrowserNotices,
  resetBrowserNotices,
  type BrowserDownloadNotice,
  type WebPermissionAsk,
} from './browser-notices'
import { forgetBrowserFind, resetBrowserFind } from './browser-find'
import { forgetBrowserTabSettled, resetBrowserSettled } from './browser-settled'
import { getLogger } from '../services/log'



const log = getLogger('browser.source')

export const BROWSER_SCHEME_PREFIX = 'browser:'

export const BROWSER_COLLECTION_REF = `${BROWSER_SCHEME_PREFIX}@all`

export function browserTabRef(tabId: string): string {
  return `${BROWSER_SCHEME_PREFIX}${tabId}`
}


export interface BrowserTabRow {
  id: string
  url: string
  title: string
  favicon?: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  active: boolean
  error?: string
  profile: string
  zoomLevel: number
  sleeping?: boolean
}

export interface BrowserTabsView {
  tabs: BrowserTabRow[]
  activeId?: string
}

export interface BrowserPageView {
  title: string
  url: string
  text: string
}


function readFailureText(view: ResourceReadView): string {
  switch (view.kind) {
    case 'invalid':
      return view.message
    case 'denied':
      return view.reason
    case 'failed':
      return view.error.message
    default:
      return ''
  }
}

function outcomeFailureText(view: ResourceOutcomeView): string {
  switch (view.kind) {
    case 'invalid':
      return view.message
    case 'denied':
      return view.reason
    case 'aborted':
      return view.reason ?? ''
    case 'failed':
      return view.error.message
    default:
      return ''
  }
}

async function readResource<T>(
  ref: string,
  name: string,
  query?: Record<string, unknown>,
): Promise<T> {
  const port = await browserPort()
  await port.ready()
  const answer = await port.read(ref, name, query)
  if (answer.kind === 'ok') return answer.value as T
  throw new Error(readFailureText(answer))
}


export const browserTabsQuery = createQuery<BrowserTabsView>('browser.tabs', () =>
  readResource<BrowserTabsView>(BROWSER_COLLECTION_REF, 'tabs'),
)

export function browserTabOf(tabId: string): BrowserTabRow | undefined {
  return browserTabsQuery.get().data?.tabs.find((row) => row.id === tabId)
}


export type BrowserOpName =
  | 'open'
  | 'navigate'
  | 'back'
  | 'forward'
  | 'reload'
  | 'activate'
  | 'close'
  | 'zoom'
  | 'respondPermission'

export interface BrowserOpInput {
  tabId?: string
  url?: string
  background?: boolean
  profile?: string
  requestId?: string
  allow?: boolean
  level?: 'in' | 'out' | 'reset'
}

interface BrowserOpSpec {
  ref: (input: BrowserOpInput) => string
  params?: (input: BrowserOpInput) => Record<string, unknown>
  optimistic?: (input: BrowserOpInput) => Rollback | void
}

function tabRefOf(input: BrowserOpInput): string {
  return browserTabRef(input.tabId ?? '')
}

function patchTabs(next: (prev: BrowserTabsView) => BrowserTabsView): Rollback {
  return browserTabsQuery.patch((prev) => (prev ? next(prev) : prev))
}

function patchRow(tabId: string, next: (row: BrowserTabRow) => BrowserTabRow): Rollback {
  return patchTabs((prev) => ({
    ...prev,
    tabs: prev.tabs.map((row) => (row.id === tabId ? next(row) : row)),
  }))
}

function optimisticLoading(input: BrowserOpInput): Rollback | void {
  if (!input.tabId) return undefined
  return patchRow(input.tabId, (row) => ({ ...row, loading: true }))
}

const OPS: Readonly<Record<BrowserOpName, BrowserOpSpec>> = {
  open: {
    ref: () => BROWSER_COLLECTION_REF,
    params: (input) => ({
      ...(input.url ? { url: input.url } : {}),
      ...(input.background ? { background: true } : {}),
      ...(input.profile ? { profile: input.profile } : {}),
    }),
  },
  navigate: {
    ref: tabRefOf,
    params: (input) => ({ url: input.url ?? '' }),
    optimistic: (input) =>
      input.tabId
        ? patchRow(input.tabId, (row) => ({ ...row, loading: true, url: input.url ?? row.url }))
        : undefined,
  },
  back: { ref: tabRefOf, optimistic: optimisticLoading },
  forward: { ref: tabRefOf, optimistic: optimisticLoading },
  reload: { ref: tabRefOf, optimistic: optimisticLoading },
  activate: {
    ref: tabRefOf,
    optimistic: (input) =>
      input.tabId
        ? patchTabs((prev) => ({
            ...prev,
            activeId: input.tabId,
            tabs: prev.tabs.map((row) => ({ ...row, active: row.id === input.tabId })),
          }))
        : undefined,
    },
  close: {
    ref: tabRefOf,
    optimistic: (input) =>
      input.tabId
        ? patchTabs((prev) => ({ ...prev, tabs: prev.tabs.filter((row) => row.id !== input.tabId) }))
        : undefined,
  },
  zoom: {
    ref: tabRefOf,
    params: (input) => (input.level ? { level: input.level } : {}),
  },
  respondPermission: {
    ref: tabRefOf,
    params: (input) => ({ requestId: input.requestId ?? '', allow: input.allow === true }),
  },
}

async function runBrowserOp(op: BrowserOpName, input: BrowserOpInput): Promise<void> {
  const spec = OPS[op]
  const port = await browserPort()
  const outcome = await port.do(spec.ref(input), op, spec.params?.(input) ?? {})
  if (outcome.kind === 'ok') return
  throw new Error(outcomeFailureText(outcome))
}

function createBrowserOp(op: BrowserOpName): Mutation<BrowserOpInput, void> {
  const spec = OPS[op]
  return createMutation<BrowserOpInput, void>(`browser.${op}`, {
    run: (input) => runBrowserOp(op, input),
    key: (input) => input.tabId ?? '',
    optimistic: (input) => spec.optimistic?.(input),
    settle: () => {
      browserTabsQuery.invalidate()
    },
  })
}

const OP_NAMES = Object.keys(OPS) as BrowserOpName[]

export const browserOps = Object.fromEntries(
  OP_NAMES.map((op) => [op, createBrowserOp(op)]),
) as Readonly<Record<BrowserOpName, Mutation<BrowserOpInput, void>>>

/**
 * 开一格网页,交回**它自己的 id**。
 *
 * 2027-01-01 标签整理:从前是「开之前记一份表、开之后再拉一份,多出来的那一行就是新开的」。
 * 记的那份是界面缓存,而 agent 与网页随时在主进程里开格 —— 缓存没跟上时多出来的不止一行,
 * 取到的第一行就是别人后台开的那一格:用户点「新标签」,看到的是一页不知从哪来的网页。
 * 主进程答的那句话里就写着新格的 id(`browser:<id> → …`,`resource-provider.ts` 的 `open`),
 * 照它拿,不再比表。
 */
export async function openBrowserTab(
  init: { url?: string; background?: boolean; profile?: string } = {},
): Promise<string | null> {
  const port = await browserPort()
  const outcome = await port.do(BROWSER_COLLECTION_REF, 'open', OPS.open.params?.(init) ?? {})
  if (outcome.kind !== 'ok') {
    log.warn('browser tab did not open', { reason: outcomeFailureText(outcome) })
    return null
  }
  const id = openedTabIdOf(outcome.text)
  await browserTabsQuery.refetch()
  if (!id) return null
  return browserTabsQuery.get().data?.tabs.some((row) => row.id === id) ? id : null
}

/** `open` 那句回话里的新格 id(`browser:<id> → <url> [<profile>]`)。认不出 = `null`。 */
export function openedTabIdOf(text: string): string | null {
  const match = /^browser:([^\s]+)/.exec(text.trim())
  return match?.[1] ?? null
}

export function readBrowserPage(tabId: string, maxChars?: number): Promise<BrowserPageView> {
  return readResource<BrowserPageView>(
    browserTabRef(tabId),
    'page',
    maxChars !== undefined ? { maxChars } : undefined,
  )
}


const EVENT_INVALIDATES: Readonly<Record<string, readonly { invalidate(): void }[]>> = {
  opened: [browserTabsQuery],
  spawned: [browserTabsQuery],
  closed: [browserTabsQuery],
  navigated: [browserTabsQuery],
  loading: [browserTabsQuery],
}


export interface BrowserTabSpawn {
  id: string
  openerId: string
  background: boolean
  /** agent 用 browser 工具开的(12-31 第二期):壳给它画虚线,用户点过一次就消失。 */
  agent?: boolean
  /** 和 `agent` 一起:哪条会话的 agent 开的。这一格归那条会话(第二期 ④)。 */
  sessionId?: string
}

const closedListeners = new Set<(id: string) => void>()

/** 一格网页在主进程里关掉了(谁关的都算)。交回取消订阅。 */
export function onBrowserTabClosed(listener: (id: string) => void): () => void {
  closedListeners.add(listener)
  return () => closedListeners.delete(listener)
}

/**
 * **agent 开的、用户还没点开过的那几格**(12-31 标签整理第二期 ①)。标签上画一圈虚线,用户把它
 * 点成活动格(或关掉)就从表里拿掉。只是这台壳的记忆,不落盘:重启之后它们就是普通标签。
 */
interface AgentFreshTabs {
  readonly ids: ReadonlySet<string>
  mark(id: string): void
  seen(id: string): void
}

export const useAgentFreshTabs = create<AgentFreshTabs>()((set, get) => ({
  ids: new Set<string>(),
  mark: (id) => {
    if (get().ids.has(id)) return
    set({ ids: new Set([...get().ids, id]) })
  },
  seen: (id) => {
    if (!get().ids.has(id)) return
    const next = new Set(get().ids)
    next.delete(id)
    set({ ids: next })
  },
}))

export type BrowserTabAdopter = (spawn: BrowserTabSpawn) => void

/**
 * agent 又用上了一格已经开着的网页(换了地址、交给用户登录……)。壳把那一格翻到眼前
 * (2027-01-01:「让 browser 的 open 也好,始终让用户可见」)。
 */
export interface BrowserTabShown {
  id: string
  sessionId?: string
}

export type BrowserTabRevealer = (shown: BrowserTabShown) => void

let revealAgentTab: BrowserTabRevealer | null = null

export function setBrowserTabRevealer(next: BrowserTabRevealer | null): void {
  revealAgentTab = next
}

let adoptSpawnedTab: BrowserTabAdopter | null = null

export function setBrowserTabAdopter(next: BrowserTabAdopter | null): void {
  adoptSpawnedTab = next
}

const EVENT_NOTICES: Readonly<Record<string, (payload: unknown) => void>> = {
  spawned: (payload) => {
    const row = payload as { id?: unknown; openerId?: unknown; background?: unknown; agent?: unknown; sessionId?: unknown }
    if (typeof row?.id !== 'string' || typeof row?.openerId !== 'string') return
    const spawn: BrowserTabSpawn = {
      id: row.id,
      openerId: row.openerId,
      background: row.background === true,
      ...(row.agent === true ? { agent: true } : {}),
      ...(row.agent === true && typeof row.sessionId === 'string' && row.sessionId ? { sessionId: row.sessionId } : {}),
    }
    void browserTabsQuery.refetch().then(
      () => adoptSpawnedTab?.(spawn),
      () => {},
    )
  },
  agentShown: (payload) => {
    const row = payload as { id?: unknown; sessionId?: unknown }
    if (typeof row?.id !== 'string') return
    const shown: BrowserTabShown = {
      id: row.id,
      ...(typeof row.sessionId === 'string' && row.sessionId ? { sessionId: row.sessionId } : {}),
    }
    void browserTabsQuery.refetch().then(
      () => revealAgentTab?.(shown),
      () => {},
    )
  },
  spawnBlocked: (payload) => {
    const row = payload as { openerId?: unknown; url?: unknown }
    log.warn('a page was opening tabs too fast; one was refused', {
      openerId: typeof row?.openerId === 'string' ? row.openerId : '',
      url: typeof row?.url === 'string' ? row.url : '',
    })
  },
  'permissionRequested': (payload) => {
    const row = payload as WebPermissionAsk
    if (typeof row?.tabId === 'string' && typeof row?.requestId === 'string') {
      browserPermissionRequested({
        tabId: row.tabId,
        requestId: row.requestId,
        permission: String(row.permission ?? ''),
        origin: String(row.origin ?? ''),
      })
    }
  },
  'permissionResolved': (payload) => {
    const row = payload as { tabId?: unknown; requestId?: unknown }
    if (typeof row?.tabId === 'string' && typeof row?.requestId === 'string') {
      browserPermissionResolved({ tabId: row.tabId, requestId: row.requestId })
    }
  },
  download: (payload) => {
    const row = payload as BrowserDownloadNotice
    if (typeof row?.tabId === 'string' && typeof row?.path === 'string') {
      browserDownloadFact({
        tabId: row.tabId,
        filename: String(row.filename ?? ''),
        state: row.state === 'done' || row.state === 'failed' ? row.state : 'started',
        path: row.path,
      })
    }
  },
  closed: (payload) => {
    const id = (payload as { id?: unknown })?.id
    if (typeof id !== 'string') return
    forgetBrowserNotices(id)
    forgetBrowserFind(id)
    forgetBrowserTabSettled(id)
    for (const listener of closedListeners) listener(id)
  },
}

export function onBrowserFact(fact: BrowserResourceEvent): void {
  for (const query of EVENT_INVALIDATES[fact.event] ?? []) query.invalidate()
  EVENT_NOTICES[fact.event]?.(fact.payload)
}


let openCount = 0
let unsubscribe: (() => void) | undefined

export async function openBrowserSource(): Promise<void> {
  openCount += 1
  if (openCount > 1) return
  let port: Awaited<ReturnType<typeof browserPort>>
  try {
    port = await browserPort()
    await port.ready()
  } catch (error) {
    log.warn('browser source did not start', {
      reason: error instanceof Error ? error.message : String(error),
    })
    return
  }
  if (openCount === 0) return
  unsubscribe?.()
  unsubscribe = port.onResourceEvent(BROWSER_SCHEME_PREFIX, onBrowserFact)
  await browserTabsQuery.ensure()
}

export function closeBrowserSource(): void {
  if (openCount > 0) openCount -= 1
  if (openCount > 0) return
  unsubscribe?.()
  unsubscribe = undefined
}

export function resetBrowserSource(): void {
  openCount = 0
  unsubscribe?.()
  unsubscribe = undefined
  browserTabsQuery.reset()
  for (const op of OP_NAMES) browserOps[op].reset()
  resetBrowserNotices()
  resetBrowserFind()
  resetBrowserSettled()
}

export function hasBrowserTabAdopter(): boolean {
  return adoptSpawnedTab !== null
}

export function useBrowserLive(): void {
  useEffect(() => {
    void openBrowserSource()
    return () => closeBrowserSource()
  }, [])
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetBrowserSource)
}
