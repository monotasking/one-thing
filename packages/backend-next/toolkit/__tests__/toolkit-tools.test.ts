import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock, systemClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import type { ToolResultData } from '@onething/contract/stages'
import { bashTool, readTool, writeTool, ToolArgsError } from '../toolkit.js'

let workdir: string
beforeEach(async () => { workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-')) })
afterEach(async () => { await fs.rm(workdir, { recursive: true, force: true }) })
const ctx = () => ({ sessionId: 's', runId: 'r', workdir, signal: new AbortController().signal, log: noopLogger, clock: systemClock })

describe('三个核心工具', () => {
  it('read / write 只在工作目录里;出界的路径拒绝;参数不对抛 ToolArgsError', async () => {
    await writeTool.run(writeTool.parse({ path: 'sub/a.txt', content: '你好' }), ctx())
    expect(await readTool.run(readTool.parse({ path: 'sub/a.txt' }), ctx())).toEqual({ text: '1\t你好\n[第 1–1 行,到文件末尾]' })
    await expect(readTool.run(readTool.parse({ path: '../outside' }), ctx())).rejects.toThrow(/工作目录之外/)
    expect(() => readTool.parse({})).toThrow(ToolArgsError)
    expect(() => writeTool.parse({ path: 'x' })).toThrow(ToolArgsError)
    expect(readTool.effects).toEqual(['fs_read'])
    expect(writeTool.effects).toEqual(['fs_write'])
    const realWorkdir = await fs.realpath(workdir)
    expect(await readTool.touches(readTool.parse({ path: 'sub/a.txt' }), workdir)).toEqual([path.join(realWorkdir, 'sub/a.txt')])
    expect(await writeTool.touches(writeTool.parse({ path: './sub/../sub/new/b.txt', content: '' }), workdir)).toEqual([path.join(realWorkdir, 'sub/new/b.txt')])
    await fs.symlink(path.join(workdir, 'sub/a.txt'), path.join(workdir, 'link.txt'))
    expect(await writeTool.touches(writeTool.parse({ path: 'link.txt', content: '' }), workdir)).toEqual([path.join(realWorkdir, 'sub/a.txt')])
    expect(await bashTool.touches(bashTool.parse({ command: 'ls' }), workdir)).toEqual(['*'])
  })

  it('read 按行分页带行号:缺省 400 行,offset / limit 翻页,超长行截断;offset 超出、空文件、目录、二进制各有说法', async () => {
    const text = (r: ToolResultData): string => ('text' in r ? String(r.text) : '')
    await fs.writeFile(path.join(workdir, 'big.txt'), Array.from({ length: 1000 }, (_, i) => `line ${i + 1}`).join('\n'))
    const first = text(await readTool.run(readTool.parse({ path: 'big.txt' }), ctx()))
    expect(first.split('\n')).toHaveLength(401)
    expect(first.startsWith('  1\tline 1\n')).toBe(true)
    expect(first.endsWith('[第 1–400 行,后面还有;用 offset=401 继续]')).toBe(true)
    expect(text(await readTool.run(readTool.parse({ path: 'big.txt', offset: 998, limit: 5 }), ctx()))).toBe(' 998\tline 998\n 999\tline 999\n1000\tline 1000\n[第 998–1000 行,到文件末尾]')
    expect(text(await readTool.run(readTool.parse({ path: 'big.txt', offset: 2000 }), ctx()))).toBe('big.txt 只有 1000 行,offset=2000 超出了')
    await fs.writeFile(path.join(workdir, 'long.txt'), `${'x'.repeat(5000)}\nshort`)
    const long = text(await readTool.run(readTool.parse({ path: 'long.txt' }), ctx()))
    expect(long).toContain('…[此行截断,共 5000 字符]')
    expect(long).toContain('2\tshort')
    await fs.writeFile(path.join(workdir, 'empty.txt'), '')
    expect(text(await readTool.run(readTool.parse({ path: 'empty.txt' }), ctx()))).toBe('empty.txt 是空文件')
    await fs.mkdir(path.join(workdir, 'dir'))
    expect(text(await readTool.run(readTool.parse({ path: 'dir' }), ctx()))).toContain('是目录')
    await fs.writeFile(path.join(workdir, 'bin.dat'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]))
    expect(text(await readTool.run(readTool.parse({ path: 'bin.dat' }), ctx()))).toContain('是二进制文件(6 字节)')
    expect(readTool.parse({ path: 'x', offset: 0, limit: -3 })).toEqual({ path: 'x', offset: 1, limit: 400 })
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
