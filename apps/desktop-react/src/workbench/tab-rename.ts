import { create } from 'zustand'

/**
 * **「哪一片叶的哪一格此刻在原地改名」那一格事实**(2026-10-09,正本
 * `docs/session-strip-2026-10.md`)。
 *
 * 与 `leaf-menu` 同一条判例:开它的人(点一下身份格的名字 —— 10-25 起接替那颗 ⋯ ——、叶动作组那张右键表)
 * 与画它的人(`LeafStrip` 那只原地输入框)在顶栏这一档是两兄弟,够不着彼此的 setState。
 *
 * ── `start` 晚一帧落 ────────────────────────────────────────────────────────
 * 右键表那个开口是**菜单里的一项**。点下去那一拍菜单卸载,响应链会在一拍微任务里把焦点
 * 结构性地还给开菜单之前的那个元素(`focus/registry` 的归还,§4.5 规则 5);而输入框
 * 与标签条在同一个作用域里,「这一拍别人接管了键盘 → 归还作废」那条判据不成立 ——
 * 输入框挂上、自己 focus 之后,归还照跑,焦点被拽回标签上(病历与 `expose/components/
 * SessionRename.tsx` 文件头那一段同型)。所以开框排在下一帧:那时归还早就跑完了,
 * 输入框挂上之后自己 focus + 全选,就是最后一句话。
 * 点名字那个开口也走同一帧:按下那一拍标签条已经把焦点送进了内容(按下即激活,`LeafStrip.useSelectIntoContent`),
 * 晚一帧开框,输入框就是那之后的最后一句话。
 */
interface TabRenameStore {
  leafId: string | null
  tabId: string | null
  start(leafId: string, tabId: string): void
  stop(): void
}

export const useTabRename = create<TabRenameStore>()((set) => ({
  leafId: null,
  tabId: null,
  start: (leafId, tabId) => {
    requestAnimationFrame(() => set({ leafId, tabId }))
  },
  stop: () => set({ leafId: null, tabId: null }),
}))

/** 这片叶此刻在改名的那一格(没有 = null)。 */
export function useRenamingTab(leafId: string | undefined): string | null {
  return useTabRename((st) => (leafId && st.leafId === leafId ? st.tabId : null))
}

if (import.meta.hot) import.meta.hot.dispose(() => useTabRename.setState({ leafId: null, tabId: null }))
