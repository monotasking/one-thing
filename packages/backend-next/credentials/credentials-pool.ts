import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { ContractError } from '@onething/contract/contract-define'
import type { ApiKeyCard, CredentialCard, CredentialFault, CredentialsKeyring, CredentialsLockReason, CredentialsStatus, OAuthCard, SecretCard } from '@onething/contract/credentials'
import { z } from 'zod'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import type { SignalBus } from '@onething/backend-next/signal'
import type { Storage } from '@onething/backend-next/storage'
import { openText, sealText, type SealedText } from './credentials-cipher.js'
import { credentialEntrySchema, parseJsonOrNull, providerIdsOf, secretCardOf, withoutFailure, type ApiKeyEntry, type CredentialEntry, type OAuthEntry, type ProviderEntry, type SecretEntry } from './credentials-entry.js'
import { openExportBundle, portableEntries, sealExportBundle } from './credentials-export.js'
import { cardIn, cardsIn, rankedFor } from './credentials-health.js'
import type { MasterKey } from './credentials-master-key.js'
import type { OAuthAccount, OAuthGrant, OAuthTokenSet } from './credentials-oauth.js'

export const CREDENTIALS_FILE_VERSION = 1
export const CREDENTIALS_LOCKED_SIGNAL = 'credentials.locked'
export const CREDENTIALS_UNLOCKED_SIGNAL = 'credentials.unlocked'
export const CREDENTIALS_CHANGED_SIGNAL = 'credentials.changed'
const POOL_AAD = 'onething-next-credentials/v1'

const entriesSchema = z.array(credentialEntrySchema)

const poolFileSchema = z.discriminatedUnion('encryption', [
  z.object({ version: z.literal(CREDENTIALS_FILE_VERSION), encryption: z.literal('none'), entries: entriesSchema }),
  z.object({ version: z.literal(CREDENTIALS_FILE_VERSION), encryption: z.literal('aes-256-gcm'), entries: z.object({ iv: z.string(), tag: z.string(), data: z.string() }) }),
])

export type CredentialsPoolFile = z.infer<typeof poolFileSchema>

export interface CredentialsPoolOptions {
  readonly spaceId: string
  readonly file: string
  readonly keyring: CredentialsKeyring
  readonly masterKey: MasterKey | null
  readonly storage: Storage
  readonly signals: SignalBus
  readonly clock: Clock
  readonly log: Logger
}

export interface CredentialInput {
  readonly providerId: string
  readonly secret: string
  readonly label?: string
}

export interface CredentialPatch {
  readonly secret?: string
  readonly label?: string
}

export type CredentialsListener = () => void

interface OpenPool {
  readonly fileExists: boolean
  readonly key: Buffer | null
  readonly entries: readonly CredentialEntry[]
}

type PoolRead =
  | { readonly kind: 'open'; readonly pool: OpenPool }
  | { readonly kind: 'locked'; readonly reason: CredentialsLockReason }

interface PoolChange<T> {
  readonly entries: readonly CredentialEntry[]
  readonly touched: readonly string[]
  readonly result: T
}

export class CredentialsPool {
  readonly spaceId: string
  readonly keyring: CredentialsKeyring
  private readonly file: string
  private readonly masterKey: MasterKey | null
  private readonly listeners = new Map<string, Set<CredentialsListener>>()
  private opened: OpenPool | null = null
  private reading: Promise<PoolRead> | null = null
  private lockedReason: CredentialsLockReason | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private closed = false

  constructor(private readonly options: CredentialsPoolOptions) {
    this.spaceId = options.spaceId
    this.keyring = options.keyring
    this.file = options.file
    this.masterKey = options.masterKey
  }

  async status(): Promise<CredentialsStatus> {
    const read = await this.read()
    if (read.kind === 'locked') return { keyring: this.keyring, state: 'locked', reason: read.reason }
    return { keyring: this.keyring, state: read.pool.fileExists ? 'ready' : 'absent' }
  }

  async forProvider(providerId: string): Promise<readonly ProviderEntry[]> {
    const read = await this.read()
    if (read.kind === 'locked') return []
    return read.pool.entries.filter((entry): entry is ProviderEntry => entry.kind !== 'secret' && entry.providerId === providerId && entry.disabled !== true)
  }

  async ranked(providerId: string): Promise<readonly ProviderEntry[]> {
    const read = await this.read()
    return read.kind === 'locked' ? [] : rankedFor(read.pool.entries, providerId, this.options.clock.now())
  }

  async list(): Promise<CredentialCard[]> {
    const read = await this.read()
    return read.kind === 'locked' ? [] : cardsIn(read.pool.entries, this.options.clock.now())
  }

  async entryKind(id: string): Promise<CredentialEntry['kind'] | null> {
    const read = await this.read()
    if (read.kind === 'locked') return null
    return read.pool.entries.find((entry) => entry.id === id)?.kind ?? null
  }

  async portableEntries(): Promise<readonly ProviderEntry[]> {
    const read = await this.read()
    if (read.kind === 'locked') throw lockedError(read.reason)
    return portableEntries(read.pool.entries)
  }

  seed(entries: readonly ProviderEntry[]): Promise<void> {
    return this.write(() => ({ entries, touched: providerIdsOf(entries), result: undefined }))
  }

  add(input: CredentialInput): Promise<ApiKeyCard> {
    const entry: ApiKeyEntry = {
      id: randomUUID(), providerId: input.providerId, kind: 'apiKey', ...(input.label === undefined ? {} : { label: input.label }), secret: input.secret, addedAt: this.options.clock.now(),
    }
    return this.write((entries) => {
      const next = [...entries, entry]
      return { entries: next, touched: [entry.providerId], result: this.cardIn(next, entry.id) as ApiKeyCard }
    })
  }

  update(id: string, patch: CredentialPatch): Promise<CredentialCard> {
    return this.write((entries) => {
      const found = requireProviderEntry(entries, id)
      if (patch.secret !== undefined && found.kind !== 'apiKey') throw new ContractError('CREDENTIAL_NOT_API_KEY', `这条凭证是 ${found.kind},没有钥匙的值可换:${id}`)
      const relabeled = patch.label === undefined ? found : withLabel(found, patch.label)
      const entry = patch.secret === undefined || relabeled.kind !== 'apiKey' ? relabeled : withoutFailure({ ...relabeled, secret: patch.secret, disabled: false })
      const next = entries.map((e) => (e.id === id ? entry : e))
      return { entries: entry === found ? entries : next, touched: [entry.providerId], result: this.cardIn(next, id) }
    })
  }

  move(id: string, index: number): Promise<CredentialCard> {
    return this.write((entries) => {
      const found = requireProviderEntry(entries, id)
      const siblings = entries.filter((e) => e.kind !== 'secret' && e.providerId === found.providerId)
      const reordered = siblings.filter((e) => e.id !== id)
      reordered.splice(Math.min(index, reordered.length), 0, found)
      let cursor = 0
      const next = entries.map((e) => (e.kind !== 'secret' && e.providerId === found.providerId ? reordered[cursor++] ?? e : e))
      const unchanged = next.every((e, i) => e === entries[i])
      return { entries: unchanged ? entries : next, touched: [found.providerId], result: this.cardIn(next, id) }
    })
  }

  noteFailure(id: string, fault: CredentialFault): Promise<void> {
    return this.write((entries) => {
      const found = entries.find((e): e is ProviderEntry => e.id === id && e.kind !== 'secret')
      if (found === undefined) return { entries, touched: [], result: undefined }
      const entry: ProviderEntry = { ...found, failure: { fault, at: this.options.clock.now() } }
      return { entries: entries.map((e) => (e.id === id ? entry : e)), touched: [entry.providerId], result: undefined }
    })
  }

  async noteSuccess(id: string): Promise<void> {
    const read = await this.read()
    if (read.kind === 'locked' || !read.pool.entries.some((e) => e.id === id && e.kind !== 'secret' && e.failure !== undefined)) return
    await this.write((entries) => {
      const found = entries.find((e): e is ProviderEntry => e.id === id && e.kind !== 'secret')
      if (found?.failure === undefined) return { entries, touched: [], result: undefined }
      return { entries: entries.map((e) => (e.id === id ? withoutFailure(found) : e)), touched: [found.providerId], result: undefined }
    })
  }

  remove(id: string): Promise<{ ok: true }> {
    return this.write((entries) => {
      const entry = requireEntry(entries, id)
      return { entries: entries.filter((e) => e.id !== id), touched: providerIdsOf([entry]), result: { ok: true as const } }
    })
  }

  setDisabled(id: string, disabled: boolean): Promise<CredentialCard> {
    return this.write((entries) => {
      const found = requireEntry(entries, id)
      if (found.kind === 'secret') throw new ContractError('CREDENTIAL_IS_SECRET', `这条是扩展 ${found.owner} 存的密文,不能停用;要删用 remove:${id}`)
      const toggled: ProviderEntry = { ...found, disabled }
      const entry = disabled ? toggled : withoutFailure(toggled)
      const next = entries.map((e) => (e.id === id ? entry : e))
      return { entries: next, touched: [entry.providerId], result: this.cardIn(next, id) }
    })
  }

  async secret(owner: `ext:${string}`, name: string): Promise<string | null> {
    const read = await this.read()
    if (read.kind === 'locked') return null
    return secretEntryOf(read.pool.entries, owner, name)?.secret ?? null
  }

  setSecret(owner: `ext:${string}`, name: string, value: string): Promise<SecretCard> {
    if (name.length === 0) return Promise.reject(new Error(`扩展 ${owner} 存密文要给名字`))
    return this.write((entries) => {
      const existing = secretEntryOf(entries, owner, name)
      const saved: SecretEntry = existing === null ? { id: randomUUID(), kind: 'secret', owner, name, secret: value, addedAt: this.options.clock.now() } : { ...existing, secret: value }
      return { entries: existing === null ? [...entries, saved] : entries.map((e) => (e.id === saved.id ? saved : e)), touched: [], result: secretCardOf(saved) }
    })
  }

  deleteSecret(owner: `ext:${string}`, name: string): Promise<boolean> {
    return this.write((entries) => {
      const existing = secretEntryOf(entries, owner, name)
      return existing === null ? { entries, touched: [], result: false } : { entries: entries.filter((e) => e.id !== existing.id), touched: [], result: true }
    })
  }

  async oauthEntry(id: string): Promise<OAuthEntry> {
    const read = await this.read()
    if (read.kind === 'locked') throw lockedError(read.reason)
    return requireOAuthEntry(read.pool.entries, id)
  }

  async apiKeyEntry(id: string): Promise<ApiKeyEntry> {
    const read = await this.read()
    if (read.kind === 'locked') throw lockedError(read.reason)
    const entry = requireEntry(read.pool.entries, id)
    if (entry.kind !== 'apiKey') throw new ContractError('CREDENTIAL_NOT_API_KEY', `这条凭证是 ${entry.kind},不是 apiKey,查不了余额:${id}`)
    return entry
  }

  async revealApiKey(id: string): Promise<string> {
    const read = await this.read()
    if (read.kind === 'locked') throw lockedError(read.reason)
    const entry = requireEntry(read.pool.entries, id)
    if (entry.kind === 'secret') throw new ContractError('CREDENTIAL_IS_SECRET', `这条是扩展存的密文,看不了原文:${id}`)
    if (entry.kind !== 'apiKey') throw new ContractError('CREDENTIAL_NOT_API_KEY', `这条凭证是 ${entry.kind},没有钥匙的值可看:${id}`)
    return entry.secret
  }

  saveLogin(providerId: string, grant: OAuthGrant, replaceId?: string): Promise<OAuthCard> {
    return this.write((entries) => {
      const target = replaceId === undefined ? sameLogin(entries, providerId, grant) : requireSameAccount(entries, replaceId, providerId, grant)
      const login = { account: accountOf(grant.account), registration: { ...grant.registration }, token: tokenOf(grant.token) }
      if (target === null) {
        const added: OAuthEntry = { id: randomUUID(), providerId, kind: 'oauth', addedAt: this.options.clock.now(), ...login }
        const grown = [...entries, added]
        return { entries: grown, touched: [providerId], result: this.cardIn(grown, added.id) as OAuthCard }
      }
      const saved: OAuthEntry = withoutFailure({ ...target, ...login })
      const next = entries.map((e) => (e.id === saved.id ? saved : e))
      return { entries: next, touched: [providerId], result: this.cardIn(next, saved.id) as OAuthCard }
    })
  }

  setToken(id: string, token: OAuthTokenSet | null): Promise<OAuthCard> {
    return this.write((entries) => {
      const saved: OAuthEntry = { ...requireOAuthEntry(entries, id), token: token === null ? null : tokenOf(token) }
      const next = entries.map((e) => (e.id === id ? saved : e))
      return { entries: next, touched: [saved.providerId], result: this.cardIn(next, id) as OAuthCard }
    })
  }

  async exportWithPassphrase(passphrase: string): Promise<{ bundle: string }> {
    const read = await this.read()
    if (read.kind === 'locked') throw lockedError(read.reason)
    return { bundle: await sealExportBundle(read.pool.entries, passphrase) }
  }

  async importWithPassphrase(bundle: string, passphrase: string): Promise<{ imported: number }> {
    const incoming = (await openExportBundle(bundle, passphrase)).filter((entry): entry is ProviderEntry => entry.kind !== 'secret')
    return this.write((entries) => {
      const byId = new Map(entries.map((entry) => [entry.id, entry]))
      const replaced = providerIdsOf(incoming.flatMap((entry) => byId.get(entry.id) ?? []))
      for (const entry of incoming) byId.set(entry.id, keepLocalToken(byId.get(entry.id), entry))
      return { entries: [...byId.values()], touched: [...replaced, ...providerIdsOf(incoming)], result: { imported: incoming.length } }
    })
  }

  onChange(providerId: string, listener: CredentialsListener): () => void {
    const set = this.listeners.get(providerId) ?? new Set<CredentialsListener>()
    set.add(listener)
    this.listeners.set(providerId, set)
    return () => { set.delete(listener) }
  }

  async close(): Promise<void> {
    this.closed = true
    await this.queue
  }

  private read(): Promise<PoolRead> {
    if (this.opened !== null) return Promise.resolve({ kind: 'open', pool: this.opened })
    if (this.reading === null) {
      this.reading = this.readFromDisk().then((read) => {
        this.reading = null
        this.settle(read)
        return read
      })
    }
    return this.reading
  }

  private async readFromDisk(): Promise<PoolRead> {
    let text: string
    try {
      text = await fs.readFile(this.file, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'open', pool: { fileExists: false, key: null, entries: [] } }
      return { kind: 'locked', reason: 'pool-unreadable' }
    }
    const file = poolFileSchema.safeParse(parseJsonOrNull(text))
    if (!file.success) return { kind: 'locked', reason: 'pool-unreadable' }
    if (file.data.encryption === 'none') return { kind: 'open', pool: { fileExists: true, key: null, entries: file.data.entries } }
    if (this.masterKey === null) return { kind: 'locked', reason: 'key-missing' }
    const key = await this.masterKey.read()
    if (key.kind === 'missing') return { kind: 'locked', reason: 'key-missing' }
    if (key.kind === 'unavailable') return { kind: 'locked', reason: key.reason }
    const entries = openEntries(key.key, file.data.entries)
    return entries === null ? { kind: 'locked', reason: 'key-mismatch' } : { kind: 'open', pool: { fileExists: true, key: key.key, entries } }
  }

  private settle(read: PoolRead): void {
    if (read.kind === 'open') {
      this.opened = read.pool
      if (this.lockedReason === null) return
      this.lockedReason = null
      this.options.log.info('credentials unlocked', { spaceId: this.spaceId })
      this.options.signals.emit(CREDENTIALS_UNLOCKED_SIGNAL, { spaceId: this.spaceId })
      this.notify([...this.listeners.keys()])
      return
    }
    const wasLocked = this.lockedReason !== null
    this.lockedReason = read.reason
    if (wasLocked) return
    this.options.log.warn('credentials locked', { spaceId: this.spaceId, reason: read.reason })
    this.options.signals.emit(CREDENTIALS_LOCKED_SIGNAL, { reason: read.reason, spaceId: this.spaceId })
  }

  private write<T>(change: (entries: readonly CredentialEntry[]) => PoolChange<T>): Promise<T> {
    const run = this.queue.then(async () => {
      if (this.closed) throw new ContractError('SPACE_NOT_FOUND', `空间 ${this.spaceId} 的凭证池已经关了(空间删了或后端在停机),不再写盘`)
      const read = await this.read()
      if (read.kind === 'locked') throw lockedError(read.reason)
      const next = change(read.pool.entries)
      if (next.entries === read.pool.entries) return next.result
      const key = await this.keyForWrite(read.pool)
      await this.options.storage.writeAtomic(this.file, `${JSON.stringify(renderPool(next.entries, key), null, 2)}\n`)
      this.opened = { fileExists: true, key, entries: next.entries }
      this.notify(next.touched)
      for (const providerId of new Set(next.touched)) this.options.signals.emit(CREDENTIALS_CHANGED_SIGNAL, { spaceId: this.spaceId, providerId })
      return next.result
    })
    this.queue = run.catch(() => undefined)
    return run
  }

  private cardIn(entries: readonly CredentialEntry[], id: string): CredentialCard {
    return cardIn(entries, id, this.options.clock.now())
  }

  private async keyForWrite(pool: OpenPool): Promise<Buffer | null> {
    if (this.masterKey === null) return null
    if (pool.key !== null) return pool.key
    const existing = await this.masterKey.read()
    const read = existing.kind === 'missing' ? await this.masterKey.create() : existing
    if (read.kind === 'found') return read.key
    throw lockedError(read.kind === 'unavailable' ? read.reason : 'key-missing')
  }

  private notify(providerIds: readonly string[]): void {
    for (const providerId of new Set(providerIds)) {
      for (const listener of this.listeners.get(providerId) ?? []) {
        try {
          listener()
        } catch (err) {
          this.options.log.warn('credentials listener failed', { spaceId: this.spaceId, providerId, err })
        }
      }
    }
  }
}

function renderPool(entries: readonly CredentialEntry[], key: Buffer | null): CredentialsPoolFile {
  if (key === null) return { version: CREDENTIALS_FILE_VERSION, encryption: 'none', entries: [...entries] }
  return { version: CREDENTIALS_FILE_VERSION, encryption: 'aes-256-gcm', entries: sealText(key, JSON.stringify(entries), POOL_AAD) }
}

function openEntries(key: Buffer, sealed: SealedText): CredentialEntry[] | null {
  try {
    const parsed = entriesSchema.safeParse(JSON.parse(openText(key, sealed, POOL_AAD)))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function requireEntry(entries: readonly CredentialEntry[], id: string): CredentialEntry {
  const entry = entries.find((e) => e.id === id)
  if (entry === undefined) throw new ContractError('CREDENTIAL_NOT_FOUND', `池子里没有这条凭证:${id}`)
  return entry
}

function requireProviderEntry(entries: readonly CredentialEntry[], id: string): ProviderEntry {
  const found = requireEntry(entries, id)
  if (found.kind === 'secret') throw new ContractError('CREDENTIAL_IS_SECRET', `这条是扩展 ${found.owner} 存的密文,改不了也挪不了;要删用 remove:${id}`)
  return found
}

function withLabel<T extends ProviderEntry>(entry: T, label: string): T {
  if (label.length > 0) return entry.label === label ? entry : { ...entry, label }
  if (entry.label === undefined) return entry
  const { label: _cleared, ...rest } = entry
  return rest as T
}

function secretEntryOf(entries: readonly CredentialEntry[], owner: string, name: string): SecretEntry | null {
  const found = entries.find((entry) => entry.kind === 'secret' && entry.owner === owner && entry.name === name)
  return found?.kind === 'secret' ? found : null
}

function keepLocalToken(local: CredentialEntry | undefined, incoming: ProviderEntry): CredentialEntry {
  if (local?.kind !== 'oauth' || incoming.kind !== 'oauth' || incoming.token !== null) return incoming
  const sameLogin = local.providerId === incoming.providerId && local.account.subject === incoming.account.subject && sameRegistration(local.registration, incoming.registration)
  return sameLogin ? { ...incoming, token: local.token } : incoming
}

function requireOAuthEntry(entries: readonly CredentialEntry[], id: string): OAuthEntry {
  const entry = requireEntry(entries, id)
  if (entry.kind !== 'oauth') throw new ContractError('CREDENTIAL_NOT_OAUTH', `这条凭证是 ${entry.kind},不是 oauth:${id}`)
  return entry
}

function sameLogin(entries: readonly CredentialEntry[], providerId: string, grant: OAuthGrant): OAuthEntry | null {
  const found = entries.find((entry) => entry.kind === 'oauth' && entry.providerId === providerId && entry.account.subject === grant.account.subject && sameRegistration(entry.registration, grant.registration))
  return found?.kind === 'oauth' ? found : null
}

function requireSameAccount(entries: readonly CredentialEntry[], id: string, providerId: string, grant: OAuthGrant): OAuthEntry {
  const entry = requireOAuthEntry(entries, id)
  if (entry.providerId !== providerId || entry.account.subject !== grant.account.subject) {
    throw new ContractError('LOGIN_ACCOUNT_MISMATCH', `这次登录的是 ${providerId} 的账号 ${grant.account.email ?? grant.account.subject},这条凭证是 ${entry.providerId} 的账号 ${entry.account.email ?? entry.account.subject},没有覆盖;要加这个账号就不带 credentialId 再登录一次`)
  }
  return entry
}

function sameRegistration(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key])
}

function accountOf(account: OAuthAccount): OAuthEntry['account'] {
  return { subject: account.subject, ...(account.email === undefined ? {} : { email: account.email }) }
}

function tokenOf(token: OAuthTokenSet): NonNullable<OAuthEntry['token']> {
  return {
    accessToken: token.accessToken,
    ...(token.refreshToken === undefined ? {} : { refreshToken: token.refreshToken }),
    ...(token.idToken === undefined ? {} : { idToken: token.idToken }),
    expiresAt: token.expiresAt,
    scopes: [...token.scopes],
  }
}

function lockedError(reason: CredentialsLockReason): ContractError {
  return new ContractError('CREDENTIALS_LOCKED', `凭证池已锁定(${reason}):主密钥读不到或对不上,写与导出都拒绝`, { reason })
}
