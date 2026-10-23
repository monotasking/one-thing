import { constants } from 'node:os'

export interface PtyOptions {
  readonly cwd: string
  readonly env: Readonly<Record<string, string | undefined>>
  readonly cols: number
  readonly rows: number
}

export interface PtyExit {
  readonly exitCode: number
  readonly signal: string | null
}

export interface Pty {
  readonly pid: number
  readonly exited: Promise<PtyExit>
  onData(listener: (text: string) => void): () => void
  write(text: string): void
  resize(cols: number, rows: number): void
}

export interface PtyHandle extends Pty {
  close(): Promise<PtyExit>
}

const nativeModules: { pty?: Promise<typeof import('node-pty')> } = {}

export async function openPty(file: string, args: readonly string[], options: PtyOptions): Promise<Pty> {
  nativeModules.pty ??= import('node-pty')
  const pty = (await nativeModules.pty).spawn(file, [...args], { cols: options.cols, rows: options.rows, cwd: options.cwd, env: { ...options.env } })
  const exited = new Promise<PtyExit>((resolve) => { pty.onExit(({ exitCode, signal }) => { resolve({ exitCode, signal: signalName(signal) }) }) })
  return {
    pid: pty.pid,
    exited,
    onData: (listener) => {
      const subscription = pty.onData(listener)
      return () => { subscription.dispose() }
    },
    write: (text) => { pty.write(text) },
    resize: (cols, rows) => { pty.resize(cols, rows) },
  }
}

function signalName(signal: number | undefined): string | null {
  if (signal === undefined || signal === 0) return null
  return Object.entries(constants.signals).find(([, value]) => value === signal)?.[0] ?? String(signal)
}
