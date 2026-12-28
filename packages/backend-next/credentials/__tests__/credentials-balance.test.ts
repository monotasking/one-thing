import { promises as fs } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ContractError } from '@onething/contract/contract-define'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { createStderrLogger, noopLogger } from '@onething/backend-next/logging'
import { SignalBus } from '@onething/backend-next/signal'
import { Storage } from '@onething/backend-next/storage'
import { CredentialsBalance, type BalanceReading, type BalanceSource } from '../credentials-balance.js'
import type { CredentialsPool } from '../credentials-pool.js'
import { CredentialsPools } from '../credentials-pools.js'

interface SeenRequest {
  readonly method: string | undefined
  readonly url: string | undefined
  readonly authorization: string | undefined
}

type Handler = (req: IncomingMessage, res: ServerResponse) => void

let root: string
let clock: ManualClock
let pools: CredentialsPools
let pool: CredentialsPool
let balances: CredentialsBalance
let log: ReturnType<typeof createStderrLogger>
let server: Server
let base: string
let handler: Handler
const seen: SeenRequest[] = []
const logLines: string[] = []

const SECRET = 'sk-balance-test-secret'
const READING: BalanceReading = { available: true, items: [{ currency: 'CNY', total: '110.00', granted: '10.00', toppedUp: '100.00' }, { currency: 'USD', total: '0.5', granted: null, toppedUp: null }] }

const json = (status: number, body: unknown): Handler => (_req, res) => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

const testSource = (url: () => string): BalanceSource => ({
  request: (apiKey) => ({ url: `${url()}/balance`, headers: { authorization: `Bearer ${apiKey}` } }),
  read: (body) => (body as { reading?: BalanceReading } | null)?.reading ?? null,
})

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-credentials-balance-'))
  const storage = new Storage({ root, log: noopLogger })
  await storage.ensureLayout()
  clock = createManualClock(5_000)
  seen.length = 0
  logLines.length = 0
  log = createStderrLogger('test', (line) => { logLines.push(line) })
  pools = new CredentialsPools({ storage, signals: new SignalBus(), clock, log, keyring: 'none' })
  pool = pools.of('default')
  balances = new CredentialsBalance({ pools, clock, log })
  handler = json(200, { reading: READING })
  server = createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, authorization: req.headers.authorization })
    handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await pools.close()
  await fs.rm(root, { recursive: true, force: true })
})

async function addKey(providerId = 'vendor-a'): Promise<string> {
  return (await pool.add({ providerId, secret: SECRET })).id
}

async function contractCode(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise
    return null
  } catch (err) {
    return err instanceof ContractError ? err.code : `not a contract error: ${String(err)}`
  }
}

async function closedPort(): Promise<string> {
  const probe = createServer()
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const port = (probe.address() as AddressInfo).port
  await new Promise<void>((resolve) => probe.close(() => resolve()))
  return `http://127.0.0.1:${port}`
}

describe('CredentialsBalance', () => {
  it('按空间查:查的是给的那个空间池子里的这条钥匙;在别的空间找这条 id 答 CREDENTIAL_NOT_FOUND,不回落;不在的空间 SPACE_NOT_FOUND', async () => {
    balances.register('vendor-a', testSource(() => base))
    await pools.openSpace('work')
    const id = (await pools.of('work').add({ providerId: 'vendor-a', secret: 'sk-work-balance' })).id
    expect(await balances.check('work', id)).toMatchObject({ state: 'ok', credentialId: id })
    expect(seen).toEqual([{ method: 'GET', url: '/balance', authorization: 'Bearer sk-work-balance' }])
    expect(await contractCode(balances.check('default', id))).toBe('CREDENTIAL_NOT_FOUND')
    expect(await contractCode(balances.check('ghost', id))).toBe('SPACE_NOT_FOUND')
    expect(seen).toHaveLength(1)
  })

  it('按登记的查法发一次 GET(带这条凭证自己的钥匙),答 state ok、available、原样的十进制字符串金额与 checkedAt;输出与日志里没有钥匙', async () => {
    balances.register('vendor-a', testSource(() => base))
    const id = await addKey()
    const result = await balances.check('default', id)
    expect(result).toEqual({ state: 'ok', credentialId: id, providerId: 'vendor-a', checkedAt: 5_000, available: true, items: READING.items, limits: [], topUpUrl: null })
    expect(seen).toEqual([{ method: 'GET', url: '/balance', authorization: `Bearer ${SECRET}` }])
    expect(JSON.stringify(result)).not.toContain(SECRET)
    expect(logLines.join('\n')).not.toContain(SECRET)
  })

  it('只在一个空间登记的查法别的空间用不到;限额与充值页原样答出', async () => {
    const limits = [{ window: 'week', percent: 100, resetsAt: 9_000 }] as const
    const unregister = balances.register('vendor-a', { ...testSource(() => base), topUpUrl: 'https://vendor.test/top-up' }, 'default')
    handler = json(200, { reading: { available: false, items: [], limits } })
    expect([balances.supports('default', 'vendor-a'), balances.supports('work', 'vendor-a')]).toEqual([true, false])
    expect(await balances.check('default', await addKey())).toMatchObject({ state: 'ok', available: false, limits, topUpUrl: 'https://vendor.test/top-up' })
    unregister()
    expect(balances.supports('default', 'vendor-a')).toBe(false)
  })

  it('停用的钥匙也能查', async () => {
    balances.register('vendor-a', testSource(() => base))
    const id = await addKey()
    await pool.setDisabled(id, true)
    expect((await balances.check('default', id)).state).toBe('ok')
  })

  it('服务商答 401 / 403 是 unauthorized,别的非 2xx 是 http,都带状态码;不抛,记一行 warn(不带钥匙)', async () => {
    balances.register('vendor-a', testSource(() => base))
    const id = await addKey()
    const failures = []
    for (const status of [401, 403, 429, 502]) {
      handler = json(status, { error: { message: `Authentication Fails, Your api key: ${SECRET} is invalid` } })
      failures.push(await balances.check('default', id))
    }
    expect(failures.map((f) => (f.state === 'failed' ? [f.failure, f.httpStatus] : f.state))).toEqual([['unauthorized', 401], ['unauthorized', 403], ['http', 429], ['http', 502]])
    expect(failures[0]).toEqual({ state: 'failed', credentialId: id, providerId: 'vendor-a', checkedAt: 5_000, failure: 'unauthorized', httpStatus: 401 })
    const warns = logLines.map((line) => JSON.parse(line) as { level: string; msg: string; failure?: string }).filter((row) => row.msg === 'balance check failed')
    expect(warns.map((row) => [row.level, row.failure])).toEqual([['warn', 'unauthorized'], ['warn', 'unauthorized'], ['warn', 'http'], ['warn', 'http']])
    expect(logLines.join('\n')).not.toContain(SECRET)
  })

  it('连不上是 network,超时是 timeout,httpStatus 都是 null', async () => {
    const closed = await closedPort()
    balances.register('vendor-a', testSource(() => closed))
    const id = await addKey()
    expect(await balances.check('default', id)).toMatchObject({ state: 'failed', failure: 'network', httpStatus: null })
    const impatient = new CredentialsBalance({ pools, clock, log, timeoutMs: 200 })
    impatient.register('vendor-a', testSource(() => base))
    handler = () => {}
    const startedAt = Date.now()
    expect(await impatient.check('default', id)).toMatchObject({ state: 'failed', failure: 'timeout', httpStatus: null })
    expect(seen).toHaveLength(1)
    expect(Date.now() - startedAt).toBeLessThan(5_000)
  })

  it('2xx 但答的不是认得的余额是 malformed(不是 JSON、查法读不出、读的时候抛、金额不是十进制字符串、少字段)', async () => {
    const throwing: BalanceSource = { ...testSource(() => base), read: () => { throw new Error('boom') } }
    balances.register('vendor-a', testSource(() => base))
    balances.register('vendor-b', throwing)
    const a = await addKey('vendor-a')
    const b = await addKey('vendor-b')
    const bodies: Handler[] = [
      (_req, res) => { res.writeHead(200); res.end('<html>not json</html>') },
      json(200, { other: true }),
      json(200, { reading: { available: true, items: [{ currency: 'CNY', total: 110, granted: null, toppedUp: null }] } }),
      json(200, { reading: { available: true, items: [{ currency: 'CNY', total: '1e3', granted: null, toppedUp: null }] } }),
      json(200, { reading: { available: true, items: [{ currency: 'CNY', total: '1.00' }] } }),
      json(200, { reading: { items: [] } }),
    ]
    for (const body of bodies) {
      handler = body
      expect(await balances.check('default', a)).toMatchObject({ state: 'failed', failure: 'malformed', httpStatus: 200 })
    }
    handler = json(200, { reading: READING })
    expect(await balances.check('default', b)).toMatchObject({ state: 'failed', failure: 'malformed', httpStatus: 200 })
  })

  it('没登记查法的服务商答 BALANCE_NOT_SUPPORTED(撤销登记后也是);不是 apiKey 的凭证答 CREDENTIAL_NOT_API_KEY;没有这条答 CREDENTIAL_NOT_FOUND;都不发请求', async () => {
    const unregister = balances.register('vendor-a', testSource(() => base))
    const id = await addKey()
    const other = await addKey('vendor-z')
    expect(await contractCode(balances.check('default', other))).toBe('BALANCE_NOT_SUPPORTED')
    unregister()
    expect(await contractCode(balances.check('default', id))).toBe('BALANCE_NOT_SUPPORTED')
    const secret = await pool.setSecret('ext:vendor-a', 'token', 'secret-value')
    expect(await contractCode(balances.check('default', secret.id))).toBe('CREDENTIAL_NOT_API_KEY')
    const login = await pool.saveLogin('vendor-a', { account: { subject: 'user-1' }, registration: {}, token: { accessToken: 'at', expiresAt: 9_999_999, scopes: [] } })
    expect(await contractCode(balances.check('default', login.id))).toBe('CREDENTIAL_NOT_API_KEY')
    expect(await contractCode(balances.check('default', 'missing'))).toBe('CREDENTIAL_NOT_FOUND')
    expect(seen).toEqual([])
  })

  it('同一家服务商只能登记一次查法;撤销旧登记不会误删后来登记的', () => {
    const first = testSource(() => base)
    const unregisterFirst = balances.register('vendor-a', first)
    expect(() => balances.register('vendor-a', testSource(() => base))).toThrow(/已经登记了查余额/)
    unregisterFirst()
    const unregisterSecond = balances.register('vendor-a', testSource(() => base))
    unregisterFirst()
    expect(() => balances.register('vendor-a', first)).toThrow(/已经登记了查余额/)
    unregisterSecond()
  })
})
