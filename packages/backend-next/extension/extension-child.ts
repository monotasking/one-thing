import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { Duplex } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { EXTENSION_PROTOCOL_VERSION, TO_EXTENSION, type ManifestOnWire } from '@onething/contract/extension-protocol'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import { ProtocolPeer, StreamMessageReader, StreamMessageWriter } from '@onething/extension-sdk/host'
import type { ExtensionLine } from './extension-bridge.js'

export const EXTENSION_RUNTIME_DIR = 'extension-runtime'

const LOAD_BUDGET_MS = 10_000
const LEAVE_BUDGET_MS = 1_000
const PIPE_FD = 3
const OUTPUT_KEPT_CHARS = 32 * 1024
const REASON_CHARS = 800
const NODE_FRAME = /^ +at .*\(?node:.*\n?/gm
const NODE_FOOTER = /\n+Node\.js v[\d.]+\s*$/

export interface ExtensionEnd {
  readonly reason: string
  readonly asked: boolean
}

export interface ExtensionChildOptions {
  readonly id: string
  readonly file: string
  readonly manifestInFull: boolean
  readonly clock: Clock
  readonly log: Logger
  readonly trackGroup: (pgid: number) => () => void
}

export class ExtensionChild implements ExtensionLine {
  readonly peer: ProtocolPeer
  readonly ended: Promise<ExtensionEnd>
  private readonly child: ChildProcess
  private readonly pipe: Duplex
  private started: Promise<ManifestOnWire> | null = null
  private killedFor: string | null = null
  private leaving = false
  private errors = ''
  private kept = ''

  constructor(private readonly options: ExtensionChildOptions) {
    const child = spawn(process.execPath, ['--enable-source-maps', '--disable-warning=ExperimentalWarning', runtimeEntry(), options.file, options.id, options.manifestInFull ? 'in-full' : ''], {
      cwd: path.dirname(options.file), detached: true, stdio: ['ignore', 'pipe', 'pipe', 'pipe'], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    })
    this.child = child
    this.pipe = child.stdio[PIPE_FD] as Duplex
    this.pipe.on('error', () => undefined)
    this.peer = new ProtocolPeer({ reader: new StreamMessageReader(this.pipe), writer: new StreamMessageWriter(this.pipe) })
    child.stdout?.on('data', (chunk: Buffer) => { this.noted(chunk.toString('utf8')) })
    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      this.errors = `${this.errors}${text}`.slice(-OUTPUT_KEPT_CHARS)
      this.noted(text)
    })
    const untrack = child.pid === undefined ? () => undefined : options.trackGroup(child.pid)
    this.ended = new Promise<ExtensionEnd>((resolve) => {
      child.once('error', (err) => { if (child.pid === undefined) resolve({ reason: `起不来:${err.message}`, asked: false }) })
      child.once('exit', (code, signal) => {
        this.signalGroup('SIGKILL')
        untrack()
        setImmediate(() => { resolve({ reason: this.reasonOf(code, signal), asked: this.leaving }) })
      })
    })
    void this.ended.then(({ reason }) => { this.peer.end(reason) })
  }

  async start(): Promise<void> {
    await this.manifest()
  }

  manifest(): Promise<ManifestOnWire> {
    this.started ??= this.initialize()
    return this.started
  }

  farewell(): Promise<string> {
    return this.ended.then(({ reason }) => reason)
  }

  noted(text: string): void {
    this.kept = `${this.kept}${text.endsWith('\n') ? text : `${text}\n`}`.slice(-OUTPUT_KEPT_CHARS)
    this.options.log.debug('extension output', { text: text.trimEnd().slice(0, REASON_CHARS) })
  }

  output(): string {
    return this.kept
  }

  stuck(): void {
    this.kill('没有回应,多半是死循环')
  }

  async close(): Promise<void> {
    this.killedFor ??= '停掉了'
    this.leaving = true
    this.peer.end('停掉了')
    this.pipe.destroy()
    const cancel = this.options.clock.setTimeout(() => { this.signalGroup('SIGKILL') }, LEAVE_BUDGET_MS)
    await this.ended
    cancel()
  }

  private kill(reason: string): void {
    this.killedFor ??= reason
    this.signalGroup('SIGKILL')
  }

  private async initialize(): Promise<ManifestOnWire> {
    this.peer.listen()
    const cancel = this.options.clock.setTimeout(() => { this.kill(`${LOAD_BUDGET_MS / 1000} 秒还没加载完`) }, LOAD_BUDGET_MS)
    try {
      return await Promise.race([
        this.peer.request(TO_EXTENSION.initialize, { protocol: EXTENSION_PROTOCOL_VERSION, id: this.options.id }).then((answer) => answer.manifest),
        this.ended.then(({ reason }) => { throw new Error(reason) }),
      ])
    } catch (err) {
      const reason = err instanceof Error && err.name === 'PeerGoneError' ? new Error((await this.ended).reason) : err
      await this.close()
      throw reason
    } finally {
      cancel()
    }
  }

  private signalGroup(signal: NodeJS.Signals): void {
    if (this.child.pid === undefined) return
    try {
      process.kill(-this.child.pid, signal)
    } catch {
      return
    }
  }

  private reasonOf(code: number | null, signal: NodeJS.Signals | null): string {
    if (this.killedFor !== null) return this.killedFor
    const how = signal === null ? `自己退出了,退出码 ${code}` : `被信号 ${signal} 结束了`
    const said = this.errors.replace(NODE_FOOTER, '').replaceAll(NODE_FRAME, '').trim().slice(-REASON_CHARS)
    return said === '' ? how : `${how}\n${said}`
  }
}

export function runtimeEntry(moduleUrl: string = import.meta.url): string {
  const here = path.dirname(fileURLToPath(moduleUrl))
  const bundled = path.join(here, EXTENSION_RUNTIME_DIR, 'extension-sdk-run.mjs')
  return existsSync(bundled) ? bundled : path.resolve(here, '../../extension-sdk/extension-sdk-run.ts')
}
