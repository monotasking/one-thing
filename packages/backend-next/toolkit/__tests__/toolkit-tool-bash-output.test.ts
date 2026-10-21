import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TOOL_RESULT_INLINE_LIMIT_BYTES } from '../toolkit-runner.js'
import { BASH_HEAD_BYTES, BASH_KEPT_OUTPUTS, saveFullOutput, textForModel } from '../tools/toolkit-tool-bash-output.js'

let dir: string
beforeEach(async () => { dir = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'bash-output-')), 'session') })
afterEach(async () => { await fs.rm(path.dirname(dir), { recursive: true, force: true }) })

describe('bash 的完整输出文件', () => {
  it('每个会话最多留最近 50 份:多了删最旧的,刚写的那份总在;调用 id 里路径不安全的字符换成 _;目录只有自己能进', async () => {
    for (let i = 0; i < BASH_KEPT_OUTPUTS; i++) {
      const file = await saveFullOutput(dir, `call-${i}`, `第 ${i} 份`)
      await fs.utimes(file, 1_000 + i, 1_000 + i)
    }
    expect(BASH_KEPT_OUTPUTS).toBe(50)
    expect((await fs.readdir(dir)).length).toBe(50)
    const newest = await saveFullOutput(dir, '../odd/id', '最新')
    expect(newest).toBe(path.join(dir, '.._odd_id.log'))
    const kept = await fs.readdir(dir)
    expect(kept).toHaveLength(50)
    expect(kept).not.toContain('call-0.log')
    expect(kept).toContain('call-1.log')
    expect(await fs.readFile(newest, 'utf8')).toBe('最新')
    expect((await fs.stat(dir)).mode & 0o777).toBe(0o700)
    expect((await fs.stat(newest)).mode & 0o777).toBe(0o600)
  })

  it('后台命令的输出(bg- 开头)不算进 50 份、永不被删,哪怕比所有调用输出都旧;调用 id 本身以 bg- 开头的存成 call-<id>.log,不会盖掉后台输出', async () => {
    await fs.mkdir(dir, { recursive: true })
    for (const name of ['bg-1.log', 'bg-2.log']) {
      await fs.writeFile(path.join(dir, name), '后台')
      await fs.utimes(path.join(dir, name), 1, 1)
    }
    for (let i = 0; i < BASH_KEPT_OUTPUTS + 3; i++) await saveFullOutput(dir, `call-${i}`, `第 ${i} 份`)
    const names = await fs.readdir(dir)
    expect(names.filter((name) => name.startsWith('bg-')).sort()).toEqual(['bg-1.log', 'bg-2.log'])
    expect(names.filter((name) => !name.startsWith('bg-'))).toHaveLength(BASH_KEPT_OUTPUTS)
    expect(await saveFullOutput(dir, 'bg-1', '调用')).toBe(path.join(dir, 'call-bg-1.log'))
    expect(await fs.readFile(path.join(dir, 'bg-1.log'), 'utf8')).toBe('后台')
  })

  it('给模型的文字:不超过 32KB 原样;超过给头 8KB、中间一行、尾巴,总长不超过 32KB,多字节字符不切半', () => {
    expect(textForModel('短', '/x.log')).toBe('短')
    const exact = 'a'.repeat(TOOL_RESULT_INLINE_LIMIT_BYTES)
    expect(textForModel(exact, '/x.log')).toBe(exact)
    const full = '字'.repeat(20_000)
    const shown = textForModel(full, '/tmp/onething/s/c.log')
    const [head, middle, tail] = shown.split('\n')
    expect(Buffer.byteLength(shown, 'utf8')).toBeLessThanOrEqual(TOOL_RESULT_INLINE_LIMIT_BYTES)
    expect(Buffer.byteLength(head, 'utf8')).toBeLessThanOrEqual(BASH_HEAD_BYTES)
    expect(Buffer.byteLength(head, 'utf8')).toBeGreaterThan(BASH_HEAD_BYTES - 3)
    expect(head + tail).toBe('字'.repeat(head.length + tail.length))
    const omitted = Buffer.byteLength(full, 'utf8') - Buffer.byteLength(head + tail, 'utf8')
    expect(middle).toBe(`[中间省略 ${omitted} 字节,完整输出在 /tmp/onething/s/c.log]`)
  })
})
