import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoginSignal } from '@onething/contract/credentials'
import { createManualClock } from '@onething/backend-next/clock'
import { CREDENTIALS_LOGIN_SIGNAL, CredentialsLogin, CredentialsPools } from '@onething/backend-next/credentials'
import type { Logger } from '@onething/backend-next/logging'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import { assembleBackend, type Backend } from '../../../backend.js'
import { chatgptExtension } from '../chatgpt-extension.js'
import { CHATGPT_HOST_ID_FILE } from '../chatgpt-host-id.js'
import { ChatGPTSignIn } from '../chatgpt-sign-in.js'
import { FakeOpenAIAuth } from './chatgpt-fake-openai-auth.js'

const HOST_ID_SHAPE = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

let root: string
let backend: Backend | null = null

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-chatgpt-'))
})

afterEach(async () => {
  await backend?.dispose()
  backend = null
  vi.unstubAllGlobals()
  await fs.rm(root, { recursive: true, force: true })
})

const quietLogger = (): Logger => ({ debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => quietLogger() })

async function assemble(): Promise<Backend> {
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [chatgptExtension], defaults: { providerId: 'chatgpt', modelId: 'gpt-6.1-sol' }, http: false })
  return backend
}

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true, recursive: true })
  return entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name))
}

class LoopbackOnlySignIn extends ChatGPTSignIn {
  override readonly preferredPorts: readonly number[] = []
}

describe('chatgpt 扩展', () => {
  it('激活:登记服务商 chatgpt 与它的登录流程;主机标识第一次激活时生成 urn:uuid:<v4>,存在扩展自己的存储里,再激活不变;它不在凭证池里', async () => {
    const first = await assemble()
    expect([first.providers.has('default', 'chatgpt'), first.logins.providers()]).toEqual([true, ['chatgpt']])
    expect(first.providers.presentationOf('default', 'chatgpt')).toEqual({ name: 'ChatGPT 订阅', family: 'openai', settings: null, baseUrlOverridable: false })
    const hostFile = path.join(root, 'store', 'ext', 'chatgpt', 'truth', CHATGPT_HOST_ID_FILE)
    const { hostId } = JSON.parse(await fs.readFile(hostFile, 'utf8')) as { hostId: string }
    expect(hostId).toMatch(HOST_ID_SHAPE)
    expect(await first.credentials.list('default')).toEqual([])
    await first.dispose()
    backend = null
    const second = await assemble()
    expect((JSON.parse(await fs.readFile(hostFile, 'utf8')) as { hostId: string }).hostId).toBe(hostId)
    expect(second.logins.providers()).toEqual(['chatgpt'])
    const elsewhere = (await filesUnder(path.join(root, 'store'))).filter((file) => file !== hostFile)
    for (const file of elsewhere) expect(await fs.readFile(file, 'utf8')).not.toContain(hostId)
  })

  it('没登录时在 chatgpt 的模型上聊一句:run/end failed,request/error 是 ProviderHttpError 401「没有登录」,一次网络请求都没发', async () => {
    const network = vi.fn(async () => new Response(null, { status: 599 }))
    vi.stubGlobal('fetch', network)
    const b = await assemble()
    const session = await b.sessions.create({ title: '没登录', settings: { model: { providerId: 'chatgpt', modelId: 'gpt-6.1-sol' } } })
    await session.send({ text: '你好' })
    await session.idle()
    const ledger = await b.sessions.readLedger(session.id)
    expect(ledger.find((record) => record.type === 'request/error')).toMatchObject({ data: { error: { name: 'ProviderHttpError', status: 401, message: expect.stringContaining('没有登录这家服务商:onething-next login chatgpt') } } })
    expect(ledger.at(-1)).toMatchObject({ type: 'run/end', data: { outcome: 'failed' } })
    expect(network).not.toHaveBeenCalled()
  })

  it('串起来:核心 CredentialsLogin 真起 127.0.0.1 回调监听 + 这只登录流程(假授权服务器)→ 浏览器 GET 回调 → 池子里一条 chatgpt 的 oauth 凭证,卡片账号是邮箱', async () => {
    const storage = new Storage({ root: path.join(root, 'login-store'), log: quietLogger() })
    await storage.ensureLayout()
    const signals = new SignalBus()
    const clock = createManualClock(10_000)
    const pools = new CredentialsPools({ storage, signals, clock, log: quietLogger(), keyring: 'none' })
    const pool = pools.of('default')
    const login = new CredentialsLogin({ pools, signals, clock, log: quietLogger(), timeoutMs: 60_000 })
    const phases: string[] = []
    signals.on<LoginSignal>(CREDENTIALS_LOGIN_SIGNAL, (signal) => { phases.push(signal.phase) })
    const auth = await FakeOpenAIAuth.create()
    try {
      login.registerFlow('chatgpt', new LoopbackOnlySignIn('urn:uuid:4f1c2d3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f', clock, auth.fetch))
      const started = await login.start('default', 'chatgpt')
      const redirect = new URL(new URL(started.url).searchParams.get('redirect_uri') ?? '')
      expect([redirect.protocol, redirect.hostname, redirect.pathname]).toEqual(['http:', '127.0.0.1', '/auth/callback'])
      const page = await fetch(auth.authorize(started.url, { clientId: 'oaiapp_x' }))
      expect([page.status, await page.text()]).toEqual([200, expect.stringContaining('登录完成')])
      expect(phases).toEqual(['pending', 'completed'])
      expect(await pool.list()).toEqual([expect.objectContaining({ providerId: 'chatgpt', kind: 'oauth', account: 'u@example.test', needsLogin: false, expiresAt: 10_000 + 3_600_000 })])
      const [entry] = await pool.forProvider('chatgpt')
      expect(entry.kind === 'oauth' ? entry.registration : null).toEqual({ clientId: 'oaiapp_x' })
    } finally {
      login.dispose()
      await pool.close()
    }
  })
})
