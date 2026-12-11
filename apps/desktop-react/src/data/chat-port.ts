import type { PresentedResource } from '@shared/events/session-commands'
import type {
  ListRawSessionEventsResponse,
  ReadSessionBlobResponse,
} from '@shared/ipc/session-events'
import type { SessionCommandEmitResult } from '@shared/ipc/session-command'
import type {
  PermissionGetPendingResponse,
  PermissionResponse,
} from '@shared/ipc/permissions'
import type { SessionEventEnvelope } from '@shared/events/envelope'
import type { SessionStreamPayload } from '@shared/events/envelope'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import { sessionEventsRouter } from '@shared/ipc/session-events'
import { sessionCommandRouter } from '@shared/ipc/session-command'
import { permissionRouter } from '@shared/ipc/permissions'
import { resourcesRouter } from '@shared/ipc/resources'
import { materializePageReferences } from './page-references'
import { materializeFileAttachments } from './file-attachments'
import type { PageResultSlot, SessionTailPage } from './page-results'

export interface ChatPort {
  ready(): Promise<unknown>
  readPage(sessionId: string, query?: { limit?: number; before?: string }): Promise<SessionTailPage>
  readToolResult(sessionId: string, toolCallId: string, slot: PageResultSlot): Promise<unknown>
  listRaw(sessionId: string): Promise<ListRawSessionEventsResponse>
  readBlob(sessionId: string, hash: string): Promise<ReadSessionBlobResponse>
  onSessionEvent(callback: (envelope: SessionEventEnvelope) => void): () => void
  onSessionStream(callback: (payload: SessionStreamPayload) => void): () => void
  onReconnect?(callback: () => void): () => void
  sendMessage(
    sessionId: string,
    content: string,
    messageId?: string,
    files?: readonly File[],
    presented?: readonly PresentedResource[],
  ): Promise<SessionCommandEmitResult>
  abort(sessionId: string): Promise<SessionCommandEmitResult>
  retryMessage(sessionId: string, messageId: string): Promise<SessionCommandEmitResult>
  listPendingPermissions(sessionId: string): Promise<PermissionGetPendingResponse>
  respondPermission(
    sessionId: string,
    toolCallId: string,
    decision: PermissionResponse,
  ): Promise<SessionCommandEmitResult>
}

let port: ChatPort | undefined

export function configureChatPort(next: ChatPort | undefined): void {
  port = next
}

async function realPort(): Promise<ChatPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const sessionEventsApi = client.api(sessionEventsRouter)
  const sessionCommands = client.api(sessionCommandRouter)
  const permissionApi = client.api(permissionRouter)
  const resources = client.api(resourcesRouter)

  async function readSession(sessionId: string, name: string, query?: Record<string, unknown>): Promise<unknown> {
    const view = await resources.read({
      ref: `session:${sessionId}`,
      name,
      ...(query ? { query } : {}),
    })
    if (view.kind === 'ok') return view.value
    throw new Error(
      view.kind === 'failed' ? view.error.message : view.kind === 'denied' ? view.reason : view.message,
    )
  }
  const { SESSION_COMMAND_TYPES } = await import('@shared/events/session-commands')
  return {
    ready: () => whenConnected(),
    readPage: async (sessionId, query) =>
      await readSession(sessionId, 'page', query as Record<string, unknown> | undefined) as SessionTailPage,
    readToolResult: async (sessionId, toolCallId, slot) => {
      const answer = await readSession(sessionId, 'toolResult', { toolCallId, slot }) as
        { found?: boolean; value?: unknown } | undefined
      return answer?.found ? answer.value : undefined
    },
    listRaw: (sessionId) => sessionEventsApi.listRaw({ sessionId }),
    readBlob: (sessionId, hash) => sessionEventsApi.readBlob({ sessionId, hash }),
    onSessionEvent: (callback) => client.events.on(IPC_CHANNELS.SESSION_EVENT, callback),
    onSessionStream: (callback) => client.events.on(IPC_CHANNELS.SESSION_STREAM, callback),
    onReconnect: (callback) => {
      let interrupted = client.events.status() === 'reconnecting'
      return client.events.onStatusChange(status => {
        if (status === 'reconnecting') interrupted = true
        else if (interrupted && (status === 'connecting' || status === 'live')) {
          interrupted = false
          callback()
        }
      })
    },
    sendMessage: async (sessionId, content, messageId, files, presented) => {
      const [{ text, attachments: pageAttachments }, fileAttachments] = await Promise.all([
        materializePageReferences(content),
        files?.length ? materializeFileAttachments(files) : Promise.resolve([]),
      ])
      const attachments = [...fileAttachments, ...pageAttachments]
      return sessionCommands.emit({
        sessionId,
        command: {
          type: SESSION_COMMAND_TYPES.SEND_MESSAGE,
          content: text,
          ...(messageId ? { messageId } : {}),
          ...(attachments.length > 0 ? { attachments } : {}),
          ...(presented?.length ? { presented: [...presented] } : {}),
        },
      })
    },
    abort: (sessionId) =>
      sessionCommands.emit({
        sessionId,
        command: { type: SESSION_COMMAND_TYPES.ABORT },
      }),
    retryMessage: (sessionId, messageId) =>
      sessionCommands.emit({
        sessionId,
        command: { type: SESSION_COMMAND_TYPES.RETRY_MESSAGE, messageId },
      }),
    listPendingPermissions: (sessionId) => permissionApi.getPending({ sessionId }),
    respondPermission: (sessionId, toolCallId, decision) =>
      sessionCommands.emit({
        sessionId,
        command: { type: SESSION_COMMAND_TYPES.PERMISSION_RESPOND, toolCallId, decision },
      }),
  }
}

let pending: Promise<ChatPort> | undefined

export function chatPort(): Promise<ChatPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
