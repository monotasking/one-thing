import { createHash, randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { CredentialsKeyring, CredentialsLockReason } from '@onething/contract/credentials'
import type { Storage } from '@onething/backend-next/storage'
import { CIPHER_KEY_BYTES } from './credentials-cipher.js'
import { readKeychainSecret, writeKeychainSecret, type KeychainOptions, type KeychainOutcome } from './credentials-keychain.js'

export const CREDENTIALS_KEYRING_ENV = 'ONETHING_NEXT_CREDENTIALS_KEYRING'
export const KEYCHAIN_SERVICE = 'onething-next-credentials'

export function resolveCredentialsKeyring(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform): CredentialsKeyring {
  const raw = env[CREDENTIALS_KEYRING_ENV]?.trim().toLowerCase()
  if (raw === 'keychain' || raw === 'file' || raw === 'none') return raw
  return platform === 'darwin' ? 'keychain' : 'file'
}

export function keychainAccountOf(storeRoot: string): string {
  return `store-${createHash('sha256').update(path.resolve(storeRoot)).digest('hex').slice(0, 16)}`
}

export type MasterKeyRead =
  | { readonly kind: 'found'; readonly key: Buffer }
  | { readonly kind: 'missing' }
  | { readonly kind: 'unavailable'; readonly reason: CredentialsLockReason }

export interface MasterKeyOptions {
  readonly keyring: Exclude<CredentialsKeyring, 'none'>
  readonly storage: Storage
  readonly keychain?: KeychainOptions
  readonly sealedPoolsExist?: () => Promise<boolean>
}

export class MasterKey {
  readonly keyFile: string
  readonly keychainAccount: string
  private found: Buffer | null = null
  private minting: Promise<MasterKeyRead> | null = null

  constructor(private readonly options: MasterKeyOptions) {
    this.keyFile = options.storage.pathOf('credentials-master.key')
    this.keychainAccount = keychainAccountOf(options.storage.root)
  }

  async read(): Promise<MasterKeyRead> {
    if (this.found !== null) return { kind: 'found', key: this.found }
    const read = await this.readFromKeyring()
    if (read.kind === 'found') this.found = read.key
    return read
  }

  create(): Promise<MasterKeyRead> {
    if (this.minting === null) this.minting = this.mint().finally(() => { this.minting = null })
    return this.minting
  }

  private async mint(): Promise<MasterKeyRead> {
    if (this.found !== null) return { kind: 'found', key: this.found }
    if ((await this.options.sealedPoolsExist?.()) === true) return { kind: 'missing' }
    const key = randomBytes(CIPHER_KEY_BYTES)
    const text = key.toString('base64')
    if (this.options.keyring === 'file') {
      await this.options.storage.writeAtomic(this.keyFile, `${text}\n`)
      await fs.chmod(this.keyFile, 0o600)
      this.found = key
      return { kind: 'found', key }
    }
    const outcome = await writeKeychainSecret(KEYCHAIN_SERVICE, this.keychainAccount, text, this.options.keychain)
    if (outcome.kind !== 'ok') return { kind: 'unavailable', reason: lockReasonOf(outcome) }
    this.found = key
    return { kind: 'found', key }
  }

  private async readFromKeyring(): Promise<MasterKeyRead> {
    if (this.options.keyring === 'file') return this.readFile()
    const outcome = await readKeychainSecret(KEYCHAIN_SERVICE, this.keychainAccount, this.options.keychain)
    if (outcome.kind === 'not-found') return { kind: 'missing' }
    if (outcome.kind !== 'ok') return { kind: 'unavailable', reason: lockReasonOf(outcome) }
    const key = parseKey(outcome.value)
    return key === null ? { kind: 'unavailable', reason: 'key-unreadable' } : { kind: 'found', key }
  }

  private async readFile(): Promise<MasterKeyRead> {
    let text: string
    try {
      text = await fs.readFile(this.keyFile, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' }
      return { kind: 'unavailable', reason: 'key-unreadable' }
    }
    const key = parseKey(text)
    return key === null ? { kind: 'unavailable', reason: 'key-unreadable' } : { kind: 'found', key }
  }
}

function parseKey(text: string): Buffer | null {
  const trimmed = text.trim()
  const key = Buffer.from(trimmed, 'base64')
  return key.length === CIPHER_KEY_BYTES && key.toString('base64') === trimmed ? key : null
}

function lockReasonOf(outcome: Exclude<KeychainOutcome, { kind: 'ok' }>): CredentialsLockReason {
  if (outcome.kind === 'timeout') return 'keychain-timeout'
  if (outcome.kind === 'denied') return 'keychain-denied'
  return 'keychain-failed'
}
