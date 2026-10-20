import path from 'node:path'
import os from 'node:os'
import { createStderrLogger } from './logging/logging.js'
import { assembleBackend } from './backend.js'
import { BUILTIN_EXTENSIONS } from './extensions/builtin-extensions.js'

function argValue(flag: string): string | undefined {
  const index = process.argv.indexOf(flag)
  return index >= 0 ? process.argv[index + 1] : undefined
}

const storeRoot = path.resolve(argValue('--store') ?? process.env.ONETHING_NEXT_STORE_PATH ?? path.join(os.homedir(), '.onething-next'))
const port = Number(argValue('--port') ?? process.env.ONETHING_NEXT_PORT ?? '0')
const host = argValue('--host') ?? '127.0.0.1'
const defaults = { providerId: process.env.ONETHING_NEXT_PROVIDER ?? 'deepseek', modelId: process.env.ONETHING_NEXT_MODEL ?? 'deepseek-chat' }
const log = createStderrLogger('backend-next')

const shutdownState = { started: false }
const backend = await assembleBackend({
  storeRoot, extensions: BUILTIN_EXTENSIONS, defaults, log, http: { host, port }, sandbox: process.env.ONETHING_NEXT_SANDBOX === 'off' ? 'off' : 'os',
  onShutdownRequested: () => { void shutdown('backend.shutdown') },
})

async function shutdown(reason: string): Promise<void> {
  if (shutdownState.started) return
  shutdownState.started = true
  log.info('shutting down', { reason })
  const deadline = setTimeout(() => { log.error('shutdown deadline hit'); process.exit(1) }, 8_000)
  await backend.dispose()
  clearTimeout(deadline)
  process.exit(0)
}

process.on('SIGTERM', () => { void shutdown('SIGTERM') })
process.on('SIGINT', () => { void shutdown('SIGINT') })
process.title = 'onething-backend-next'
const address = backend.address()
log.info('backend ready', { pid: process.pid, storeRoot, host: address?.host, port: address?.port })
