import type {
  TerminalAttachResponse,
  TerminalCreateRequest,
  TerminalCreateResponse,
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalListResponse,
  TerminalSimpleResponse,
} from '@shared/ipc/terminal'
import { chooseBackend } from './backends'
import { NextTerminalPort } from './next/terminal-next'
import { connectLegacyTerminalPort } from './terminal-port-legacy'


export type TerminalDataFact = TerminalDataEvent

export type TerminalExitFact = TerminalExitEvent

export interface TerminalPort {
  ready(): Promise<unknown>
  create(request: TerminalCreateRequest): Promise<TerminalCreateResponse>
  list(): Promise<TerminalListResponse>
  write(terminalId: string, data: string): Promise<TerminalSimpleResponse>
  resize(terminalId: string, cols: number, rows: number): Promise<TerminalSimpleResponse>
  kill(terminalId: string): Promise<TerminalSimpleResponse>
  attach(terminalId: string): Promise<TerminalAttachResponse>
  ack(terminalId: string, bytes: number, generation: number): Promise<TerminalSimpleResponse>
  onData(callback: (fact: TerminalDataFact) => void): () => void
  onExit(callback: (fact: TerminalExitFact) => void): () => void
}

let port: TerminalPort | undefined

export function configureTerminalPort(next: TerminalPort | undefined): void {
  port = next
}

type ConnectTerminalPort = () => Promise<TerminalPort>
const legacyTerminal = (): ConnectTerminalPort => connectLegacyTerminalPort
const nextTerminal = (): ConnectTerminalPort => async () => new NextTerminalPort()

let pending: Promise<TerminalPort> | undefined

export function terminalPort(): Promise<TerminalPort> {
  if (port) return Promise.resolve(port)
  pending ??= chooseBackend({ legacy: legacyTerminal, next: nextTerminal })()
  return pending
}

export function resetTerminalPort(): void {
  port = undefined
  pending = undefined
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetTerminalPort)
}
