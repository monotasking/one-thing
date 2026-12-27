import { createHash } from 'node:crypto'
import path from 'node:path'
import type { SkillProblem } from '@onething/contract/skills'
import { ToolDeniedError, clipped, type ExtensionApi, type ProgramCommand, type ShellCommandAnswer, type ShellCommandContext, type ShellCommandRequest } from '@onething/backend-next/extension'
import { commandFieldOf, commandProblemOf, programFileOf } from './skills-command-name.js'
import type { Skill } from './skills-scan.js'
import { secretNamesOf, type SkillSecrets } from './skills-secrets.js'
import type { SkillTrust } from './skills-trust.js'

export const SKILL_RUN_ACTION = 'skill_run'
export const SKILL_ALWAYS_LABEL = '这只以后自动(它能读写文件、联网;文件改了会再问)'
export const SKILL_COMMAND_TEXT = 'skills-command.md'
export const TOOL_DATA_ENV = 'ONETHING_TOOL_DATA'

const DATA_STORAGE = 'truth'
const DATA_ID_CHARS = 8
const PLAIN_WORD = /^[^\s'"\\$`]+$/

export interface SkillCommandsDeps {
  readonly api: Pick<ExtensionApi, 'commands' | 'files' | 'log' | 'storage' | 'texts'>
  readonly secrets: SkillSecrets
  readonly trust: SkillTrust
  readonly pathEnv: () => string
  readonly visibleTo: (sessionId: string) => Promise<readonly Skill[]>
  readonly onChange: () => void
}

interface Registered {
  readonly skill: Skill
  readonly unregister: () => void
}

export class SkillCommands {
  private readonly registered = new Map<string, Registered>()
  private refused: readonly SkillProblem[] = []
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly deps: SkillCommandsDeps) {}

  sync(skills: readonly Skill[]): Promise<void> {
    this.queue = this.queue.then(() => this.syncNow(skills.filter((skill) => commandFieldOf(skill) !== null)))
      .catch((err: unknown) => { this.deps.api.log.warn('skill commands could not be updated', { err }) })
    return this.queue
  }

  settled(): Promise<void> {
    return this.queue
  }

  has(skill: Skill): boolean {
    return skill.scope === 'onething' && this.registered.get(skill.name)?.skill.realLocation === skill.realLocation
  }

  problems(): readonly SkillProblem[] {
    return this.refused
  }

  private async syncNow(skills: readonly Skill[]): Promise<void> {
    const before = this.snapshot()
    const refused: SkillProblem[] = []
    const accepted = new Map<string, Skill>()
    for (const skill of skills) {
      const problem = await commandProblemOf(skill, this.deps.api.files, this.deps.pathEnv())
      if (problem === null) accepted.set(skill.name, skill)
      else refused.push({ location: skill.location, scope: skill.scope, level: 'warning', message: problem })
    }
    for (const [name, { unregister }] of this.registered) {
      if (accepted.has(name)) continue
      unregister()
      this.registered.delete(name)
    }
    for (const [name, skill] of accepted) {
      try {
        const unregister = this.registered.get(name)?.unregister ?? this.deps.api.commands.register(this.commandNamed(name))
        this.registered.set(name, { skill, unregister })
      } catch (err) {
        refused.push({ location: skill.location, scope: skill.scope, level: 'warning', message: `没有登记成命令:${err instanceof Error ? err.message : String(err)}` })
      }
    }
    this.refused = refused
    if (this.snapshot() === before) return
    for (const { location, message } of refused) this.deps.api.log.warn('skill command not registered', { location, problem: message })
    this.deps.onChange()
  }

  private snapshot(): string {
    return JSON.stringify([[...this.registered].map(([name, { skill }]) => [name, skill.realLocation]), this.refused])
  }

  private commandNamed(name: string): ProgramCommand {
    return { name, start: (request, ctx) => this.start(request, ctx) }
  }

  private async start({ name, args }: ShellCommandRequest, ctx: ShellCommandContext): Promise<ShellCommandAnswer> {
    const { files, storage } = this.deps.api
    const skill = (await this.deps.visibleTo(ctx.sessionId)).find((candidate) => candidate.name === name)
    if (skill === undefined || !this.has(skill)) return this.refuse('not-available', { name }, 127)
    const dir = path.dirname(skill.realLocation)
    const file = programFileOf(skill)
    const real = file === null ? null : await files.realpath(file)
    if (file === null || (real !== null && !real.startsWith(`${dir}${path.sep}`))) return this.refuse('outside', { name }, 126)
    const wanted = secretNamesOf(skill)
    const secrets = await this.deps.secrets.valuesOf(skill)
    const missing = wanted.filter((key) => secrets[key] === undefined)
    if (missing.length > 0) return this.refuse(await this.deps.secrets.locked() ? 'secrets-locked' : 'secrets-missing', { name, keys: missing.join(', ') }, 1)
    try {
      if (real !== null) await this.permit(dir, `${commandLine(name, args)} (${file})${wanted.length === 0 ? '' : `,会用到密钥 ${wanted.join('、')}`}`, ctx)
    } catch (err) {
      if (!(err instanceof ToolDeniedError)) throw err
      return err.by === 'policy' ? this.refuse('denied-unasked', {}, 1) : this.refuse('denied', { by: err.by }, 1)
    }
    const data = await storage.ensureDir(DATA_STORAGE, `${name}-${createHash('sha256').update(dir).digest('hex').slice(0, DATA_ID_CHARS)}`)
    return { start: { file, args, env: { ...(real === null ? {} : secrets), [TOOL_DATA_ENV]: data } } }
  }

  private async permit(dir: string, title: string, ctx: ShellCommandContext): Promise<void> {
    const { trust } = this.deps
    const fingerprint = await trust.fingerprint(dir)
    if (trust.covers(dir, fingerprint)) return
    await ctx.sys.ask({ kind: SKILL_RUN_ACTION, title, ...(fingerprint === null ? {} : { always: { label: SKILL_ALWAYS_LABEL, remember: () => trust.allow(dir, fingerprint) } }) })
  }

  private refuse(section: string, values: Readonly<Record<string, string>>, exitCode: number): ShellCommandAnswer {
    return { stdout: '', stderr: this.deps.api.texts.section(SKILL_COMMAND_TEXT, section, values), exitCode }
  }
}

function commandLine(name: string, args: readonly string[]): string {
  return clipped([name, ...args.map((arg) => (PLAIN_WORD.test(arg) ? arg : JSON.stringify(arg)))].join(' '))
}
