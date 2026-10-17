import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { assembleBackend, type Backend } from '../../../backend.js'
import { wordIndexExtension, type WordIndexExports } from '../word-index-extension.js'

let root: string
let backend: Backend
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-word-index-'))
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: [wordIndexExtension], defaults: { providerId: 'fake', modelId: 'fake-1' }, http: false })
})
afterEach(async () => {
  await backend.dispose()
  await fs.rm(root, { recursive: true, force: true })
})

describe('T14 扩展拥有一个 Worker 与 derived 存储', () => {
  it('Worker 算完就退(表上零残留),结果落 derived/index.json;删了文件 ensure 自己重建', async () => {
    const index = backend.host.exportsOf('word-index') as WordIndexExports
    const file = path.join(root, 'store', 'ext', 'word-index', 'derived', 'index.json')
    expect(await index.read()).toBeNull()
    const built = await index.ensure(['Hono 是 web 框架', 'hono 很小'])
    expect(built).toEqual({ counts: { hono: 2, '是': 1, web: 1, '框架': 1, '很小': 1 }, words: 6 })
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual(built)
    for (let i = 0; i < 100 && backend.processes.list().length > 0; i++) await new Promise((resolve) => setTimeout(resolve, 20))
    expect(backend.processes.list()).toEqual([])
    expect(await index.ensure(['别的'])).toEqual(built)
    await fs.rm(file)
    expect(await index.read()).toBeNull()
    expect(await index.ensure(['别的'])).toEqual({ counts: { '别的': 1 }, words: 1 })
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual({ counts: { '别的': 1 }, words: 1 })
  })
})
