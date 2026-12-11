import type {
  CreateSessionResponse,
  DeleteSessionResponse,
  GetSessionMessagesPageResponse,
  GetSessionUserMarkersResponse,
  GetSessionsListResponse,
  RenameSessionResponse,
  UpdateSessionPinResponse,
} from '@shared/ipc/chat'
import type { SessionMutationResponse, SessionsCreateRequest } from '@shared/ipc/sessions'
import type { GetSessionSegmentsResponse } from '@shared/ipc/toc'
import type { SessionEventEnvelope } from '@shared/events/envelope'
import type { SessionLifecycleEvent } from '@onething/backend-client/events/session-lifecycle'
import { IPC_CHANNELS } from '@shared/ipc/channels'
import { sessionsRouter } from '@shared/ipc/sessions'

export interface SessionsPort {
  ready(): Promise<unknown>
  listMeta(): Promise<GetSessionsListResponse>
  create(request: SessionsCreateRequest): Promise<CreateSessionResponse>
  updateWorkingDirectory(
    sessionId: string,
    workingDirectory: string | null,
  ): Promise<SessionMutationResponse>
  updatePin(sessionId: string, isPinned: boolean): Promise<UpdateSessionPinResponse>
  rename(sessionId: string, newName: string): Promise<RenameSessionResponse>
  delete(sessionId: string): Promise<DeleteSessionResponse>
  getSegments(sessionId: string): Promise<GetSessionSegmentsResponse>
  getMessagesPage(sessionId: string, limit: number): Promise<GetSessionMessagesPageResponse>
  getUserMarkers(sessionId: string): Promise<GetSessionUserMarkersResponse>
  onSessionEvent(callback: (envelope: SessionEventEnvelope) => void): () => void
  onSessionLifecycle(callback: (event: SessionLifecycleEvent) => void): () => void
}

let port: SessionsPort | undefined

export function configureSessionsPort(next: SessionsPort | undefined): void {
  port = next
}

async function realPort(): Promise<SessionsPort> {
  const [{ onethingClient, whenConnected }, { onSessionLifecycle }] = await Promise.all([
    import('../platform/connection'),
    import('@onething/backend-client/events/session-lifecycle'),
  ])
  const client = await onethingClient()
  const sessionsApi = client.api(sessionsRouter)
  return {
    ready: () => whenConnected(),
    listMeta: () => sessionsApi.listMeta({}),
    getSegments: (sessionId) => sessionsApi.getSegments({ sessionId }),
    getMessagesPage: (sessionId, limit) =>
      sessionsApi.getMessagesPage({ sessionId, limit, anchor: 'tail' }),
    getUserMarkers: (sessionId) => sessionsApi.getUserMarkers({ sessionId }),
    create: (request) => sessionsApi.create(request),
    updateWorkingDirectory: (sessionId, workingDirectory) =>
      sessionsApi.updateWorkingDirectory({ sessionId, workingDirectory }),
    updatePin: (sessionId, isPinned) => sessionsApi.updatePin({ sessionId, isPinned }),
    rename: (sessionId, newName) => sessionsApi.rename({ sessionId, newName }),
    delete: (sessionId) => sessionsApi.delete({ sessionId }),
    onSessionEvent: (callback) => client.events.on(IPC_CHANNELS.SESSION_EVENT, callback),
    onSessionLifecycle: (callback) => onSessionLifecycle(client.events, callback),
  }
}

let pending: Promise<SessionsPort> | undefined

export function sessionsPort(): Promise<SessionsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
