import {
  modelsRouter,
  providersRouter,
  type GetProvidersResponse,
  type ListDialectsResponse,
  type ProbeCustomProviderRequest,
  type ProbeCustomProviderResponse,
  type ModelManualEditRequest,
  type ModelManualEditResponse,
  type ModelsListResponse,
  type ProviderQuotaRequest,
  type ProviderQuotaResponse,
} from '@shared/ipc/providers'
import type { ProviderQuota, ProviderQuotaPushPayload } from '@shared/contracts/quota'
import { oauthRouter } from '@shared/ipc/oauth'
import type {
  OAuthCallbackRequest,
  OAuthCallbackResponse,
  OAuthCancelRequest,
  OAuthCancelResponse,
  OAuthFlowEventPayload,
  OAuthFlowPhase,
  OAuthLogoutRequest,
  OAuthLogoutResponse,
  OAuthStartRequest,
  OAuthStartResponse,
  OAuthStatusRequest,
  OAuthStatusResponse,
} from '@shared/ipc/oauth'
import {
  settingsRouter,
  type AppSettings,
  type GetSettingsResponse,
  type SaveSettingsResponse,
} from '@shared/ipc/settings'
import { spacesRouter } from '@shared/ipc/spaces'
import type {
  SpacesClearCredentialRequest,
  SpacesClearCredentialResponse,
  SpacesGetCredentialsResponse,
  SpacesGetProviderSettingsResponse,
  SpacesSetCredentialPoolRequest,
  SpacesSetCredentialPoolResponse,
  SpacesSetCredentialRequest,
  SpacesSetCredentialResponse,
  SpacesSetProviderSettingsRequest,
  SpacesSetProviderSettingsResponse,
} from '@shared/ipc/spaces'

export interface ProviderSettingsPort {
  ready(): Promise<unknown>
  listProviders(): Promise<GetProvidersResponse>
  listDialects(): Promise<ListDialectsResponse>
  probeCustom(request: ProbeCustomProviderRequest): Promise<ProbeCustomProviderResponse>
  listModels(providerId: string, forceRefresh?: boolean, spaceId?: string): Promise<ModelsListResponse>
  addManualModel(request: ModelManualEditRequest): Promise<ModelManualEditResponse>
  removeManualModel(request: ModelManualEditRequest): Promise<ModelManualEditResponse>
  readSettings(): Promise<GetSettingsResponse>
  saveSettings(settings: AppSettings): Promise<SaveSettingsResponse>
  readProviderSettings(spaceId: string): Promise<SpacesGetProviderSettingsResponse>
  writeProviderSettings(
    request: SpacesSetProviderSettingsRequest,
  ): Promise<SpacesSetProviderSettingsResponse>
  readCredentials(spaceId: string): Promise<SpacesGetCredentialsResponse>
  setCredential(request: SpacesSetCredentialRequest): Promise<SpacesSetCredentialResponse>

  setCredentialPool(
    request: SpacesSetCredentialPoolRequest,
  ): Promise<SpacesSetCredentialPoolResponse>
  clearCredential(request: SpacesClearCredentialRequest): Promise<SpacesClearCredentialResponse>

  oauthStatus(request: OAuthStatusRequest): Promise<OAuthStatusResponse>
  oauthStart(request: OAuthStartRequest): Promise<OAuthStartResponse>
  oauthCallback(request: OAuthCallbackRequest): Promise<OAuthCallbackResponse>
  oauthLogout(request: OAuthLogoutRequest): Promise<OAuthLogoutResponse>
  oauthCancel(request: OAuthCancelRequest): Promise<OAuthCancelResponse>
  onOAuthPush(callback: (push: OAuthPush) => void): () => void

  getProviderQuota(request: ProviderQuotaRequest): Promise<ProviderQuotaResponse>
  onQuotaPush(callback: (push: ProviderQuotaPushPayload) => void): () => void
}

const QUOTA_KINDS: ReadonlySet<ProviderQuota['kind']> = new Set(['balance', 'windows', 'unsupported', 'error'])

export function quotaPushOfFrame(name: string, data: unknown): ProviderQuotaPushPayload | null {
  if (name !== 'provider:quota' || !data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  if (typeof record.providerId !== 'string') return null
  const quota = record.quota as ProviderQuota | undefined
  if (!quota || typeof quota !== 'object' || !QUOTA_KINDS.has(quota.kind)) return null
  if (quota.kind === 'windows' && !Array.isArray(quota.windows)) return null
  if (quota.kind === 'balance' && typeof quota.available !== 'number') return null
  return {
    providerId: record.providerId,
    ...(typeof record.credentialId === 'string' ? { credentialId: record.credentialId } : {}),
    quota,
  }
}

export type OAuthPush =
  | { type: 'flow'; event: OAuthFlowEventPayload }
  | { type: 'token-expired'; providerId: string; error?: string }

const FLOW_PHASES: ReadonlySet<OAuthFlowPhase> = new Set(['pending', 'completed', 'failed', 'expired', 'cancelled'])

export function oauthPushOfFrame(name: string, data: unknown): OAuthPush | null {
  if (!data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  if (typeof record.providerId !== 'string') return null
  const error = typeof record.error === 'string' ? record.error : undefined
  if (name === 'oauth:flow') {
    if (typeof record.flowId !== 'string') return null
    if (!FLOW_PHASES.has(record.phase as OAuthFlowPhase)) return null
    return {
      type: 'flow',
      event: {
        providerId: record.providerId,
        flowId: record.flowId,
        phase: record.phase as OAuthFlowPhase,
        ...(error ? { error } : {}),
      },
    }
  }
  if (name === 'oauth:token-expired') {
    return { type: 'token-expired', providerId: record.providerId, ...(error ? { error } : {}) }
  }
  return null
}

let port: ProviderSettingsPort | undefined

export function configureProviderSettingsPort(next: ProviderSettingsPort | undefined): void {
  port = next
}

async function realPort(): Promise<ProviderSettingsPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const providersApi = client.api(providersRouter)
  const modelsApi = client.api(modelsRouter)
  const settingsApi = client.api(settingsRouter)
  const spacesApi = client.api(spacesRouter)
  const oauthApi = client.api(oauthRouter)
  return {
    ready: () => whenConnected(),
    listProviders: () => providersApi.list({}),
    listDialects: () => providersApi.listDialects({}),
    probeCustom: (request) => providersApi.probeCustom(request),
    listModels: (providerId, forceRefresh, spaceId) =>
      modelsApi.getWithCapabilities({
        providerId,
        ...(forceRefresh ? { forceRefresh } : {}),
        ...(spaceId ? { spaceId } : {}),
      }),
    addManualModel: (request) => modelsApi.addManual(request),
    removeManualModel: (request) => modelsApi.removeManual(request),
    readSettings: () => settingsApi.getSettings({}),
    saveSettings: (settings) => settingsApi.saveSettings(settings),
    readProviderSettings: (spaceId) => spacesApi.getProviderSettings({ id: spaceId }),
    writeProviderSettings: (request) => spacesApi.setProviderSettings(request),
    readCredentials: (spaceId) => spacesApi.getCredentials({ id: spaceId }),
    setCredential: (request) => spacesApi.setCredential(request),
    setCredentialPool: (request) => spacesApi.setCredentialPool(request),
    clearCredential: (request) => spacesApi.clearCredential(request),
    oauthStatus: (request) => oauthApi.status(request),
    oauthStart: (request) => oauthApi.start(request),
    oauthCallback: (request) => oauthApi.callback(request),
    oauthLogout: (request) => oauthApi.logout(request),
    oauthCancel: (request) => oauthApi.cancel(request),
    onOAuthPush: (callback) =>
      client.events.onAny((frame) => {
        const push = oauthPushOfFrame(frame.name, frame.data)
        if (push) callback(push)
      }),
    getProviderQuota: (request) => providersApi.quota(request),
    onQuotaPush: (callback) =>
      client.events.onAny((frame) => {
        const push = quotaPushOfFrame(frame.name, frame.data)
        if (push) callback(push)
      }),
  }
}

let pending: Promise<ProviderSettingsPort> | undefined

export function providerSettingsPort(): Promise<ProviderSettingsPort> {
  if (port) return Promise.resolve(port)
  pending ??= realPort()
  return pending
}
