import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { systemClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import type { ToolResultData } from '@onething/contract/stages'
import type { TextValues } from '@onething/backend-next/extension'
import { bashTool, insideWorkdir, readTool, ToolOutputs, writeTool, ToolArgsError, type Tool } from '../toolkit.js'
import { toolResultText } from '../toolkit-tool-words.js'
import { bareSystem } from './toolkit-bare-system.js'
import { coreTexts } from './toolkit-core-texts.js'

const texts = await coreTexts()

let workdir: string
beforeEach(async () => { workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'toolkit-')) })
afterEach(async () => { await fs.rm(workdir, { recursive: true, force: true }) })
const ctx = (tool: Tool = readTool) => ({
  sessionId: 's', spaceId: 'default', runId: 'r', callId: 'c', origin: { sessionId: 's', messageId: 'm' }, workdir, outputs: new ToolOutputs({ sessionsDir: path.join(workdir, '.sessions'), clock: systemClock, log: noopLogger }).ofSession('s'), handles: { open: () => Promise.reject(new Error('这里不开号')), read: () => Promise.resolve(null), take: () => Promise.reject(new Error('没有')), write: () => Promise.reject(new Error('这里不写名字')), stop: () => Promise.reject(new Error('这里不停名字')) }, clip: (text: string) => Promise.resolve(text), signal: new AbortController().signal, log: noopLogger, clock: systemClock, sys: bareSystem(workdir),
  output: () => undefined, markQueued: () => undefined, markStarted: () => undefined, stopCall: () => Promise.resolve('missing' as const), text: (key: string, values?: TextValues) => toolResultText(tool, texts, key, values), loadTools: () => Promise.reject(new Error('核心三只工具不加载工具')), fileOf: () => Promise.reject(new Error('核心三只工具不交文件')), keepMedia: (bytes: Uint8Array, mime: string) => Promise.resolve({ hash: 'kept', bytes: bytes.length, mime }), exit: () => Promise.reject(new Error('不收场')),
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
    const realWorkdir = await fs.realpath(workdir)
    expect(await readTool.touches(readTool.parse({ path: 'sub/a.txt' }), ctx())).toEqual({ read: [path.join(realWorkdir, 'sub/a.txt'), path.join(workdir, 'sub/a.txt')], write: [] })
    expect(await writeTool.touches(writeTool.parse({ path: './sub/../sub/new/b.txt', content: '' }), ctx())).toEqual({ read: [], write: [path.join(realWorkdir, 'sub/new/b.txt'), path.join(workdir, 'sub/new/b.txt')] })
    await fs.symlink(path.join(workdir, 'sub/a.txt'), path.join(workdir, 'link.txt'))
    expect(await writeTool.touches(writeTool.parse({ path: 'link.txt', content: '' }), ctx())).toEqual({ read: [], write: [path.join(realWorkdir, 'sub/a.txt'), path.join(workdir, 'link.txt')] })
    expect(await bashTool.touches(bashTool.parse({ command: 'ls' }), ctx())).toEqual({ read: ['*'], write: ['*'] })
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
    await fs.writeFile(path.join(workdir, 'bin.dat'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x00, 0x01]))
    expect(text(await readTool.run(readTool.parse({ path: 'bin.dat' }), ctx()))).toContain('是二进制文件(6 字节)')
    expect(readTool.parse({ path: 'x', offset: 0, limit: -3 })).toMatchObject({ path: 'x', handle: null, offset: 1, limit: 400 })
    expect(readTool.parse({ path: '#3', offset: -5, limit: 7 })).toMatchObject({ handle: '3', handleOffset: -5, handleLimit: 7 })
    expect(readTool.parse({ path: '#0', offset: 0 })).toMatchObject({ handle: '0', handleOffset: null, handleLimit: null })
    expect(readTool.parse({ path: './#1' })).toMatchObject({ handle: null })
  })
})

const text = (r: ToolResultData): string => ('text' in r ? String(r.text) : '')
