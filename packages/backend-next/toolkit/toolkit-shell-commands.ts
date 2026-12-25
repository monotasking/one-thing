import { randomBytes } from 'node:crypto'
import { existsSync, promises as fs } from 'node:fs'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAdaptorServer, type ServerType } from '@hono/node-server'
import { Hono } from 'hono'
import type { Logger } from '@onething/backend-next/logging'
import { ANSWERS, SHELL_COMMAND_PASS_ENV, SHELL_COMMAND_URL_ENV, STARTS_PROGRAM, shellQuoted } from './toolkit-shell-quote.js'
import type { ToolContext } from './toolkit-tool.js'

export const SHELL_COMMAND_PATH = '/command'
export const BUNDLED_LAUNCHER_FILE = 'backend-next-command.cjs'

const LAUNCHER_SOURCE_FILE = 'toolkit-shell-command-launcher.ts'
const COMMAND_NAME = /^[a-z][a-z0-9-]*$/

export interface ShellCommandRequest {
  readonly name: string
  readonly args: readonly string[]
  readonly stdin: string
}

export interface ShellCommandResult {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number
}

export type ShellCommandContext = Pick<ToolContext, 'sessionId' | 'spaceId' | 'runId' | 'callId' | 'workdir' | 'signal' | 'log' | 'keepMedia' | 'attachMedia'> & { readonly sys: Pick<ToolContext['sys'], 'ask'> }

export interface ShellProgramStart {
  readonly file: string
  readonly args: readonly string[]
  readonly env: Readonly<Record<string, string>>
}

export type ShellCommandAnswer = ShellCommandResult | { readonly start: ShellProgramStart }

export interface AnsweringCommand {
  readonly name: string
  run(request: ShellCommandRequest, ctx: ShellCommandContext): Promise<ShellCommandResult>
}

export interface ProgramCommand {
  readonly name: string
  start(request: ShellCommandRequest, ctx: ShellCommandContext): Promise<ShellCommandAnswer>
}

export type RegisteredCommand = AnsweringCommand | ProgramCommand

export interface ShellCommandsOptions {
  readonly dir: string
  readonly log: Logger
}

export interface ShellCommandPass {
  readonly env: Readonly<Record<string, string>>
  readonly binDir: string | null
  revoke(): void
}

interface Listening {
  readonly server: ServerType
  readonly url: string
}

const NO_COMMANDS: ShellCommandPass = { env: {}, binDir: null, revoke: () => undefined }

export class ShellCommands {
  private readonly commands = new Map<string, RegisteredCommand>()
  private readonly passes = new Map<string, ShellCommandContext>()
  private listening: Promise<Listening> | null = null
  private files: Promise<void> = Promise.resolve()

  constructor(private readonly options: ShellCommandsOptions) {
    this.inOrder(() => fs.rm(options.dir, { recursive: true, force: true }))
  }

  register(command: RegisteredCommand): () => void {
    if (!COMMAND_NAME.test(command.name)) throw new Error(`命令名只许小写字母、数字与 -:${command.name}`)
    if (this.commands.has(command.name)) throw new Error(`命令重名:${command.name}`)
    this.commands.set(command.name, command)
    this.inOrder(() => this.writeLauncher(command))
    return () => {
      if (this.commands.get(command.name) !== command) return
      this.commands.delete(command.name)
      this.inOrder(() => fs.rm(this.fileOf(command.name), { force: true }))
    }
  }

  names(): ReadonlySet<string> {
    return new Set(this.commands.keys())
  }

  async lend(ctx: ShellCommandContext): Promise<ShellCommandPass> {
    if (this.commands.size === 0) return NO_COMMANDS
    await this.files
    this.listening ??= this.listen().catch((err: unknown) => {
      this.listening = null
      throw err
    })
    const { url } = await this.listening
    const pass = randomBytes(32).toString('hex')
    this.passes.set(pass, ctx)
    return { env: { [SHELL_COMMAND_URL_ENV]: url, [SHELL_COMMAND_PASS_ENV]: pass }, binDir: this.options.dir, revoke: () => { this.passes.delete(pass) } }
  }

  async dispose(): Promise<void> {
    this.passes.clear()
    const listening = await this.listening?.catch(() => null)
    this.listening = null
    await this.files
    if (listening === null || listening === undefined) return
    await new Promise<void>((resolve) => {
      listening.server.close(() => { resolve() })
      if ('closeAllConnections' in listening.server) listening.server.closeAllConnections()
    })
  }

  private async listen(): Promise<Listening> {
    const app = new Hono()
    app.post(SHELL_COMMAND_PATH, async (c) => {
      const ctx = this.passes.get(c.req.header('authorization')?.replace(/^Bearer /, '') ?? '')
      if (ctx === undefined) return c.text('pass is not valid', 401)
      return c.json(await this.run(await c.req.json<ShellCommandRequest>(), { ...ctx, signal: AbortSignal.any([ctx.signal, c.req.raw.signal]) }))
    })
    const server = createAdaptorServer({ fetch: app.fetch })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => { resolve() })
    })
    server.unref()
    return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${SHELL_COMMAND_PATH}` }
  }

  private async run(request: ShellCommandRequest, ctx: ShellCommandContext): Promise<ShellCommandAnswer> {
    const command = this.commands.get(request.name)
    if (command === undefined) return { stdout: '', stderr: `${request.name}: not available`, exitCode: 127 }
    try {
      return await ('start' in command ? command.start(request, ctx) : command.run(request, ctx))
    } catch (err) {
      return { stdout: '', stderr: err instanceof Error ? err.message : String(err), exitCode: 1 }
    }
  }

  private fileOf(name: string): string {
    return path.join(this.options.dir, name)
  }

  private async writeLauncher(command: RegisteredCommand): Promise<void> {
    await fs.mkdir(this.options.dir, { recursive: true })
    const words = [process.execPath, '--disable-warning=ExperimentalWarning', launcherFile(), 'start' in command ? STARTS_PROGRAM : ANSWERS, command.name].map(shellQuoted)
    const ask = `ELECTRON_RUN_AS_NODE=1 ${words.join(' ')} "$@"`
    const script = 'start' in command
      ? `exec 4>&1\nstart=$(${ask} 3>&1 >&4 4>&-) || exit $?\nexec 4>&-\neval "$start"\n`
      : `${ask.replace('ELECTRON_RUN_AS_NODE=1 ', 'ELECTRON_RUN_AS_NODE=1 exec ')}\n`
    await fs.writeFile(this.fileOf(command.name), `#!/bin/sh\n${script}`, { mode: 0o755 })
  }

  private inOrder(work: () => Promise<void>): void {
    this.files = this.files.then(work).catch((err: unknown) => { this.options.log.warn('shell command launcher could not be updated', { err }) })
  }
}

export function launcherFile(moduleUrl: string = import.meta.url): string {
  const here = path.dirname(fileURLToPath(moduleUrl))
  const bundled = path.join(here, BUNDLED_LAUNCHER_FILE)
  return existsSync(bundled) ? bundled : path.join(here, LAUNCHER_SOURCE_FILE)
}
