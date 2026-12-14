import type { ContractClient } from '@onething/client-next/client-next-client'
import { ContractError } from '@onething/contract/contract-define'
import { credentialsContract, type CredentialsContract, type CredentialsLockReason as NextLockReason, type CredentialsStatus } from '@onething/contract/credentials'
import type {
  CredentialsLockReason,
  CredentialsStatusPayload,
  SpacesCredentialsStatusResponse,
  SpacesExportCredentialsResponse,
  SpacesImportExportedCredentialsResponse,
} from '@shared/ipc/spaces'
import { currentSpaceId, subscribeCurrentSpace } from '../../workspace/current'
import { messageOf } from '../kernel'
import type { CredentialsPort } from '../credentials-port'
import type { NextStreamFeed } from './session-task-next'
import { nextApi, whenNextConnected } from './next-connection'
import { nextStream } from './next-stream'


const KNOWN_REASONS: Readonly<Partial<Record<NextLockReason, CredentialsLockReason>>> = {
  'key-missing': 'key-missing',
  'keychain-timeout': 'keychain-timeout',
  'keychain-denied': 'keychain-denied',
  'keychain-failed': 'keychain-failed',
}

export function credentialsStatusPayloadOf(status: CredentialsStatus): CredentialsStatusPayload {
  const reason = status.reason ? KNOWN_REASONS[status.reason] : undefined
  return {
    tier: status.keyring,
    state: status.state === 'locked' ? 'locked' : 'ready',
    ...(status.state === 'locked' && reason ? { reason } : {}),
    encryption: status.keyring === 'none' ? 'none' : 'master-key',
  }
}

export function exportFileNameOf(spaceId: string, now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `onething-credentials-${spaceId}-${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}.json`
}

export interface NextCredentialsDeps {
  readonly api: () => Promise<ContractClient<CredentialsContract>>
  readonly stream: () => NextStreamFeed
  readonly ready: () => Promise<unknown>
  readonly spaceId: () => string
  readonly onSpaceChange: (listener: () => void) => () => void
  readonly now: () => Date
}

const DEFAULT_DEPS: NextCredentialsDeps = {
  api: () => nextApi(credentialsContract),
  stream: nextStream,
  ready: whenNextConnected,
  spaceId: currentSpaceId,
  onSpaceChange: (listener) => subscribeCurrentSpace(() => listener()),
  now: () => new Date(),
}

export class NextCredentialsPort implements CredentialsPort {
  readonly #deps: NextCredentialsDeps
  readonly exportOmitsLogins = true
  #tier: CredentialsStatusPayload['tier'] = 'file'

  constructor(deps: NextCredentialsDeps = DEFAULT_DEPS) {
    this.#deps = deps
  }

  ready(): Promise<unknown> {
    return this.#deps.ready()
  }

  async status(): Promise<SpacesCredentialsStatusResponse> {
    try {
      const status = credentialsStatusPayloadOf(await (await this.#deps.api()).queries.status({ spaceId: this.#deps.spaceId() }))
      this.#tier = status.tier
      return { success: true, status }
    } catch (error) {
      return { success: false, error: messageOf(error), ...(error instanceof ContractError ? { code: error.code } : {}) }
    }
  }

  unlock(): Promise<SpacesCredentialsStatusResponse> {
    return this.status()
  }

  async exportCredentials(passphrase: string): Promise<SpacesExportCredentialsResponse> {
    const spaceId = this.#deps.spaceId()
    try {
      const { bundle } = await (await this.#deps.api()).commands.export({ passphrase, spaceId })
      return { success: true, data: bundle, fileName: exportFileNameOf(spaceId, this.#deps.now()) }
    } catch (error) {
      return { success: false, error: messageOf(error), ...(error instanceof ContractError ? { code: error.code } : {}) }
    }
  }

  async importCredentials(passphrase: string, data: string): Promise<SpacesImportExportedCredentialsResponse> {
    try {
      const { imported } = await (await this.#deps.api()).commands.import({ bundle: data, passphrase, spaceId: this.#deps.spaceId() })
      return { success: true, imported }
    } catch (error) {
      const code = error instanceof ContractError ? error.code : undefined
      return { success: false, error: messageOf(error), ...(code ? { code: code === 'CREDENTIALS_BAD_PASSPHRASE' ? 'WRONG_PASSPHRASE' : code } : {}) }
    }
  }

  onLockPush(callback: (status: CredentialsStatusPayload) => void): () => void {
    const stream = this.#deps.stream()
    const mine = (payload: unknown): boolean => (payload as { spaceId?: unknown } | null)?.spaceId === this.#deps.spaceId()
    const requery = (): void => {
      void this.status().then((response) => {
        if (response.success && response.status) callback(response.status)
      })
    }
    const offs = [
      stream.onSignal('credentials.locked', (payload) => {
        if (mine(payload)) requery()
      }),
      stream.onSignal('credentials.unlocked', (payload) => {
        if (mine(payload)) callback({ tier: this.#tier, state: 'ready', encryption: this.#tier === 'none' ? 'none' : 'master-key' })
      }),
      stream.onReady(({ first }) => {
        if (!first) requery()
      }),
      this.#deps.onSpaceChange(requery),
    ]
    return () => {
      for (const off of offs) off()
    }
  }
}
