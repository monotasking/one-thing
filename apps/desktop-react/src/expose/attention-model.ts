import type { SessionStatus } from '@onething/contract/session'
import type { SidebarCard } from '../data/sessions-sidebar'
import { presenceOf } from '../data/session-status'
import { activityOf } from './sidebar-model'

/**
 * **「需要你」那张卡片列哪几条**(2026-12-25 卡片分层,样稿「onething 桌面端改版样稿 · Sessions 侧栏 · 卡片分层」)。
 *
 * 卡片浮在列表上面,只回答一件事:**此刻有哪几条会话要你动手或在跑**。三档,按这个顺序排:
 *  · `permission` —— 等你批准 / 等你回答(最急,人不动它就停着);
 *  · `failed`     —— 上一轮失败,只列最近 `FAILED_WINDOW_MS` 之内的:失败是一句「上一轮」的事实,
 *                    不随时间消失,不设窗口的话一条三周前的失败会永远顶在卡片上;
 *  · `running`    —— 正在跑(最不急,放最后,让人知道它在动)。
 * 同档里新的在前。上一轮被中止不进卡片(行上也不画,2026-11-28 用户「aborted 也不要」)。
 *
 * 纯函数:不读 store、不认识 React。范围(空间、模式)由调用方递进来,与 `chatSections` / `projectRows` 同一条纪律。
 */
export type AttentionKind = 'permission' | 'failed' | 'running'

export interface AttentionItem {
  readonly sessionId: string
  readonly card: SidebarCard
  readonly kind: AttentionKind
  readonly at: number
}

export const FAILED_WINDOW_MS = 24 * 60 * 60 * 1000
/** 卡片最多几条。多出来的仍在列表里(行首画着同一枚状态),卡片只报总数。 */
export const ATTENTION_MAX = 5

const RANK: Readonly<Record<AttentionKind, number>> = { permission: 0, failed: 1, running: 2 }

export function attentionItems(
  cards: Iterable<SidebarCard>,
  statusById: Readonly<Record<string, SessionStatus>>,
  options: { readonly spaceId: string; readonly kinds: ReadonlySet<SidebarCard['kind']>; readonly now: number },
): readonly AttentionItem[] {
  const items: AttentionItem[] = []
  for (const card of cards) {
    if (card.archived || card.spaceId !== options.spaceId || !options.kinds.has(card.kind)) continue
    const presence = presenceOf(statusById[card.id])
    if (!presence || presence.kind === 'aborted') continue
    const at = activityOf(card)
    if (presence.kind === 'failed' && options.now - at > FAILED_WINDOW_MS) continue
    items.push({ sessionId: card.id, card, kind: presence.kind, at })
  }
  return items.sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.at - a.at)
}
