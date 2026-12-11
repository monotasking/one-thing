import { navigateContract, type NavigateContract, type NavigateCurrent, type NavigateReply } from '@onething/contract/navigate'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { useLiveTitleStore } from '../../stage/live-title'
import { contentKindOf, refId } from '../../workbench/kinds'
import { canGoBack, canGoForward, currentOf, navigateBack, navigateForward, useNavigateHistoryStore } from '../../workbench/navigate-history'
import { CENTER_REGION } from '../../workbench/regions'
import { useWorkbenchStore } from '../../workbench/store'
import { nextApi, onNextConnectionChange, whenNextConnected } from './next-connection'
import { nextStream, type NextStream } from './next-stream'


export type NextNavigateFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextNavigateDeps {
  readonly client: () => Promise<ContractClient<NavigateContract>>
  readonly stream: () => NextNavigateFeed
  readonly back: () => Promise<{ readonly target: string } | null>
  readonly forward: () => Promise<{ readonly target: string } | null>
  readonly current: () => Omit<NavigateCurrent, 'clientId' | 'at'>
  readonly subscribe: (listener: () => void) => () => void
  readonly onReconnect: (listener: () => void) => () => void
  readonly ready: () => Promise<void>
  readonly clientId: string
}

const FACTS_DELAY_MS = 100

function replyOf(step: { readonly target: string } | null): NavigateReply {
  return step
    ? { outcome: 'navigated', reason: null, detail: null, target: step.target }
    : { outcome: 'absent', reason: null, detail: null, target: null }
}

export function currentFacts(): Omit<NavigateCurrent, 'clientId' | 'at'> {
  const current = currentOf()
  const ref = current?.ref ?? null
  const id = ref ? refId(ref) : null
  const title = id
    ? (useLiveTitleStore.getState().titles[id]?.text ?? (ref ? contentKindOf(ref.kind)?.title(ref).text ?? null : null))
    : null
  return {
    region: current?.region ?? CENTER_REGION,
    leafId: current?.leafId ?? '',
    target: id,
    kind: ref?.kind ?? null,
    title,
    canBack: canGoBack(),
    canForward: canGoForward(),
  }
}

const DEFAULT_DEPS: NextNavigateDeps = {
  client: () => nextApi(navigateContract),
  stream: nextStream,
  back: async () => {
    const step = await navigateBack()
    return step ? { target: step.target } : null
  },
  forward: async () => {
    const step = await navigateForward()
    return step ? { target: step.target } : null
  },
  current: currentFacts,
  subscribe: (listener) => {
    const offs = [
      useWorkbenchStore.subscribe(listener),
      useNavigateHistoryStore.subscribe(listener),
      useLiveTitleStore.subscribe(listener),
    ]
    return () => { for (const off of offs) off() }
  },
  onReconnect: (listener) => onNextConnectionChange(() => listener()),
  ready: () => whenNextConnected().then(() => undefined),
  clientId: typeof crypto === 'object' && 'randomUUID' in crypto ? crypto.randomUUID() : `desktop-${Date.now()}`,
}

export function startNavigateBridge(deps: NextNavigateDeps = DEFAULT_DEPS): () => void {
  let stopped = false
  let stopInner: (() => void) | null = null
  void deps.ready()
    .then(() => {
      if (stopped) return
      stopInner = startInner(deps)
    })
    .catch(() => undefined)
  return () => {
    stopped = true
    stopInner?.()
    stopInner = null
  }
}

function startInner(deps: NextNavigateDeps): () => void {
  let closed = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const api = () => deps.client()

  const pushFacts = () => {
    void api()
      .then((client) => client.commands.facts({ clientId: deps.clientId, ...deps.current(), at: Date.now() }))
      .catch(() => undefined)
  }
  const scheduleFacts = () => {
    if (closed || timer !== null) return
    timer = setTimeout(() => {
      timer = null
      pushFacts()
    }, FACTS_DELAY_MS)
  }
  const hello = () => {
    void api()
      .then((client) => client.commands.hello({ clientId: deps.clientId, name: 'desktop', capabilities: ['back', 'forward'] }))
      .then(() => pushFacts())
      .catch(() => undefined)
  }

  const onRequested = async (payload: unknown) => {
    const parsed = navigateContract.signals['navigate.requested'].payload.safeParse(payload)
    if (!parsed.success || parsed.data.clientId !== deps.clientId) return
    const { requestId, goal } = parsed.data
    let reply: NavigateReply
    try {
      reply = replyOf(await (goal === 'back' ? deps.back() : deps.forward()))
    } catch (error) {
      reply = { outcome: 'refused', reason: 'error', detail: error instanceof Error ? error.message : String(error), target: null }
    }
    await api()
      .then((client) => client.commands.report({ clientId: deps.clientId, requestId, ...reply }))
      .catch(() => undefined)
    scheduleFacts()
  }

  const stream = deps.stream()
  const offs = [
    stream.onReady(() => hello()),
    stream.onSignal('navigate.requested', (payload) => { void onRequested(payload) }),
    deps.subscribe(scheduleFacts),
    deps.onReconnect(() => hello()),
  ]
  hello()

  return () => {
    if (closed) return
    closed = true
    if (timer !== null) clearTimeout(timer)
    timer = null
    for (const off of offs) off()
    void api()
      .then((client) => client.commands.bye({ clientId: deps.clientId }))
      .catch(() => undefined)
  }
}
