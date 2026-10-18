import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { systemClock } from '@onething/backend-next/clock'
import { createStderrLogger, noopLogger } from '@onething/backend-next/logging'
import { Processes } from '../process.js'

const alive = (pid: number | null): boolean => { if (pid === null) return false; try { process.kill(pid, 0); return true } catch { return false } }
let processes: Processes | null = null
let dir: string
let groupsFile: string
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'next-process-'))
  groupsFile = path.join(dir, 'process-groups.json')
})
afterEach(async () => {
  await processes?.dispose()
  processes = null
  await fs.rm(dir, { recursive: true, force: true })
})
const groupGoneWithin = async (pgid: number, ms: number): Promise<boolean> => {
  for (const deadline = Date.now() + ms; Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 20))) {
    try { process.kill(-pgid, 0) } catch { return true }
  }
  return false
}
const savedGroups = async (): Promise<unknown> => (JSON.parse(await fs.readFile(groupsFile, 'utf8')) as { groups: unknown }).groups

describe('Processes', () => {
  it('spawn 按行读 stdout、写 stdin;list 按主人;disposeOwner 只收那一家,SIGTERM 不理的宽限后 SIGKILL;dispose 收全部', async () => {
    processes = new Processes({ clock: systemClock, log: noopLogger, killGraceMs: 200, groupsFile })
    const echo = processes.spawn('ext:a', process.execPath, ['-e', 'process.stdin.on("data", (d) => process.stdout.write("echo:" + d))'])
    const lines: string[] = []
    echo.onLine((line) => lines.push(line))
    echo.write('hi\n')
    for (let i = 0; i < 100 && lines.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 20))
    expect(lines).toEqual(['echo:hi'])
    const stubborn = processes.spawn('ext:b', process.execPath, ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); process.stdout.write("ready\\n")'])
    const ready: string[] = []
    stubborn.onLine((line) => ready.push(line))
    for (let i = 0; i < 200 && ready.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 20))
    expect(ready).toEqual(['ready'])
    expect(processes.list().map((r) => [r.owner, r.kind])).toEqual([['ext:a', 'child'], ['ext:b', 'child']])
    await processes.disposeOwner('ext:a')
    expect(processes.list().map((r) => r.owner)).toEqual(['ext:b'])
    expect(alive(echo.pid)).toBe(false)
    const started = Date.now()
    await processes.disposeOwner('ext:b')
    expect(Date.now() - started).toBeGreaterThanOrEqual(150)
    expect((await stubborn.exited).signal).toBe('SIGKILL')
    expect(alive(stubborn.pid)).toBe(false)
    expect(processes.list()).toEqual([])
  })

  it('trackGroup 把组号写进进程组表,返回的函数把它删掉;表是 { groups } 一份 JSON', async () => {
    processes = new Processes({ clock: systemClock, log: noopLogger, groupsFile })
    const untrackA = processes.trackGroup(4242)
    processes.trackGroup(4343)
    expect(await savedGroups()).toEqual([4242, 4343])
    untrackA()
    untrackA()
    expect(await savedGroups()).toEqual([4343])
  })

  it('reapLeftoverGroups:表上还活着的进程组整组 SIGKILL、记一行 warn 带 pgid;已死的组号跳过不报错;然后清表写回', async () => {
    const leftover = spawn('bash', ['-c', 'sleep 30 & wait'], { detached: true, stdio: 'ignore' })
    const leftoverExit = once(leftover, 'exit')
    const gone = spawn('true', [], { detached: true, stdio: 'ignore' })
    await once(gone, 'exit')
    await fs.writeFile(groupsFile, JSON.stringify({ groups: [leftover.pid, gone.pid] }))
    const warnings: Array<Record<string, unknown>> = []
    const log = createStderrLogger('t', (line) => { const row = JSON.parse(line) as Record<string, unknown>; if (row.level === 'warn') warnings.push(row) })
    processes = new Processes({ clock: systemClock, log, groupsFile })
    processes.reapLeftoverGroups()
    const [, signal] = await leftoverExit
    expect(signal).toBe('SIGKILL')
    expect(await groupGoneWithin(leftover.pid!, 1_000)).toBe(true)
    expect(warnings).toEqual([expect.objectContaining({ msg: 'killed leftover process group', pgid: leftover.pid })])
    expect(await savedGroups()).toEqual([])
  })

  it('reapLeftoverGroups:表不在时什么也不做只写一份空表;表坏了记一行 warn 不抛', async () => {
    const warnings: string[] = []
    const log = createStderrLogger('t', (line) => { const row = JSON.parse(line) as { level: string; msg: string }; if (row.level === 'warn') warnings.push(row.msg) })
    processes = new Processes({ clock: systemClock, log, groupsFile })
    processes.reapLeftoverGroups()
    expect(await savedGroups()).toEqual([])
    expect(warnings).toEqual([])
    await fs.writeFile(groupsFile, '{"groups": [12')
    processes.reapLeftoverGroups()
    expect(warnings).toEqual(['process group table unreadable'])
    expect(await savedGroups()).toEqual([])
  })
})
