import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { activateScopeAfterCommit } from '../focus/after-commit'
import type { SidebarMode } from './sidebar-model'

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
}

export interface SessionSidebarUi extends SidebarFurniture {
  query: string
  searching: boolean
  renamingId: string | null
  /** 键盘位(树上那一个节点的身份);`null` = 还没用键盘走过。 */
  activeId: string | null
  /** 键盘位的环此刻该不该亮(用键盘走过才亮,指针一点就收)。 */
  focusVisible: boolean
  setMode: (mode: SidebarMode) => void
  rememberOpen: (mode: SidebarMode, sessionId: string) => void
  forgetOpen: (sessionId: string) => void
  toggleCollapsed: (key: string) => void
  setCollapsed: (key: string, collapsed: boolean) => void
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
      query: '',
      searching: false,
      renamingId: null,
      activeId: null,
      focusVisible: false,
      previewCloseToken: 0,
      setMode: (mode) => {
        if (get().mode !== mode) set({ mode, activeId: null, focusVisible: false })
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
      toggleCollapsed: (key) => get().setCollapsed(key, !get().collapsed[key]),
      setCollapsed: (key, collapsed) => {
        const current = get().collapsed
        if (Boolean(current[key]) === collapsed) return
        const next = { ...current }
        if (collapsed) next[key] = true
        else delete next[key]
        set({ collapsed: next })
      },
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
        }
      },
    },
  ),
)
