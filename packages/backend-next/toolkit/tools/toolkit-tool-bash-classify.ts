import path from 'node:path'
import { canWrite, isWithin, type PermissionTable } from '@onething/backend-next/permission'
import type { OpaqueShellReason, ParsedShell, ShellCommand, ShellStatement, ShellStep } from './toolkit-tool-bash-parse.js'

export type ForcedAskReason =
  | OpaqueShellReason
  | 'dynamic-command'
  | 'never-remembered'
  | 'bare-interpreter'
  | 'cd-not-literal'
  | 'cd-outside'
  | 'redirect-not-literal'
  | 'redirect-outside'
  | 'registered-command-input'

export type CommandVerdict =
  | { readonly kind: 'allowed' }
  | { readonly kind: 'ask'; readonly remember: readonly string[] }
  | { readonly kind: 'ask'; readonly remember: null; readonly reason: ForcedAskReason }

export interface CommandFacts {
  readonly workdir: string
  readonly table: PermissionTable
  readonly allowed: readonly string[]
  readonly registered: ReadonlySet<string>
  readonly realPath: (absolute: string) => Promise<string>
}

const NEVER_REMEMBERED_COMMANDS: ReadonlySet<string> = new Set([
  'sudo', 'su', 'doas', 'env', 'xargs', 'eval', 'exec', 'source', '.', 'nohup', 'setsid', 'timeout', 'time', 'watch', 'bash', 'sh', 'zsh', 'fish',
  'pushd', 'popd', 'command', 'builtin',
])

const INTERPRETER_COMMANDS: ReadonlySet<string> = new Set(['python', 'python3', 'node', 'bun', 'deno', 'ruby', 'perl', 'php', 'npx', 'bunx', 'pnpx'])

const VERSIONED_PYTHON = /^python[0-9.]+$/

const SUBCOMMAND = /^[a-z][a-z0-9:-]*$/

const STANDARD_STREAMS: ReadonlySet<string> = new Set(['/dev/null', '/dev/stdout', '/dev/stderr'])

interface Place {
  readonly logical: string
  readonly real: string
}

interface State {
  readonly place: Place
  readonly ok: boolean
}

class ForcedAsk extends Error {
  constructor(readonly reason: ForcedAskReason) {
    super(reason)
  }
}

export async function classifyShell(parsed: ParsedShell, facts: CommandFacts): Promise<CommandVerdict> {
  if (parsed.kind === 'opaque') return { kind: 'ask', remember: null, reason: parsed.reason }
  const walk = new ShellWalk(facts)
  try {
    await walk.statements(parsed.statements)
  } catch (err) {
    if (err instanceof ForcedAsk) return { kind: 'ask', remember: null, reason: err.reason }
    throw err
  }
  const remember = [...new Set(walk.classes)].filter((name) => !facts.allowed.includes(name))
  return remember.length === 0 ? { kind: 'allowed' } : { kind: 'ask', remember }
}

function commandClass(name: string, args: readonly (string | null)[]): string {
  const program = path.posix.basename(name)
  if (NEVER_REMEMBERED_COMMANDS.has(program)) throw new ForcedAsk('never-remembered')
  const subcommand = args[0]
  if (typeof subcommand === 'string' && SUBCOMMAND.test(subcommand)) return `${name} ${subcommand}`
  if (INTERPRETER_COMMANDS.has(program) || VERSIONED_PYTHON.test(program)) throw new ForcedAsk('bare-interpreter')
  return name
}

class ShellWalk {
  readonly classes: string[] = []

  constructor(private readonly facts: CommandFacts) {}

  async statements(statements: readonly ShellStatement[]): Promise<void> {
    const start: Place = { logical: this.facts.workdir, real: this.facts.workdir }
    let states: readonly State[] = [{ place: start, ok: true }]
    for (const statement of statements) {
      const after = await this.steps(statement.steps, states)
      states = statement.background ? distinct(states.map((state) => ({ place: state.place, ok: true }))) : after
    }
  }

  private async steps(steps: readonly ShellStep[], before: readonly State[]): Promise<readonly State[]> {
    let states = before
    for (const step of steps) {
      const runs = (state: State): boolean => step.connector === null || state.ok === (step.connector === '&&')
      const outcomes: State[] = states.filter((state) => !runs(state))
      for (const state of states.filter(runs)) outcomes.push(...(await this.step(step, state.place)))
      states = distinct(outcomes)
    }
    return states
  }

  private async step(step: ShellStep, place: Place): Promise<readonly State[]> {
    const moves: Place[] = []
    for (const command of step.pipeline) {
      const moved = await this.command(command, place)
      if (step.pipeline.length === 1) moves.push(...moved)
    }
    const outcomes: State[] = [...(moves.length === 0 ? [place] : moves).map((to) => ({ place: to, ok: true })), { place, ok: false }]
    return step.negated ? [...outcomes, ...outcomes.map((outcome) => ({ place: outcome.place, ok: !outcome.ok }))] : outcomes
  }

  private async command(command: ShellCommand, place: Place): Promise<readonly Place[]> {
    for (const target of command.writes) await this.write(target, place)
    if (command.words.length === 0) return []
    const [name, ...args] = command.words
    if (name === null) throw new ForcedAsk('dynamic-command')
    if (name === 'cd') return this.cd(args, place)
    if (this.facts.registered.has(name)) {
      if (command.dynamicInput || args.includes(null)) throw new ForcedAsk('registered-command-input')
      return []
    }
    this.classes.push(commandClass(name, args))
    return []
  }

  private async cd(args: readonly (string | null)[], place: Place): Promise<readonly Place[]> {
    const [target, ...rest] = args
    if (typeof target !== 'string' || target === '' || target.startsWith('-') || rest.length > 0) throw new ForcedAsk('cd-not-literal')
    const logical = path.resolve(place.logical, target)
    const physical = await this.physical(place.real, target)
    const places = distinctPlaces([{ logical, real: await this.facts.realPath(logical) }, { logical: physical, real: physical }])
    if (places.some((to) => !isWithin(to.real, this.facts.workdir))) throw new ForcedAsk('cd-outside')
    return places
  }

  private async write(target: string | null, place: Place): Promise<void> {
    if (target === null) throw new ForcedAsk('redirect-not-literal')
    if (STANDARD_STREAMS.has(target)) return
    if (!canWrite(this.facts.table, await this.physical(place.real, target))) throw new ForcedAsk('redirect-outside')
  }

  private async physical(base: string, target: string): Promise<string> {
    let current = path.isAbsolute(target) ? path.parse(target).root : base
    for (const part of target.split('/')) {
      if (part === '' || part === '.') continue
      current = part === '..' ? path.dirname(current) : await this.facts.realPath(path.join(current, part))
    }
    return current
  }
}

function distinct(states: readonly State[]): State[] {
  return [...new Map(states.map((state) => [`${state.ok}\0${state.place.logical}\0${state.place.real}`, state])).values()]
}

function distinctPlaces(places: readonly Place[]): Place[] {
  return [...new Map(places.map((place) => [`${place.logical}\0${place.real}`, place])).values()]
}
