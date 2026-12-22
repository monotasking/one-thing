import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { sessionSidebar } from '../data/sessions-sidebar'
import { activateScopeAfterCommit } from '../focus/after-commit'

/**
 * **项目抽屉此刻的样子,一条项目会话一份**(10-25 方案一「抽屉开没开、停在哪一页,每条会话各记各的(本机)」)。
 *
 * 两格:`open`(抽屉开没开)与 `thread`(翻到了哪个线程;`null` = 停在看板那一页)。开着的抽屉在线程页上时
 * 关掉再开,回来的还是那一页 —— `thread` 不随 `open` 清掉。
 *
 * ── 缺省是「开着、停在看板」────────────────────────────────────────────────
 * 没记过的会话(第一次打开一个项目)按开着算:笔 5b 的看板是一直在的,一个从没碰过开关的人打开项目时看到的应该
 * 还是看板;收起来之后才记成关。
 *
 * ── 落盘(本机,`localStorage`)────────────────────────────────────────────
 * 它是这台机器上的观看偏好,不是会话的事实,不进后端。账按最近一次动它排,只留最近 `KEEP` 条(一个人一辈子开的
 * 项目会话数不该让这份账无限长);认不出的格(手改过 / 旧形)一律当没记过。存储打不开(隐私窗口)就只活在内存里。
 *
 * 写的人只有抽屉自己那几颗钮、主聊天里的线程工具卡与 Esc —— 都经下面这几只动作,别处不直接 `setState`。
 */

/** 一条项目会话的抽屉。 */
export interface ProjectDrawerView {
  readonly open: boolean
  /** 翻到了哪个线程(会话 id);`null` = 看板那一页。 */
  readonly thread: string | null
}

interface ProjectDrawerEntry extends ProjectDrawerView {
  /** 最近一次动它的时刻(只为裁账)。 */
  readonly at: number
}

interface ProjectDrawerStore {
  readonly bySession: Readonly<Record<string, ProjectDrawerEntry>>
  /** 开 / 收(开的时候停在上次那一页)。 */
  toggle(sessionId: string): void
  /** 翻到某个线程;抽屉没开就先开。 */
  showThread(sessionId: string, threadId: string): void
  /** 翻回看板那一页。 */
  showBoard(sessionId: string): void
  /** 收起(停在哪一页照旧记着)。 */
  close(sessionId: string): void
}

/** 没记过的会话:开着、停在看板。冻结的常量 —— 选择器拿它当缺省值,身份恒定,订阅的组件不会因它白白重渲。 */
export const DEFAULT_DRAWER: ProjectDrawerView = Object.freeze({ open: true, thread: null })

export const CODING_DEFAULT_DRAWER: ProjectDrawerView = Object.freeze({ open: false, thread: null })

function defaultDrawerOf(sessionId: string): ProjectDrawerView {
  return sessionSidebar()?.store.getState().cards.get(sessionId)?.kind === 'coding' ? CODING_DEFAULT_DRAWER : DEFAULT_DRAWER
}

/** 账上最多留几条会话。 */
export const KEEP = 200

function viewOf(state: ProjectDrawerStore, sessionId: string): ProjectDrawerView {
  return state.bySession[sessionId] ?? defaultDrawerOf(sessionId)
}

/** 写一条会话的那一格,并按最近一次动它裁账。 */
function write(state: ProjectDrawerStore, sessionId: string, view: ProjectDrawerView): Pick<ProjectDrawerStore, 'bySession'> {
  const next: Record<string, ProjectDrawerEntry> = { ...state.bySession, [sessionId]: { ...view, at: Date.now() } }
  const ids = Object.keys(next)
  if (ids.length > KEEP) {
    ids.sort((a, b) => next[b].at - next[a].at)
    for (const id of ids.slice(KEEP)) delete next[id]
  }
  return { bySession: next }
}

/** 账上的一格认不认得出:认不出的当没记过。 */
function sane(value: unknown): ProjectDrawerEntry | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { open, thread, at } = value as Record<string, unknown>
  if (typeof open !== 'boolean') return undefined
  if (thread !== null && typeof thread !== 'string') return undefined
  return { open, thread, at: typeof at === 'number' ? at : 0 }
}

export const useProjectDrawerStore = create<ProjectDrawerStore>()(
  persist(
    (set) => ({
      bySession: {},
      toggle: (sessionId) => set((state) => write(state, sessionId, { ...viewOf(state, sessionId), open: !viewOf(state, sessionId).open })),
      showThread: (sessionId, threadId) => set((state) => write(state, sessionId, { open: true, thread: threadId })),
      showBoard: (sessionId) => set((state) => write(state, sessionId, { ...viewOf(state, sessionId), thread: null })),
      close: (sessionId) => set((state) => write(state, sessionId, { ...viewOf(state, sessionId), open: false })),
    }),
    {
      name: 'onething.project-drawer',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ bySession: state.bySession }),
      merge: (persisted, current) => {
        const saved = (persisted as { bySession?: unknown } | undefined)?.bySession
        const bySession: Record<string, ProjectDrawerEntry> = {}
        if (typeof saved === 'object' && saved !== null) {
          for (const [id, value] of Object.entries(saved)) {
            const entry = sane(value)
            if (entry) bySession[id] = entry
          }
        }
        return { ...current, bySession }
      },
    },
  ),
)

/** 这条会话的抽屉此刻什么样(没记过答 `DEFAULT_DRAWER`)。 */
export function useProjectDrawer(sessionId: string): ProjectDrawerView {
  return useProjectDrawerStore((state) => viewOf(state, sessionId))
}

/**
 * Esc 那一下(两段:先从线程页翻回看板,再收起抽屉)。答 `true` = 这一下归抽屉。抽屉已经收着时答 `false`,
 * Esc 照旧交给外层。
 */
export function escapeProjectDrawer(sessionId: string): boolean {
  const state = useProjectDrawerStore.getState()
  const view = viewOf(state, sessionId)
  if (!view.open) return false
  if (view.thread !== null) {
    state.showBoard(sessionId)
    // 翻回来的那一下,键盘落在刚才看的那个线程那一行上(线程页那一格已经 inert,焦点不能留在里面)。
    focusProjectDrawer(sessionId, { row: view.thread })
  } else {
    // 收起:抽屉整格 inert,焦点由响应链结构性地还给打开它之前的那一处。
    state.close(sessionId)
  }
  return true
}

/**
 * **打开什么,焦点进什么**(响应链规则 2):开抽屉 / 从主聊天的线程卡翻到一个线程 / 点「回复」之后,键盘落进抽屉
 * 的哪一格。落点由抽屉自己的 `restingTarget` 答(`ProjectDrawer.tsx`),它先问这里记下的意图:
 *  · `auto` —— 停在线程页就是返回钮,停在看板就是第一行;
 *  · `reply` —— 线程页底下那只回复框;
 *  · `{ row }` —— 看板上那个线程那一行(从线程页翻回来时,落在刚才看的那一行上)。
 * 意图按会话记,下一次动作换掉它;送的那一下排在 React 提交之后(`activateScopeAfterCommit`:抽屉那一刻多半还是 inert)。
 */
export type ProjectDrawerFocus = 'auto' | 'reply' | { readonly row: string }

/** 会话 id → 下一次进抽屉落在哪(跨渲染留存的模块状态,热更时清掉)。 */
const focusIntent = new Map<string, ProjectDrawerFocus>()

export function focusProjectDrawer(sessionId: string, intent: ProjectDrawerFocus = 'auto'): void {
  focusIntent.set(sessionId, intent)
  activateScopeAfterCommit('projectDrawer', { owner: sessionId })
}

export function projectDrawerFocusIntent(sessionId: string): ProjectDrawerFocus {
  return focusIntent.get(sessionId) ?? 'auto'
}

if (import.meta.hot) import.meta.hot.dispose(() => focusIntent.clear())
