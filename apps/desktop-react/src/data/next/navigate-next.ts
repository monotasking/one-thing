import { navigateContract, type NavigateContract, type NavigateCurrent, type NavigateReply } from '@onething/contract/navigate'
import type { ContractClient } from '@onething/client-next/client-next-client'
import { useLiveTitleStore } from '../../stage/live-title'
import { contentKindOf, refId } from '../../workbench/kinds'
import { canGoBack, canGoForward, currentOf, navigateBack, navigateForward, useNavigateHistoryStore } from '../../workbench/navigate-history'
import { CENTER_REGION } from '../../workbench/regions'
import { useWorkbenchStore } from '../../workbench/store'
import { nextApi, onNextConnectionChange, whenNextConnected } from './next-connection'
import { nextStream, type NextStream } from './next-stream'

/**
 * **壳的那一头:`navigate` 契约的桥**(2026-12-02;判词在 `@onething/contract/navigate` 的文件头)。
 *
 * 三件事,一件一个方向:
 *  · **报到 + 报事实**:连上之后 `hello`,此后树 / 历史 / 活标题 / 换空间任一变化就
 *    100ms 合批报一次 `facts`(它此刻在看哪一格、能不能退 / 进);
 *  · **收指令**:`navigate.requested` 里点名自己的那一条 → 调 `navigateBack` /
 *    `navigateForward`(与顶栏 `< >`、⌘[ / ⌘] 同一对函数)→ 把结果 `report` 回去;
 *  · **走的时候说一声**:拆卸时 `bye`,后端那里它名下的等待当场作废。
 *
 * 它不认识任何一种内容:`current` 那份事实是「焦点叶 + 活动格 + 活标题」的通用读法;
 * 地址(`session:…` / `file:…`)原样交给后端,后端也不解释。
 *
 * 壳连的是旧后端时 `whenNextConnected()` 永远不 resolve —— 这一层就什么都不起。
 */

/** 这一侧用到的全局流的那几口(测试换一条假的)。 */
export type NextNavigateFeed = Pick<NextStream, 'onSignal' | 'onReady'>

export interface NextNavigateDeps {
  readonly client: () => Promise<ContractClient<NavigateContract>>
  readonly stream: () => NextNavigateFeed
  readonly back: () => Promise<{ readonly target: string } | null>
  readonly forward: () => Promise<{ readonly target: string } | null>
  /** 此刻在看哪一格(不含 `clientId` / `at`,那两格由桥补)。 */
  readonly current: () => Omit<NavigateCurrent, 'clientId' | 'at'>
  /** 这几样任一变化就该重报:树、历史账、活标题、当前空间。 */
  readonly subscribe: (listener: () => void) => () => void
  /** 后端换了地址(壳要重新报到)。 */
  readonly onReconnect: (listener: () => void) => () => void
  /** 等到「这台壳连着新后端」那一刻;测试给一个当场 resolve 的。 */
  readonly ready: () => Promise<void>
  readonly clientId: string
}

/** 报事实的合批窗口 —— 与 `part.chunk` 同一档(树动一下不该发三条)。 */
const FACTS_DELAY_MS = 100

/** 一次动作的回执。壳这一侧只有两种收场:走到了某格 / 那一头没有可去的地方。 */
function replyOf(step: { readonly target: string } | null): NavigateReply {
  return step
    ? { outcome: 'navigated', reason: null, detail: null, target: step.target }
    : { outcome: 'absent', reason: null, detail: null, target: null }
}

/**
 * 此刻在看哪一格。与 `navigate-history.currentOf` **同一句回落**(焦点叶悬空时落
 * 中央区第一片),所以后端看到的「当前」与 `< >` 那本账读的是同一格。
 */
export function currentFacts(): Omit<NavigateCurrent, 'clientId' | 'at'> {
  /* **与 `< >` 那本账读的是同一格**:焦点叶的活动格(中央 / 架子 / 浮窗都算),
   * 焦点悬空时落中央区第一片。鼠标**只点一下侧栏**(活动格没换)不会改变它 ——
   * 「看什么」由活动格说,不由焦点说。判词在 `navigate-history.currentOf`。 */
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

/**
 * 接上桥。**幂等**(重复调用先把上一次拆干净)。返回的拆除函数会 `bye`。
 *
 * 排在连通之后调一次(`main.tsx` 的启动表,那两格自述 `requires: 'navigate'`)。
 */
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
      /* 壳自己这一下没走成(种类 restore 抛了之类)——说清,但绝不把请求悬到超时。 */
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
