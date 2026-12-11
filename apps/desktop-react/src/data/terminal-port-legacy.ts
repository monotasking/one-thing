import { terminalRouter } from '@shared/ipc/terminal'
import type { TerminalDataFact, TerminalExitFact, TerminalPort } from './terminal-port'


export function asDataEvent(data: unknown): TerminalDataFact | null {
  if (!data || typeof data !== 'object') return null
  const row = data as Record<string, unknown>
  if (typeof row.terminalId !== 'string') return null
  if (typeof row.seq !== 'number' || !Number.isFinite(row.seq)) return null
  if (typeof row.data !== 'string') return null
  return { terminalId: row.terminalId, seq: row.seq, data: row.data }
}

export function asExitEvent(data: unknown): TerminalExitFact | null {
  if (!data || typeof data !== 'object') return null
  const row = data as Record<string, unknown>
  if (typeof row.terminalId !== 'string') return null
  const code = row.exitCode
  if (code !== null && (typeof code !== 'number' || !Number.isFinite(code))) return null
  return { terminalId: row.terminalId, exitCode: code }
}

export async function connectLegacyTerminalPort(): Promise<TerminalPort> {
  const { onethingClient, whenConnected } = await import('../platform/connection')
  const client = await onethingClient()
  const terminal = client.api(terminalRouter)
  const onFrame = <T>(name: string, parse: (data: unknown) => T | null, cb: (fact: T) => void) =>
    client.events.onAny((frame) => {
      if (frame.name !== name) return
      const fact = parse(frame.data)
      if (fact) cb(fact)
    })
  return {
    ready: () => whenConnected(),
    create: (request) => terminal.create(request),
    list: () => terminal.list({}),
    write: (terminalId, data) => terminal.write({ terminalId, data }),
    resize: (terminalId, cols, rows) => terminal.resize({ terminalId, cols, rows }),
    kill: (terminalId) => terminal.kill({ terminalId }),
    attach: (terminalId) => terminal.attach({ terminalId }),
    ack: (terminalId, bytes, generation) => terminal.ack({ terminalId, bytes, generation }),
    onData: (cb) => onFrame('terminal:data', asDataEvent, cb),
    onExit: (cb) => onFrame('terminal:exit', asExitEvent, cb),
  }
}
