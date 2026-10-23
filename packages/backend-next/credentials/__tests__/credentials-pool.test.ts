import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CredentialsKeyring } from '@onething/contract/credentials'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import type { CredentialEntry } from '../credentials-entry.js'
import { CREDENTIALS_LOCKED_SIGNAL, CREDENTIALS_UNLOCKED_SIGNAL, type CredentialsPool } from '../credentials-pool.js'
import { CredentialsPools } from '../credentials-pools.js'

let root: string
let storage: Storage
let signals: SignalBus
let clock: ManualClock
const opened: CredentialsPool[] = []
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-credentials-'))
  storage = new Storage({ root, log: noopLogger })
  await storage.ensureLayout()
  signals = new SignalBus()
  clock = createManualClock(1_000)
})
afterEach(async () => {
  for (const pool of opened.splice(0)) await pool.close()
  await fs.rm(root, { recursive: true, force: true })
})

function open(keyring: CredentialsKeyring = 'file'): CredentialsPool {
  const pool = new CredentialsPools({ storage, signals, clock, log: noopLogger, keyring }).of('default')
  opened.push(pool)
  return pool
}

const poolFile = () => path.join(root, 'credentials.json')
const keyFile = () => path.join(root, 'credentials-master.key')
const exists = (file: string) => fs.access(file).then(() => true, () => false)
const secretOf = (entry: CredentialEntry): string | null => (entry.kind === 'apiKey' ? entry.secret : null)
const signalsOf = (name: string): unknown[] => {
  const seen: unknown[] = []
  signals.on(name, (payload) => seen.push(payload))
  return seen
}

describe('凭证池', () => {
  it('add / list / setDisabled / remove:卡片不含密文、last4 是末四位;forProvider 只答这家没停用的;没有的 id 报 CREDENTIAL_NOT_FOUND', async () => {
    const pool = open()
    const first = await pool.add({ providerId: 'acme', secret: 'sk-acme-0001', label: '主钥匙' })
    clock.advance(5)
    const second = await pool.add({ providerId: 'acme', secret: 'sk-acme-0002' })
    await pool.add({ providerId: 'other', secret: 'sk-other-9999' })
    expect(first).toEqual({ id: first.id, providerId: 'acme', kind: 'apiKey', label: '主钥匙', last4: '0001', addedAt: 1_000, disabled: false })
    expect(second).toMatchObject({ label: null, last4: '0002', addedAt: 1_005 })
    const listed = await pool.list()
    expect(listed.map((card) => [card.kind === 'secret' ? null : card.providerId, card.kind === 'apiKey' ? card.last4 : null])).toEqual([['acme', '0001'], ['acme', '0002'], ['other', '9999']])
    expect(JSON.stringify(listed)).not.toMatch(/sk-/)
    expect((await pool.forProvider('acme')).map(secretOf)).toEqual(['sk-acme-0001', 'sk-acme-0002'])
    expect(await pool.setDisabled(first.id, true)).toMatchObject({ id: first.id, disabled: true })
    expect((await pool.forProvider('acme')).map(secretOf)).toEqual(['sk-acme-0002'])
    expect((await pool.list()).find((card) => card.id === first.id)).toMatchObject({ disabled: true })
    await pool.setDisabled(first.id, false)
    expect((await pool.forProvider('acme')).map(secretOf)).toEqual(['sk-acme-0001', 'sk-acme-0002'])
    expect(await pool.remove(second.id)).toEqual({ ok: true })
    expect((await pool.forProvider('acme')).map(secretOf)).toEqual(['sk-acme-0001'])
    expect(await pool.forProvider('nobody')).toEqual([])
    await expect(pool.remove('nope')).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' })
    await expect(pool.setDisabled('nope', true)).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' })
    expect((await pool.add({ providerId: 'acme', secret: 'abcd' })).last4).toBe('')
  })

  it('file 档加密落盘:credentials.json 是 aes-256-gcm、整段 entries 是密文、文件里搜不到明文;两份文件都是 0600;重开读回同样的卡片与钥匙', async () => {
    const pool = open()
    await pool.add({ providerId: 'acme', secret: 'sk-plain-text-secret' })
    const text = await fs.readFile(poolFile(), 'utf8')
    const parsed = JSON.parse(text) as { version: number; encryption: string; entries: Record<string, string> }
    expect(parsed.version).toBe(1)
    expect(parsed.encryption).toBe('aes-256-gcm')
    expect(Object.keys(parsed.entries).sort()).toEqual(['data', 'iv', 'tag'])
    expect(text).not.toContain('sk-plain-text-secret')
    expect(text).not.toContain('acme')
    expect((await fs.stat(poolFile())).mode & 0o777).toBe(0o600)
    expect((await fs.stat(keyFile())).mode & 0o777).toBe(0o600)
    const reopened = open()
    expect(await reopened.list()).toEqual(await pool.list())
    expect((await reopened.forProvider('acme')).map(secretOf)).toEqual(['sk-plain-text-secret'])
    expect(await reopened.status()).toEqual({ keyring: 'file', state: 'ready' })
  })

  it('absent:没有池子文件时 status 是 absent、不造钥匙;第一次写才现造钥匙,之后是 ready', async () => {
    const pool = open()
    expect(await pool.status()).toEqual({ keyring: 'file', state: 'absent' })
    expect(await pool.forProvider('acme')).toEqual([])
    expect(await exists(keyFile())).toBe(false)
    expect(await exists(poolFile())).toBe(false)
    await pool.add({ providerId: 'acme', secret: 'sk-first' })
    expect(await exists(keyFile())).toBe(true)
    expect(await pool.status()).toEqual({ keyring: 'file', state: 'ready' })
  })

  it('none 档如实写 encryption none、不碰钥匙文件', async () => {
    const pool = open('none')
    await pool.add({ providerId: 'acme', secret: 'sk-in-the-clear' })
    const parsed = JSON.parse(await fs.readFile(poolFile(), 'utf8')) as { encryption: string; entries: Array<{ secret: string }> }
    expect(parsed.encryption).toBe('none')
    expect(parsed.entries.map((entry) => entry.secret)).toEqual(['sk-in-the-clear'])
    expect(await exists(keyFile())).toBe(false)
    expect(await pool.status()).toEqual({ keyring: 'none', state: 'ready' })
  })

  it('locked:加密池子在、钥匙不在 → 读答空且不缓存、写与导出拒 CREDENTIALS_LOCKED、credentials.locked 只发一次;钥匙回来后下一次读就解开、发 credentials.unlocked 并通知这家的听众', async () => {
    await open().add({ providerId: 'acme', secret: 'sk-locked-away' })
    const key = await fs.readFile(keyFile())
    await fs.rm(keyFile())
    const locked = signalsOf(CREDENTIALS_LOCKED_SIGNAL)
    const unlocked = signalsOf(CREDENTIALS_UNLOCKED_SIGNAL)
    const pool = open()
    const changes: string[] = []
    pool.onChange('acme', () => changes.push('acme'))
    expect(await pool.forProvider('acme')).toEqual([])
    expect(await pool.list()).toEqual([])
    expect(await pool.status()).toEqual({ keyring: 'file', state: 'locked', reason: 'key-missing' })
    await expect(pool.add({ providerId: 'acme', secret: 'sk-new' })).rejects.toMatchObject({ code: 'CREDENTIALS_LOCKED', details: { reason: 'key-missing' } })
    await expect(pool.exportWithPassphrase('pass')).rejects.toMatchObject({ code: 'CREDENTIALS_LOCKED' })
    expect(await exists(keyFile())).toBe(false)
    expect(locked).toEqual([{ reason: 'key-missing', spaceId: 'default' }])
    expect(unlocked).toEqual([])
    await fs.writeFile(keyFile(), key, { mode: 0o600 })
    expect((await pool.forProvider('acme')).map(secretOf)).toEqual(['sk-locked-away'])
    expect(await pool.status()).toEqual({ keyring: 'file', state: 'ready' })
    expect(unlocked).toEqual([{ spaceId: 'default' }])
    expect(changes).toEqual(['acme'])
    expect(locked).toHaveLength(1)
  })

  it('钥匙对不上(换了一把)答 key-mismatch;池子文件不是 JSON 答 pool-unreadable;两种都不覆盖原文件', async () => {
    await open().add({ providerId: 'acme', secret: 'sk-original' })
    const before = await fs.readFile(poolFile(), 'utf8')
    await fs.writeFile(keyFile(), `${Buffer.alloc(32, 7).toString('base64')}\n`)
    const mismatched = open()
    expect(await mismatched.status()).toEqual({ keyring: 'file', state: 'locked', reason: 'key-mismatch' })
    await expect(mismatched.add({ providerId: 'acme', secret: 'sk-x' })).rejects.toMatchObject({ code: 'CREDENTIALS_LOCKED' })
    expect(await fs.readFile(poolFile(), 'utf8')).toBe(before)
    await fs.writeFile(poolFile(), '{ broken')
    expect(await open().status()).toEqual({ keyring: 'file', state: 'locked', reason: 'pool-unreadable' })
    expect(await fs.readFile(poolFile(), 'utf8')).toBe('{ broken')
  })

  it('onChange 按服务商通知:add / setDisabled / remove 各通知那一家,别家不响;退订后不再收;监听者抛错不挡写', async () => {
    const pool = open()
    const seen: string[] = []
    const off = pool.onChange('acme', () => seen.push('acme'))
    pool.onChange('other', () => seen.push('other'))
    pool.onChange('acme', () => { throw new Error('listener boom') })
    const card = await pool.add({ providerId: 'acme', secret: 'sk-1' })
    await pool.setDisabled(card.id, true)
    await pool.add({ providerId: 'other', secret: 'sk-2' })
    await pool.remove(card.id)
    expect(seen).toEqual(['acme', 'acme', 'other', 'acme'])
    off()
    await pool.add({ providerId: 'acme', secret: 'sk-3' })
    expect(seen).toEqual(['acme', 'acme', 'other', 'acme'])
    expect((await pool.list()).map((c) => (c.kind === 'secret' ? null : c.providerId))).toEqual(['other', 'acme'])
  })

  it('并发的写按顺序落盘,一条都不丢', async () => {
    const pool = open()
    await Promise.all(Array.from({ length: 8 }, (_, i) => pool.add({ providerId: 'acme', secret: `sk-concurrent-${i}` })))
    const reopened = open()
    expect((await reopened.forProvider('acme')).map(secretOf).sort()).toEqual(Array.from({ length: 8 }, (_, i) => `sk-concurrent-${i}`).sort())
  })
})

describe('凭证池里的 oauth 凭证', () => {
  const grant = (subject: string, accessToken: string, registration: Record<string, string> = { clientId: 'app-1' }) => ({
    account: { subject, email: `${subject}@example.test` },
    registration,
    token: { accessToken, refreshToken: `${accessToken}-refresh`, idToken: `${accessToken}-id`, expiresAt: 9_000, scopes: ['openid', 'offline_access'] },
  })

  it('旧的纯 apiKey 文件(每条 kind apiKey,没有 oauth 字段)照读:卡片多一格 kind apiKey,钥匙照旧交给服务商', async () => {
    await fs.writeFile(poolFile(), `${JSON.stringify({ version: 1, encryption: 'none', entries: [{ id: 'old-1', providerId: 'acme', kind: 'apiKey', label: '旧钥匙', secret: 'sk-old-0001', addedAt: 7 }] })}\n`)
    const pool = open('none')
    expect(await pool.status()).toEqual({ keyring: 'none', state: 'ready' })
    expect(await pool.list()).toEqual([{ id: 'old-1', providerId: 'acme', kind: 'apiKey', label: '旧钥匙', last4: '0001', addedAt: 7, disabled: false }])
    expect((await pool.forProvider('acme')).map(secretOf)).toEqual(['sk-old-0001'])
  })

  it('saveLogin 不带 replaceId:没有同一家同账号同登记的就新加一条;有就只换令牌(id 不变、条目数不变);登记不同算另一条;卡片只带账号、到期时刻与 needsLogin,不带任何令牌', async () => {
    const pool = open()
    const changes: string[] = []
    pool.onChange('acme', () => changes.push('acme'))
    clock.advance(10)
    const first = await pool.saveLogin('acme', grant('user-1', 'at-first'))
    expect(first).toEqual({ id: first.id, providerId: 'acme', kind: 'oauth', label: null, account: 'user-1@example.test', expiresAt: 9_000, needsLogin: false, addedAt: 1_010, disabled: false })
    const again = await pool.saveLogin('acme', { ...grant('user-1', 'at-second'), token: { ...grant('user-1', 'at-second').token, expiresAt: 12_000 } })
    expect(again).toMatchObject({ id: first.id, expiresAt: 12_000, addedAt: 1_010 })
    expect(await pool.list()).toHaveLength(1)
    const entry = (await pool.forProvider('acme'))[0]
    expect(entry.kind === 'oauth' ? entry.token?.accessToken : null).toBe('at-second')
    const otherApp = await pool.saveLogin('acme', grant('user-1', 'at-other-app', { clientId: 'app-2' }))
    const otherUser = await pool.saveLogin('acme', grant('user-2', 'at-user-2'))
    expect(new Set([first.id, otherApp.id, otherUser.id]).size).toBe(3)
    expect(await pool.list()).toHaveLength(3)
    expect(JSON.stringify(await pool.list())).not.toMatch(/at-|refresh|-id"|clientId|openid/)
    expect(changes).toEqual(['acme', 'acme', 'acme', 'acme'])
  })

  it('saveLogin 带 replaceId:同一家同 subject 就换掉登记与令牌;账号不同或别家的条目抛 LOGIN_ACCOUNT_MISMATCH 且不动池子;apiKey 条目抛 CREDENTIAL_NOT_OAUTH,没有的 id 抛 CREDENTIAL_NOT_FOUND', async () => {
    const pool = open()
    const card = await pool.saveLogin('acme', grant('user-1', 'at-first'))
    const replaced = await pool.saveLogin('acme', grant('user-1', 'at-relogin', { clientId: 'app-9' }), card.id)
    expect(replaced.id).toBe(card.id)
    const entry = (await pool.forProvider('acme'))[0]
    expect(entry.kind === 'oauth' ? [entry.registration, entry.token?.accessToken] : null).toEqual([{ clientId: 'app-9' }, 'at-relogin'])
    await expect(pool.saveLogin('acme', grant('user-2', 'at-intruder', { clientId: 'app-9' }), card.id)).rejects.toMatchObject({ code: 'LOGIN_ACCOUNT_MISMATCH' })
    await expect(pool.saveLogin('other', grant('user-1', 'at-other-vendor', { clientId: 'app-9' }), card.id)).rejects.toMatchObject({ code: 'LOGIN_ACCOUNT_MISMATCH' })
    const key = await pool.add({ providerId: 'acme', secret: 'sk-acme-0001' })
    await expect(pool.saveLogin('acme', grant('user-1', 'at-x'), key.id)).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_OAUTH' })
    await expect(pool.saveLogin('acme', grant('user-1', 'at-x'), 'nope')).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' })
    const after = (await pool.forProvider('acme')).find((e) => e.id === card.id)
    expect(after?.kind === 'oauth' ? after.token?.accessToken : null).toBe('at-relogin')
    expect(await pool.list()).toHaveLength(2)
  })

  it('setToken:写回刷新结果、null 是登出或要重新登录(needsLogin true、expiresAt null,账号与登记还在);重开读回;apiKey 条目抛 CREDENTIAL_NOT_OAUTH', async () => {
    const pool = open()
    const card = await pool.saveLogin('acme', grant('user-1', 'at-first'))
    expect(await pool.setToken(card.id, { accessToken: 'at-refreshed', expiresAt: 20_000, scopes: [] })).toMatchObject({ id: card.id, expiresAt: 20_000, needsLogin: false })
    const refreshed = (await pool.forProvider('acme'))[0]
    expect(refreshed.kind === 'oauth' ? refreshed.token : null).toEqual({ accessToken: 'at-refreshed', expiresAt: 20_000, scopes: [] })
    expect(await pool.setToken(card.id, null)).toMatchObject({ id: card.id, account: 'user-1@example.test', expiresAt: null, needsLogin: true })
    const reopened = (await open().forProvider('acme'))[0]
    expect(reopened.kind === 'oauth' ? [reopened.token, reopened.registration, reopened.account.subject] : null).toEqual([null, { clientId: 'app-1' }, 'user-1'])
    const key = await pool.add({ providerId: 'acme', secret: 'sk-acme-0001' })
    await expect(pool.setToken(key.id, null)).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_OAUTH' })
    await expect(pool.oauthEntry(key.id)).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_OAUTH' })
    expect((await pool.oauthEntry(card.id)).account.subject).toBe('user-1')
  })
})

describe('凭证池里扩展的密文(secret)', () => {
  it('setSecret / secret / deleteSecret 按 owner + name 找:同 owner 同 name 再 set 是换值(id 不变、条目数不变),别的 owner 同名互不相干;卡片只带 owner、name、addedAt,不带原文;file 档落盘搜不到原文', async () => {
    const pool = open()
    const card = await pool.setSecret('ext:im', 'bot_token', 'tok-plain-001')
    expect(card).toEqual({ id: card.id, kind: 'secret', owner: 'ext:im', name: 'bot_token', addedAt: 1_000 })
    clock.advance(10)
    expect((await pool.setSecret('ext:im', 'bot_token', 'tok-plain-002')).id).toBe(card.id)
    await pool.setSecret('ext:mail', 'bot_token', 'tok-other-003')
    expect(await pool.secret('ext:im', 'bot_token')).toBe('tok-plain-002')
    expect(await pool.secret('ext:mail', 'bot_token')).toBe('tok-other-003')
    expect(await pool.secret('ext:im', 'missing')).toBeNull()
    const listed = await pool.list()
    expect(listed).toEqual([{ id: card.id, kind: 'secret', owner: 'ext:im', name: 'bot_token', addedAt: 1_000 }, expect.objectContaining({ kind: 'secret', owner: 'ext:mail' })])
    expect(JSON.stringify(listed)).not.toMatch(/tok-/)
    expect(await fs.readFile(poolFile(), 'utf8')).not.toMatch(/tok-|bot_token|ext:im/)
    expect(await open().secret('ext:im', 'bot_token')).toBe('tok-plain-002')
    expect(await pool.deleteSecret('ext:im', 'bot_token')).toBe(true)
    expect(await pool.deleteSecret('ext:im', 'bot_token')).toBe(false)
    expect(await pool.secret('ext:im', 'bot_token')).toBeNull()
    expect(await pool.secret('ext:mail', 'bot_token')).toBe('tok-other-003')
  })

  it('remove 能删 secret 条目;setDisabled 拒 CREDENTIAL_IS_SECRET;forProvider 与 onChange 不碰它;没有条目时 deleteSecret 不写盘', async () => {
    const pool = open()
    expect(await pool.deleteSecret('ext:im', 'bot_token')).toBe(false)
    expect(await exists(poolFile())).toBe(false)
    const changes: string[] = []
    pool.onChange('acme', () => changes.push('acme'))
    const card = await pool.setSecret('ext:im', 'bot_token', 'tok-1')
    expect(changes).toEqual([])
    await expect(pool.setDisabled(card.id, true)).rejects.toMatchObject({ code: 'CREDENTIAL_IS_SECRET' })
    expect(await pool.forProvider('acme')).toEqual([])
    expect(await pool.remove(card.id)).toEqual({ ok: true })
    expect(await pool.secret('ext:im', 'bot_token')).toBeNull()
    expect(await pool.list()).toEqual([])
    expect(changes).toEqual([])
  })

  it('锁定时 secret 答 null、setSecret 与 deleteSecret 拒 CREDENTIALS_LOCKED;钥匙回来后读得到', async () => {
    await open().setSecret('ext:im', 'bot_token', 'tok-locked')
    const key = await fs.readFile(keyFile())
    await fs.rm(keyFile())
    const pool = open()
    expect(await pool.secret('ext:im', 'bot_token')).toBeNull()
    await expect(pool.setSecret('ext:im', 'bot_token', 'tok-new')).rejects.toMatchObject({ code: 'CREDENTIALS_LOCKED' })
    await expect(pool.deleteSecret('ext:im', 'bot_token')).rejects.toMatchObject({ code: 'CREDENTIALS_LOCKED' })
    await fs.writeFile(keyFile(), key, { mode: 0o600 })
    expect(await pool.secret('ext:im', 'bot_token')).toBe('tok-locked')
  })
})
