import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock, systemClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { Processes } from '@onething/backend-next/process'
import type { ToolResultData } from '@onething/contract/stages'
import { bashTool, insideWorkdir, readTool, writeTool, ToolArgsError } from '../toolkit.js'

let workdir: string
beforeEach(async () => { workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-')) })
afterEach(async () => { await fs.rm(workdir, { recursive: true, force: true }) })
const ctx = () => ({
  sessionId: 's', runId: 'r', origin: { sessionId: 's', messageId: 'm' }, workdir, yolo: false, allowedBy: 'user' as const, sandbox: { enter: () => Promise.reject(new Error('这里没有沙箱')) }, signal: new AbortController().signal, log: noopLogger, clock: systemClock, processGroups: { track: () => () => undefined },
  loadTools: () => Promise.reject(new Error('核心三只工具不加载工具')), askPermission: () => Promise.reject(new Error('核心三只工具不在跑到一半时问人')), deliver: () => Promise.reject(new Error('核心三只工具不交文件')),
})

describe('三个核心工具', () => {
  it('read / write 收相对工作目录的路径,也收绝对路径、走出工作目录的相对路径(问不问由权限表定,不在这里拒);参数不对抛 ToolArgsError', async () => {
    await writeTool.run(writeTool.parse({ path: 'sub/a.txt', content: '你好' }), ctx())
    const page = { text: '1\t你好\n[第 1–1 行,到文件末尾]' }
    expect(await readTool.run(readTool.parse({ path: 'sub/a.txt' }), ctx())).toEqual(page)
    expect(await readTool.run(readTool.parse({ path: path.join(workdir, 'sub', 'a.txt') }), ctx())).toEqual(page)
    expect(await readTool.run(readTool.parse({ path: `../${path.basename(workdir)}/sub/a.txt` }), ctx())).toEqual(page)
    expect(() => readTool.parse({})).toThrow(ToolArgsError)
    expect(() => writeTool.parse({ path: 'x' })).toThrow(ToolArgsError)
    expect(readTool.effects).toEqual(['fs_read'])
    expect(writeTool.effects).toEqual(['fs_write'])
    const realWorkdir = await fs.realpath(workdir)
    expect(await readTool.touches(readTool.parse({ path: 'sub/a.txt' }), ctx())).toEqual([path.join(realWorkdir, 'sub/a.txt')])
    expect(await writeTool.touches(writeTool.parse({ path: './sub/../sub/new/b.txt', content: '' }), ctx())).toEqual([path.join(realWorkdir, 'sub/new/b.txt')])
    await fs.symlink(path.join(workdir, 'sub/a.txt'), path.join(workdir, 'link.txt'))
    expect(await writeTool.touches(writeTool.parse({ path: 'link.txt', content: '' }), ctx())).toEqual([path.join(realWorkdir, 'sub/a.txt')])
    expect(await bashTool.touches(bashTool.parse({ command: 'ls' }), ctx())).toEqual(['*'])
  })

  it('insideWorkdir:在工作目录之内答相对路径(根本身答空串),出界答 null;名字前缀相同的兄弟目录不算在内', () => {
    expect(insideWorkdir('/w/proj', 'src/a.ts')).toBe(path.join('src', 'a.ts'))
    expect(insideWorkdir('/w/proj', '/w/proj/src/a.ts')).toBe(path.join('src', 'a.ts'))
    expect(insideWorkdir('/w/proj/', './src/../b.md')).toBe('b.md')
    expect(insideWorkdir('/w/proj', '/w/proj')).toBe('')
    expect(insideWorkdir('/w/proj', '../x')).toBeNull()
    expect(insideWorkdir('/w/proj', '/w/proj-b/x')).toBeNull()
    expect(insideWorkdir('/w/proj', '/etc/passwd')).toBeNull()
  })

  it('read 按行分页带行号:缺省 400 行,offset / limit 翻页,超长行截断;offset 超出、空文件、目录、二进制各有说法', async () => {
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

  it('bash 到点杀掉整个进程组:命令起的后台子进程一起死,不等它跑完,1 秒内返回并写明超时', async () => {
    const started = Date.now()
    const result = text(await bashTool.run(bashTool.parse({ command: 'sleep 30 & echo $!; wait', timeoutMs: 300 }), ctx()))
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(result).toMatch(/超时 300ms/)
    const childPid = Number(result.split('\n')[0])
    expect(childPid).toBeGreaterThan(0)
    expect(await goneWithin(childPid, 1_000)).toBe(true)
  })

  it('bash 被中止也杀掉整个进程组:后台子进程一起死', async () => {
    const controller = new AbortController()
    const pending = bashTool.run(bashTool.parse({ command: 'sleep 30 & echo $!; wait' }), { ...ctx(), signal: controller.signal })
    setTimeout(() => controller.abort(), 200)
    const result = text(await pending)
    const childPid = Number(result.split('\n')[0])
    expect(childPid).toBeGreaterThan(0)
    expect(await goneWithin(childPid, 1_000)).toBe(true)
  })

  it('bash 跑着的时候它的进程组(组号 = bash 的 pid)记在进程组表上,收场后从表上删掉', async () => {
    const groupsFile = path.join(workdir, 'process-groups.json')
    const processes = new Processes({ clock: systemClock, log: noopLogger, groupsFile })
    const savedGroups = async (): Promise<unknown> => (JSON.parse(await fs.readFile(groupsFile, 'utf8')) as { groups: unknown }).groups
    const controller = new AbortController()
    const pending = bashTool.run(bashTool.parse({ command: 'echo $$ > bash.pid; sleep 30' }), { ...ctx(), signal: controller.signal, processGroups: { track: (pgid) => processes.trackGroup(pgid) } })
    const running = await savedGroups() as number[]
    expect(running).toHaveLength(1)
    expect(() => process.kill(-running[0], 0)).not.toThrow()
    const bashPid = path.join(workdir, 'bash.pid')
    for (let i = 0; i < 100 && (await fs.readFile(bashPid, 'utf8').catch(() => '')).trim() === ''; i++) await new Promise((resolve) => setTimeout(resolve, 20))
    expect(Number(await fs.readFile(bashPid, 'utf8'))).toBe(running[0])
    controller.abort()
    await pending
    expect(await savedGroups()).toEqual([])
  })

  it('bash 正常结束不杀任何人:放后台且重定向了输出的进程立即返回、返回后还活着', async () => {
    const started = Date.now()
    const result = text(await bashTool.run(bashTool.parse({ command: 'sleep 30 > /dev/null 2>&1 & echo $!' }), ctx()))
    const childPid = Number(result.split('\n')[0])
    try {
      expect(Date.now() - started).toBeLessThan(1_000)
      expect(result).toContain('[exit 0]')
      expect(result).not.toMatch(/超时/)
      expect(childPid).toBeGreaterThan(0)
      expect(() => process.kill(childPid, 0)).not.toThrow()
    } finally {
      if (childPid > 0) process.kill(childPid, 'SIGKILL')
    }
  })
})

const text = (r: ToolResultData): string => ('text' in r ? String(r.text) : '')

async function goneWithin(pid: number, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0)
    } catch {
      return true
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  return false
}
