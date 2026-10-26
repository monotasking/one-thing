import type { ComposerStrip, StripBarModel } from '../strip'
import { useBackendHas } from '../../platform/backend-capabilities'
import { statusStrip } from './status'
import { agentStrip } from './agent'
import { backgroundStrip } from './background'

/**
 * 输入框顶条的登记表。**顺序固定**:每条的 `useBar` 是 hook,Composer 每次渲染按这张表的
 * 顺序逐条调用 —— 表是模块级常量、运行时不增不减,hook 的调用次序因此恒定。
 */
export const COMPOSER_STRIPS: readonly ComposerStrip[] = [statusStrip, agentStrip, backgroundStrip]
  .slice()
  .sort((a, b) => a.order - b.order)

export function findComposerStrip(id: string): ComposerStrip | undefined {
  return COMPOSER_STRIPS.find((strip) => strip.id === id)
}

/**
 * 逐条问一遍「此刻出不出现」。只在 Composer 顶层调用。连着的后端没挂某一条要的契约(`ComposerStrip.requires`,
 * S4-b 笔 12)时那一条的答案当 null —— 它的 hook 照调,次序不变。
 */
export function useComposerStripBars(sessionId: string): { strip: ComposerStrip; bar: StripBarModel | null }[] {
  const backendHas = useBackendHas()
  // 表是常量、顺序恒定,循环里调 hook 的次序每次渲染都一样(rules-of-hooks 要防的正是次序会变)。
  return COMPOSER_STRIPS.map((strip) => {
    const bar = strip.useBar(sessionId)
    return { strip, bar: backendHas(strip.requires) ? bar : null }
  })
}
