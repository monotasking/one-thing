import { spawn } from 'node:child_process'

export const SECURITY_COMMAND = '/usr/bin/security'
export const KEYCHAIN_TIMEOUT_MS = 3000

export type KeychainOutcome =
  | { readonly kind: 'ok'; readonly value: string }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'denied'; readonly exitCode: number }
  | { readonly kind: 'failed'; readonly detail: string }

export interface KeychainOptions {
  readonly command?: string
  readonly timeoutMs?: number
}

const EXIT_ITEM_NOT_FOUND = 44
const DENIED_EXIT_CODES: ReadonlySet<number> = new Set([36, 51, 128])

export function readKeychainSecret(service: string, account: string, options: KeychainOptions = {}): Promise<KeychainOutcome> {
  return runSecurity(['find-generic-password', '-s', service, '-a', account, '-w'], options)
}

export function writeKeychainSecret(service: string, account: string, secret: string, options: KeychainOptions = {}): Promise<KeychainOutcome> {
  return runSecurity(['add-generic-password', '-U', '-s', service, '-a', account, '-w', secret], options)
}

function runSecurity(args: readonly string[], options: KeychainOptions): Promise<KeychainOutcome> {
  if (options.command === undefined && process.env.VITEST !== undefined) {
    return Promise.resolve({ kind: 'failed', detail: 'vitest 里不起真 security:测试经 command 选项换成假的' })
  }
  const command = options.command ?? SECURITY_COMMAND
  const timeoutMs = options.timeoutMs ?? KEYCHAIN_TIMEOUT_MS
  return new Promise<KeychainOutcome>((resolve) => {
    const output = { stdout: '', stderr: '', settled: false }
    const finish = (outcome: KeychainOutcome): void => {
      if (output.settled) return
      output.settled = true
      clearTimeout(timer)
      resolve(outcome)
    }
    const child = spawnOrNull(command, args)
    if (child === null) {
      resolve({ kind: 'failed', detail: `起不来 ${command}` })
      return
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish({ kind: 'timeout' })
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { output.stdout += chunk })
    child.stderr.on('data', (chunk: string) => { output.stderr += chunk })
    child.once('error', (err) => { finish({ kind: 'failed', detail: err.message }) })
    child.once('close', (code, signal) => {
      if (code === 0) finish({ kind: 'ok', value: output.stdout.trim() })
      else if (code === EXIT_ITEM_NOT_FOUND) finish({ kind: 'not-found' })
      else if (code !== null && DENIED_EXIT_CODES.has(code)) finish({ kind: 'denied', exitCode: code })
      else finish({ kind: 'failed', detail: `exit ${code ?? 'null'}${signal === null ? '' : ` signal ${signal}`}: ${output.stderr.trim().slice(0, 200)}` })
    })
  })
}

function spawnOrNull(command: string, args: readonly string[]) {
  try {
    return spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  } catch {
    return null
  }
}
