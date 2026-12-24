/**
 * `backend-next-profile.ts` 的单元用例(重写线 S4-a,决策 U44):同一只 `BackendProcess` 拿新后端那一份自述去监督。
 *
 * 与 `backend-process.test.ts` 同一个手法:递一只**假的** `spawn`(不起进程,只在临时 store 里写一份新后端形状的
 * 发现文件,指向测试自己开的回环端口),量「拉起的命令行与父进程管道 → 崩了重拉换地址、新地址进状态 → 借来的从不停」。
 * 真拉起真 `backend-next.cjs` 的那一半在 `gate:backend-next-process`(`ELECTRON_RUN_AS_NODE`)。
 *
 * 借之前先对协议版本(10-24):发现文件里没有版本那一格 / 版本不同 → 不借、不另拉、亮 `stopped` 带那台的进程号;
 * 相同 → 照借。桌面抄的期望版本与契约里的那一个对不对得上,读契约源码比对(两个世界不互相 import)。
 */
import { type ChildProcess, type SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { BackendProcess, PARENT_LIFELINE_FD, type BackendProcessOptions, type BackendProcessSnapshot } from '../backend-process.js'
import {
  backendNextSelected,
  EXPECTED_BACKEND_PROTOCOL_VERSION,
  NEXT_BACKEND_PROFILE,
  protocolMismatchOf,
  nextBackendLogPath,
  readNextDiscovery,
  resolveNextStoreRoot,
} from '../backend-next-profile.js'
import { discoveryPath } from '../discovery.js'

const servers: net.Server[] = []
const ports: number[] = []
let store: string

beforeAll(async () => {
  for (let i = 0; i < 2; i += 1) {
    const server = net.createServer(socket => socket.destroy())
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    servers.push(server)
    ports.push((server.address() as net.AddressInfo).port)
  }
})
afterAll(async () => {
  for (const server of servers) await new Promise<void>(resolve => server.close(() => resolve()))
})
beforeEach(() => { store = fs.mkdtempSync(path.join(os.tmpdir(), 'onething-backend-next-profile-')) })
afterEach(() => { fs.rmSync(store, { recursive: true, force: true }) })

/** 新后端形状的发现文件。缺省带着桌面期望的协议版本(今天的新后端都写它);`protocolVersion: undefined` = 加它之前的旧形状。 */
function writeNextDiscovery(record: { pid: number; port: number; token: string; protocolVersion?: number }): void {
  fs.mkdirSync(path.dirname(discoveryPath(store)), { recursive: true })
  const facts = { host: '127.0.0.1', startedAt: 7, owner: 'backend-next', protocolVersion: EXPECTED_BACKEND_PROTOCOL_VERSION, ...record }
  fs.writeFileSync(discoveryPath(store), JSON.stringify(facts))
}

class FakeLifeline {
  unrefed = false
  unref(): this { this.unrefed = true; return this }
}

/** 一只假的子进程:pid 借测试进程自己的(所以「pid 还在」恒真),信号只记账;第 3 格是父进程管道那一头。 */
class FakeChild extends EventEmitter {
  readonly pid = process.pid
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  readonly signals: string[] = []
  readonly stdio: Array<FakeLifeline | null>
  constructor(withLifeline: boolean) {
    super()
    this.stdio = [null, null, null, ...(withLifeline ? [new FakeLifeline()] : [])]
  }
  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    this.signals.push(signal)
    this.exit(null, signal)
    return true
  }
  unref(): void {}
  exit(code: number | null, signal: NodeJS.Signals | null = null): void {
    if (this.exitCode !== null || this.signalCode !== null) return
    this.exitCode = code
    this.signalCode = signal
    queueMicrotask(() => this.emit('exit', code, signal))
  }
}

interface Launch {
  readonly args: readonly string[]
  readonly options: SpawnOptions
  readonly child: FakeChild
}

function harness(extra: Partial<BackendProcessOptions> = {}): { launches: Launch[]; states: BackendProcessSnapshot[]; backend: BackendProcess } {
  const launches: Launch[] = []
  const states: BackendProcessSnapshot[] = []
  const backend = new BackendProcess({
    execPath: '/fake/electron',
    entry: '/fake/backend-next.cjs',
    storeRoot: store,
    env: { PATH: '/usr/bin' },
    profile: NEXT_BACKEND_PROFILE,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    onChange: state => { states.push(state) },
    pollMs: 1,
    stopGraceMs: 30,
    adoptedPollMs: 20,
    spawn: ((_command: string, args: readonly string[], options: SpawnOptions) => {
      const stdio = options.stdio as unknown[]
      const child = new FakeChild(stdio[PARENT_LIFELINE_FD] === 'pipe')
      launches.push({ args, options, child })
      fs.writeSync(stdio[2] as number, `boot line ${launches.length}\n`)
      writeNextDiscovery({ pid: child.pid, port: ports[(launches.length - 1) % ports.length]!, token: `minted-by-backend-${launches.length}` })
      return child as unknown as ChildProcess
    }) as BackendProcessOptions['spawn'],
    ...extra,
  })
  return { launches, states, backend }
}

async function until(check: () => boolean, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

describe('NEXT_BACKEND_PROFILE', () => {
  it('缺省是新后端,只有 0 选旧后端;store 读 ONETHING_NEXT_STORE_PATH,缺省 ~/.onething-next', () => {
    expect(backendNextSelected({ ONETHING_BACKEND_NEXT: '1' })).toBe(true)
    expect(backendNextSelected({})).toBe(true)
    expect(backendNextSelected({ ONETHING_BACKEND_NEXT: '0' })).toBe(false)
    expect(resolveNextStoreRoot({ ONETHING_NEXT_STORE_PATH: '/tmp/next-store' })).toBe('/tmp/next-store')
    expect(resolveNextStoreRoot({})).toBe(path.join(os.homedir(), '.onething-next'))
  })

  it('发现文件只取事实:不看 owner,缺 pid / 端口的不认', () => {
    writeNextDiscovery({ pid: 42, port: 9, token: 't' })
    expect(readNextDiscovery(store)).toEqual({ port: 9, host: '127.0.0.1', token: 't', pid: 42, startedAt: 7, protocolVersion: EXPECTED_BACKEND_PROTOCOL_VERSION })
    fs.writeFileSync(discoveryPath(store), JSON.stringify({ host: '127.0.0.1', port: 9, pid: 42, owner: 'anything' }))
    expect(readNextDiscovery(store)).toEqual({ port: 9, host: '127.0.0.1', pid: 42, startedAt: 0 })
    fs.writeFileSync(discoveryPath(store), JSON.stringify({ host: '127.0.0.1', port: 9 }))
    expect(readNextDiscovery(store)).toBeUndefined()
  })

  it('拉起:运行时旗子在入口前、store 与 --exit-with-parent 在入口后,第 3 格是管道且不撑事件循环;stdio 接着写进 log/backend.log', async () => {
    const { launches, backend } = harness()
    const result = await backend.start()
    expect(result).toMatchObject({ ok: true, adopted: false, connection: { baseUrl: `http://127.0.0.1:${ports[0]}`, token: 'minted-by-backend-1' } })
    const launch = launches[0]!
    expect(launch.args).toEqual(['--use-env-proxy', '/fake/backend-next.cjs', '--store', store, '--launched-by', 'desktop', '--exit-with-parent'])
    expect(launch.options.env).toMatchObject({ ELECTRON_RUN_AS_NODE: '1', ONETHING_NEXT_STORE_PATH: store, PATH: '/usr/bin' })
    expect(launch.options.env?.ONETHING_SERVER_TOKEN).toBeUndefined()
    expect(launch.options.detached).toBe(true)
    expect((launch.options.stdio as unknown[])[PARENT_LIFELINE_FD]).toBe('pipe')
    expect(launch.child.stdio[PARENT_LIFELINE_FD]?.unrefed).toBe(true)
    expect(backend.state).toMatchObject({ phase: 'running', launchedHere: true, connection: { baseUrl: `http://127.0.0.1:${ports[0]}`, token: 'minted-by-backend-1' } })
    expect(backend.state.owner).toBeUndefined()
    expect(backend.ownsBackend).toBe(true)
    await backend.stop()
    expect(launch.child.signals).toEqual(['SIGTERM'])
    expect(fs.existsSync(discoveryPath(store))).toBe(false)
    await backend.start()
    await backend.stop()
    const log = fs.readFileSync(nextBackendLogPath(store), 'utf-8')
    expect(log).toContain('boot line 1')
    expect(log).toContain('boot line 2')
    expect(NEXT_BACKEND_PROFILE.logPath(store)).toBe(nextBackendLogPath(store))
  })

  it('「退出后继续运行」在拉起那一刻开着:不接管道、不带 --exit-with-parent', async () => {
    const { launches, backend } = harness({ keepRunningAfterQuit: () => true })
    await backend.start()
    expect(launches[0]!.args).toEqual(['--use-env-proxy', '/fake/backend-next.cjs', '--store', store, '--launched-by', 'desktop'])
    expect(launches[0]!.options.stdio as unknown[]).toHaveLength(3)
    backend.leave()
    expect(launches[0]!.child.signals).toEqual([])
  })

  it('崩了重拉:不承诺端口与 token 不变,新地址进状态(推给界面的那一格)', async () => {
    const { launches, states, backend } = harness()
    await backend.start()
    launches[0]!.child.exit(1)
    await until(() => launches.length === 2 && backend.state.phase === 'running')
    expect(states.map(state => state.phase)).toContain('restarting')
    expect(backend.state.connection).toEqual({ baseUrl: `http://127.0.0.1:${ports[1]}`, token: 'minted-by-backend-2' })
    expect(backend.connection).toEqual(backend.state.connection)
    expect(launches[1]!.options.env?.ONETHING_SERVER_PORT).toBeUndefined()
    await backend.stop()
  })

  it('借来的从不停:进来时已经活着的那台只借,stop 不发信号、不删发现文件,「重启」被拒', async () => {
    writeNextDiscovery({ pid: process.pid, port: ports[0]!, token: 'cli-started' })
    const { launches, backend } = harness()
    const result = await backend.start()
    expect(result).toMatchObject({ ok: true, adopted: true, connection: { token: 'cli-started' } })
    expect(launches).toHaveLength(0)
    expect(backend.state).toMatchObject({ phase: 'running', launchedHere: false, connection: { token: 'cli-started' } })
    expect(backend.ownsBackend).toBe(false)
    const restarted = await backend.restart()
    expect(restarted).toMatchObject({ ok: false, error: 'this store is served by a backend that this app did not start' })
    await backend.stop()
    expect(readNextDiscovery(store)?.token).toBe('cli-started')
  })
})

describe('借之前先对协议版本', () => {
  it('桌面抄的期望版本与契约 BACKEND_PROTOCOL_VERSION 是同一个数(读契约源码比对,两个世界不互相 import)', () => {
    const contract = fs.readFileSync(path.resolve(__dirname, '../../../../packages/contract/backend.ts'), 'utf-8')
    const declared = /export const BACKEND_PROTOCOL_VERSION = (\d+)\b/.exec(contract)
    expect(declared).not.toBeNull()
    expect(Number(declared![1])).toBe(EXPECTED_BACKEND_PROTOCOL_VERSION)
  })

  it('判据:缺这一格答 found null,版本不同答两边的版本,相同答 undefined;发现文件里不是整数的不认', () => {
    const base = { port: 9, host: '127.0.0.1', pid: 42, startedAt: 7 }
    expect(protocolMismatchOf(base)).toEqual({ found: null, expected: EXPECTED_BACKEND_PROTOCOL_VERSION })
    expect(protocolMismatchOf({ ...base, protocolVersion: EXPECTED_BACKEND_PROTOCOL_VERSION + 1 })).toEqual({ found: EXPECTED_BACKEND_PROTOCOL_VERSION + 1, expected: EXPECTED_BACKEND_PROTOCOL_VERSION })
    expect(protocolMismatchOf({ ...base, protocolVersion: EXPECTED_BACKEND_PROTOCOL_VERSION })).toBeUndefined()
    fs.mkdirSync(path.dirname(discoveryPath(store)), { recursive: true })
    fs.writeFileSync(discoveryPath(store), JSON.stringify({ ...base, protocolVersion: '1' }))
    expect(readNextDiscovery(store)?.protocolVersion).toBeUndefined()
  })

  it('活着的那台没有版本那一格(加它之前的旧后端):不借、不另拉,亮 stopped 带它的进程号;发现文件一个字不动', async () => {
    writeNextDiscovery({ pid: process.pid, port: ports[0]!, token: 'from-10-21', protocolVersion: undefined })
    const before = fs.readFileSync(discoveryPath(store), 'utf-8')
    const { launches, backend } = harness()
    const result = await backend.start()
    expect(result).toMatchObject({ ok: false, tail: [] })
    expect(!result.ok && result.error).toContain(`pid ${process.pid}`)
    expect(launches).toHaveLength(0)
    expect(backend.state).toMatchObject({ phase: 'stopped', pid: process.pid, incompatible: { found: null, expected: EXPECTED_BACKEND_PROTOCOL_VERSION } })
    expect(backend.connection).toBeUndefined()
    expect(backend.ownsBackend).toBe(false)
    await backend.stop()
    expect(fs.readFileSync(discoveryPath(store), 'utf-8')).toBe(before)
  })

  it('活着的那台版本不同(比桌面新):同样不借、不另拉,状态里带它说的那个版本', async () => {
    writeNextDiscovery({ pid: process.pid, port: ports[0]!, token: 'newer', protocolVersion: EXPECTED_BACKEND_PROTOCOL_VERSION + 1 })
    const { launches, backend } = harness()
    const result = await backend.start()
    expect(result.ok).toBe(false)
    expect(launches).toHaveLength(0)
    expect(backend.state).toMatchObject({ phase: 'stopped', pid: process.pid, incompatible: { found: EXPECTED_BACKEND_PROTOCOL_VERSION + 1, expected: EXPECTED_BACKEND_PROTOCOL_VERSION } })
  })

  it('版本相同:照借', async () => {
    writeNextDiscovery({ pid: process.pid, port: ports[0]!, token: 'same', protocolVersion: EXPECTED_BACKEND_PROTOCOL_VERSION })
    const { launches, backend } = harness()
    const result = await backend.start()
    expect(result).toMatchObject({ ok: true, adopted: true, connection: { token: 'same' } })
    expect(launches).toHaveLength(0)
    expect(backend.state.incompatible).toBeUndefined()
    await backend.stop()
  })

  it('死掉的旧形状记录不算「有人占着」:删掉它照常拉一台', async () => {
    writeNextDiscovery({ pid: 2 ** 22 + 12345, port: ports[0]!, token: 'dead', protocolVersion: undefined })
    const { launches, backend } = harness()
    const result = await backend.start()
    expect(result).toMatchObject({ ok: true, adopted: false })
    expect(launches).toHaveLength(1)
    await backend.stop()
  })
})
