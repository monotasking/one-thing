import os from 'node:os'
import path from 'node:path'

export interface ParsedArgs {
  readonly positional: readonly string[]
  readonly flags: Readonly<Record<string, string | true>>
  readonly storeRoot: string
}

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const positional: string[] = []
  const flags: Record<string, string | true> = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg.startsWith('--')) {
      const [key, inline] = arg.slice(2).split('=', 2)
      if (inline !== undefined) flags[key] = inline
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) flags[key] = argv[++i]
      else flags[key] = true
    } else positional.push(arg)
  }
  const store = typeof flags.store === 'string' ? flags.store : process.env.ONETHING_NEXT_STORE_PATH ?? path.join(os.homedir(), '.onething-next')
  return { positional, flags, storeRoot: path.resolve(store) }
}

export function flagString(flags: ParsedArgs['flags'], key: string): string | undefined {
  const value = flags[key]
  return typeof value === 'string' ? value : undefined
}
