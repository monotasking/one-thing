import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { noopLogger } from '@onething/backend-next/logging'
import { bashTool, readTool, writeTool, ToolArgsError } from '../toolkit.js'

let workdir: string
beforeEach(async () => { workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-')) })
afterEach(async () => { await fs.rm(workdir, { recursive: true, force: true }) })
const ctx = () => ({ sessionId: 's', runId: 'r', workdir, signal: new AbortController().signal, log: noopLogger })

describe('三个核心工具', () => {
  it('read / write 只在工作目录里;出界的路径拒绝;参数不对抛 ToolArgsError', async () => {
    await writeTool.apply(writeTool.validate({ path: 'sub/a.txt', content: '你好' }), ctx())
    expect(await readTool.apply(readTool.validate({ path: 'sub/a.txt' }), ctx())).toEqual({ text: '你好' })
    await expect(readTool.apply(readTool.validate({ path: '../outside' }), ctx())).rejects.toThrow(/工作目录之外/)
    expect(() => readTool.validate({})).toThrow(ToolArgsError)
    expect(() => writeTool.validate({ path: 'x' })).toThrow(ToolArgsError)
    expect(readTool.effects).toEqual(['fs_read'])
    expect(writeTool.effects).toEqual(['fs_write'])
  })

  it('bash 在工作目录里跑,带退出码;中止信号杀掉子进程', async () => {
    const result = await bashTool.apply(bashTool.validate({ command: 'echo hi && pwd' }), ctx())
    expect('text' in result && result.text).toContain('hi')
    expect('text' in result && result.text).toContain('[exit 0]')
    const controller = new AbortController()
    const pending = bashTool.apply(bashTool.validate({ command: 'sleep 30' }), { ...ctx(), signal: controller.signal })
    setTimeout(() => controller.abort(), 50)
    const killed = await pending
    expect('text' in killed && killed.text).toMatch(/signal SIGKILL/)
    expect(bashTool.effects).toEqual(['shell_exec'])
  })
})
