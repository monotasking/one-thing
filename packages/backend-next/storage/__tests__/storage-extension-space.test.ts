import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { noopLogger } from '@onething/backend-next/logging'
import { Storage } from '../storage.js'
import { ExtensionStorageError, ExtensionStorageSpace } from '../storage-extension-space.js'

let dir: string
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ext-space-')) })
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }) })

describe('ExtensionStorageSpace', () => {
  it('placed 类是 <store>/<扩展 id>,给用户自己放东西;按空间的没有这一类;和布局表里的名字相同就拒', async () => {
    const storage = new Storage({ root: dir, log: noopLogger })
    const space = storage.extensionSpace('demo', ['truth', 'placed'])
    expect(await space.ensureDir('placed')).toBe(path.join(dir, 'demo'))
    expect((await fs.stat(path.join(dir, 'demo'))).isDirectory()).toBe(true)
    expect(space.dir('truth')).toBe(path.join(dir, 'ext', 'demo', 'truth'))
    expect(() => storage.extensionSpace('demo', ['truth']).dir('placed')).toThrow(/没有声明 placed/)
    expect(() => storage.extensionSpace('sessions', ['placed'])).toThrow(/已经有同名的 sessions/)
    expect(() => storage.extensionSpaceIn('work', 'demo', ['placed'], { check: () => undefined, run: (op) => op() }).dir('placed')).toThrow(/不按空间分/)
  })

  it('只许清单声明过的类;JSON 整份原子写、读回、列出、删掉;文字能放进子目录、整个子目录一起删;条目名不合法就拒', async () => {
    const space = new ExtensionStorageSpace(path.join(dir, 'ext', 'demo'), ['derived'])
    expect(await space.readJson('derived', 'cache.json')).toBeNull()
    await space.writeJson('derived', 'cache.json', { fetchedAt: 1, models: ['a'] })
    expect(await space.readJson('derived', 'cache.json')).toEqual({ fetchedAt: 1, models: ['a'] })
    expect(await space.list('derived')).toEqual(['cache.json'])
    expect(space.dir('derived')).toBe(path.join(dir, 'ext', 'demo', 'derived'))
    await space.remove('derived', 'cache.json')
    expect(await space.list('derived')).toEqual([])
    expect(() => space.dir('truth')).toThrow(ExtensionStorageError)
    await expect(space.writeJson('derived', '../escape.json', {})).rejects.toThrow(ExtensionStorageError)
    const file = await space.writeText('derived', 'demo/README.md', '你好\n')
    expect([file, await fs.readFile(file, 'utf8')]).toEqual([path.join(space.dir('derived'), 'demo', 'README.md'), '你好\n'])
    expect(await space.list('derived')).toEqual(['demo'])
    await space.remove('derived', 'demo')
    expect(await space.list('derived')).toEqual([])
    for (const name of ['demo/../../escape.md', '/etc/x', 'demo//x', '']) await expect(space.writeText('derived', name, '')).rejects.toThrow(ExtensionStorageError)
    await expect(space.readJson('truth', 'x.json')).rejects.toThrow(/没有声明 truth/)
  })
})
