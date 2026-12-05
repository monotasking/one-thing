import { useMemo } from 'react'
import { create } from 'zustand'
import { sessionContract, type SessionStatus } from '@onething/contract/session'
import { nextApi } from './next/next-connection'
import { nextStream } from './next/next-stream'

/**
 * **会话行左边那一格读数**(2026-10-27 重写;上一版 `session-presence.ts` 删了)。
 *
 * ── 上一版错在哪 ────────────────────────────────────────────────────────
 * 它自己造了三个状态(`running` / `permission` / `question`),还读**老后端**的事件词
 * (`stream:start` / `permission:request` / `interaction:requested`)。新后端
 * (`ONETHING_BACKEND_NEXT=1`)根本不发那几个词,于是那一格**永远是空的** —— 用户
 * 2026-10-27 说「我说怎么没看到 session 的状态」,就是这个。
 *
 * ── 这一版读什么 ────────────────────────────────────────────────────────
 * **契约的 `SessionStatus`**(`packages/contract/session.ts`):
 *
 *     running · runningBranches · pendingPermissions · lastRunOutcome
 *
 * 后端那边它出自 `SessionHandle.status()`(与扩展 api 的 `sessions.status` 同源),
 * 界面这一侧只经 `session.statuses` 一条批量命令拿它 —— **判据一个字都不在这里**。
 *
 * ── 四档(用户 2026-10-27 拍板:只折这四种;2026-11-28 行上只画三种)──────
 *
 *   `running`    有一轮在跑           → 光弧
 *   `permission` 有授权卡在等你       → 盾徽章(+ 张数)
 *   `failed`     上一轮失败           → 叉徽章
 *   `aborted`    上一轮被中止         → **行上不画**(用户 2026-11-28:「aborted 也不要」)
 *
 * 折出 `aborted` 仍然有用:preview 那一栏会写「上一轮已中止」。行上的画法见
 * `expose/components/SessionRow.tsx`,那里把它当安静。
 *
 * `completed` 与「从没跑过」都**不显示**:会话行只在「要你看」和「正在动」时说话。
 * 「等你回答某个提问」不在这里 —— 那是 job 的 `waiting`,等 job 映射接上再说。
 */

/** 这一条会话此刻的读数。`null` / 缺席 = 安静。 */
export type SessionPresence =
  | { readonly kind: 'running' }
  | { readonly kind: 'permission'; readonly count: number }
  | { readonly kind: 'failed' }
  | { readonly kind: 'aborted' }

/**
 * 一份 `SessionStatus` 折成那一格要画的读数。**纯函数,不碰传输也不碰 React。**
 *
 * 次序是有讲究的:`pendingPermissions` **排在 `running` 前面** —— 一轮还在跑、
 * 同时又有一张卡在等你答的时候,「等你」比「在跑」更需要人看一眼。
 */
export function presenceOf(status: SessionStatus | null | undefined): SessionPresence | null {
  if (!status) return null
  if (status.pendingPermissions > 0) return { kind: 'permission', count: status.pendingPermissions }
  if (status.running) return { kind: 'running' }
  if (status.lastRunOutcome === 'failed') return { kind: 'failed' }
  if (status.lastRunOutcome === 'aborted') return { kind: 'aborted' }
  return null
}

/**
 * 哪些账本记录会让这一格可能变样。**只用来决定「要不要去问一次」**,不是判据 ——
 * 判据永远在后端那份 `status()` 里(这正是上一版自己折事件折错的地方)。
 */
const WATCHED: ReadonlySet<string> = new Set([
  'run/start',
  'run/end',
  'run/rejected',
  'permission/asked',
  'permission/answered',
  'permission/waived',
])

/** 攒多久再问一次。一次工具调用会连着记好几条,逐条问就是打自己。 */
const COALESCE_MS = 300

interface SessionStatusState {
  readonly byId: Readonly<Record<string, SessionStatus>>
  merge: (next: Readonly<Record<string, SessionStatus>>) => void
  reset: () => void
}

export const useSessionStatus = create<SessionStatusState>((set) => ({
  byId: {},
  merge: (next) =>
    set((state) => {
      const byId = { ...state.byId }
      let changed = false
      for (const [id, status] of Object.entries(next)) {
        const prev = byId[id]
        /* 同一份读数不重写:列表每一行都订着这张表,多余的一次 set 就是整列重渲。 */
        if (
          prev &&
          prev.running === status.running &&
          prev.pendingPermissions === status.pendingPermissions &&
          prev.lastRunOutcome === status.lastRunOutcome
        ) {
          continue
        }
        byId[id] = status
        changed = true
      }
      return changed ? { byId } : state
    }),
  reset: () => set({ byId: {} }),
}))

/**
 * 一条会话此刻的读数;没有 = `null`。行组件用它,不订整张表。
 *
 * **selector 只取 store 里那份原始对象**(2026-10-27 修无限重渲):`presenceOf` 每次都
 * 新造一个 `{ kind }`,而 store 的快照比较是 `Object.is` —— 直接把它写进 selector,
 * 每次渲染都「变了」,React 于是重订、重渲、再变,撞上 `Maximum update depth exceeded`。
 * 折的动作挪到 `useMemo` 里,依赖是那份**引用稳定**的对象,读数不变就不换新对象。
 */
export function usePresenceOf(sessionId: string): SessionPresence | null {
  const status = useSessionStatus((state) => state.byId[sessionId])
  return useMemo(() => presenceOf(status), [status])
}

/** 直接把一批 id 问一遍(首屏用:列表摊开之后先问一次,不然第一帧全是安静的)。 */
export async function refreshSessionStatuses(sessionIds: readonly string[]): Promise<void> {
  const ids = [...new Set(sessionIds)].slice(0, 200)
  if (ids.length === 0) return
  try {
    const api = await nextApi(sessionContract)
    useSessionStatus.getState().merge(await api.queries.statuses({ sessionIds: ids }))
  } catch {
    /* 拿不到就保持上一份读数:这一格是装饰,不该让列表报错。 */
  }
}

let stop: (() => void) | null = null

/**
 * 订上全局记录流,把「可能变了」的那几条攒起来问一次。**幂等**。
 *
 * 谁调它:外壳起来那一步(`main.tsx`)—— 侧栏只读表,它不该管这条流接没接上。
 */
export function startSessionStatus(): () => void {
  if (stop) return stop
  const pending = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | null = null

  const flush = (): void => {
    timer = null
    const ids = [...pending]
    pending.clear()
    void refreshSessionStatuses(ids)
  }

  const unsubscribe = nextStream().onRecord((sessionId, record) => {
    if (!WATCHED.has(record.type)) return
    pending.add(sessionId)
    if (timer === null) timer = setTimeout(flush, COALESCE_MS)
  })

  /* 断线重连 / 首次接上那一拍:手上有的那几条整批问一次(断线期间的变化全在账本里)。 */
  const stopReady = nextStream().onReady(() => {
    void refreshSessionStatuses(Object.keys(useSessionStatus.getState().byId))
  })

  stop = () => {
    unsubscribe()
    stopReady()
    if (timer !== null) clearTimeout(timer)
    timer = null
    pending.clear()
    stop = null
  }
  return stop
}
