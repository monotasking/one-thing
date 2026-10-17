import { afterEach, describe, expect, it } from 'vitest'
import { systemClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { Processes } from '../process.js'

const alive = (pid: number | null): boolean => { if (pid === null) return false; try { process.kill(pid, 0); return true } catch { return false } }
let processes: Processes | null = null
afterEach(async () => { await processes?.dispose(); processes = null })

describe('Processes', () => {
  it('spawn 按行读 stdout、写 stdin;list 按主人;disposeOwner 只收那一家,SIGTERM 不理的宽限后 SIGKILL;dispose 收全部', async () => {
    processes = new Processes({ clock: systemClock, log: noopLogger, killGraceMs: 200 })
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
})
