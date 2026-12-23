#!/usr/bin/env node

import { spawn } from 'node:child_process'
import { createServer } from 'vite'
import electronPath from 'electron'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import {
  createChildShutdown,
  DEV_ELECTRON_SHUTDOWN_GRACE_MS,
  observeChildClose,
  shutdownFailed,
} from '../../../scripts/lib/dev-process-shutdown.mjs'

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const electronBuild = (async () => {
  const build = spawn(process.execPath, [path.join(appRoot, 'scripts/build-electron.mjs')], {
    cwd: appRoot,
    stdio: 'inherit',
  })
  const result = await observeChildClose(build).promise
  if (result.error) throw result.error
  if (result.code !== 0) throw new Error(`electron:build 退出码 ${result.code}, signal ${result.signal}`)
})()
electronBuild.catch(() => {})

const server = await createServer({ configFile: path.join(appRoot, 'vite.config.ts') })
await server.listen()
const url = server.resolvedUrls?.local?.[0]
if (!url) throw new Error('vite dev server 没给出本地地址')
server.printUrls()


try { await electronBuild }
catch (error) { await server.close().catch(() => {}); throw error }

const electron = spawn(electronPath, [path.join(appRoot, 'dist-electron/main.cjs')], {
  cwd: appRoot,
  stdio: 'inherit',
  env: { ...process.env, ONETHING_REACT_DEV_SERVER_URL: url, ONETHING_NEXT_TEXTS_DIR: path.resolve(appRoot, '../../packages/backend-next') },
})


const electronShutdown = createChildShutdown({
  child: electron,
  graceMs: DEV_ELECTRON_SHUTDOWN_GRACE_MS,
  onTimeout: () => console.error(`[electron:dev] Electron did not close within ${DEV_ELECTRON_SHUTDOWN_GRACE_MS / 1000} s; forcing its owned process to stop. Shutdown failed; the store lock may be retained.`),
})
let shuttingDown

function shutdown(signal = 'SIGTERM') {
  if (shuttingDown) return shuttingDown
  shuttingDown = Promise.resolve().then(async () => {
    const result = await electronShutdown.stop(signal)
    let exitCode = shutdownFailed(result) || process.exitCode ? 1 : 0
    try { await server.close() }
    catch (error) {
      console.error('[electron:dev] Vite shutdown failed:', error)
      exitCode = 1
    }
    for (const error of result.signalErrors) console.error('[electron:dev] Could not signal Electron:', error)
    if (result.error) console.error('[electron:dev] Electron process failed:', result.error)
    process.exit(exitCode)
  })
  return shuttingDown
}

void electronShutdown.closed.then(result => {
  // An unexpected signal is a failed child, not a successful application exit.
  if (!shuttingDown && result.signal) process.exitCode = 1
  return shutdown()
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { void shutdown(signal) })
}
