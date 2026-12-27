import path from 'node:path'
import type { AskPolicy } from '@onething/contract/stages'
import type { Clock } from '@onething/backend-next/clock'
import type { Logger } from '@onething/backend-next/logging'
import { canRead, canWrite, canonicalPath, type PermissionAnsweredBy, type PermissionDesk, type PermissionRecorder, type PermissionTable } from '@onething/backend-next/permission'
import type { CallLife } from './toolkit-call-life.js'
import { outsideToolCall } from './toolkit-call-scope.js'
import type { ShellCommandPass } from './toolkit-shell-commands.js'
import { FileOnDisk, type OpenedFile } from './toolkit-opened-file.js'
import { resolveToolPath } from './toolkit-tool-path.js'
import { TOUCHES_EVERYTHING, type ToolTouches } from './toolkit-touches.js'
import { classifyShell } from './tools/toolkit-tool-bash-classify.js'
import { bashParser } from './tools/toolkit-tool-bash-grammar.js'
import { parseShell } from './tools/toolkit-tool-bash-parse.js'
import { runInTerminal, type ShellPlace, type TerminalOutcome } from './tools/toolkit-tool-bash-terminal.js'

export const NO_WORKDIR_REFUSAL = '这个会话没有工作目录,工具不能跑'

export const FILE_WRITES_REFUSAL = '这个会话只读,不能写文件;要改文件请开线程去做'

export const FILE_READS_REFUSAL = '这个会话没有工作目录,只能读 #号,不能读文件;要读文件请用户先给会话选工作目录'

export const COMMAND_TITLE_LIMIT = 200

export interface AlwaysOption {
  readonly label: string
  remember(): Promise<void>
}

export interface ToolQuestion {
  readonly kind: string
  readonly title: string
  readonly always?: AlwaysOption
  /** false = YOLO 下也要问(工具自己声明,核心不认识是哪种动作);这种问题不带 always。 */
  readonly waivable?: false
}

export interface ToolSystem {
  open(file: string, access: 'read' | 'write'): Promise<OpenedFile>
  fetch(send: typeof fetch, ...request: Parameters<typeof fetch>): Promise<Response>
  start(command: string): Promise<TerminalOutcome>
  ask(question: ToolQuestion): Promise<void>
}

export class ToolRefusedError extends Error {
  override readonly name = 'ToolRefusedError'
}

export class ToolDeniedError extends Error {
  override readonly name = 'ToolDeniedError'

  constructor(readonly by: PermissionAnsweredBy | 'yolo') {
    super(`没有放行(${by})`)
  }
}

export interface ToolGateOptions {
  readonly sessionId: string
  readonly runId: string
  readonly callId: string
  readonly toolId: string
  readonly touches: ToolTouches
  readonly workdir: string | null
  readonly fileWrites: boolean
  readonly fileReads: boolean
  readonly yolo: () => boolean
  readonly table: PermissionTable
  readonly desk: PermissionDesk
  readonly askPolicy: AskPolicy
  readonly recorder: PermissionRecorder
  readonly life: CallLife
  readonly processGroups: ShellPlace['processGroups']
  readonly commands: { names(): ReadonlySet<string>; lend(): Promise<ShellCommandPass> }
  readonly clock: Clock
  readonly log: Logger
}

interface GateAction extends ToolQuestion {
  readonly allowed: boolean
}

export function commandRulesLabel(classes: readonly string[]): string {
  return `${classes.map((name) => `\`${name}\``).join('、')} ${classes.length === 1 ? '这类' : '这几类'}以后不问(本项目)`
}

export class ToolGate implements ToolSystem {
  private readonly kinds = new Set<string>()
  private questions = 0

  constructor(private readonly options: ToolGateOptions) {}

  passed(): readonly string[] {
    return [...this.kinds]
  }

  open(file: string, access: 'read' | 'write'): Promise<OpenedFile> {
    const { workdir, fileWrites, fileReads, table, life } = this.options
    return life.held(async () => {
      if (access === 'write' && !fileWrites) throw new ToolRefusedError(FILE_WRITES_REFUSAL)
      if (access === 'read' && !fileReads) throw new ToolRefusedError(FILE_READS_REFUSAL)
      const absolute = resolveToolPath(workdir, file)
      const real = await canonicalPath(absolute)
      this.requireDeclared(access, [absolute, real], file)
      const allowed = access === 'read' ? canRead(table, real) : canWrite(table, real)
      await this.pass({ kind: access === 'read' ? 'fs_read' : 'fs_write', title: `${access} ${real}`, allowed })
      return new FileOnDisk(absolute, real, access)
    })
  }

  async fetch(send: typeof fetch, ...request: Parameters<typeof fetch>): Promise<Response> {
    const [target] = request
    const { origin, pathname } = new URL(target instanceof Request ? target.url : target)
    await this.ask({ kind: 'net_fetch', title: `fetch ${origin}${pathname}` })
    return send(...request)
  }

  async start(command: string): Promise<TerminalOutcome> {
    const { life, processGroups, clock, commands } = this.options
    const cwd = await life.held(() => this.permitCommand(command))
    const { env, binDir, revoke } = await commands.lend()
    try {
      return await runInTerminal({ cwd, clock, processGroups, env, binDir, signal: life.signal, output: (text) => { life.output.write(text) } }, command)
    } finally {
      revoke()
    }
  }

  ask(question: ToolQuestion): Promise<void> {
    return this.options.life.held(() => this.pass({ ...question, allowed: question.waivable !== false && !this.options.desk.needsAsking([question.kind]) }))
  }

  private async permitCommand(command: string): Promise<string> {
    const { workdir, desk } = this.options
    if (workdir === null) throw new ToolRefusedError(NO_WORKDIR_REFUSAL)
    this.requireDeclared('write', [], '任意文件(它要跑命令)')
    const rules = await desk.commandRulesFor(workdir)
    const verdict = await this.verdictOf(command, workdir, rules.allowed)
    const classes = verdict.remember
    await this.pass({
      kind: 'shell_exec', title: command.length > COMMAND_TITLE_LIMIT ? `${command.slice(0, COMMAND_TITLE_LIMIT - 3)}…` : command, allowed: verdict.allowed,
      ...(classes === null ? {} : { always: { label: commandRulesLabel(classes), remember: () => rules.remember(classes) } }),
    })
    return workdir
  }

  private async verdictOf(command: string, workdir: string, allowed: readonly string[]): Promise<{ readonly allowed: boolean; readonly remember: readonly string[] | null }> {
    try {
      const parsed = parseShell(await bashParser(), command)
      const verdict = await classifyShell(parsed, { workdir: await canonicalPath(path.resolve(workdir)), table: this.options.table, allowed, registered: this.options.commands.names(), realPath: canonicalPath })
      return verdict.kind === 'allowed' ? { allowed: true, remember: null } : { allowed: false, remember: verdict.remember }
    } catch (err) {
      this.options.log.warn('command could not be classified, asking', { toolId: this.options.toolId, callId: this.options.callId, err })
      return { allowed: false, remember: null }
    }
  }

  private requireDeclared(access: 'read' | 'write', names: readonly string[], shown: string): void {
    const { touches, toolId } = this.options
    const declared = access === 'write' ? touches.write : [...touches.read, ...touches.write]
    if (declared.includes(TOUCHES_EVERYTHING) || names.some((name) => declared.includes(name))) return
    throw new ToolRefusedError(`工具 ${toolId} 没有声明会${access === 'write' ? '写' : '读'} ${shown},这一步没有做`)
  }

  private async pass({ kind, title, allowed, always: offered, waivable }: GateAction): Promise<void> {
    const always = waivable === false ? undefined : offered
    const { desk, sessionId, runId, callId, toolId, askPolicy, recorder, life, yolo, log } = this.options
    if (!allowed) {
      if (life.detached) throw new ToolDeniedError('policy')
      this.questions += 1
      const requestId = `perm-${runId}-${callId}${this.questions === 1 ? '' : `-${this.questions}`}`
      const outcome = await outsideToolCall(() => desk.decide(
        { sessionId, runId, requestId, toolCallId: callId, title, effects: [kind], alwaysLabel: always?.label ?? null },
        { insideTable: false, yolo: waivable !== false && yolo() }, askPolicy, recorder, life.signal,
      ))
      if (outcome.decision === 'deny') throw new ToolDeniedError(outcome.by)
      if (outcome.always === true) await always?.remember().catch((err: unknown) => { log.warn('tool could not remember the always answer, this call still runs', { toolId, callId, err }) })
    }
    if (life.signal.aborted) throw new ToolDeniedError('aborted')
    this.kinds.add(kind)
  }
}
