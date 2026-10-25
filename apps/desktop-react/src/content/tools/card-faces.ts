import type { ComponentType } from 'react'
import type { BlockCtx } from '../blocks/registry'
import type { ToolCardModel } from '../model/segments'

/**
 * **一族工具调用自带的那张卡面**(10-25 方案一:项目主聊天里「开了线程」那张卡)。
 *
 * 呈现器表(`presenter.ts`)回答「一次调用画成哪一行」;这一张回答「这一族连着来的几次调用,整张卡画成什么样」。
 * 绝大多数工具不登记 —— 它们就是 `ToolCard` 那一张。登记了的那一族:呈现器自述 `face`(数据,一个名字),归组时
 * 族一换就断卡(`assemble/group.ts`),于是一张卡里只有这一族;卡的模型带上那个名字(`ToolCardModel.face`),
 * 工具卡段(`segments/kinds/tool-group.ts`)按名字到这里查组件,查不到就照旧画 `ToolCard`。
 *
 * ── 为什么卡面是组件而呈现器只交名字 ───────────────────────────────────────
 * 「presenter 不产出组件,产出模型」那条铁律不动:模型要可序列化、能缓存。卡面是**渲染层**的登记,而且它要读的
 * 东西(线程此刻的状态、抽屉正在看哪一个)不在调用的事实里,只有画的那一刻才问得到。所以名字进模型,组件进这张表。
 *
 * ── 谁登记 ───────────────────────────────────────────────────────────────
 * 认得那一族的功能自己(线程那一族由项目视图在 `expose/components/project-asides.tsx` 登记一行);这只文件与工具卡
 * 一个功能名都不认识。同名再登记 = 换掉旧的那一格(热更)。交回撤销。
 */
export interface ToolCardFaceProps {
  readonly card: ToolCardModel
  readonly ctx: BlockCtx
}

const FACES = new Map<string, ComponentType<ToolCardFaceProps>>()

export function registerToolCardFace(face: string, View: ComponentType<ToolCardFaceProps>): () => void {
  FACES.set(face, View)
  return () => {
    if (FACES.get(face) === View) FACES.delete(face)
  }
}

/** 这张卡有没有自己的卡面(没有 = 画 `ToolCard`)。 */
export function toolCardFaceOf(face: string | undefined): ComponentType<ToolCardFaceProps> | undefined {
  return face === undefined ? undefined : FACES.get(face)
}
