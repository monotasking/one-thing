import { create } from 'zustand'
import { activateScopeAfterCommit } from '../../focus/after-commit'

/**
 * **「上下文明细」抽屉开没开,一条会话一份**(10-26)。写的人只有三处:输入框读数环的「明细」、抽屉自己的收起钮与 Esc、
 * 项目抽屉在同一条会话里打开(右边一次只开一条抽屉,判词在 `SessionContextDrawer.tsx`)。
 *
 * 它只活在内存里:这是「此刻在看」的事,不是观看偏好 —— 重开应用回到收着,不记。没开过的会话不占一格。
 */

interface SessionContextDrawerStore {
  /** 开着的那几条会话。 */
  readonly open: ReadonlySet<string>
}

export const useSessionContextDrawerStore = create<SessionContextDrawerStore>()(() => ({ open: new Set<string>() }))

function setOpen(sessionId: string, open: boolean): void {
  const current = useSessionContextDrawerStore.getState().open
  if (current.has(sessionId) === open) return
  const next = new Set(current)
  if (open) next.add(sessionId)
  else next.delete(sessionId)
  useSessionContextDrawerStore.setState({ open: next })
}

/** 这条会话的抽屉开着没有。 */
export function useSessionContextOpen(sessionId: string): boolean {
  return useSessionContextDrawerStore((state) => state.open.has(sessionId))
}

/** 打开(打开什么,焦点进什么:落点由抽屉自己答,排在 React 提交之后)。 */
export function openSessionContext(sessionId: string): void {
  setOpen(sessionId, true)
  activateScopeAfterCommit('sessionContext', { owner: sessionId })
}

/** 收起(焦点由响应链结构性地还给打开它之前那一处)。 */
export function closeSessionContext(sessionId: string): void {
  setOpen(sessionId, false)
}

/** Esc:开着就收起、答 true;收着答 false,交给外层。 */
export function escapeSessionContext(sessionId: string): boolean {
  if (!useSessionContextDrawerStore.getState().open.has(sessionId)) return false
  closeSessionContext(sessionId)
  return true
}

/** **HMR 退役**:开着的那几格是这个模块实例的状态。 */
if (import.meta.hot) import.meta.hot.dispose(() => useSessionContextDrawerStore.setState({ open: new Set<string>() }))
