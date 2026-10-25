import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CredentialsKeyring } from '@onething/contract/credentials'
import { createManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import type { CredentialEntry } from '../credentials-entry.js'
import { CREDENTIALS_LOCKED_SIGNAL } from '../credentials-pool.js'
import { CredentialsPools } from '../credentials-pools.js'

let root: string
let storage: Storage
let signals: SignalBus
const opened: CredentialsPools[] = []
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-credential-pools-'))
  storage = new Storage({ root, log: noopLogger })
  await storage.ensureLayout()
  signals = new SignalBus()
})
afterEach(async () => {
  for (const pools of opened.splice(0)) await pools.close()
  await fs.rm(root, { recursive: true, force: true })
})

function open(keyring: CredentialsKeyring = 'file'): CredentialsPools {
  const pools = new CredentialsPools({ storage, signals, clock: createManualClock(1_000), log: noopLogger, keyring })
  opened.push(pools)
  return pools
}

const rootFile = () => path.join(root, 'credentials.json')
const spaceFile = (spaceId: string) => path.join(root, 'spaces', spaceId, 'credentials.json')
const keyFile = () => path.join(root, 'credentials-master.key')
const exists = (file: string) => fs.access(file).then(() => true, () => false)
const secretOf = (entry: CredentialEntry): string | null => (entry.kind === 'apiKey' ? entry.secret : null)
const login = { account: { subject: 'user-1', email: 'u@example.test' }, registration: { client: 'c-1' }, token: { accessToken: 'at-1', refreshToken: 'rt-1', expiresAt: 9_999_999, scopes: ['openid'] } }

describe('每个空间一个凭证池', () => {
  it('缺省空间的池子是根下的 credentials.json,别的空间是 spaces/<id>/credentials.json;各存各的、互不回落;同一把主密钥,重开两边都读得回;没有池子文件的空间 status 是 absent', async () => {
    const pools = open()
    await pools.openSpace('work')
    await pools.of('default').add({ providerId: 'acme', secret: 'sk-home' })
    await pools.of('work').add({ providerId: 'acme', secret: 'sk-work' })
    await pools.of('work').add({ providerId: 'only-work', secret: 'sk-only-work' })
    expect((await pools.forProvider('default', 'acme')).map(secretOf)).toEqual(['sk-home'])
    expect((await pools.forProvider('work', 'acme')).map(secretOf)).toEqual(['sk-work'])
    expect(await pools.forProvider('default', 'only-work')).toEqual([])
    for (const file of [rootFile(), spaceFile('work')]) {
      const text = await fs.readFile(file, 'utf8')
      expect(JSON.parse(text)).toMatchObject({ encryption: 'aes-256-gcm' })
      expect(text).not.toMatch(/sk-/)
    }
    expect((await fs.readdir(root)).filter((name) => name.endsWith('.key'))).toEqual(['credentials-master.key'])
    await pools.openSpace('blank')
    expect(await pools.status('blank')).toEqual({ keyring: 'file', state: 'absent' })
    expect(await pools.status('work')).toEqual({ keyring: 'file', state: 'ready' })

    const reopened = open()
    await reopened.openSpace('work')
    expect([(await reopened.forProvider('default', 'acme')).map(secretOf), (await reopened.forProvider('work', 'acme')).map(secretOf)]).toEqual([['sk-home'], ['sk-work']])
    expect(() => reopened.of('ghost')).toThrow(expect.objectContaining({ code: 'SPACE_NOT_FOUND' }))
  })

  it('两个空间同时第一次写:主密钥只铸一把,两份池子都用它加密、重开都解得开', async () => {
    const pools = open()
    await pools.openSpace('a')
    await pools.openSpace('b')
    await Promise.all([pools.of('default').add({ providerId: 'x', secret: 'sk-0' }), pools.of('a').add({ providerId: 'x', secret: 'sk-a' }), pools.of('b').add({ providerId: 'x', secret: 'sk-b' })])
    const reopened = open()
    await reopened.openSpace('a')
    await reopened.openSpace('b')
    expect(await Promise.all(['default', 'a', 'b'].map(async (spaceId) => (await reopened.forProvider(spaceId, 'x')).map(secretOf)))).toEqual([['sk-0'], ['sk-a'], ['sk-b']])
  })

  it('已有加密的池子而主密钥不见了:空白空间第一次写不另铸钥匙,答 CREDENTIALS_LOCKED key-missing,丢了钥匙的池子还能等钥匙回来', async () => {
    await open().of('default').add({ providerId: 'acme', secret: 'sk-old' })
    const key = await fs.readFile(keyFile())
    await fs.rm(keyFile())
    const pools = open()
    await pools.openSpace('work')
    await expect(pools.of('work').add({ providerId: 'acme', secret: 'sk-new' })).rejects.toMatchObject({ code: 'CREDENTIALS_LOCKED', details: { reason: 'key-missing' } })
    expect(await exists(keyFile())).toBe(false)
    expect(await exists(spaceFile('work'))).toBe(false)
    await fs.writeFile(keyFile(), key, { mode: 0o600 })
    expect((await pools.forProvider('default', 'acme')).map(secretOf)).toEqual(['sk-old'])
    await pools.of('work').add({ providerId: 'acme', secret: 'sk-new' })
    expect((await pools.forProvider('work', 'acme')).map(secretOf)).toEqual(['sk-new'])
  })

  it('扩展的密文全局一份,存在根池子里;任何空间的 list 都列上,remove 给哪个空间都删得到,setDisabled 答 CREDENTIAL_IS_SECRET;secretsStatus 是根池子的', async () => {
    const pools = open()
    await pools.openSpace('work')
    const secret = await pools.of('default').setSecret('ext:im', 'token', 'bot-secret')
    await pools.setSecret('ext:im', 'base', 'https://im.example')
    const workKey = await pools.of('work').add({ providerId: 'acme', secret: 'sk-work' })
    expect(await pools.secret('ext:im', 'token')).toBe('bot-secret')
    expect((await pools.list('work')).map((card) => card.kind)).toEqual(['apiKey', 'secret', 'secret'])
    expect((await pools.list('default')).map((card) => card.kind)).toEqual(['secret', 'secret'])
    await expect(pools.setDisabled('work', secret.id, true)).rejects.toMatchObject({ code: 'CREDENTIAL_IS_SECRET' })
    expect(await pools.remove('work', secret.id)).toEqual({ ok: true })
    expect(await pools.secret('ext:im', 'token')).toBeNull()
    await expect(pools.remove('default', workKey.id)).rejects.toMatchObject({ code: 'CREDENTIAL_NOT_FOUND' })
    expect(await pools.setDisabled('work', workKey.id, true)).toMatchObject({ disabled: true })
    expect(JSON.stringify(await fs.readFile(spaceFile('work'), 'utf8'))).not.toContain('bot-secret')
    expect(await pools.secretsStatus()).toEqual({ keyring: 'file', state: 'ready' })
  })

  it('copySpace:拷钥匙(同 id、同原文)与登录(只拷账号,令牌清掉要重新登录),不拷密文;拷完两边互不影响;来源没有池子文件就不写;来源锁着拒 CREDENTIALS_LOCKED', async () => {
    const pools = open()
    const key = await pools.of('default').add({ providerId: 'acme', secret: 'sk-home', label: '主' })
    const oauth = await pools.of('default').saveLogin('plan', login)
    await pools.setSecret('ext:im', 'token', 'bot-secret')
    await pools.copySpace('default', 'work')
    await pools.openSpace('work')
    const copied = await pools.of('work').list()
    expect(copied).toEqual([
      { ...key },
      { ...oauth, expiresAt: null, needsLogin: true, inUse: false },
    ])
    expect((await pools.forProvider('work', 'acme')).map(secretOf)).toEqual(['sk-home'])
    expect(await fs.readFile(spaceFile('work'), 'utf8')).not.toMatch(/bot-secret|at-1|rt-1/)
    await pools.remove('work', key.id)
    await pools.of('default').add({ providerId: 'acme', secret: 'sk-home-2' })
    expect([(await pools.forProvider('default', 'acme')).map(secretOf), (await pools.forProvider('work', 'acme')).map(secretOf)]).toEqual([['sk-home', 'sk-home-2'], []])

    await pools.openSpace('blank')
    await pools.copySpace('blank', 'copy')
    expect(await exists(spaceFile('copy'))).toBe(false)
    await fs.mkdir(path.dirname(spaceFile('blank')), { recursive: true })
    await fs.writeFile(spaceFile('blank'), 'not json')
    const locked: unknown[] = []
    signals.on(CREDENTIALS_LOCKED_SIGNAL, (payload) => locked.push(payload))
    const unreadable = open()
    await unreadable.openSpace('blank')
    await expect(unreadable.copySpace('blank', 'copy')).rejects.toMatchObject({ code: 'CREDENTIALS_LOCKED', details: { reason: 'pool-unreadable' } })
    expect(locked).toEqual([{ reason: 'pool-unreadable', spaceId: 'blank' }])
  })

  it('closeSpace:这个空间的池子从此拿不到(SPACE_NOT_FOUND);还握着它的人写不进去、不会把文件写回来;缺省空间关不掉', async () => {
    const pools = open()
    await pools.openSpace('work')
    const held = pools.of('work')
    const card = await held.add({ providerId: 'acme', secret: 'sk-work' })
    await pools.closeSpace('work')
    await pools.closeSpace('default')
    expect(() => pools.of('work')).toThrow(expect.objectContaining({ code: 'SPACE_NOT_FOUND' }))
    await fs.rm(path.join(root, 'spaces', 'work'), { recursive: true, force: true })
    await expect(held.setDisabled(card.id, true)).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    await expect(held.saveLogin('plan', login)).rejects.toMatchObject({ code: 'SPACE_NOT_FOUND' })
    expect(await exists(spaceFile('work'))).toBe(false)
    expect(await pools.of('default').add({ providerId: 'acme', secret: 'sk-home' })).toMatchObject({ providerId: 'acme' })
  })

  it('口令导出 / 导入一次一个空间:导出的只有那个空间的钥匙与登录(登录不带令牌、密文不带),导进另一个空间的池子', async () => {
    const pools = open()
    await pools.openSpace('work')
    await pools.openSpace('other')
    await pools.of('default').add({ providerId: 'acme', secret: 'sk-home' })
    await pools.of('work').add({ providerId: 'acme', secret: 'sk-work' })
    await pools.of('work').saveLogin('plan', login)
    await pools.setSecret('ext:im', 'token', 'bot-secret')
    const { bundle } = await pools.of('work').exportWithPassphrase('口令')
    expect(await pools.of('other').importWithPassphrase(bundle, '口令')).toEqual({ imported: 2 })
    expect((await pools.forProvider('other', 'acme')).map(secretOf)).toEqual(['sk-work'])
    expect((await pools.of('other').list()).map((card) => [card.kind, card.kind === 'oauth' ? card.needsLogin : null])).toEqual([['apiKey', null], ['oauth', true]])
    expect((await pools.forProvider('default', 'acme')).map(secretOf)).toEqual(['sk-home'])
  })
})
