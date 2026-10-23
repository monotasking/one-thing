import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import { KEYCHAIN_TIMEOUT_MS, readKeychainSecret } from '../credentials-keychain.js'
import { CREDENTIALS_KEYRING_ENV, KEYCHAIN_SERVICE, MasterKey, keychainAccountOf, resolveCredentialsKeyring } from '../credentials-master-key.js'
import { CredentialsPools } from '../credentials-pools.js'

let root: string
let storage: Storage
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-master-key-'))
  storage = new Storage({ root: path.join(root, 'store'), log: noopLogger })
  await storage.ensureLayout()
})
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

type FakeMode = 'keychain' | 'hang' | 'exit-1'

interface FakeCall {
  readonly args: readonly string[]
  readonly pid: number
  readonly stdinIsDevNull: boolean
}

async function fakeSecurity(mode: FakeMode): Promise<{ command: string; calls: () => Promise<FakeCall[]>; stored: () => Promise<Record<string, string>> }> {
  const dir = path.join(root, `fake-security-${mode}`)
  await fs.mkdir(dir, { recursive: true })
  const command = path.join(dir, 'security.cjs')
  const log = path.join(dir, 'calls.jsonl')
  const store = path.join(dir, 'keychain.json')
  const script = `#!${process.execPath}
const fs = require('node:fs')
const args = process.argv.slice(2)
const stdin = fs.fstatSync(0)
const devNull = fs.statSync('/dev/null')
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, pid: process.pid, stdinIsDevNull: stdin.rdev === devNull.rdev && stdin.ino === devNull.ino }) + '\\n')
const mode = ${JSON.stringify(mode)}
if (mode === 'hang') setInterval(() => {}, 1000)
else if (mode === 'exit-1') { process.stderr.write('boom'); process.exit(1) }
else {
  const value = (flag) => args[args.indexOf(flag) + 1]
  const items = fs.existsSync(${JSON.stringify(store)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(store)}, 'utf8')) : {}
  const id = value('-s') + '/' + value('-a')
  if (args[0] === 'add-generic-password') {
    items[id] = value('-w')
    fs.writeFileSync(${JSON.stringify(store)}, JSON.stringify(items))
  } else if (items[id] === undefined) process.exit(44)
  else process.stdout.write(items[id] + '\\n')
}
`
  await fs.writeFile(command, script, { mode: 0o755 })
  return {
    command,
    calls: async () => (await fs.readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line) as FakeCall),
    stored: async () => JSON.parse(await fs.readFile(store, 'utf8').catch(() => '{}')) as Record<string, string>,
  }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function firstCall(fake: { calls: () => Promise<FakeCall[]> }): Promise<FakeCall> {
  for (;;) {
    const [call] = await fake.calls()
    if (call !== undefined) return call
    await new Promise((resolve) => setImmediate(resolve))
  }
}

async function settledYet(promise: Promise<unknown>): Promise<boolean> {
  const state = { settled: false }
  void promise.then(() => { state.settled = true }, () => { state.settled = true })
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve))
  return state.settled
}

describe('主密钥的档位', () => {
  it('不设环境变量时 macOS 是 keychain、别的平台是 file,永远不落到 none;只认三个值,别的值回到平台缺省', () => {
    expect(resolveCredentialsKeyring({}, 'darwin')).toBe('keychain')
    expect(resolveCredentialsKeyring({}, 'linux')).toBe('file')
    expect(resolveCredentialsKeyring({}, 'win32')).toBe('file')
    for (const platform of ['darwin', 'linux', 'win32', 'freebsd', 'openbsd', 'sunos', 'aix'] as const) {
      expect(resolveCredentialsKeyring({}, platform)).not.toBe('none')
      expect(resolveCredentialsKeyring({ [CREDENTIALS_KEYRING_ENV]: 'bogus' }, platform)).not.toBe('none')
      expect(resolveCredentialsKeyring({ [CREDENTIALS_KEYRING_ENV]: '' }, platform)).not.toBe('none')
    }
    expect(resolveCredentialsKeyring({ [CREDENTIALS_KEYRING_ENV]: 'none' }, 'darwin')).toBe('none')
    expect(resolveCredentialsKeyring({ [CREDENTIALS_KEYRING_ENV]: ' File ' }, 'darwin')).toBe('file')
    expect(resolveCredentialsKeyring({ [CREDENTIALS_KEYRING_ENV]: 'keychain' }, 'linux')).toBe('keychain')
  })

  it('vitest 全局 setup 把档位钉在 none,不给档位的池子跟着它走', () => {
    expect(process.env[CREDENTIALS_KEYRING_ENV]).toBe('none')
    expect(new CredentialsPools({ storage, signals: new SignalBus(), clock: createManualClock(), log: noopLogger }).keyring).toBe('none')
  })

  it('钥匙串账户名是 store-<store 绝对路径 sha256 的前 16 位>,不带路径本身', () => {
    const account = keychainAccountOf(storage.root)
    expect(account).toMatch(/^store-[0-9a-f]{16}$/)
    expect(keychainAccountOf(path.join(storage.root, '.'))).toBe(account)
    expect(keychainAccountOf(path.join(root, 'other'))).not.toBe(account)
  })
})

describe('file 档', () => {
  it('首次 create 现造 32 字节钥匙、写成 base64 一行、文件 0600;换一只 MasterKey 重开读回同一把', async () => {
    const first = new MasterKey({ keyring: 'file', storage })
    expect(await first.read()).toEqual({ kind: 'missing' })
    const created = await first.create()
    if (created.kind !== 'found') throw new Error(`没造出钥匙:${JSON.stringify(created)}`)
    expect(created.key.length).toBe(32)
    const text = await fs.readFile(first.keyFile, 'utf8')
    expect(text).toBe(`${created.key.toString('base64')}\n`)
    expect((await fs.stat(first.keyFile)).mode & 0o777).toBe(0o600)
    const reopened = await new MasterKey({ keyring: 'file', storage }).read()
    expect(reopened.kind === 'found' && reopened.key.equals(created.key)).toBe(true)
  })

  it('钥匙文件不是 32 字节的 base64 时答 key-unreadable,不当它不在', async () => {
    const masterKey = new MasterKey({ keyring: 'file', storage })
    await fs.writeFile(masterKey.keyFile, 'not-a-key\n')
    expect(await masterKey.read()).toEqual({ kind: 'unavailable', reason: 'key-unreadable' })
  })
})

describe('keychain 档(假 security)', { timeout: 30_000 }, () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) })
  afterEach(() => { vi.useRealTimers() })

  it('正常读写:create 经 add-generic-password -U 写进 onething-next-credentials / store-<哈希>,read 经 find-generic-password -w 读回同一把;读到或造出之后记在内存里,不再问钥匙串;换一只 MasterKey 重读得到同一把;security 的 stdin 是 /dev/null 不继承', async () => {
    const fake = await fakeSecurity('keychain')
    const masterKey = new MasterKey({ keyring: 'keychain', storage, keychain: { command: fake.command } })
    expect(await masterKey.read()).toEqual({ kind: 'missing' })
    const created = await masterKey.create()
    if (created.kind !== 'found') throw new Error(`没造出钥匙:${JSON.stringify(created)}`)
    const read = await masterKey.read()
    expect(read.kind === 'found' && read.key.equals(created.key)).toBe(true)
    const account = keychainAccountOf(storage.root)
    expect(await fake.stored()).toEqual({ [`${KEYCHAIN_SERVICE}/${account}`]: created.key.toString('base64') })
    const calls = await fake.calls()
    expect(calls.map((call) => call.args.slice(0, 2))).toEqual([
      ['find-generic-password', '-s'],
      ['add-generic-password', '-U'],
    ])
    const reread = await new MasterKey({ keyring: 'keychain', storage, keychain: { command: fake.command } }).read()
    expect(reread.kind === 'found' && reread.key.equals(created.key)).toBe(true)
    expect((await fake.calls()).map((call) => call.args[0])).toEqual(['find-generic-password', 'add-generic-password', 'find-generic-password'])
    expect(calls[0].args).toEqual(['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account, '-w'])
    expect(calls.every((call) => call.stdinIsDevNull)).toBe(true)
    await expect(fs.access(masterKey.keyFile)).rejects.toThrow()
  })

  it('几个空间的池子共用一只主密钥:钥匙串只在第一次读、第一次造时各问一次,之后各空间的池子读写都不再起 security', async () => {
    const fake = await fakeSecurity('keychain')
    const pools = new CredentialsPools({ storage, signals: new SignalBus(), clock: createManualClock(), log: noopLogger, keyring: 'keychain', keychain: { command: fake.command } })
    await pools.openSpace('a')
    await pools.openSpace('b')
    for (const spaceId of ['default', 'a', 'b']) await pools.of(spaceId).add({ providerId: 'acme', secret: `sk-${spaceId}` })
    expect(await Promise.all(['default', 'a', 'b'].map(async (spaceId) => (await pools.forProvider(spaceId, 'acme')).length))).toEqual([1, 1, 1])
    expect((await fake.calls()).map((call) => call.args[0])).toEqual(['find-generic-password', 'add-generic-password'])
    await pools.close()
  })

  it('security 挂住:3 秒硬超时杀掉子进程,答 keychain-timeout;盘上有加密池子时池子 status 是 locked', async () => {
    expect(KEYCHAIN_TIMEOUT_MS).toBe(3000)
    const fake = await fakeSecurity('hang')
    await fs.writeFile(storage.pathOf('credentials.json'), JSON.stringify({ version: 1, encryption: 'aes-256-gcm', entries: { iv: 'AAAAAAAAAAAAAAAA', tag: 'AAAAAAAAAAAAAAAAAAAAAA==', data: 'AAAA' } }))
    const pool = new CredentialsPools({ storage, signals: new SignalBus(), clock: createManualClock(), log: noopLogger, keyring: 'keychain', keychain: { command: fake.command } }).of('default')
    const status = pool.status()
    const call = await firstCall(fake)
    vi.advanceTimersByTime(KEYCHAIN_TIMEOUT_MS - 1)
    expect(await settledYet(status)).toBe(false)
    expect(alive(call.pid)).toBe(true)
    vi.advanceTimersByTime(1)
    expect(await status).toEqual({ keyring: 'keychain', state: 'locked', reason: 'keychain-timeout' })
    vi.useRealTimers()
    while (alive(call.pid)) await new Promise((resolve) => setTimeout(resolve, 20))
    expect(call.stdinIsDevNull).toBe(true)
  })

  it('security 非零退出:答 keychain-failed(不猜原因),永不抛;盘上有加密池子时池子 status 是 locked', async () => {
    const fake = await fakeSecurity('exit-1')
    const masterKey = new MasterKey({ keyring: 'keychain', storage, keychain: { command: fake.command } })
    expect(await masterKey.read()).toEqual({ kind: 'unavailable', reason: 'keychain-failed' })
    expect(await masterKey.create()).toEqual({ kind: 'unavailable', reason: 'keychain-failed' })
    await fs.writeFile(storage.pathOf('credentials.json'), JSON.stringify({ version: 1, encryption: 'aes-256-gcm', entries: { iv: 'AAAAAAAAAAAAAAAA', tag: 'AAAAAAAAAAAAAAAAAAAAAA==', data: 'AAAA' } }))
    const pool = new CredentialsPools({ storage, signals: new SignalBus(), clock: createManualClock(), log: noopLogger, keyring: 'keychain', keychain: { command: fake.command } }).of('default')
    expect(await pool.status()).toEqual({ keyring: 'keychain', state: 'locked', reason: 'keychain-failed' })
  })

  it('vitest 里不给 command 就不起真 security:直接答 failed,钥匙串档答 keychain-failed', async () => {
    expect(await readKeychainSecret(KEYCHAIN_SERVICE, 'store-test')).toEqual({ kind: 'failed', detail: expect.stringMatching(/vitest 里不起真 security/) })
    expect(await new MasterKey({ keyring: 'keychain', storage }).read()).toEqual({ kind: 'unavailable', reason: 'keychain-failed' })
  })
})
