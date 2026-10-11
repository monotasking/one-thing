import { spawn } from 'node:child_process'
import { promises as fs, openSync } from 'node:fs'
import path from 'node:path'
import { backendContract } from '@onething/contract/backend'
import { processAlive, readDiscovery, readLiveDiscovery } from '@onething/client-next/client-next'
import type { ParsedArgs } from './cli-next-args.js'
import { connect } from './cli-next-connect.js'
import { CliExit, EXIT_CONTRACT_ERROR, printJson, usage } from './cli-next-output.js'

const BACKEND_ENTRY = path.resolve(import.meta.dirname, '../../../packages/backend-next/backend-standalone-main.ts')

export async function runBackend(args: ParsedArgs): Promise<void> {
  const [, action] = args.positional
  if (action === 'start') return start(args)
  if (action === 'stop') return stop(args)
  if (action === 'status') return status(args)
  throw usage('backend start|stop|status')
}

async function start(args: ParsedArgs): Promise<void> {
  const live = await readLiveDiscovery(args.storeRoot)
  if (live !== null) { printJson({ started: false, alreadyRunning: true, ...live }); return }
  await fs.mkdir(path.join(args.storeRoot, 'log'), { recursive: true })
  const logFile = openSync(path.join(args.storeRoot, 'log', 'backend.log'), 'a')
  const foreground = args.flags.foreground === true
  const child = spawn(process.execPath, [BACKEND_ENTRY, '--store', args.storeRoot], {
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
    if (found !== null && found.pid === child.pid) { printJson({ started: true, ...found }); return }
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
