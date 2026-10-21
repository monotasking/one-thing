import { createWriteStream, promises as fs } from 'node:fs'
import path from 'node:path'
import type { BackgroundExit } from '@onething/backend-next/process'
import { killProcessGroup } from '../toolkit-process-tool.js'
import type { ToolContext } from '../toolkit-tool.js'
import { BashLogScreen } from './toolkit-tool-bash-log.js'
import { BACKGROUND_LOG_PREFIX } from './toolkit-tool-bash-output.js'
import { signalName, spawnBash } from './toolkit-tool-bash-terminal.js'

export const BACKGROUND_LOG_FLUSH_MS = 500

export interface BackgroundStart {
  readonly number: number
  readonly pid: number
  readonly outputFile: string
}

export async function startInBackground(ctx: ToolContext, command: string): Promise<BackgroundStart> {
  await fs.mkdir(ctx.scratchDir, { recursive: true, mode: 0o700 })
  const child = await spawnBash(ctx, command)
  const untrack = ctx.processGroups.track(child.pid)
  let resolveExit: (exit: BackgroundExit) => void = () => {}
  const exited = new Promise<BackgroundExit>((resolve) => { resolveExit = resolve })
  const started = ctx.background.start({
    sessionId: ctx.sessionId, command, pid: child.pid, exited,
    outputFileOf: (number) => path.join(ctx.scratchDir, `${BACKGROUND_LOG_PREFIX}${number}.log`),
    kill: () => { killProcessGroup(child.pid) },
  })
  const log = createWriteStream(started.outputFile, { flags: 'w', mode: 0o600 })
  log.on('error', (err) => { ctx.log.warn('background output file write failed', { number: started.number, err }) })
  const append = (text: string): void => { if (text !== '') log.write(text) }
  const screen = new BashLogScreen()
  const flush: { cancel: (() => void) | null } = { cancel: null }
  child.onData((data) => {
    started.output(data)
    screen.write(data, () => { append(screen.settledText('scrollback')) })
    flush.cancel ??= ctx.clock.setTimeout(() => {
      flush.cancel = null
      append(screen.settledText('cursor'))
    }, BACKGROUND_LOG_FLUSH_MS)
  })
  child.onExit(({ exitCode, signal }) => {
    killProcessGroup(child.pid)
    untrack()
    flush.cancel?.()
    void screen.restText().catch(() => '').then((rest) => { log.end(rest, () => { resolveExit({ exitCode, signal: signalName(signal) }) }) })
  })
  return { number: started.number, pid: child.pid, outputFile: started.outputFile }
}
