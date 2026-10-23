import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { systemClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { Processes, openPty, type Pty } from '../process.js'

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const goneWithin = async (pid: number, ms: number): Promise<boolean> => {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await sleep(20)) if (!alive(pid)) return true
  return !alive(pid)
}

let dir: string
let groupsFile: string
let processes: Processes | null = null
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'next-process-pty-'))
  groupsFile = path.join(dir, 'process-groups.json')
})
afterEach(async () => {
  await processes?.dispose()
  processes = null
  await fs.rm(dir, { recursive: true, force: true })
})

const baseEnv = (): Record<string, string | undefined> => ({ PATH: process.env.PATH, HOME: dir, TERM: 'xterm-256color' })
const savedGroups = async (): Promise<number[]> => (JSON.parse(await fs.readFile(groupsFile, 'utf8')) as { groups: number[] }).groups

function collect(pty: Pty): { text: () => string; until: (pattern: RegExp, ms?: number) => Promise<RegExpExecArray> } {
  const chunks: string[] = []
  pty.onData((text) => { chunks.push(text) })
  const text = (): string => chunks.join('')
  return {
    text,
    until: async (pattern, ms = 5_000) => {
      for (const deadline = Date.now() + ms; Date.now() < deadline; await sleep(20)) {
        const match = pattern.exec(text())
        if (match !== null) return match
      }
      throw new Error(`等不到 ${pattern}:${JSON.stringify(text())}`)
    },
  }
}

describe('openPty', () => {
  it('在伪终端里跑:test -t 0 为真、尺寸是给的、cwd 与 env 照给的,不混进后端自己的环境;输出经 onData 原样来,exited 答退出码', async () => {
    const pty = await openPty('/bin/bash', ['--noprofile', '--norc', '-c', 'test -t 0 && echo tty; stty size; pwd; echo "[$ONLY_HERE][$VITEST]"; exit 4'], { cwd: dir, env: { ...baseEnv(), ONLY_HERE: 'yes' }, cols: 50, rows: 7 })
    const output = collect(pty)
    expect(await pty.exited).toEqual({ exitCode: 4, signal: null })
    expect(output.text()).toContain('tty\r\n7 50\r\n')
    expect(output.text()).toContain(`${dir}\r\n[yes][]\r\n`)
  })

  it('write 是键盘输入,resize 改了 stty 看到的尺寸;被信号杀掉时 exited 答信号名', async () => {
    const pty = await openPty('/bin/bash', ['--noprofile', '--norc', '-c', 'read line; echo "got:$line"; read again; stty size; sleep 30'], { cwd: dir, env: baseEnv(), cols: 80, rows: 24 })
    const output = collect(pty)
    pty.write('hello\r')
    await output.until(/got:hello/)
    pty.resize(100, 30)
    pty.write('\r')
    await output.until(/30 100/)
    process.kill(-pty.pid, 'SIGKILL')
    expect(await pty.exited).toEqual({ exitCode: 0, signal: 'SIGKILL' })
  })
})

describe('Processes.pty', () => {
  it('记在 list 上(kind pty)、进程组记进进程组表;首进程自己退出后组里剩下的(连不理 SIGHUP 的)被整组杀掉、表里删掉、list 里没了', async () => {
    processes = new Processes({ clock: systemClock, log: noopLogger, groupsFile })
    const pty = await processes.pty('ext:a', '/bin/bash', ['--noprofile', '--norc', '-c', 'trap "" HUP; sleep 30 & echo "bg=$!"; read line'], { cwd: dir, env: baseEnv(), cols: 80, rows: 24 })
    const output = collect(pty)
    const bg = Number((await output.until(/bg=(\d+)/))[1])
    expect(processes.list().map((row) => [row.owner, row.kind, row.pid])).toEqual([['ext:a', 'pty', pty.pid]])
    expect(await savedGroups()).toEqual([pty.pid])
    pty.write('\r')
    expect(await pty.exited).toEqual({ exitCode: 0, signal: null })
    expect(await goneWithin(bg, 1_000)).toBe(true)
    expect(await savedGroups()).toEqual([])
    expect(processes.list()).toEqual([])
  })

  it('close 先给整组 SIGHUP:交互 shell 把它转给自己起的作业(作业控制下作业在别的进程组里,光杀 shell 的组杀不到它)', async () => {
    processes = new Processes({ clock: systemClock, log: noopLogger, groupsFile })
    const pty = await processes.pty('ext:a', '/bin/bash', ['--noprofile', '--norc', '-i'], { cwd: dir, env: { ...baseEnv(), PS1: '$ ' }, cols: 80, rows: 24 })
    const output = collect(pty)
    pty.write('sleep 30 &\r')
    const job = Number((await output.until(/\[1\] (\d+)/))[1])
    expect(job).not.toBe(pty.pid)
    expect(await pty.close()).toEqual({ exitCode: 0, signal: 'SIGHUP' })
    expect(await goneWithin(job, 2_000)).toBe(true)
    expect(alive(pty.pid)).toBe(false)
    expect(await savedGroups()).toEqual([])
  })

  it('不理 SIGHUP 的:宽限(killGraceMs)过了整组 SIGKILL;disposeOwner 只收那一家', async () => {
    processes = new Processes({ clock: systemClock, log: noopLogger, killGraceMs: 200, groupsFile })
    const stubborn = await processes.pty('ext:a', '/bin/bash', ['--noprofile', '--norc', '-c', 'trap "" HUP; echo ready; sleep 30'], { cwd: dir, env: baseEnv(), cols: 80, rows: 24 })
    const stubbornReady = collect(stubborn).until(/ready/)
    const other = await processes.pty('ext:b', '/bin/bash', ['--noprofile', '--norc', '-c', 'echo ready; sleep 30'], { cwd: dir, env: baseEnv(), cols: 80, rows: 24 })
    await collect(other).until(/ready/)
    await stubbornReady
    const started = Date.now()
    await processes.disposeOwner('ext:a')
    expect(Date.now() - started).toBeGreaterThanOrEqual(150)
    expect(await stubborn.exited).toEqual({ exitCode: 0, signal: 'SIGKILL' })
    expect(processes.list().map((row) => row.owner)).toEqual(['ext:b'])
    expect(alive(other.pid)).toBe(true)
    await processes.dispose()
    expect(await other.exited).toEqual({ exitCode: 0, signal: 'SIGHUP' })
    expect(processes.list()).toEqual([])
  })
})
