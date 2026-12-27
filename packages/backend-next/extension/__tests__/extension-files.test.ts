import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nodeFileAccess } from '../extension-files.js'

let root: string
beforeEach(async () => { root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'onething-extension-files-'))) })
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }) })

async function recreateDir(dir: string): Promise<void> {
  await fs.rm(dir, { recursive: true, force: true })
  await fs.mkdir(dir, { recursive: true })
}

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

describe('makeFreshDir:建一个新的空目录', () => {
  it('上级不在就一起建;重名加序号,原来的目录不动', async () => {
    const parent = path.join(root, 'own')
    expect(await nodeFileAccess.makeFreshDir(parent, '早报')).toBe(path.join(parent, '早报'))
    await fs.writeFile(path.join(parent, '早报', 'a'), 'A')
    expect(await nodeFileAccess.makeFreshDir(parent, '早报')).toBe(path.join(parent, '早报 2'))
    expect(await nodeFileAccess.makeFreshDir(parent, '早报')).toBe(path.join(parent, '早报 3'))
    expect(await fs.readdir(path.join(parent, '早报'))).toEqual(['a'])
  })

  it('上级是个文件:抛出系统的错误', async () => {
    await fs.writeFile(path.join(root, 'taken'), '')
    await expect(nodeFileAccess.makeFreshDir(path.join(root, 'taken'), 'x')).rejects.toThrow()
  })
})

describe('watchDir:监听一层目录', () => {
  it('这一层增、改、删都回调;停掉之后不再回调;目录不在时答一个什么都不做的停止函数', async () => {
    await fs.writeFile(path.join(root, 'existing.txt'), 'x')
    await fs.writeFile(path.join(root, 'doomed.txt'), 'x')
    const counter = { calls: 0 }
    const stop = nodeFileAccess.watchDir(root, () => { counter.calls += 1 })
    const changes: Array<() => Promise<void>> = [
      () => fs.writeFile(path.join(root, 'added.txt'), String(Date.now())),
      () => fs.appendFile(path.join(root, 'existing.txt'), 'more'),
      () => fs.rm(path.join(root, 'doomed.txt'), { force: true }),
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

  it('子目录增删回调;子目录里面的改动不回调(只盯一层)', async () => {
    const counter = { calls: 0 }
    const stop = nodeFileAccess.watchDir(root, () => { counter.calls += 1 })
    await eventually(() => counter.calls > 0, () => recreateDir(path.join(root, 'one')))
    await new Promise((resolve) => setTimeout(resolve, 300))
    const settled = counter.calls
    await fs.writeFile(path.join(root, 'one', 'notes.md'), 'inside')
    await new Promise((resolve) => setTimeout(resolve, 500))
    expect(counter.calls).toBe(settled)
    await eventually(() => counter.calls > settled, () => recreateDir(path.join(root, 'one')))
    stop()
  }, 15_000)

  it('开始监听时目录还不存在:建出来之后,它这一层的增删照样回调', async () => {
    const dir = path.join(root, 'later')
    const counter = { calls: 0 }
    const stop = nodeFileAccess.watchDir(dir, () => { counter.calls += 1 })
    await new Promise((resolve) => setTimeout(resolve, 200))
    await eventually(() => counter.calls > 0, () => recreateDir(dir))
    await new Promise((resolve) => setTimeout(resolve, 300))
    const before = counter.calls
    await eventually(() => counter.calls > before, () => recreateDir(path.join(dir, 'two')))
    stop()
  }, 15_000)
})

describe('watch:监听一个文件', () => {
  it('文件后来才建也回调;改、删都回调;停掉之后不再回调', async () => {
    const file = path.join(root, 'later', 'notes.md')
    const counter = { calls: 0 }
    const stop = nodeFileAccess.watch(file, () => { counter.calls += 1 })
    await new Promise((resolve) => setTimeout(resolve, 200))
    const changes: Array<() => Promise<void>> = [
      async () => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, 'a') },
      () => fs.writeFile(file, `b${Date.now()}`),
      () => fs.rm(file, { force: true }),
    ]
    for (const change of changes) {
      const before = counter.calls
      await eventually(() => counter.calls > before, change)
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    stop()
    await new Promise((resolve) => setTimeout(resolve, 100))
    const after = counter.calls
    await fs.writeFile(file, 'late')
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(counter.calls).toBe(after)
  }, 15_000)
})

async function within(probe: () => boolean, ms: number): Promise<boolean> {
  for (const deadline = Date.now() + ms; Date.now() < deadline && !probe();) await new Promise((resolve) => setTimeout(resolve, 20))
  return probe()
}

describe('补读(B31):macOS 上监听刚建好、或进程里在加减别的监听时会丢事件', () => {
  it('watchDir 刚挂上就改,只改一次也回调', async () => {
    const counter = { calls: 0 }
    const stop = nodeFileAccess.watchDir(root, () => { counter.calls += 1 })
    await fs.writeFile(path.join(root, 'at-once.txt'), 'x')
    expect(await within(() => counter.calls > 0, 3000)).toBe(true)
    stop()
  }, 15_000)

  it('watch 一个还不存在的文件,刚挂上就建出来也回调;之后再改一次照样回调(等它出现的监听不会卡住)', async () => {
    const file = path.join(root, 'soon', 'notes.md')
    const counter = { calls: 0 }
    const stop = nodeFileAccess.watch(file, () => { counter.calls += 1 })
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, 'a')
    expect(await within(() => counter.calls > 0, 3000)).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 400))
    const before = counter.calls
    await fs.writeFile(file, `b${Date.now()}`)
    expect(await within(() => counter.calls > before, 3000)).toBe(true)
    stop()
  }, 15_000)

  it('一只早就挂好的监听,在别处新挂监听的同时改它盯的文件,只改一次也回调', async () => {
    const file = path.join(root, 'old.txt')
    await fs.writeFile(file, 'a')
    const counter = { calls: 0 }
    const stopOld = nodeFileAccess.watch(file, () => { counter.calls += 1 })
    await new Promise((resolve) => setTimeout(resolve, 400))
    const before = counter.calls
    await fs.mkdir(path.join(root, 'other'))
    const stopNew = nodeFileAccess.watchDir(path.join(root, 'other'), () => {})
    await fs.writeFile(file, `b${Date.now()}`)
    expect(await within(() => counter.calls > before, 3000)).toBe(true)
    stopNew()
    stopOld()
  }, 15_000)
})
