import type { BackgroundExit } from '@onething/backend-next/process'
import { killProcessGroup } from '../toolkit-process-tool.js'
import type { ToolContext } from '../toolkit-tool.js'
import { BashLogScreen } from './toolkit-tool-bash-log.js'
import { spawnBash } from './toolkit-tool-bash-terminal.js'

export const BACKGROUND_LOG_FLUSH_MS = 500

export interface BackgroundStart {
  readonly number: number
  readonly pid: number
  readonly outputFile: string
}

export async function startInBackground(ctx: ToolContext, command: string): Promise<BackgroundStart> {
  const child = await spawnBash(ctx, command)
  const untrack = ctx.processGroups.track(child.pid)
  let resolveExit: (exit: BackgroundExit) => void = () => {}
  const exited = new Promise<BackgroundExit>((resolve) => { resolveExit = resolve })
  const started = ctx.background.start({
    sessionId: ctx.sessionId, command, pid: child.pid, exited,
    openLog: (number) => ctx.outputs.openLog(number, (earlierFile) => ctx.text('result log continued', { path: earlierFile })),
    kill: () => { killProcessGroup(child.pid) },
  })
  const { log } = started
  const screen = new BashLogScreen()
  const flush: { cancel: (() => void) | null } = { cancel: null }
  child.onData((data) => {
    started.output(data)
    screen.write(data, () => { log.write(screen.settledText('scrollback')) })
    flush.cancel ??= ctx.clock.setTimeout(() => {
      flush.cancel = null
      log.write(screen.settledText('cursor'))
    }, BACKGROUND_LOG_FLUSH_MS)
  })
  void child.exited.then(({ exitCode, signal }) => {
    killProcessGroup(child.pid)
    untrack()
    flush.cancel?.()
    void screen.restText().catch(() => '').then((rest) => log.end(rest)).then(() => { resolveExit({ exitCode, signal }) })
  })
  return { number: started.number, pid: child.pid, outputFile: started.outputFile }
}
