import { randomUUID } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { ContractError } from '@onething/contract/contract-define'
import { TERMINAL_DEFAULT_COLS, TERMINAL_DEFAULT_ROWS, TERMINAL_REPLAY_MAX_CHARS, type Terminal } from '@onething/contract/terminal'
import { SignalBatch, type ExtensionApi, type PtyExit, type PtyHandle } from '@onething/backend-next/extension'
import { TerminalReplay, type TerminalReplayAnswer } from './terminal-replay.js'
import { loginShell } from './terminal-shell.js'

export const TERMINAL_OUTPUT_SIGNAL = 'terminal.output'
export const TERMINAL_OPENED_SIGNAL = 'terminal.opened'
export const TERMINAL_EXITED_SIGNAL = 'terminal.exited'
export const TERMINAL_CLOSED_SIGNAL = 'terminal.closed'

export interface TerminalOpenInput {
  readonly cwd?: string
  readonly cols?: number
  readonly rows?: number
}

interface OpenTerminal {
  row: Terminal
  readonly pty: PtyHandle
  readonly output: SignalBatch<{ terminalId: string }>
  readonly replay: TerminalReplay
  readonly settled: Promise<void>
}

export class TerminalRegistry {
  private readonly terminals = new Map<string, OpenTerminal>()

  constructor(private readonly api: ExtensionApi) {}

  async open(input: TerminalOpenInput): Promise<Terminal> {
    const cwd = input.cwd ?? os.homedir()
    if (!path.isAbsolute(cwd) || (await this.api.files.stat(cwd))?.kind !== 'directory') throw new ContractError('CWD_NOT_FOUND', `cwd 不是一个存在的目录的绝对路径:${cwd}`, { cwd })
    const shell = loginShell(process.env, process.platform)
    const cols = input.cols ?? TERMINAL_DEFAULT_COLS
    const rows = input.rows ?? TERMINAL_DEFAULT_ROWS
    const pty = await this.api.process.pty(shell.file, shell.args, { cwd, env: shell.env, cols, rows })
    const terminalId = randomUUID()
    const replay = new TerminalReplay(TERMINAL_REPLAY_MAX_CHARS)
    const output = new SignalBatch({
      emit: (name, frame) => {
        replay.push(frame)
        this.api.signals.emit(name, frame)
      },
    }, this.api.clock, TERMINAL_OUTPUT_SIGNAL, { terminalId })
    pty.onData((text) => { output.write(text) })
    const row: Terminal = { terminalId, shell: shell.file, cwd, pid: pty.pid, cols, rows, startedAt: this.api.clock.now(), status: 'running', exitCode: null, signal: null }
    const terminal: OpenTerminal = { row, pty, output, replay, settled: pty.exited.then((exit) => { this.markExited(terminal, exit) }) }
    this.terminals.set(terminalId, terminal)
    this.api.signals.emit(TERMINAL_OPENED_SIGNAL, row)
    return row
  }

  write(terminalId: string, data: string): void {
    this.running(terminalId).pty.write(data)
  }

  resize(terminalId: string, cols: number, rows: number): Terminal {
    const terminal = this.running(terminalId)
    terminal.pty.resize(cols, rows)
    terminal.row = { ...terminal.row, cols, rows }
    return terminal.row
  }

  async close(terminalId: string): Promise<Terminal> {
    const terminal = this.find(terminalId)
    await terminal.pty.close()
    await terminal.settled
    if (this.terminals.delete(terminalId)) this.api.signals.emit(TERMINAL_CLOSED_SIGNAL, { terminalId })
    return terminal.row
  }

  list(): Terminal[] {
    return [...this.terminals.values()].map((terminal) => terminal.row)
  }

  replay(terminalId: string, afterSeq: number): TerminalReplayAnswer & { readonly terminalId: string } {
    const terminal = this.find(terminalId)
    terminal.output.flush()
    return { terminalId, ...terminal.replay.after(afterSeq) }
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.terminals.keys()].map((terminalId) => this.close(terminalId)))
  }

  private markExited(terminal: OpenTerminal, exit: PtyExit): void {
    terminal.output.flush()
    const exitCode = exit.signal === null ? exit.exitCode : null
    terminal.row = { ...terminal.row, status: 'exited', exitCode, signal: exit.signal }
    this.api.signals.emit(TERMINAL_EXITED_SIGNAL, { terminalId: terminal.row.terminalId, exitCode, signal: exit.signal })
  }

  private find(terminalId: string): OpenTerminal {
    const terminal = this.terminals.get(terminalId)
    if (terminal === undefined) throw new ContractError('TERMINAL_NOT_FOUND', `没有终端 ${terminalId}(关掉了,或后端重启过)`, { terminalId })
    return terminal
  }

  private running(terminalId: string): OpenTerminal {
    const terminal = this.find(terminalId)
    if (terminal.row.status === 'exited') throw new ContractError('TERMINAL_EXITED', `终端 ${terminalId} 的 shell 已经退出,不能再写、改尺寸`, { terminalId })
    return terminal
  }
}
