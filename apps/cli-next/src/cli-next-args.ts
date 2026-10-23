import os from 'node:os'
import path from 'node:path'
import { usage } from './cli-next-output.js'

export type FlagValue = string | true | readonly string[]

export interface ParsedArgs {
  readonly positional: readonly string[]
  readonly flags: Readonly<Record<string, FlagValue>>
  readonly storeRoot: string
}

const SWITCH_FLAGS: ReadonlySet<string> = new Set(['coding', 'foreground', 'help', 'no-browser'])

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const positional: string[] = []
  const flags: Record<string, FlagValue> = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg.startsWith('--')) {
      const [key, inline] = arg.slice(2).split('=', 2)
      if (inline !== undefined) flags[key] = repeated(flags[key], inline)
      else if (!SWITCH_FLAGS.has(key) && i + 1 < argv.length && !argv[i + 1].startsWith('--')) flags[key] = repeated(flags[key], argv[++i])
      else flags[key] = repeated(flags[key], true)
    } else positional.push(arg)
  }
  const store = flagString(flags, 'store') ?? process.env.ONETHING_NEXT_STORE_PATH ?? path.join(os.homedir(), '.onething-next')
  return { positional, flags, storeRoot: path.resolve(store) }
}

function repeated(existing: FlagValue | undefined, value: string | true): FlagValue {
  if (existing === undefined || existing === true) return value
  if (value === true) return existing
  if (typeof existing === 'string') return [existing, value]
  return [...existing, value]
}

export function flagString(flags: ParsedArgs['flags'], key: string): string | undefined {
  const value = flags[key]
  if (Array.isArray(value)) throw usage(`--${key} 只能给一次`)
  return typeof value === 'string' ? value : undefined
}

export function flagValue(flags: ParsedArgs['flags'], key: string): string | undefined {
  if (flags[key] === true) throw usage(`--${key} 后面要跟一个值`)
  return flagString(flags, key)
}

export function flagStrings(flags: ParsedArgs['flags'], key: string): string[] {
  const value = flags[key]
  if (value === undefined) return []
  if (value === true) throw usage(`--${key} 后面要跟一个值`)
  return typeof value === 'string' ? [value] : [...value]
}
