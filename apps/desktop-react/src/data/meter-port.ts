import { sessionsRouter, type GetSessionTokenUsageResponse } from '@shared/ipc/sessions'
import { usageRouter, type GetSessionUsageResponse, type GetUsageSummaryResponse } from '@shared/ipc/usage'
import { providersRouter, type ProviderQuotaRequest, type ProviderQuotaResponse } from '@shared/ipc/providers'
import type { ProviderQuotaPushPayload } from '@shared/contracts/quota'
import { quotaPushOfFrame } from './provider-settings-port'

export interface MeterPort {
  ready(): Promise<unknown>
  getSessionUsage(sessionId: string): Promise<GetSessionUsageResponse>
  getTokenUsage(sessionId: string): Promise<GetSessionTokenUsageResponse>
  getQuota(request: ProviderQuotaRequest): Promise<ProviderQuotaResponse>
  getMonthlyUsage(): Promise<GetUsageSummaryResponse>
  onQuotaPush(callback: (push: ProviderQuotaPushPayload) => void): () => void
}

let port: MeterPort | undefined

export function configureMeterPort(next: MeterPort | undefined): void {
  port = next
}

async function realPort(): Promise<MeterPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const usageApi = client.api(usageRouter)
  const sessionsApi = client.api(sessionsRouter)
  const providersApi = client.api(providersRouter)
  return {
    ready: () => whenConnected(),
    getSessionUsage: (sessionId) => usageApi.getSession({ sessionId }),
    getTokenUsage: (sessionId) => sessionsApi.getTokenUsage({ sessionId }),
    getQuota: (request) => providersApi.quota(request),
    getMonthlyUsage: () => usageApi.getSummary({ granularity: 'month', count: 1 }),
    onQuotaPush: (callback) =>
      client.events.onAny((frame) => {
        const push = quotaPushOfFrame(frame.name, frame.data)
        if (push) callback(push)
      }),
  }
}

let pending: Promise<MeterPort> | undefined

export function meterPort(): Promise<MeterPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
