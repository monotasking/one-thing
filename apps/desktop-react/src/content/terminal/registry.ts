import { invalidateTerminalList } from '../../data/terminal-source'
import { terminalPort } from '../../data/terminal-port'
import { onThemeApplied } from '../../theme/theme-source'
import { TerminalSession } from './session'
import { forgetTerminalCwd, rememberTerminalCwd } from './terminal-memory'
import type { TerminalScreen } from './screen'


const REGISTRY = new Map<string, TerminalSession>()

let makeScreen: (() => TerminalScreen) | undefined

export function configureTerminalScreenFactory(next: (() => TerminalScreen) | undefined): void {
  makeScreen = next
}

const FOCUS_REQUESTS = new Set<string>()

export function requestTerminalFocus(id: string): void {
  FOCUS_REQUESTS.add(id)
}

export function hasTerminalFocusRequest(id: string): boolean {
  return FOCUS_REQUESTS.has(id)
}

export function takeTerminalFocusRequest(id: string): boolean {
  return FOCUS_REQUESTS.delete(id)
}

let offTheme: (() => void) | undefined

function ensureThemeSubscription(): void {
  offTheme ??= onThemeApplied(() => {
    for (const session of REGISTRY.values()) session.refreshFace()
  })
}

export function terminalSessionOf(id: string, initialTitle = ''): TerminalSession {
  const now = REGISTRY.get(id)
  if (now) return now
  if (!makeScreen) throw new Error('terminal screen 还没登记 —— import content/terminal/screen')
  ensureThemeSubscription()
  const session = new TerminalSession(id, { port: lazyPort(), screen: makeScreen() }, initialTitle)
  REGISTRY.set(id, session)
  void session.attach()
  return session
}

export function peekTerminalSession(id: string): TerminalSession | undefined {
  return REGISTRY.get(id)
}

export function closeTerminal(id: string): void {
  const session = REGISTRY.get(id)
  REGISTRY.delete(id)
  if (session) {
    void session.kill()
    session.dispose()
  }
  forgetTerminalCwd(id)
  invalidateTerminalList()
}

export async function createTerminal(options: { cwd?: string; sessionId?: string } = {}): Promise<string> {
  const port = await terminalPort()
  await port.ready()
  const answer = await port.create(options)
  if (!answer.success || !answer.terminal) throw new Error(answer.error || 'terminal.create 未成功')
  rememberTerminalCwd(answer.terminal.id, answer.terminal.cwd)
  invalidateTerminalList()
  return answer.terminal.id
}

function lazyPort(): import('../../data/terminal-port').TerminalPort {
  const of = () => terminalPort()
  return {
    ready: () => of().then((p) => p.ready()),
    create: (request) => of().then((p) => p.create(request)),
    list: () => of().then((p) => p.list()),
    write: (id, data) => of().then((p) => p.write(id, data)),
    resize: (id, cols, rows) => of().then((p) => p.resize(id, cols, rows)),
    kill: (id) => of().then((p) => p.kill(id)),
    attach: (id) => of().then((p) => p.attach(id)),
    ack: (id, bytes, generation) => of().then((p) => p.ack(id, bytes, generation)),
    onData: (cb) => forward((p) => p.onData(cb)),
    onExit: (cb) => forward((p) => p.onExit(cb)),
  }
}

function forward(subscribe: (port: import('../../data/terminal-port').TerminalPort) => () => void): () => void {
  let off: (() => void) | undefined
  let cancelled = false
  void terminalPort().then((port) => {
    if (cancelled) return
    off = subscribe(port)
  })
  return () => {
    cancelled = true
    off?.()
    off = undefined
  }
}

export function resetTerminalRegistry(): void {
  for (const session of REGISTRY.values()) session.dispose()
  REGISTRY.clear()
  FOCUS_REQUESTS.clear()
  offTheme?.()
  offTheme = undefined
}

if (import.meta.hot) {
  import.meta.hot.dispose(resetTerminalRegistry)
}
