import { spawnSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const bin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../bin/onething-next.mjs')
let store: string
let workdir: string

function cli(...args: string[]): { code: number; lines: unknown[]; raw: string; stderr: string } {
  const result = spawnSync('bun', [bin, ...args, '--store', store], {
    encoding: 'utf8', env: { ...process.env, ONETHING_NEXT_TEST_EXTENSIONS: '1', ONETHING_NEXT_PROVIDER: 'fake', ONETHING_NEXT_MODEL: 'fake-1' }, timeout: 30_000,
  })
  const lines = result.stdout.split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line) } catch { return line } })
  return { code: result.status ?? -1, lines, raw: `${result.stdout}\n${result.stderr}`, stderr: result.stderr }
}

beforeAll(async () => {
  store = await fs.mkdtemp(path.join(os.tmpdir(), 'cli-next-store-'))
  workdir = await fs.mkdtemp(path.join(os.tmpdir(), 'cli-next-workdir-'))
})
afterAll(async () => {
  cli('backend', 'stop')
  await fs.rm(store, { recursive: true, force: true })
  await fs.rm(workdir, { recursive: true, force: true })
}, 60_000)

describe('onething-next', { timeout: 120_000 }, () => {
  it('没有后端:查询退出码 3;无参数打用法退出码 2', () => {
    expect(cli('backend', 'status').lines[0]).toMatchObject({ running: false })
    expect(cli('session', 'list').code).toBe(3)
    expect(cli().code).toBe(2)
    expect(cli('nope', 'x').code).toBe(2)
  })

  it('接到别的程序上时,超过 64KB 的输出也写完才退出', () => {
    const { stdout } = spawnSync('bun', [bin, 'help'], { encoding: 'utf8' })
    expect(Buffer.byteLength(stdout)).toBeGreaterThan(64 * 1024)
    expect(stdout.trimEnd().split('\n').at(-1)).toMatch(/^--space /)
  })

  it('拉起后端、经契约生成的子命令建会话并聊一轮、停掉后端', () => {
    const started = cli('backend', 'start')
    expect(started.code, started.raw).toBe(0)
    expect(started.lines[0]).toMatchObject({ started: true })
    const status = cli('backend', 'status')
    expect(status.lines[0]).toMatchObject({ running: true, contracts: expect.arrayContaining(['session', 'backend']) })

    const created = cli('session', 'create', 'title=CLI 一轮', `workdir=${workdir}`)
    expect(created.code, created.raw).toBe(0)
    const sessionId = (created.lines[0] as { id: string }).id
    const chat = cli('chat', '--session', sessionId, '你好')
    expect(chat.code, chat.raw).toBe(0)
    const types = chat.lines.filter((l) => (l as { kind?: string }).kind === 'record').map((l) => ((l as { record: { type: string } }).record.type))
    expect(types).toContain('message/user')
    expect(types[types.length - 1]).toBe('run/end')
    const chunks = chat.lines.filter((l) => (l as { kind?: string }).kind === 'signal').map((l) => (l as { payload: { text: string } }).payload.text).join('')
    expect(chunks).toBe('echo(1): 你好')
    const list = cli('session', 'list')
    expect((list.lines[0] as { items: { id: string }[] }).items.map((i) => i.id)).toEqual([sessionId])
    const bad = cli('session', 'send', 'sessionId=ghost', 'text=x')
    expect(bad.code).toBe(1)
    expect(bad.lines[0]).toMatchObject({ error: { code: 'SESSION_NOT_FOUND' } })
    const invalid = cli('session', 'send', '--input', '{"sessionId":""}')
    expect(invalid.code).toBe(1)
    expect(invalid.lines[0]).toMatchObject({ error: { code: 'INVALID_INPUT' } })

    expect(cli('settings', 'patch', 'id=tool-review', 'patch={"enabled":false}').code).toBe(0)
    const shell = cli('chat', '--session', sessionId, '--answer', 'allow', `!tool bash ${JSON.stringify({ desc: '跑命令', command: "printf '\\033[32mgreen\\033[0m\\n'; printf 'no newline'" })}`)
    expect(shell.code, shell.raw).toBe(0)
    expect(shell.stderr).toContain('\u001b[32mgreen\u001b[0m\r\nno newline\n')
    expect(shell.lines.some((l) => (l as { kind?: string; name?: string }).kind === 'signal' && (l as { name?: string }).name === 'tool.output')).toBe(false)
    const shellResult = shell.lines.find((l) => (l as { record?: { type?: string } }).record?.type === 'toolCall/result') as { record: { data: { result: { text: string } } } } | undefined
    expect(shellResult?.record.data.result.text).toBe('green\nno newline\n[exit 0]')

    const stopped = cli('backend', 'stop')
    expect(stopped.lines[0]).toMatchObject({ stopped: true })
    expect(cli('backend', 'status').lines[0]).toMatchObject({ running: false })
  })
})
