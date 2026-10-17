import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineExtension, type ExtensionDefinition } from '@onething/backend-next/extension'
import { assembleBackend, type Backend } from '../backend.js'

let root: string
let backend: Backend | null = null
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-ext-api-')) })
afterEach(async () => {
  await backend?.dispose()
  backend = null
  await fs.rm(root, { recursive: true, force: true })
})

const ext = (id: string, activate: ExtensionDefinition['activate'], manifest: Partial<ExtensionDefinition['manifest']> = {}) =>
  defineExtension({ manifest: { id, name: id, version: '0', description: id, ...manifest }, activate })

async function assemble(extensions: ExtensionDefinition[], profile: string[] = []): Promise<Backend> {
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions, defaults: { providerId: 'fake', modelId: 'fake-1' }, http: false, profile })
  return backend
}

describe('扩展经 api 用到的通用件', () => {
  it('api.storage 落在 store/ext/<id>/<类>/ 下,只许清单声明的类;没声明存储的扩展一碰就抛', async () => {
    let undeclared: unknown = null
    const b = await assemble([
      ext('cache-user', async (api) => {
        await api.storage.writeJson('derived', 'models.json', { fetchedAt: 1 })
      }, { storage: { kinds: ['derived'] } }),
      ext('no-storage', (api) => {
        try { api.storage.dir('truth') } catch (err) { undeclared = err }
      }),
    ])
    expect(await b.storage.readJson(path.join(root, 'store', 'ext', 'cache-user', 'derived', 'models.json'))).toEqual({ fetchedAt: 1 })
    expect(String(undeclared)).toMatch(/没有声明 truth/)
  })

  it('profile 决定 requires:缺能力的扩展 unmet 带原因,status 查询的扩展表里看得到', async () => {
    const b = await assemble([ext('voice', () => {}, { requires: ['speechOutput'] }), ext('plain', () => {})])
    expect(b.host.list()).toEqual([
      { id: 'voice', status: 'unmet', reason: '缺宿主能力:speechOutput' },
      { id: 'plain', status: 'active', reason: null },
    ])
    await b.dispose()
    backend = null
    const full = await assemble([ext('voice', () => {}, { requires: ['speechOutput'] })], ['speechOutput'])
    expect(full.host.list()).toEqual([{ id: 'voice', status: 'active', reason: null }])
  })
})
