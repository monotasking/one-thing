import type { SessionCard } from '@onething/contract/session'
import { isTitlePending } from '../../expose/components/session-title'
import { normalizeWorkingDirectory } from '../../expose/projection'
import type { SessionSummary } from '../../expose/types'
import { DEFAULT_SPACE_ID } from '../../workspace/types'

export function cardToSummary(card: SessionCard): SessionSummary {
  return {
    id: card.id,
    title: card.title ?? '',
    ...(isTitlePending(card) ? { titlePending: true } : {}),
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
