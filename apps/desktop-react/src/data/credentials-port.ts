import { spacesRouter } from '@shared/ipc/spaces'
import { chooseBackend } from './backends'
import { NextCredentialsPort } from './next/credentials-next'
import type {
  CredentialsKeyringTier,
  CredentialsLockReason,
  CredentialsStatusPayload,
  SpacesCredentialsStatusResponse,
  SpacesExportCredentialsResponse,
  SpacesImportExportedCredentialsResponse,
  SpacesUnlockCredentialsResponse,
} from '@shared/ipc/spaces'

export interface CredentialsPort {
  ready(): Promise<unknown>
  status(): Promise<SpacesCredentialsStatusResponse>
  unlock(): Promise<SpacesUnlockCredentialsResponse>
  exportCredentials(passphrase: string): Promise<SpacesExportCredentialsResponse>
  importCredentials(passphrase: string, data: string): Promise<SpacesImportExportedCredentialsResponse>
  onLockPush(callback: (status: CredentialsStatusPayload) => void): () => void
  readonly exportOmitsLogins?: boolean
}

const TIERS: ReadonlySet<CredentialsKeyringTier> = new Set(['keychain', 'file', 'none'])
const STATES: ReadonlySet<CredentialsStatusPayload['state']> = new Set(['ready', 'loading', 'locked'])
const REASONS: ReadonlySet<CredentialsLockReason> = new Set([
  'keychain-timeout',
  'keychain-denied',
  'key-missing',
  'keychain-failed',
  'legacy-safestorage',
  'loading',
])

export function credentialsStatusOf(data: unknown): CredentialsStatusPayload | null {
  if (!data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  const tier = record.tier as CredentialsKeyringTier
  const state = record.state as CredentialsStatusPayload['state']
  if (!TIERS.has(tier) || !STATES.has(state)) return null
  const reason = REASONS.has(record.reason as CredentialsLockReason) ? (record.reason as CredentialsLockReason) : undefined
  return {
    tier,
    state,
    ...(reason ? { reason } : {}),
    encryption: tier === 'none' ? 'none' : 'master-key',
  }
}

export function credentialsLockPushOfFrame(name: string, data: unknown): CredentialsStatusPayload | null {
  return name === 'credentials:locked' ? credentialsStatusOf(data) : null
}

let port: CredentialsPort | undefined

export function configureCredentialsPort(next: CredentialsPort | undefined): void {
  port = next
}

type ConnectCredentialsPort = () => Promise<CredentialsPort>
const legacyCredentials = (): ConnectCredentialsPort => realPort
const nextCredentials = (): ConnectCredentialsPort => async () => new NextCredentialsPort()

async function realPort(): Promise<CredentialsPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const spacesApi = client.api(spacesRouter)
  return {
    ready: () => whenConnected(),
    status: () => spacesApi.credentialsStatus({}),
    unlock: () => spacesApi.unlockCredentials({}),
    exportCredentials: (passphrase) => spacesApi.exportCredentials({ passphrase }),
    importCredentials: (passphrase, data) => spacesApi.importExportedCredentials({ passphrase, data }),
    onLockPush: (callback) =>
      client.events.onAny((frame) => {
        const status = credentialsLockPushOfFrame(frame.name, frame.data)
        if (status) callback(status)
      }),
  }
}

let pending: Promise<CredentialsPort> | undefined

export function credentialsPort(): Promise<CredentialsPort> {
  if (port) return Promise.resolve(port)
  pending ??= chooseBackend({ legacy: legacyCredentials, next: nextCredentials })()
  return pending
}
