import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CredentialsKeyring } from '@onething/contract/credentials'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import { CREDENTIALS_LOCKED_SIGNAL, CREDENTIALS_UNLOCKED_SIGNAL, CredentialsPool } from '../credentials-pool.js'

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
  const pool = new CredentialsPool({ storage, signals, clock, log: noopLogger, keyring })
  opened.push(pool)
  return pool
}

const poolFile = () => path.join(root, 'credentials.json')
const keyFile = () => path.join(root, 'credentials-master.key')
const exists = (file: string) => fs.access(file).then(() => true, () => false)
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
    expect(first).toEqual({ id: first.id, providerId: 'acme', label: '主钥匙', last4: '0001', addedAt: 1_000, disabled: false })
    expect(second).toMatchObject({ label: null, last4: '0002', addedAt: 1_005 })
    const listed = await pool.list()
    expect(listed.map((card) => [card.providerId, card.last4])).toEqual([['acme', '0001'], ['acme', '0002'], ['other', '9999']])
    expect(JSON.stringify(listed)).not.toMatch(/sk-/)
    expect((await pool.forProvider('acme')).map((entry) => entry.secret)).toEqual(['sk-acme-0001', 'sk-acme-0002'])
    expect(await pool.setDisabled(first.id, true)).toMatchObject({ id: first.id, disabled: true })
    expect((await pool.forProvider('acme')).map((entry) => entry.secret)).toEqual(['sk-acme-0002'])
    expect((await pool.list()).find((card) => card.id === first.id)?.disabled).toBe(true)
    await pool.setDisabled(first.id, false)
    expect((await pool.forProvider('acme')).map((entry) => entry.secret)).toEqual(['sk-acme-0001', 'sk-acme-0002'])
    expect(await pool.remove(second.id)).toEqual({ ok: true })
    expect((await pool.forProvider('acme')).map((entry) => entry.secret)).toEqual(['sk-acme-0001'])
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
    expect((await reopened.forProvider('acme')).map((entry) => entry.secret)).toEqual(['sk-plain-text-secret'])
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
    expect(locked).toEqual([{ reason: 'key-missing' }])
    expect(unlocked).toEqual([])
    await fs.writeFile(keyFile(), key, { mode: 0o600 })
    expect((await pool.forProvider('acme')).map((entry) => entry.secret)).toEqual(['sk-locked-away'])
    expect(await pool.status()).toEqual({ keyring: 'file', state: 'ready' })
    expect(unlocked).toEqual([{}])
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
    expect((await pool.list()).map((c) => c.providerId)).toEqual(['other', 'acme'])
  })

  it('并发的写按顺序落盘,一条都不丢', async () => {
    const pool = open()
    await Promise.all(Array.from({ length: 8 }, (_, i) => pool.add({ providerId: 'acme', secret: `sk-concurrent-${i}` })))
    const reopened = open()
    expect((await reopened.forProvider('acme')).map((entry) => entry.secret).sort()).toEqual(Array.from({ length: 8 }, (_, i) => `sk-concurrent-${i}`).sort())
  })
})
