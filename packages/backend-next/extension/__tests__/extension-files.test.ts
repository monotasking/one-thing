import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nodeFileAccess } from '../extension-files.js'

let root: string
beforeEach(async () => { root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'onething-extension-files-'))) })
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })

async function eventually(probe: () => boolean, poke: () => Promise<void>): Promise<void> {
  for (let attempt = 0; attempt < 100 && !probe(); attempt++) {
    await poke()
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  expect(probe()).toBe(true)
}

describe('rename:不覆盖的改名原语', () => {
  it('改名成功答 renamed;源不在 source-missing;目标已有(文件、目录、断了的链接)target-exists,两边原样', async () => {
    await fs.writeFile(path.join(root, 'a'), 'A')
    await fs.writeFile(path.join(root, 'b'), 'B')
    await fs.mkdir(path.join(root, 'dir'))
    await fs.symlink('nowhere', path.join(root, 'broken'))
    expect(await nodeFileAccess.rename(path.join(root, 'a'), path.join(root, 'c'))).toEqual({ result: 'renamed' })
    expect(await nodeFileAccess.rename(path.join(root, 'a'), path.join(root, 'd'))).toEqual({ result: 'source-missing' })
    for (const target of ['b', 'dir', 'broken']) expect(await nodeFileAccess.rename(path.join(root, 'c'), path.join(root, target))).toEqual({ result: 'target-exists' })
    expect([await fs.readFile(path.join(root, 'c'), 'utf8'), await fs.readFile(path.join(root, 'b'), 'utf8'), await fs.readlink(path.join(root, 'broken'))]).toEqual(['A', 'B', 'nowhere'])
  })

  it('源是断了的链接也能改(改的是链接本身)', async () => {
    await fs.symlink('nowhere', path.join(root, 'broken'))
    expect(await nodeFileAccess.rename(path.join(root, 'broken'), path.join(root, 'renamed'))).toEqual({ result: 'renamed' })
    expect(await fs.readlink(path.join(root, 'renamed'))).toBe('nowhere')
  })

  it('系统拒绝时答 failed 带原因,不抛', async () => {
    await fs.writeFile(path.join(root, 'a'), 'A')
    const outcome = await nodeFileAccess.rename(path.join(root, 'a'), path.join(root, 'missing-dir', 'a'))
    expect(outcome).toMatchObject({ result: 'failed', reason: expect.stringContaining('ENOENT') })
  })
})

describe('watchDir:监听一层目录', () => {
  it('这一层增、改、删都回调;停掉之后不再回调;目录不在时答一个什么都不做的停止函数', async () => {
    await fs.writeFile(path.join(root, 'existing.txt'), 'x')
    const counter = { calls: 0 }
    const stop = nodeFileAccess.watchDir(root, () => { counter.calls += 1 })
    const changes: Array<() => Promise<void>> = [
      () => fs.writeFile(path.join(root, 'added.txt'), String(Date.now())),
      () => fs.appendFile(path.join(root, 'existing.txt'), 'more'),
      async () => { await fs.writeFile(path.join(root, 'doomed.txt'), ''); await fs.rm(path.join(root, 'doomed.txt')) },
    ]
    for (const change of changes) {
      const before = counter.calls
      await eventually(() => counter.calls > before, change)
    }
    stop()
    await new Promise((resolve) => setTimeout(resolve, 100))
    const after = counter.calls
    await fs.writeFile(path.join(root, 'late.txt'), '')
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(counter.calls).toBe(after)
    expect(() => nodeFileAccess.watchDir(path.join(root, 'nope'), () => {})()).not.toThrow()
  })
})
