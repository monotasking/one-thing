import { ToolDeniedError, type AnsweringCommand, type ShellCommandContext, type ShellCommandRequest, type ShellCommandResult } from '@onething/backend-next/extension'
import type { ComputerAction, ComputerTarget } from './computer-driver.js'
import { ComputerDriverUnavailableError } from './computer-drivers.js'
import { ComputerBusyError } from './computer-lease.js'
import { ComputerRefusedError, type ComputerCaller, type ComputerOperator, type ComputerOutcome, type ComputerRegion } from './computer-operator.js'

export const COMPUTER_COMMAND = 'computer'

export class ComputerUsageError extends Error {
  override readonly name = 'ComputerUsageError'
}

export interface ComputerCommandDeps {
  readonly operator: ComputerOperator
  enabled(): boolean
  /** 会话来自远程渠道(微信)时为 true:不给「以后不再问」。 */
  remote(sessionId: string): Promise<boolean>
  manual(): string
  say(key: string, values?: Readonly<Record<string, string | number>>): string
}

interface Parsed {
  readonly verb: string
  readonly app: string
  readonly positional: readonly string[]
  readonly flags: ReadonlySet<string>
  readonly numbers: ReadonlyMap<string, number>
}

const VALUE_FLAGS = new Set(['--x', '--y', '--w', '--h', '--window'])
const BOOL_FLAGS = new Set(['--screenshot', '--no-screenshot', '--consequential', '--right', '--double', '--middle', '--foreground'])

/**
 * bash 里的 computer 命令:模型面只有这一个名字,子命令对应看、点、输入……
 * 业务都在 ComputerOperator 里;这里只解析参数、把截图挂到这次 bash 的结果上(模型没要的只给卡看)、把错误写成退出码 1。
 */
export class ComputerCommand implements AnsweringCommand {
  readonly name = COMPUTER_COMMAND

  constructor(private readonly deps: ComputerCommandDeps) {}

  async run(request: ShellCommandRequest, ctx: ShellCommandContext): Promise<ShellCommandResult> {
    const [verb] = request.args
    if (verb === undefined || verb === '--help' || verb === 'help') return answered(this.deps.manual())
    if (!this.deps.enabled()) return refused(this.deps.say('disabled'))
    const caller: ComputerCaller = { sessionId: ctx.sessionId, signal: ctx.signal, remote: await this.deps.remote(ctx.sessionId), ask: (question) => ctx.sys.ask(question) }
    let did = ''
    try {
      const parsed = parse(request.args, request.stdin)
      did = `${parsed.verb} ${parsed.app}`.trim()
      const outcome = await this.dispatch(parsed, caller)
      return answered(await this.withScreenshot(outcome, ctx))
    } catch (err) {
      if (err instanceof ComputerUsageError) return refused(`error: ${err.message}`, this.deps.manual())
      if (err instanceof ToolDeniedError) {
        if (err.by === 'policy') return refused(this.deps.say('denied-unasked'))
        if (err.by === 'timeout') return refused(this.deps.say('timeout', { step: did }))
        return refused(this.deps.say('denied', { by: err.by }))
      }
      if (err instanceof ComputerRefusedError) return refused(err.message)
      if (err instanceof ComputerBusyError) return refused(this.deps.say('busy', { reason: err.message }))
      if (err instanceof ComputerDriverUnavailableError) return refused(this.deps.say('unavailable', { reason: err.message }))
      return refused(this.deps.say('failed', { problem: err instanceof Error ? err.message : String(err) }))
    }
  }

  private dispatch(parsed: Parsed, caller: ComputerCaller): Promise<ComputerOutcome> {
    const { operator } = this.deps
    const wantScreenshot = parsed.flags.has('--screenshot') ? true : parsed.flags.has('--no-screenshot') ? false : undefined
    switch (parsed.verb) {
      case 'apps': return operator.listApps(caller)
      case 'look': return operator.look(caller, parsed.app, wantScreenshot, windowOf(parsed))
      case 'open': return operator.open(caller, parsed.app, wantScreenshot)
      case 'windows': return operator.windows(caller, parsed.app)
      case 'zoom': return operator.zoom(caller, parsed.app, regionOf(parsed))
      case 'wait': return operator.wait(caller, parsed.app, secondsOf(parsed.positional[0]), wantScreenshot)
      default: {
        const action = actionOf(parsed)
        return operator.act(caller, parsed.app, action, { consequential: parsed.flags.has('--consequential'), foreground: parsed.flags.has('--foreground'), ...(wantScreenshot === undefined ? {} : { wantScreenshot }) })
      }
    }
  }

  /** 模型要的截图随结果交给模型;没要的那张最新截图只画在桌面的工具卡上,让人看得到每一步做了什么。 */
  private async withScreenshot(outcome: ComputerOutcome, ctx: ShellCommandContext): Promise<string> {
    const shot = outcome.screenshot ?? outcome.frame
    if (shot === null) return outcome.text
    const ref = await ctx.keepMedia(shot.bytes, shot.mime)
    ctx.attachMedia(outcome.screenshot === null ? { name: '电脑操控截图', ref, cardOnly: true } : { name: '电脑操控截图', ref })
    return outcome.text
  }
}

export function parse(args: readonly string[], stdin: string): Parsed {
  const [verb = '', ...rest] = args
  const positional: string[] = []
  const flags = new Set<string>()
  const numbers = new Map<string, number>()
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i] ?? ''
    if (VALUE_FLAGS.has(arg)) {
      const value = Number(rest[i + 1])
      if (!Number.isFinite(value)) throw new ComputerUsageError(`${arg} 后面要跟一个数`)
      numbers.set(arg, value)
      i += 1
    } else if (BOOL_FLAGS.has(arg)) {
      flags.add(arg)
    } else if (arg.startsWith('--') && arg.length > 2) {
      throw new ComputerUsageError(`不认识的选项 ${arg}`)
    } else {
      positional.push(arg === '-' ? stdin : arg)
    }
  }
  if (!KNOWN_VERBS.has(verb)) throw new ComputerUsageError(`不认识的子命令 ${verb}`)
  if (verb === 'apps') return { verb, app: '', positional, flags, numbers }
  const [app, ...more] = positional
  if (app === undefined || app.trim() === '') throw new ComputerUsageError(`${verb} 要先写 app 的名字`)
  return { verb, app: app.trim(), positional: more, flags, numbers }
}

const KNOWN_VERBS = new Set(['apps', 'look', 'open', 'windows', 'zoom', 'wait', 'click', 'set-value', 'type', 'key', 'scroll', 'drag', 'action', 'select'])
const DIRECTIONS = new Set(['up', 'down', 'left', 'right'])

function actionOf(parsed: Parsed): ComputerAction {
  const [first, second, third] = parsed.positional
  switch (parsed.verb) {
    case 'click': return { kind: 'click', target: targetOf(parsed, first), button: parsed.flags.has('--right') ? 'right' : parsed.flags.has('--middle') ? 'middle' : 'left', count: parsed.flags.has('--double') ? 2 : 1 }
    case 'set-value': return { kind: 'set_value', element: elementOf(first), value: required(second, 'set-value 要写值') }
    case 'type': return { kind: 'type', text: required(first, 'type 要写文字') }
    case 'key': return { kind: 'key', keys: required(first, 'key 要写按键,比如 cmd+s') }
    case 'scroll': {
      const coords = parsed.numbers.has('--x')
      const direction = coords ? first : second
      const amount = Number((coords ? second : third) ?? 3)
      if (direction === undefined || !DIRECTIONS.has(direction)) throw new ComputerUsageError('scroll 要写方向:up、down、left 或 right')
      if (!Number.isFinite(amount) || amount <= 0) throw new ComputerUsageError('scroll 的距离要是正数')
      return { kind: 'scroll', target: targetOf(parsed, coords ? undefined : first), direction: direction as 'up' | 'down' | 'left' | 'right', amount }
    }
    case 'drag': return { kind: 'drag', from: pointOf(required(first, 'drag 要写起点')), to: pointOf(required(second, 'drag 要写终点')) }
    case 'action': return { kind: 'secondary_action', element: elementOf(first), action: required(second, 'action 要写动作名') }
    case 'select': {
      const start = Number(second)
      const end = Number(third)
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) throw new ComputerUsageError('select 要写起止位置,比如 select Notes 4 0 10')
      return { kind: 'select_text', element: elementOf(first), start, end }
    }
    default: throw new ComputerUsageError(`不认识的子命令 ${parsed.verb}`)
  }
}

function windowOf(parsed: Parsed): number | undefined {
  const window = parsed.numbers.get('--window')
  if (window === undefined) return undefined
  if (!Number.isInteger(window) || window <= 0) throw new ComputerUsageError('--window 要写窗口编号(computer windows 列出的那个数)')
  return window
}

function regionOf(parsed: Parsed): ComputerRegion {
  const [x, y, width, height] = ['--x', '--y', '--w', '--h'].map((flag) => parsed.numbers.get(flag))
  if (x === undefined || y === undefined || width === undefined || height === undefined) throw new ComputerUsageError('zoom 要写 --x --y --w --h(最近一次截图上的像素)')
  if (width <= 0 || height <= 0) throw new ComputerUsageError('zoom 的 --w 与 --h 要是正数')
  return { x, y, width, height }
}

function secondsOf(text: string | undefined): number | undefined {
  if (text === undefined) return undefined
  const seconds = Number(text)
  if (!Number.isFinite(seconds) || seconds <= 0) throw new ComputerUsageError('wait 的秒数要是正数,比如 computer wait Notes 2')
  return seconds
}

function targetOf(parsed: Parsed, element: string | undefined): ComputerTarget {
  const x = parsed.numbers.get('--x')
  const y = parsed.numbers.get('--y')
  if (x !== undefined || y !== undefined) {
    if (x === undefined || y === undefined) throw new ComputerUsageError('坐标要同时写 --x 与 --y')
    return { x, y }
  }
  return { element: elementOf(element) }
}

function pointOf(text: string): ComputerTarget {
  const pair = /^(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/.exec(text)
  if (pair !== null) return { x: Number(pair[1]), y: Number(pair[2]) }
  return { element: elementOf(text) }
}

function elementOf(text: string | undefined): number {
  const index = Number(text)
  if (text === undefined || !Number.isInteger(index) || index < 0) throw new ComputerUsageError('要写元素序号(最近一次 look 里方括号中的数字)')
  return index
}

function required(text: string | undefined, problem: string): string {
  if (text === undefined || text === '') throw new ComputerUsageError(problem)
  return text
}

function answered(stdout: string): ShellCommandResult {
  return { stdout, stderr: '', exitCode: 0 }
}

function refused(...parts: readonly string[]): ShellCommandResult {
  return { stdout: '', stderr: parts.join('\n\n'), exitCode: 1 }
}
