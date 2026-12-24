import { domainOf, looksLikeHost } from '../content/tools/web-family'

export type ThreadActKind = 'web' | 'search' | 'read' | 'edit' | 'list' | 'find' | 'test' | 'install' | 'remove'

export interface ThreadAct {
  readonly kind: ThreadActKind
  readonly what: string | null
}

interface Words {
  readonly words: readonly string[]
  readonly whole: boolean
}

const LEADING_CD = /^cd\s+(?:"[^"$`]*"|'[^']*'|[^\s"'$`;&|<>]+)\s*&&\s*/

function firstCommand(text: string): Words {
  const words: string[] = []
  let word = ''
  let started = false
  let quote: string | null = null
  const push = () => {
    if (started) words.push(word)
    word = ''
    started = false
  }
  for (const char of text) {
    if (quote !== null) {
      if (char === quote) quote = null
      else if (quote === '"' && /[$`\\]/.test(char)) return { words, whole: false }
      else word += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      started = true
    } else if (/[;&|<>$`\\()\n#*?{}]/.test(char) && !(/[?#]/.test(char) && started)) {
      push()
      return { words, whole: false }
    } else if (/\s/.test(char)) {
      push()
    } else {
      word += char
      started = true
    }
  }
  push()
  return { words, whole: quote === null }
}

const isFlag = (word: string) => word.startsWith('-')
const baseName = (path: string) => path.replace(/\/+$/, '').split('/').pop() || path
const onlyTarget = (words: readonly string[]) => (words.length === 1 ? baseName(words[0]) : null)

const CURL_READ_FLAG = /^(?:-[sSLfkI46]+|--(?:silent|show-error|location|fail|compressed|head))$/
const CURL_TIMEOUT = /^(?:-m|--max-time|--connect-timeout|--retry)$/

function curlAct(args: readonly string[]): ThreadAct | null {
  const urls: string[] = []
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (CURL_READ_FLAG.test(arg)) continue
    if (CURL_TIMEOUT.test(arg) && /^\d+$/.test(args[index + 1] ?? '')) index += 1
    else if (isFlag(arg)) return null
    else urls.push(arg)
  }
  const host = urls.length === 1 ? hostOf(urls[0]) : null
  return host === null ? null : { kind: 'web', what: host }
}

function hostOf(url: string): string | null {
  if (!/^https?:\/\//.test(url)) return null
  const host = domainOf(url)
  return looksLikeHost(host) ? host ?? null : null
}

const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun'])

function packageAct(args: readonly string[]): ThreadAct | null {
  const [verb, ...rest] = args[0] === 'run' ? args.slice(1) : args
  if (verb === 'test') return { kind: 'test', what: null }
  if (args[0] === 'run' || !['install', 'i', 'add'].includes(verb)) return null
  if (rest.some(isFlag)) return null
  return { kind: 'install', what: rest.length === 0 ? null : rest.join(' ') }
}

function wordsAct([name, ...args]: readonly string[]): ThreadAct | null {
  const plain = args.filter((arg) => !isFlag(arg))
  if (name === 'curl') return curlAct(args)
  if (PACKAGE_MANAGERS.has(name)) return packageAct(args)
  if (name === 'npx' && args[0] === 'vitest') return { kind: 'test', what: null }
  if (name === 'vitest' || name === 'pytest') return { kind: 'test', what: null }
  if (name === 'cat' && plain.length > 0) return { kind: 'read', what: onlyTarget(plain) }
  if (name === 'ls') return { kind: 'list', what: onlyTarget(plain) }
  if ((name === 'rg' || name === 'grep') && args.every((arg) => !isFlag(arg) || /^-[rnilRE]+$/.test(arg)) && plain.length > 0) return { kind: 'find', what: plain[0] }
  if (name === 'rm' && plain.length > 0) return { kind: 'remove', what: plain.join(' ') }
  return null
}

function commandAct(command: string, strict: boolean): ThreadAct | null {
  const { words, whole } = firstCommand(strict ? command : command.replace(LEADING_CD, ''))
  if (words.length === 0 || (strict && !whole)) return null
  return wordsAct(words)
}

function toolAct(tool: string, target: string | null): ThreadAct | null {
  if (target === null) return null
  switch (tool) {
    case 'web_search':
      return { kind: 'search', what: target }
    case 'web_fetch': {
      const host = hostOf(target)
      return host === null ? null : { kind: 'web', what: host }
    }
    case 'read':
      return { kind: 'read', what: baseName(target) }
    case 'edit':
    case 'write':
      return target.startsWith('#') ? null : { kind: 'edit', what: baseName(target) }
    default:
      return null
  }
}

export function doingAct(tool: string, detail: string | null): ThreadAct | null {
  if (tool !== 'bash') return toolAct(tool, detail)
  return detail === null ? null : commandAct(detail.replace(/…$/, ''), false)
}

const TOOL_REQUEST = /^(web_search|web_fetch|read|edit|write) (\{[\s\S]*\})$/
const TARGET_FIELD: Readonly<Record<string, string>> = { web_search: 'query', web_fetch: 'url', read: 'path', edit: 'path', write: 'path' }

function targetIn(tool: string, json: string): string | null {
  try {
    const value = (JSON.parse(json) as Record<string, unknown>)[TARGET_FIELD[tool]]
    return typeof value === 'string' ? value : null
  } catch {
    return null
  }
}

export function wantedAct(request: string): ThreadAct | null {
  if (request.endsWith('…')) return null
  const call = TOOL_REQUEST.exec(request)
  return call === null ? commandAct(request, true) : toolAct(call[1], targetIn(call[1], call[2]))
}
