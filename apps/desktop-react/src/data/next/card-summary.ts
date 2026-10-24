import type { SessionCard } from '@onething/contract/session'
import { normalizeWorkingDirectory } from '../../expose/projection'
import type { SessionSummary } from '../../expose/types'
import { DEFAULT_SPACE_ID } from '../../workspace/types'

/**
 * **新后端的会话卡片 → 壳的列表事实**(S4-b 笔 2,纯函数)。
 *
 * 笔 2 是「借旧列表」:新会话列表(§5)要到笔 5,在那之前旧的那棵树原样吃新后端的数据,所以
 * 这里把 `SessionCard` 换成旧树认的 `SessionSummary`。逐格的取舍:
 *
 *  · `workspaceId` ← `spaceId`。这一格就是壳判「这条会话属不属于当前空间」的那一格
 *    (`expose/projection.sessionBelongsToSpace`),新后端的缺省空间 id 与壳的缺省同为 `default`;
 *  · `kind` 恒为 `chat`:壳的 `SessionKind` 说的是协作房间那几种形(已退役),新后端的
 *    chat / coding / project 在旧树上都是一行普通会话;
 *  · `projectId` ← 工作目录(与旧投影同一条归一),于是编程会话照旧按目录归组;
 *  · `roomId` 恒 null:线程不挂到项目行下面(侧栏不出线程是笔 5 的新列表的事);
 *  · 预览行、摘要、消息数一律诚实地空(U54 ④:卡片只有标题与时间);
 *  · 没有标题的会话(新建还没起标题)给空串,不编一个名字;
 *  · 时间取 `updatedAt`,没有就 `createdAt`,都没有是 0。
 */
export function cardToSummary(card: SessionCard): SessionSummary {
  return {
    id: card.id,
    title: card.title ?? '',
    kind: 'chat',
    isPinned: card.pinned,
    roomId: null,
    projectId: normalizeWorkingDirectory(card.workdir ?? undefined),
    preview: '',
    digest: null,
    messageCount: null,
    updatedAt: card.updatedAt ?? card.createdAt ?? 0,
    model: card.modelId,
    provider: card.providerId,
    agentId: null,
    workspaceId: card.spaceId || DEFAULT_SPACE_ID,
  }
}
