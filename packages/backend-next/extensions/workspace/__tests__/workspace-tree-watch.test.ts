import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createManualClock, type ManualClock } from '@onething/backend-next/clock'
import { noopLogger } from '@onething/backend-next/logging'
import { WORKSPACE_DIR_WATCHES_MAX, WORKSPACE_DIR_WATCH_SETTLE_MS } from '@onething/contract/workspace'
import { nodeFileAccess } from '../../../extension/extension-files.js'
import { listDir } from '../workspace-tree.js'
import { WorkspaceDirWatches } from '../workspace-tree-watch.js'

interface Rig {
  readonly watches: WorkspaceDirWatches
  readonly clock: ManualClock
  readonly signals: string[]
  fire(dir: string): void
  open(): string[]
  listings(): number
}

let root: string
let rig: Rig
beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'onething-tree-watch-')))
  rig = buildRig((real) => real.startsWith(path.join(root, 'keys')))
})
afterEach(async () => {
  rig.watches.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

function buildRig(sensitive: (real: string) => boolean): Rig {
  const callbacks = new Map<string, Set<() => void>>()
  const files = {
    ...nodeFileAccess,
    watchDir: (dir: string, onChange: () => void) => {
      const set = callbacks.get(dir) ?? new Set()
      set.add(onChange)
      callbacks.set(dir, set)
      return () => {
        set.delete(onChange)
        if (set.size === 0) callbacks.delete(dir)
      }
    },
  }
  const clock = createManualClock(0)
  const signals: string[] = []
  const counter = { listings: 0 }
  const listing = async (dir: string) => {
    try {
      return await listDir(files, dir, sensitive)
    } finally {
      counter.listings += 1
    }
  }
  const watches = new WorkspaceDirWatches({ files, clock, log: noopLogger }, listing, (dir) => { signals.push(dir) })
  return {
    watches, clock, signals,
    fire: (dir) => { for (const callback of [...(callbacks.get(dir) ?? [])]) callback() },
    open: () => [...callbacks.keys()],
    listings: () => counter.listings,
  }
}

async function settle(): Promise<void> {
  const before = rig.listings()
  const due = rig.clock.pendingTimers()
  rig.clock.advance(WORKSPACE_DIR_WATCH_SETTLE_MS)
  for (let attempt = 0; attempt < 400 && rig.listings() < before + due; attempt++) await new Promise((resolve) => setTimeout(resolve, 5))
  await new Promise((resolve) => setImmediate(resolve))
}

const write = async (file: string, content = ''): Promise<void> => {
  await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true })
  await fs.writeFile(path.join(root, file), content)
}

describe('目录变化信号', () => {
  it('增、改(大小变了)、删各发一条,path 是订的那个目录;事件来了但这一层没变不发', async () => {
    const dir = path.join(root, 'watched')
    await write('watched/a.txt', 'a')
    const { path: watchedPath } = await rig.watches.watch(`${dir}/`)
    expect(watchedPath).toBe(dir)
    await settle()
    expect(rig.signals).toEqual([])
    await write('watched/b.txt')
    rig.fire(dir)
    await settle()
    expect(rig.signals).toEqual([dir])
    await write('watched/a.txt', 'a longer now')
    rig.fire(dir)
    await settle()
    expect(rig.signals).toEqual([dir, dir])
    await fs.rm(path.join(dir, 'b.txt'))
    rig.fire(dir)
    await settle()
    expect(rig.signals).toEqual([dir, dir, dir])
    rig.fire(dir)
    await settle()
    expect(rig.signals).toHaveLength(3)
  })

  it('一批里来了好几次事件:只重读一次、只发一条', async () => {
    await write('a.txt')
    await rig.watches.watch(root)
    await settle()
    const before = rig.listings()
    await write('b.txt')
    for (let index = 0; index < 5; index++) rig.fire(root)
    await settle()
    expect([rig.listings() - before, rig.signals]).toEqual([1, [root]])
  })

  it('监听建好时丢了事件也补得上(B31):订完之后过一批把订着的目录重读一遍,变了照样发', async () => {
    await rig.watches.watch(root)
    await write('arrived-while-watcher-was-starting.txt')
    await settle()
    expect(rig.signals).toEqual([root])
  })

  it('加一个订阅(进程里的监听变了)也把已经订着的别的目录重读一遍', async () => {
    await write('one/x')
    await write('two/y')
    await rig.watches.watch(path.join(root, 'one'))
    await settle()
    await write('one/missed-event.txt')
    await rig.watches.watch(path.join(root, 'two'))
    await settle()
    expect(rig.signals).toEqual([path.join(root, 'one')])
  })

  it('目录本身没了也发', async () => {
    await write('gone-soon/x')
    await rig.watches.watch(path.join(root, 'gone-soon'))
    await settle()
    await fs.rm(path.join(root, 'gone-soon'), { recursive: true })
    rig.fire(path.join(root, 'gone-soon'))
    await settle()
    expect(rig.signals).toEqual([path.join(root, 'gone-soon')])
  })
})

describe('订阅计数', () => {
  it('同一个目录订两次只监听一份;退一个还在听,最后一个退了才停,之后的变化不再发、不再占计时器;不认识的 watchId 答 removed false', async () => {
    const first = await rig.watches.watch(root)
    const second = await rig.watches.watch(root)
    expect(first.watchId).not.toBe(second.watchId)
    expect(rig.open()).toEqual([root])
    expect(await rig.watches.unwatch(first.watchId)).toEqual({ removed: true })
    expect(rig.open()).toEqual([root])
    expect(await rig.watches.unwatch(first.watchId)).toEqual({ removed: false })
    expect(await rig.watches.unwatch(second.watchId)).toEqual({ removed: true })
    expect(rig.open()).toEqual([])
    expect(rig.clock.pendingTimers()).toBe(0)
    await write('after.txt')
    rig.fire(root)
    rig.clock.advance(WORKSPACE_DIR_WATCH_SETTLE_MS)
    expect(rig.clock.pendingTimers()).toBe(0)
    expect(rig.signals).toEqual([])
    expect(await rig.watches.unwatch('never-issued')).toEqual({ removed: false })
  })

  it('订不了的不留监听:不在 DIR_NOT_FOUND、是文件 NOT_A_DIR、敏感区 DIR_SENSITIVE、不是绝对路径 PATH_NOT_ABSOLUTE', async () => {
    await write('file.txt')
    await write('keys/id_rsa')
    await expect(rig.watches.watch(path.join(root, 'nope'))).rejects.toMatchObject({ code: 'DIR_NOT_FOUND' })
    await expect(rig.watches.watch(path.join(root, 'file.txt'))).rejects.toMatchObject({ code: 'NOT_A_DIR' })
    await expect(rig.watches.watch(path.join(root, 'keys'))).rejects.toMatchObject({ code: 'DIR_SENSITIVE' })
    await expect(rig.watches.watch('relative')).rejects.toMatchObject({ code: 'PATH_NOT_ABSOLUTE' })
    expect(rig.open()).toEqual([])
  })

  it(`订着的到了 ${WORKSPACE_DIR_WATCHES_MAX} 个答 TOO_MANY_WATCHES;退一个又能订`, async () => {
    const ids: string[] = []
    for (let index = 0; index < WORKSPACE_DIR_WATCHES_MAX; index++) ids.push((await rig.watches.watch(root)).watchId)
    await expect(rig.watches.watch(root)).rejects.toMatchObject({ code: 'TOO_MANY_WATCHES' })
    await rig.watches.unwatch(ids[0])
    await expect(rig.watches.watch(root)).resolves.toMatchObject({ path: root })
  })

  it('停用时全部停掉', async () => {
    await write('a/x')
    await rig.watches.watch(root)
    await rig.watches.watch(path.join(root, 'a'))
    rig.watches.dispose()
    expect([rig.open(), rig.clock.pendingTimers()]).toEqual([[], 0])
  })
})
