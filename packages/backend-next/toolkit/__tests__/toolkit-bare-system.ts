import { systemClock } from '@onething/backend-next/clock'
import { FileOnDisk } from '../toolkit-opened-file.js'
import { resolveToolPath } from '../toolkit-tool-path.js'
import type { ToolSystem } from '../toolkit-gate.js'
import { runInTerminal, type ShellPlace } from '../tools/toolkit-tool-bash-terminal.js'

export function bareSystem(workdir: string, shell: Partial<ShellPlace> = {}): ToolSystem {
  return {
    open: (file, access) => {
      const absolute = resolveToolPath(workdir, file)
      return Promise.resolve(new FileOnDisk(absolute, absolute, access))
    },
    fetch: (send, ...request) => send(...request),
    start: (command) => runInTerminal({ cwd: workdir, clock: systemClock, signal: new AbortController().signal, processGroups: { track: () => () => undefined }, output: () => undefined, env: {}, binDir: null, ...shell }, command),
    ask: () => Promise.reject(new Error('这里不问人')),
  }
}
