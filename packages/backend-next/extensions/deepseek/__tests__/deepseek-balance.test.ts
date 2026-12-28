import { promises as fs } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Client, Transport, type ContractClient } from '@onething/client-next/client-next'
import { ContractError } from '@onething/contract/contract-define'
import { credentialsContract } from '@onething/contract/credentials'
import { createStderrLogger } from '@onething/backend-next/logging'
import { assembleBackend, type Backend } from '../../../backend.js'
import { claudeExtension } from '../../claude/claude-extension.js'
import { DEEPSEEK_API_KEY_ENV, DEEPSEEK_BASE_ENV, deepseekExtension } from '../deepseek-extension.js'

interface SeenRequest {
  readonly method: string | undefined
  readonly url: string | undefined
  readonly authorization: string | undefined
  readonly accept: string | undefined
}

type Handler = (req: IncomingMessage, res: ServerResponse) => void

const KEY = 'sk-deepseek-balance-test'
const DOCUMENTED = { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '110.00', granted_balance: '10.00', topped_up_balance: '100.00' }] }

let root: string
let backend: Backend | null = null
let server: Server
let base: string
let balanceAnswer: Handler
const seen: SeenRequest[] = []
const logLines: string[] = []

const json = (status: number, body: unknown): Handler => (_req, res) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-deepseek-balance-'))
  seen.length = 0
  logLines.length = 0
  balanceAnswer = json(200, DOCUMENTED)
  server = createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, authorization: req.headers.authorization, accept: req.headers.accept })
    if (req.url === '/user/balance') { balanceAnswer(req, res); return }
    if (req.method === 'POST' && req.url === '/chat/completions') {
      req.resume()
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`)
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  vi.stubEnv(DEEPSEEK_BASE_ENV, base)
  vi.stubEnv(DEEPSEEK_API_KEY_ENV, '')
})
afterEach(async () => {
  await backend?.dispose()
  backend = null
  vi.unstubAllEnvs()
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await fs.rm(root, { recursive: true, force: true })
})

async function assemble(): Promise<Backend> {
  backend = await assembleBackend({
    storeRoot: path.join(root, 'store'), extensions: [deepseekExtension, claudeExtension], defaults: { providerId: 'deepseek', modelId: 'deepseek-flash' },
    http: {}, log: createStderrLogger('test', (line) => { logLines.push(line) }),
  })
  return backend
}

function credentials(b: Backend): ContractClient<typeof credentialsContract> {
  const address = b.address()!
  return new Client(new Transport({ baseUrl: address.baseUrl, token: address.token, fetch: globalThis.fetch })).of(credentialsContract)
}

async function contractCode(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise
    return null
  } catch (err) {
    return err instanceof ContractError ? err.code : `not a contract error: ${String(err)}`
  }
}

describe('deepseek 查余额', () => {
  it('GET <base>/user/balance 带 Bearer 钥匙;官方样例照抄成 available 与 items,金额保持原样的十进制字符串', async () => {
    const b = await assemble()
    const card = await credentials(b).commands.add({ providerId: 'deepseek', secret: KEY })
    const result = await credentials(b).queries.balance({ credentialId: card.id })
    expect(result).toEqual({
      state: 'ok', credentialId: card.id, providerId: 'deepseek', checkedAt: expect.any(Number),
      available: true, items: [{ currency: 'CNY', total: '110.00', granted: '10.00', toppedUp: '100.00' }],
      limits: [], topUpUrl: 'https://platform.deepseek.com/top_up',
    })
    expect(seen).toEqual([{ method: 'GET', url: '/user/balance', authorization: `Bearer ${KEY}`, accept: 'application/json' }])
    expect(JSON.stringify(result)).not.toContain(KEY)
  })

  it('余额不够调用时 available false;多种币种、缺分项的照样读出(缺的是 null)', async () => {
    balanceAnswer = json(200, { is_available: false, balance_infos: [{ currency: 'CNY', total_balance: '0.00', granted_balance: '0.00', topped_up_balance: '0.00' }, { currency: 'USD', total_balance: '-0.01' }] })
    const b = await assemble()
    const card = await credentials(b).commands.add({ providerId: 'deepseek', secret: KEY })
    expect(await credentials(b).queries.balance({ credentialId: card.id })).toMatchObject({
      state: 'ok', available: false,
      items: [{ currency: 'CNY', total: '0.00', granted: '0.00', toppedUp: '0.00' }, { currency: 'USD', total: '-0.01', granted: null, toppedUp: null }],
    })
  })

  it('钥匙不对(401)答 failed unauthorized;官方改了形状答 malformed;都不抛', async () => {
    balanceAnswer = json(401, { error: { message: 'Authentication Fails, Your api key: ****test is invalid', type: 'authentication_error', param: null, code: 'invalid_request_error' } })
    const b = await assemble()
    const card = await credentials(b).commands.add({ providerId: 'deepseek', secret: KEY })
    expect(await credentials(b).queries.balance({ credentialId: card.id })).toEqual({ state: 'failed', credentialId: card.id, providerId: 'deepseek', checkedAt: expect.any(Number), failure: 'unauthorized', httpStatus: 401 })
    balanceAnswer = json(200, { is_available: true, balance_infos: [{ currency: 'CNY', total_balance: 110 }] })
    expect(await credentials(b).queries.balance({ credentialId: card.id })).toMatchObject({ state: 'failed', failure: 'malformed', httpStatus: 200 })
    expect(logLines.join('\n')).not.toContain(KEY)
  })

  it('连不上答 failed network', async () => {
    const b = await assemble()
    const card = await credentials(b).commands.add({ providerId: 'deepseek', secret: KEY })
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    expect(await credentials(b).queries.balance({ credentialId: card.id })).toMatchObject({ state: 'failed', failure: 'network', httpStatus: null })
  })

  it('没登记查法的服务商(claude)答 BALANCE_NOT_SUPPORTED;扩展存的密文答 CREDENTIAL_NOT_API_KEY;都不发请求', async () => {
    const b = await assemble()
    const claudeKey = await credentials(b).commands.add({ providerId: 'claude', secret: 'sk-ant-test' })
    expect(await contractCode(credentials(b).queries.balance({ credentialId: claudeKey.id }))).toBe('BALANCE_NOT_SUPPORTED')
    const secret = await b.credentials.of('default').setSecret('ext:deepseek', 'note', 'secret-value')
    expect(await contractCode(credentials(b).queries.balance({ credentialId: secret.id }))).toBe('CREDENTIAL_NOT_API_KEY')
    expect(await contractCode(credentials(b).queries.balance({ credentialId: 'missing' }))).toBe('CREDENTIAL_NOT_FOUND')
    expect(seen).toEqual([])
  })

  it('ONETHING_NEXT_DEEPSEEK_BASE 的本机地址聊天也走它;不是 http://127.0.0.1:<端口> 的值记一行 warn 忽略', async () => {
    vi.stubEnv(DEEPSEEK_API_KEY_ENV, KEY)
    const b = await assemble()
    const sink = { partStart: () => {}, chunk: () => {}, partEnd: () => {} }
    await b.providers.get('default', 'deepseek').streamTurn({ modelId: 'deepseek-flash', system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: {}, signal: new AbortController().signal }, sink)
    expect(seen).toEqual([expect.objectContaining({ method: 'POST', url: '/chat/completions', authorization: `Bearer ${KEY}` })])
    await b.dispose()
    backend = null
    vi.stubEnv(DEEPSEEK_BASE_ENV, 'https://deepseek.example.test')
    await assemble()
    const warned = logLines.map((line) => JSON.parse(line) as { level: string; msg: string; env?: string }).filter((row) => row.msg === 'deepseek base override is not loopback, ignored')
    expect(warned).toEqual([expect.objectContaining({ level: 'warn', env: DEEPSEEK_BASE_ENV })])
  })
})
