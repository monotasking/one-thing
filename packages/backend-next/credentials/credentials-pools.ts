import { promises as fs } from 'node:fs'
import { ContractError } from '@onething/contract/contract-define'
import type { CredentialCard, CredentialFault, CredentialsKeyring, CredentialsStatus } from '@onething/contract/credentials'
import { DEFAULT_SPACE_ID } from '@onething/contract/spaces'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import type { SignalBus } from '@onething/backend-next/signal'
import type { Storage } from '@onething/backend-next/storage'
import { parseJsonOrNull, type ProviderEntry } from './credentials-entry.js'
import type { KeychainOptions } from './credentials-keychain.js'
import { MasterKey, resolveCredentialsKeyring } from './credentials-master-key.js'
import { CredentialsPool, type CredentialPatch, type CredentialsListener } from './credentials-pool.js'

export interface CredentialsPoolsOptions {
  readonly storage: Storage
  readonly signals: SignalBus
  readonly clock: Clock
  readonly log: Logger
  readonly keyring?: CredentialsKeyring
  readonly keychain?: KeychainOptions
}

const POOL_FILE = 'credentials.json'

export class CredentialsPools {
  readonly keyring: CredentialsKeyring
  private readonly masterKey: MasterKey | null
  private readonly root: CredentialsPool
  private readonly spaces = new Map<string, CredentialsPool>()

  constructor(private readonly options: CredentialsPoolsOptions) {
    this.keyring = options.keyring ?? resolveCredentialsKeyring(process.env, process.platform)
    this.masterKey = this.keyring === 'none'
      ? null
      : new MasterKey({
        keyring: this.keyring, storage: options.storage, sealedPoolsExist: () => this.sealedPoolsExist(),
        ...(options.keychain === undefined ? {} : { keychain: options.keychain }),
      })
    this.root = this.pool(DEFAULT_SPACE_ID, options.storage.pathOf(POOL_FILE))
  }

  of(spaceId: string): CredentialsPool {
    if (spaceId === DEFAULT_SPACE_ID) return this.root
    const pool = this.spaces.get(spaceId)
    if (pool === undefined) throw new ContractError('SPACE_NOT_FOUND', `空间 ${spaceId} 的凭证池没有打开:它不在空间清单里,或正在删`)
    return pool
  }

  forProvider(spaceId: string, providerId: string): Promise<readonly ProviderEntry[]> {
    return this.of(spaceId).forProvider(providerId)
  }

  ranked(spaceId: string, providerId: string): Promise<readonly ProviderEntry[]> {
    return this.of(spaceId).ranked(providerId)
  }

  noteFailure(spaceId: string, id: string, fault: CredentialFault): Promise<void> {
    return this.of(spaceId).noteFailure(id, fault)
  }

  noteSuccess(spaceId: string, id: string): Promise<void> {
    return this.of(spaceId).noteSuccess(id)
  }

  onChange(spaceId: string, providerId: string, listener: CredentialsListener): () => void {
    return this.of(spaceId).onChange(providerId, listener)
  }

  status(spaceId: string): Promise<CredentialsStatus> {
    return this.of(spaceId).status()
  }

  async list(spaceId: string): Promise<CredentialCard[]> {
    const own = await this.of(spaceId).list()
    if (spaceId === DEFAULT_SPACE_ID) return own
    return [...own, ...(await this.root.list()).filter((card) => card.kind === 'secret')]
  }

  async remove(spaceId: string, id: string): Promise<{ ok: true }> {
    return (await this.holderOf(spaceId, id)).remove(id)
  }

  async setDisabled(spaceId: string, id: string, disabled: boolean): Promise<CredentialCard> {
    return (await this.holderOf(spaceId, id)).setDisabled(id, disabled)
  }

  async update(spaceId: string, id: string, patch: CredentialPatch): Promise<CredentialCard> {
    return (await this.holderOf(spaceId, id)).update(id, patch)
  }

  async move(spaceId: string, id: string, index: number): Promise<CredentialCard> {
    return (await this.holderOf(spaceId, id)).move(id, index)
  }

  secret(owner: `ext:${string}`, name: string): Promise<string | null> {
    return this.root.secret(owner, name)
  }

  setSecret(owner: `ext:${string}`, name: string, value: string): Promise<unknown> {
    return this.root.setSecret(owner, name, value)
  }

  deleteSecret(owner: `ext:${string}`, name: string): Promise<boolean> {
    return this.root.deleteSecret(owner, name)
  }

  secretsStatus(): Promise<CredentialsStatus> {
    return this.root.status()
  }

  openSpace(spaceId: string): Promise<void> {
    if (spaceId !== DEFAULT_SPACE_ID && !this.spaces.has(spaceId)) this.spaces.set(spaceId, this.pool(spaceId, this.fileOf(spaceId)))
    return Promise.resolve()
  }

  async copySpace(fromSpaceId: string, toSpaceId: string): Promise<void> {
    const entries = await this.of(fromSpaceId).portableEntries()
    if (entries.length === 0) return
    const target = this.pool(toSpaceId, this.fileOf(toSpaceId))
    try {
      await target.seed(entries)
    } finally {
      await target.close()
    }
  }

  async closeSpace(spaceId: string): Promise<void> {
    const pool = this.spaces.get(spaceId)
    if (pool === undefined) return
    this.spaces.delete(spaceId)
    await pool.close()
  }

  async close(): Promise<void> {
    await Promise.all([this.root, ...this.spaces.values()].map((pool) => pool.close()))
  }

  private pool(spaceId: string, file: string): CredentialsPool {
    const { storage, signals, clock, log } = this.options
    return new CredentialsPool({ spaceId, file, keyring: this.keyring, masterKey: this.masterKey, storage, signals, clock, log })
  }

  private fileOf(spaceId: string): string {
    return this.options.storage.pathOf('spaces', spaceId, POOL_FILE)
  }

  private async holderOf(spaceId: string, id: string): Promise<CredentialsPool> {
    const pool = this.of(spaceId)
    if (pool === this.root || (await pool.entryKind(id)) !== null) return pool
    return (await this.root.entryKind(id)) === 'secret' ? this.root : pool
  }

  private async sealedPoolsExist(): Promise<boolean> {
    const spaceDirs = await fs.readdir(this.options.storage.pathOf('spaces')).catch((): string[] => [])
    const files = [this.options.storage.pathOf(POOL_FILE), ...spaceDirs.map((spaceId) => this.fileOf(spaceId))]
    for (const file of files) {
      const text = await fs.readFile(file, 'utf8').catch(() => null)
      const parsed = text === null ? null : parseJsonOrNull(text)
      if (typeof parsed === 'object' && parsed !== null && (parsed as { encryption?: unknown }).encryption === 'aes-256-gcm') return true
    }
    return false
  }
}
