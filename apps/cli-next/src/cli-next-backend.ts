import { spawn, spawnSync } from 'node:child_process'
import { promises as fs, openSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { backendContract } from '@onething/contract/backend'
import { processAlive, readDiscovery, readLiveDiscovery } from '@onething/client-next/client-next'
import type { ParsedArgs } from './cli-next-args.js'
import { connect } from './cli-next-connect.js'
import { CliExit, EXIT_CONTRACT_ERROR, printJson, usage } from './cli-next-output.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const BACKEND_ENTRY = path.join(REPO_ROOT, 'packages/backend-next/backend-standalone-main.ts')
const ENV_PROXY_FLAG = '--use-env-proxy'
const RUNTIME_PROBE = `process.stdout.write(JSON.stringify({ execPath: process.execPath, node: process.versions.node, bun: process.versions.bun ?? null, envProxy: process.allowedNodeEnvironmentFlags.has('${ENV_PROXY_FLAG}') }))`

export interface BackendRuntime {
  readonly execPath: string
  readonly node: string
}

interface RuntimeProbe extends BackendRuntime {
  readonly bun: string | null
  readonly envProxy: boolean
}

export async function runBackend(args: ParsedArgs): Promise<void> {
  const [, action] = args.positional
  if (action === 'start') return start(args)
  if (action === 'stop') return stop(args)
  if (action === 'status') return status(args)
  throw usage('backend start|stop|status')
}

export function backendRuntime(command = process.env.ONETHING_NEXT_NODE ?? 'node'): BackendRuntime {
  const engines = (JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { engines: { node: string } }).engines.node
  const probe = spawnSync(command, ['-e', RUNTIME_PROBE], { encoding: 'utf8' })
  const found = probe.status === 0 ? parseProbe(probe.stdout) : null
  if (found === null) throw runtimeError(`后端要用 node 跑,${command} 起不来或不是 node(装 node ${engines},或用环境变量 ONETHING_NEXT_NODE 指明 node 的路径)`)
  if (found.bun !== null) throw runtimeError(`${command} 其实是 bun ${found.bun}(${found.execPath});后端要用 node 跑,node-pty 在 bun 下起不来`)
  if (!versionInRange(found.node, engines)) throw runtimeError(`后端要 node ${engines}(package.json 的 engines),${found.execPath} 是 ${found.node}`)
  if (!found.envProxy) throw runtimeError(`${found.execPath}(${found.node})不认 ${ENV_PROXY_FLAG};后端出网要按 HTTPS_PROXY / HTTP_PROXY / NO_PROXY 走代理,换 .nvmrc 写的 node 24`)
  return { execPath: found.execPath, node: found.node }
}

export function versionInRange(version: string, range: string): boolean {
  return range.split(/\s+/).filter(Boolean).every((comparator) => {
    const match = /^(>=|<)(\d+(?:\.\d+)*)$/.exec(comparator)
    if (match === null) throw new Error(`engines.node 只认 >= 与 < 两种比较:${range}`)
    const order = compareVersions(version, match[2])
    return match[1] === '>=' ? order >= 0 : order < 0
  })
}

function compareVersions(left: string, right: string): number {
  const a = left.split('.').map(Number)
  const b = right.split('.').map(Number)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

function parseProbe(stdout: string): RuntimeProbe | null {
  try {
    return JSON.parse(stdout) as RuntimeProbe
  } catch {
    return null
  }
}

function runtimeError(message: string): CliExit {
  return new CliExit(EXIT_CONTRACT_ERROR, { error: { code: 'BACKEND_RUNTIME', message } })
}

async function start(args: ParsedArgs): Promise<void> {
  const live = await readLiveDiscovery(args.storeRoot)
  if (live !== null) { printJson({ started: false, alreadyRunning: true, ...live }); return }
  const runtime = backendRuntime()
  await fs.mkdir(path.join(args.storeRoot, 'log'), { recursive: true })
  const logFile = openSync(path.join(args.storeRoot, 'log', 'backend.log'), 'a')
  const foreground = args.flags.foreground === true
  const child = spawn(runtime.execPath, [ENV_PROXY_FLAG, '--import', import.meta.resolve('tsx'), BACKEND_ENTRY, '--store', args.storeRoot, '--launched-by', 'cli'], {
    cwd: REPO_ROOT,
    detached: !foreground,
    stdio: foreground ? 'inherit' : ['ignore', logFile, logFile],
    env: { ...process.env, ONETHING_NEXT_STORE_PATH: args.storeRoot },
  })
  if (foreground) {
    await new Promise<void>((resolve) => child.on('exit', () => resolve()))
    return
  }
  child.unref()
  for (let i = 0; i < 100; i++) {
    const found = await readDiscovery(args.storeRoot)
    if (found !== null && found.pid === child.pid) { printJson({ started: true, ...found, runtime }); return }
    if (child.exitCode !== null) throw new CliExit(EXIT_CONTRACT_ERROR, { error: { code: 'BACKEND_EXITED', message: `后端进程退出了,看 ${path.join(args.storeRoot, 'log', 'backend.log')}` } })
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new CliExit(EXIT_CONTRACT_ERROR, { error: { code: 'BACKEND_TIMEOUT', message: '10 秒内没等到发现文件' } })
}

async function stop(args: ParsedArgs): Promise<void> {
  const live = await readLiveDiscovery(args.storeRoot)
  if (live === null) { printJson({ stopped: false, running: false }); return }
  process.kill(live.pid, 'SIGTERM')
  for (let i = 0; i < 100; i++) {
    if (!processAlive(live.pid)) { printJson({ stopped: true, pid: live.pid }); return }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new CliExit(EXIT_CONTRACT_ERROR, { error: { code: 'BACKEND_STILL_ALIVE', message: `SIGTERM 之后 10 秒 pid ${live.pid} 还活着` } })
}

async function status(args: ParsedArgs): Promise<void> {
  const live = await readLiveDiscovery(args.storeRoot)
  if (live === null) { printJson({ running: false, storeRoot: args.storeRoot }); return }
  const { client } = await connect(args.storeRoot)
  const info = await client.of(backendContract).queries.status({})
  printJson({ running: true, host: live.host, port: live.port, ...info })
}
