import net from 'node:net'
import path from 'node:path'
import os from 'node:os'
import { createStderrLogger } from './logging/logging.js'
import { assembleBackend, type Backend } from './backend.js'
import { BUILTIN_EXTENSIONS, TEST_EXTENSIONS } from './extensions/builtin-extensions.js'

const EXIT_WITH_PARENT_FLAG = '--exit-with-parent'
const PARENT_LIFELINE_FD = 3
const SHUTDOWN_DEADLINE_MS = 8_000
const TEST_EXTENSIONS_ENV = 'ONETHING_NEXT_TEST_EXTENSIONS'

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag)
  return index >= 0 ? process.argv[index + 1] : undefined
}

const storeRoot = path.resolve(argValue('--store') ?? process.env.ONETHING_NEXT_STORE_PATH ?? path.join(os.homedir(), '.onething-next'))
const port = Number(argValue('--port') ?? process.env.ONETHING_NEXT_PORT ?? '0')
const host = argValue('--host') ?? '127.0.0.1'
const defaults = { providerId: process.env.ONETHING_NEXT_PROVIDER ?? 'deepseek', modelId: process.env.ONETHING_NEXT_MODEL ?? 'deepseek-flash' }
const log = createStderrLogger('backend-next')
const extensions = process.env[TEST_EXTENSIONS_ENV] === '1' ? [...TEST_EXTENSIONS, ...BUILTIN_EXTENSIONS] : BUILTIN_EXTENSIONS

const shutdownState = { started: false }

function openParentLifeline(): net.Socket {
  try {
    return new net.Socket({ fd: PARENT_LIFELINE_FD, readable: true, writable: false })
  } catch (err) {
    log.error('parent lifeline is not open', { flag: EXIT_WITH_PARENT_FLAG, fd: PARENT_LIFELINE_FD, err })
    process.exit(1)
  }
}

function watchParentLifeline(lifeline: net.Socket): void {
  lifeline.once('close', () => { void shutdown('parent lifeline closed') })
  lifeline.on('error', (err) => { log.warn('parent lifeline failed', { err }) })
  lifeline.resume()
  lifeline.unref()
}

async function shutdown(reason: string): Promise<void> {
  if (shutdownState.started) return
  shutdownState.started = true
  log.info('shutting down', { reason })
  const startedAt = Date.now()
  const deadline = setTimeout(() => { log.error('shutdown deadline hit'); process.exit(1) }, SHUTDOWN_DEADLINE_MS)
  const backend = await assembling.catch(() => null)
  await backend?.dispose()
  clearTimeout(deadline)
  log.info('shut down', { reason, ms: Date.now() - startedAt })
  process.exit(backend === null ? 1 : 0)
}

const lifeline = process.argv.includes(EXIT_WITH_PARENT_FLAG) ? openParentLifeline() : null
const assembling: Promise<Backend> = assembleBackend({
  storeRoot, extensions, defaults, log, http: { host, port }, launchedBy: argValue('--launched-by'),
  onShutdownRequested: () => { void shutdown('backend.shutdown') },
})
if (lifeline !== null) watchParentLifeline(lifeline)
process.on('SIGTERM', () => { void shutdown('SIGTERM') })
process.on('SIGINT', () => { void shutdown('SIGINT') })

void assembling.then((backend) => {
  process.title = 'onething-backend-next'
  const address = backend.address()
  log.info('backend ready', { pid: process.pid, storeRoot, host: address?.host, port: address?.port, exitWithParent: lifeline !== null })
}, (err: unknown) => {
  log.error('backend failed to start', { err })
  process.exit(1)
})
