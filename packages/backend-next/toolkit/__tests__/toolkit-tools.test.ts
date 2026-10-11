import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock, systemClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { bashTool, readTool, writeTool, ToolArgsError } from '../toolkit.js'

let workdir: string
beforeEach(async () => { workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-')) })
afterEach(async () => { await fs.rm(workdir, { recursive: true, force: true }) })
const ctx = () => ({ sessionId: 's', runId: 'r', workdir, signal: new AbortController().signal, log: noopLogger, clock: systemClock })

describe('三个核心工具', () => {
  it('read / write 只在工作目录里;出界的路径拒绝;参数不对抛 ToolArgsError', async () => {
    await writeTool.run(writeTool.parse({ path: 'sub/a.txt', content: '你好' }), ctx())
    expect(await readTool.run(readTool.parse({ path: 'sub/a.txt' }), ctx())).toEqual({ text: '你好' })
    await expect(readTool.run(readTool.parse({ path: '../outside' }), ctx())).rejects.toThrow(/工作目录之外/)
    expect(() => readTool.parse({})).toThrow(ToolArgsError)
    expect(() => writeTool.parse({ path: 'x' })).toThrow(ToolArgsError)
    expect(readTool.effects).toEqual(['fs_read'])
    expect(writeTool.effects).toEqual(['fs_write'])
  })

  it('bash 在工作目录里跑,带退出码;中止信号杀掉子进程;超时走注入的时钟', async () => {
    const result = await bashTool.run(bashTool.parse({ command: 'echo hi && pwd' }), ctx())
    expect('text' in result && result.text).toContain('hi')
    expect('text' in result && result.text).toContain('[exit 0]')
    const controller = new AbortController()
    const pending = bashTool.run(bashTool.parse({ command: 'sleep 30' }), { ...ctx(), signal: controller.signal })
    setTimeout(() => controller.abort(), 50)
    const killed = await pending
    expect('text' in killed && killed.text).toMatch(/signal SIGKILL/)
    const clock = createManualClock()
    const slow = bashTool.run(bashTool.parse({ command: 'sleep 30', timeoutMs: 1_000 }), { ...ctx(), clock })
    await new Promise((resolve) => setTimeout(resolve, 30))
    clock.advance(1_000)
    const slowResult = await slow
    expect('text' in slowResult && slowResult.text).toMatch(/超时 1000ms/)
    expect(bashTool.effects).toEqual(['shell_exec'])
    expect(bashTool.spec().name).toBe('bash')
  })
})
