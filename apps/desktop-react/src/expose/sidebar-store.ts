import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { activateScopeAfterCommit } from '../focus/after-commit'
import { CODING_ORDERS, type CodingOrder, type SidebarMode } from './sidebar-model'

/**
 * **新会话列表的界面状态**(S4-b 笔 5)。两半:
 *
 *  · **本机记着的**(落盘,`onething.session-sidebar`):此刻是哪种模式、两种模式各自上次打开的那条会话
 *    (交接 U54 ⑥「各记各的上次打开」)、收起了哪几节、编程目录组的先后(按空间,`DIR_GROUP_ORDER` 是
 *    `first-seen` 时才用得上)。它们是用户在这台机器上一下下点出来的家具,不是后端的事实;
 *  · **一程就丢的**:筛选词与筛选行开没开、哪一行在改名、键盘位在哪一行。
 *
 * 卡片、目录清单、线程状态都不在这里 —— 那是数据层(`data/sessions-sidebar.ts`)的事实。
 */

interface SidebarFurniture {
  mode: SidebarMode
  lastOpen: Record<SidebarMode, string | null>
  /** 收起来的节:聊天节 `chat:<节>`,目录组 `dir:<路径>`(与 `sidebar-model` 的节头身份同一把键)。 */
  collapsed: Record<string, true>
  /** 空间 id → 目录组的先后(绝对路径)。 */
  dirOrder: Record<string, readonly string[]>
  codingOrder: CodingOrder
}

/**
 * **收起的一节里粘住的那几条**(2026-11-14,正本判词在 `sidebar-model` 的 `SectionWindow`)。
 *
 * 它必须是**状态**,不能是投影:用户要的是「折叠那一刻在跑的 + 收起期间新冒出来的,之后跑完 / 说完 /
 * 不再新了都别撤」。所以收起那一刻拍一张快照(`kept`),再记下收起的时刻(`collapsedAt`,
 * 用来认「收起之后才建出来的会话」);收起期间只往 `kept` 里**加**,不删;展开或再收起时整组重算。
 * 这两格跟着这一次收展走,不落盘(重启后一组照旧是收着的,里面一条不留 —— 没人收展过,没有快照)。
 */
export interface SidebarCollapsedKeep {
  /** 节头键 → 收起时粘住的会话 id(顺序即加进来的先后,渲染按投影顺序取)。 */
  kept: Record<string, readonly string[]>
  /** 节头键 → 收起那一刻(毫秒;判「收起期间新建」用)。 */
  collapsedAt: Record<string, number>
}

export interface SessionSidebarUi extends SidebarFurniture, SidebarCollapsedKeep {
  /** 节头键 → 展开时多点了几次「显示更多」(每次多摊 `SECTION_ROWS` 行)。 */
  more: Record<string, number>
  query: string
  searching: boolean
  renamingId: string | null
  /** 键盘位(树上那一个节点的身份);`null` = 还没用键盘走过。 */
  activeId: string | null
  /** 键盘位的环此刻该不该亮(用键盘走过才亮,指针一点就收)。 */
  focusVisible: boolean
  setMode: (mode: SidebarMode) => void
  setCodingOrder: (order: CodingOrder) => void
  rememberOpen: (mode: SidebarMode, sessionId: string) => void
  forgetOpen: (sessionId: string) => void
  /**
   * 开合一节。**收起时**可以交一份快照(`keep` = 那一刻正在跑的那几条,由调用方算 —— 它手上有投影);
   * 展开时把这一节的粘住集合与「显示更多」批数一起清掉(下一次展开从 `SECTION_ROWS` 重新开始)。
   */
  toggleCollapsed: (key: string, keep?: readonly string[]) => void
  setCollapsed: (key: string, collapsed: boolean, keep?: readonly string[]) => void
  /** 收起期间又出现了该粘住的(跑起来的 / 新建的):只加不删。 */
  keepInCollapsed: (add: Readonly<Record<string, readonly string[]>>) => void
  /**
   * 收着、却没有「收起那一刻」的那些节(重启后从存档里恢复的收展状态):补一个**现在**当基线。
   * 不补的话基线读作 0,「收起之后新建」把整组都算进去 —— 一重启,收起的组里冒出全部会话。
   */
  seedCollapsedAt: (heads: readonly string[]) => void
  /** 这一节多摊一批。 */
  loadMore: (key: string) => void
  rememberDirOrder: (spaceId: string, order: readonly string[]) => void
  setQuery: (query: string) => void
  openSearch: () => void
  closeSearch: () => void
  startRename: (sessionId: string) => void
  stopRename: () => void
  setActive: (id: string | null, focusVisible: boolean) => void
  /**
   * **「把预览卡全收掉」的信号**(2026-10-27)。它是个只增不减的计数:每一行订阅它,
   * 一变就把自己那张卡收起。
   *
   * 为什么不能只靠每行自己的 `active` 变化:鼠标停在 A 上、点了 A 之外的任何地方
   * (另一行、搜框、架子空白),A 的 `active` 是 true → 不变 → 它自己不知道该收;
   * 而停在 A 上点 A 时,行会重渲、指针重新落回来,400ms 后卡片又冒出来。
   * 一个全局信号把「谁让开的」和「什么时候必须收」解耦。
   */
  previewCloseToken: number
  closePreviews: () => void
}

const sameOrder = (a: readonly string[] | undefined, b: readonly string[]) =>
  a !== undefined && a.length === b.length && a.every((path, i) => path === b[i])

export const useSessionSidebarUi = create<SessionSidebarUi>()(
  persist(
    (set, get) => ({
      mode: 'chat',
      lastOpen: { chat: null, coding: null },
      collapsed: {},
      dirOrder: {},
      codingOrder: 'dir',
      query: '',
      searching: false,
      renamingId: null,
      activeId: null,
      focusVisible: false,
      previewCloseToken: 0,
      setMode: (mode) => {
        if (get().mode !== mode) set({ mode, activeId: null, focusVisible: false })
      },
      setCodingOrder: (codingOrder) => {
        if (get().codingOrder !== codingOrder) set({ codingOrder, activeId: null, focusVisible: false })
      },
      rememberOpen: (mode, sessionId) => {
        if (get().lastOpen[mode] !== sessionId) set({ lastOpen: { ...get().lastOpen, [mode]: sessionId } })
      },
      forgetOpen: (sessionId) => {
        const { lastOpen } = get()
        if (lastOpen.chat !== sessionId && lastOpen.coding !== sessionId) return
        set({
          lastOpen: {
            chat: lastOpen.chat === sessionId ? null : lastOpen.chat,
            coding: lastOpen.coding === sessionId ? null : lastOpen.coding,
          },
        })
      },
      kept: {},
      collapsedAt: {},
      more: {},
      toggleCollapsed: (key, keep) => get().setCollapsed(key, !get().collapsed[key], keep),
      setCollapsed: (key, collapsed, keep = []) => {
        const state = get()
        if (Boolean(state.collapsed[key]) === collapsed) return
        const next = { ...state.collapsed }
        const more = { ...state.more }
        const kept = { ...state.kept }
        const collapsedAt = { ...state.collapsedAt }
        if (collapsed) {
          next[key] = true
          kept[key] = [...keep]
          collapsedAt[key] = Date.now()
        } else {
          delete next[key]
          // 展开 = 重来:粘住的那几条与「显示更多」的批数都不再算数。
          delete kept[key]
          delete collapsedAt[key]
        }
        delete more[key]
        set({ collapsed: next, kept, collapsedAt, more })
      },
      keepInCollapsed: (add) => {
        const state = get()
        const kept = { ...state.kept }
        let changed = false
        for (const [key, ids] of Object.entries(add)) {
          if (!state.collapsed[key] || ids.length === 0) continue
          const have = new Set(kept[key] ?? [])
          const fresh = ids.filter((id) => !have.has(id))
          if (fresh.length === 0) continue
          kept[key] = [...(kept[key] ?? []), ...fresh]
          changed = true
        }
        if (changed) set({ kept })
      },
      seedCollapsedAt: (heads) => {
        const collapsedAt = { ...get().collapsedAt }
        const at = Date.now()
        let changed = false
        for (const head of heads) {
          if (!get().collapsed[head] || collapsedAt[head] !== undefined) continue
          collapsedAt[head] = at
          changed = true
        }
        if (changed) set({ collapsedAt })
      },
      loadMore: (key) => set({ more: { ...get().more, [key]: (get().more[key] ?? 0) + 1 } }),
      rememberDirOrder: (spaceId, order) => {
        if (sameOrder(get().dirOrder[spaceId], order)) return
        set({ dirOrder: { ...get().dirOrder, [spaceId]: [...order] } })
      },
      setQuery: (query) => set({ query, activeId: null }),
      openSearch: () => set({ searching: true }),
      closeSearch: () => set({ searching: false }),
      startRename: (sessionId) => {
        set({ renamingId: sessionId })
        // 开的人点名、被开的那一格挂载时自己取走(判词在旧树 `expose/store.startRename` 上,同一条):
        // 弹这张表的菜单卸载时会把焦点结构性地还回去,这一句排在那之后,落点由列表的 `restingTarget` 第一档答 —— 改名框。
        activateScopeAfterCommit('expose', { reason: 'open' })
      },
      stopRename: () => set({ renamingId: null }),
      setActive: (activeId, focusVisible) => set({ activeId, focusVisible }),
      /* 只做个加法:订阅者拿它当「换频道」的号,不关心具体值。 */
      closePreviews: () => set({ previewCloseToken: get().previewCloseToken + 1 }),
    }),
    {
      name: 'onething.session-sidebar',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      // 只落家具;筛选、改名、键盘位每次开场都归位。
      partialize: (s): SidebarFurniture => ({
        mode: s.mode,
        lastOpen: s.lastOpen,
        collapsed: s.collapsed,
        dirOrder: s.dirOrder,
        codingOrder: s.codingOrder,
      }),
      // 存档是不可信输入:按形状归一,认不出的格回缺省。
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<SidebarFurniture>
        const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0
        const collapsed: Record<string, true> = {}
        for (const [key, value] of Object.entries(p.collapsed ?? {})) if (value === true) collapsed[key] = true
        const dirOrder: Record<string, readonly string[]> = {}
        for (const [spaceId, order] of Object.entries(p.dirOrder ?? {})) {
          if (Array.isArray(order)) dirOrder[spaceId] = order.filter(isId)
        }
        return {
          ...current,
          mode: p.mode === 'coding' ? 'coding' : 'chat',
          lastOpen: {
            chat: isId(p.lastOpen?.chat) ? p.lastOpen.chat : null,
            coding: isId(p.lastOpen?.coding) ? p.lastOpen.coding : null,
          },
          collapsed,
          dirOrder,
          codingOrder: CODING_ORDERS.find((one) => one === p.codingOrder) ?? 'dir',
        }
      },
    },
  ),
)
