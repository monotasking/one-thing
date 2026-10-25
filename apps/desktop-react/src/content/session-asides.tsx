import type { ComponentType, ReactNode } from 'react'
import s from './session-asides.module.css'

/**
 * **会话叶旁边的东西:能力自述、会话叶读表**(S4-b 笔 5b 立)。
 *
 * 项目视图要在会话叶里多两样:项目会话的聊天右边一列看板,线程会话的聊天顶上一条「← 项目名 | T3 标题」。会话叶
 * (`content/kinds/session.tsx`)不该认识「项目」「线程」—— 那是按能力枚举,下一样要挂在会话旁边的东西又得改它。
 * 所以这里是一张表:每样东西自己登记一行(放在顶上还是右边、这条会话要不要它、画什么),会话叶只读表、摆位置。
 * 登记在 `content/session-asides-index.ts`(一行一样)。
 *
 * ── 两个判据分开 ─────────────────────────────────────────────────────────
 *  · `available()`:**这一程**有没有这样东西(新会话列表只在新后端下有 → 旧后端下项目视图整格不在场)。它是一程里
 *    不变的事实,决定会话叶要不要多包一层;一样都没有时会话叶的 DOM 与从前逐字相同(开关关着时界面逐字不变)。
 *  · `useShown(sessionId)`:**这条会话**要不要它(是项目 / 是线程)。它会变(卡片拉到之前答不出),所以那一层包装
 *    只看 `available`,不看它 —— 卡片一到就换结构会把整片聊天区重挂一遍。
 */

export type SessionAsidePlace = 'top' | 'side'

export interface SessionAside {
  readonly id: string
  readonly place: SessionAsidePlace
  readonly available: () => boolean
  /** 这条会话要不要它。**是一只 hook**(订数据,变了重渲):每一行在每次渲染里都被调,次序随表固定。 */
  readonly useShown: (sessionId: string) => boolean
  readonly Component: ComponentType<{ readonly sessionId: string }>
  /**
   * 这样东西在叶檐右端的开关(可选;10-25 方案一:项目会话顶带右端那枚「看板」钮)。只在 `useShown` 答 true 时画,
   * 画在会话叶自述的 `ContentKind.accessory` 那一格里(`SessionAsideToggles`)—— 叶与会话叶都不认识它是什么。
   */
  readonly Toggle?: ComponentType<{ readonly sessionId: string }>
}

/** 登记表(一个 `const` 持有器;import 不做事,登记由 `session-asides-index.ts` 一行一样地做)。 */
const registry: SessionAside[] = []

/** 登记一样;交回撤销(HMR 换掉登记的那只模块时用)。同 id 再登记 = 换掉旧的那一行。 */
export function registerSessionAside(aside: SessionAside): () => void {
  const at = registry.findIndex((one) => one.id === aside.id)
  if (at >= 0) registry.splice(at, 1, aside)
  else registry.push(aside)
  return () => {
    const index = registry.indexOf(aside)
    if (index >= 0) registry.splice(index, 1)
  }
}

/** 一样东西:调它的 hook,要就画。 */
function AsideSlot({ aside, sessionId }: { aside: SessionAside; sessionId: string }) {
  const shown = aside.useShown(sessionId)
  return shown ? <aside.Component sessionId={sessionId} /> : null
}

/** 一样东西的檐上开关:调它的 hook,要就画。 */
function ToggleSlot({ aside, sessionId }: { aside: SessionAside & { Toggle: ComponentType<{ readonly sessionId: string }> }; sessionId: string }) {
  const shown = aside.useShown(sessionId)
  return shown ? <aside.Toggle sessionId={sessionId} /> : null
}

/**
 * 会话叶在叶檐右端挂的那几样(`ContentKind.accessory` 的落点):这一程登记了开关的那几样,各自按 `useShown` 画。
 * 一样都没有时什么都不画(旧后端下顶带与从前逐字相同)。
 */
export function SessionAsideToggles({ sessionId }: { sessionId: string }) {
  const present = registry.filter(
    (aside): aside is SessionAside & { Toggle: ComponentType<{ readonly sessionId: string }> } =>
      aside.Toggle !== undefined && aside.available(),
  )
  if (present.length === 0) return null
  return (
    <>
      {present.map((aside) => (
        <ToggleSlot key={aside.id} aside={aside} sessionId={sessionId} />
      ))}
    </>
  )
}

/**
 * 会话叶的外框:这一程一样会话旁的东西都没有时**原样交回** `children`(旧后端下会话叶一个 DOM 都不多);有就包一层 ——
 * 顶上那几样一条一条排、下面一行是聊天区加右边那几样。
 */
export function SessionAsideFrame({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const present = registry.filter((aside) => aside.available())
  if (present.length === 0) return <>{children}</>
  return (
    <div className={s.frame} data-session-aside-frame="">
      {present
        .filter((aside) => aside.place === 'top')
        .map((aside) => (
          <AsideSlot key={aside.id} aside={aside} sessionId={sessionId} />
        ))}
      <div className={s.row}>
        <div className={s.main}>{children}</div>
        {present
          .filter((aside) => aside.place === 'side')
          .map((aside) => (
            <AsideSlot key={aside.id} aside={aside} sessionId={sessionId} />
          ))}
      </div>
    </div>
  )
}
