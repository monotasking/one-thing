import path from 'node:path'
import type { FileAccess } from '@onething/backend-next/extension'
import type { Skill } from './skills-scan.js'
import { secretsProblemOf } from './skills-secrets.js'

export const SKILL_COMMAND_FIELD = 'onething-command'

const COMMAND_NAME = /^[a-z][a-z0-9-]*$/

const SHELL_WORDS: ReadonlySet<string> = new Set([
  'alias', 'bg', 'bind', 'break', 'builtin', 'caller', 'case', 'cd', 'command', 'compgen', 'complete', 'compopt', 'continue', 'coproc', 'declare', 'dirs',
  'disown', 'do', 'done', 'echo', 'elif', 'else', 'enable', 'esac', 'eval', 'exec', 'exit', 'export', 'false', 'fc', 'fg', 'fi', 'for', 'function', 'getopts',
  'hash', 'help', 'history', 'if', 'in', 'jobs', 'kill', 'let', 'local', 'logout', 'mapfile', 'popd', 'printf', 'pushd', 'pwd', 'read', 'readarray',
  'readonly', 'return', 'select', 'set', 'shift', 'shopt', 'source', 'suspend', 'test', 'then', 'time', 'times', 'trap', 'true', 'type', 'typeset',
  'ulimit', 'umask', 'unalias', 'unset', 'until', 'wait', 'while',
])

export function commandFieldOf(skill: Skill): string | null {
  return skill.metadata[SKILL_COMMAND_FIELD]?.trim() ?? null
}

export function programFileOf(skill: Skill): string | null {
  const field = commandFieldOf(skill)
  if (field === null || field === '' || path.isAbsolute(field)) return null
  const dir = path.dirname(skill.realLocation)
  const file = path.join(dir, field)
  return file.startsWith(`${dir}${path.sep}`) ? file : null
}

export async function commandProblemOf(skill: Skill, files: FileAccess, pathEnv: string): Promise<string | null> {
  if (programFileOf(skill) === null) return `${SKILL_COMMAND_FIELD} 要写相对 SKILL.md 所在目录的程序路径,不许指到目录外;没有登记成命令`
  if (!COMMAND_NAME.test(skill.name)) return `命令名「${skill.name}」要以小写字母开头,只含小写字母、数字与连字符;没有登记成命令,改个名字`
  const secrets = secretsProblemOf(skill)
  if (secrets !== null) return secrets
  const taken = SHELL_WORDS.has(skill.name) ? 'shell 自带的命令' : await foundOnPath(skill.name, files, pathEnv)
  return taken === null ? null : `命令名「${skill.name}」已经有了(${taken});没有登记成命令,改个名字`
}

async function foundOnPath(name: string, files: FileAccess, pathEnv: string): Promise<string | null> {
  for (const dir of pathEnv.split(path.delimiter).filter((entry) => path.isAbsolute(entry))) {
    const file = path.join(dir, name)
    const stat = await files.stat(file).catch(() => null)
    if (stat?.kind === 'file') return file
  }
  return null
}
