import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const entry = path.join(repoRoot, 'packages/backend-next/backend-standalone-main.ts')
const backendEnv = { ...process.env, ONETHING_NEXT_TEST_EXTENSIONS: '1', ONETHING_NEXT_PROVIDER: 'fake', ONETHING_NEXT_MODEL: 'fake-1', ONETHING_NEXT_CREDENTIALS_KEYRING: 'file' }

const PARENT_SCRIPT = `
const { spawn } = require('node:child_process')
const { openSync } = require('node:fs')
const [entry, store, log, flag] = JSON.parse(process.argv[1])
const out = openSync(log, 'a')
const child = spawn(process.execPath, ['--import', 'tsx', entry, '--store', store, ...(flag ? ['--exit-with-parent'] : [])], { detached: true, stdio: ['ignore', out, out, 'pipe'] })
child.stdio[3].unref()
child.unref()
process.stdout.write(child.pid + '\\n')
setInterval(() => {}, 1000)
`

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function until(check: () => boolean, ms: number): Promise<boolean> {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await sleep(25)) if (check()) return true
  return check()
}

let store: string
let logFile: string
const started: { pids: number[]; parents: ChildProcess[] } = { pids: [], parents: [] }

beforeEach(() => {
  store = mkdtempSync(path.join(os.tmpdir(), 'onething-next-exit-with-parent-'))
  logFile = path.join(store, 'backend.log')
})
afterEach(() => {
  for (const parent of started.parents.splice(0)) if (parent.exitCode === null && parent.signalCode === null) parent.kill('SIGKILL')
  for (const pid of started.pids.splice(0)) if (alive(pid)) process.kill(pid, 'SIGKILL')
  rmSync(store, { recursive: true, force: true })
})

const discovery = (): { pid: number } | null => { try { return JSON.parse(readFileSync(path.join(store, 'run', 'http.json'), 'utf8')) as { pid: number } } catch { return null } }

async function backendUnderParent(exitWithParent: boolean): Promise<{ parent: ChildProcess; pid: number }> {
  const parent = spawn(process.execPath, ['-e', PARENT_SCRIPT, JSON.stringify([entry, store, logFile, exitWithParent])], { cwd: repoRoot, env: backendEnv, stdio: ['ignore', 'pipe', 'inherit'] })
  started.parents.push(parent)
  const pid = await new Promise<number>((resolve, reject) => {
    parent.stdout.once('data', (chunk: Buffer) => resolve(Number(chunk.toString('utf8').trim())))
    parent.once('exit', () => reject(new Error('parent exited before reporting the backend pid')))
  })
  started.pids.push(pid)
  const ready = await until(() => discovery()?.pid === pid, 30_000)
  if (!ready) throw new Error(`backend never wrote its discovery file:\n${existsSync(logFile) ? readFileSync(logFile, 'utf8') : ''}`)
  return { parent, pid }
}

describe('--exit-with-parent', () => {
  it('父进程被 kill -9:管道那一头被操作系统关掉,后端走与 SIGTERM 同一条收尾路退出(发现文件删掉、日志记原因)', async () => {
    const { parent, pid } = await backendUnderParent(true)
    parent.kill('SIGKILL')
    expect(await until(() => !alive(pid), 10_000)).toBe(true)
    expect(existsSync(path.join(store, 'run', 'http.json'))).toBe(false)
    expect(readFileSync(logFile, 'utf8')).toContain('"reason":"parent lifeline closed"')
  }, 60_000)

  it('不带旗子:父进程没了后端照旧活着', async () => {
    const { parent, pid } = await backendUnderParent(false)
    parent.kill('SIGKILL')
    await sleep(1_500)
    expect(alive(pid)).toBe(true)
    process.kill(pid, 'SIGTERM')
    expect(await until(() => !alive(pid), 10_000)).toBe(true)
    expect(readFileSync(logFile, 'utf8')).toContain('"reason":"SIGTERM"')
  }, 60_000)

  it('带了旗子却没有管道:不装配,记一行原因、退出码 1', async () => {
    const out = openSync(logFile, 'a')
    const child = spawn(process.execPath, ['--import', 'tsx', entry, '--store', store, '--exit-with-parent'], { cwd: repoRoot, env: backendEnv, stdio: ['ignore', out, out, 'ignore'] })
    const code = await new Promise<number | null>((resolve) => child.once('exit', (exitCode) => resolve(exitCode)))
    expect(code).toBe(1)
    expect(readFileSync(logFile, 'utf8')).toContain('parent lifeline is not open')
    expect(existsSync(path.join(store, 'run', 'http.json'))).toBe(false)
  }, 60_000)
})
