import { create } from 'zustand'

/**
 * **深链口:把设置页开到某一只扩展的详情**(10-26;任务面「管理定时」那颗钮是第一个调用方)。
 *
 * 扩展页的「列表 / 详情」两屏是页里的本地一格(`ExtensionsPage` 的 `openId`),外面够不着;这里放一格「下一次扩展页挂上(或
 * 已经挂着)时打开谁」,页读到就打开并清掉。它不进持久化 —— 重开设置时落回列表,与在页里点进详情后离开再回来同一个口径。
 *
 * 为什么是单独一只文件而不是 `store.ts` 里多一格:`store.ts` 引页表、页表引扩展页,扩展页再静态引 `store.ts` 就成环,`store.ts`
 * 在模块作用域里读页表的缺省页会撞 TDZ(`extension-panels.tsx` 同一处判词)。所以这一只不引页表,跳页那一句动态 import。
 */
interface ExtensionLinkState {
  readonly extension: string | null
}

export const useExtensionLink = create<ExtensionLinkState>(() => ({ extension: null }))

export function openSettingsExtension(id: string): void {
  useExtensionLink.setState({ extension: id })
  void import('./store').then((m) => m.openSettingsPage('extensions'))
}

/** 扩展页读到之后清掉(只打开一次)。 */
export function takeExtensionLink(): string | null {
  const id = useExtensionLink.getState().extension
  if (id !== null) useExtensionLink.setState({ extension: null })
  return id
}
