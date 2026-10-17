import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { defineExtension, type ExtensionDefinition } from '@onething/backend-next/extension'
import { assembleBackend, type Backend } from '../backend.js'
import { fakeProviderExtension } from '../extensions/fake-provider/fake-provider-extension.js'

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

  it('api.settings 读的是自己那一节,经命令改了 onChange 收到;清单没声明 settings 的扩展一碰就抛', async () => {
    const changes: Array<readonly string[]> = []
    let seenValue: unknown = null
    let undeclared: unknown = null
    const b = await assemble([
      ext('cost', (api) => {
        seenValue = api.settings.get()
        api.settings.onChange((_value, keys) => changes.push(keys))
      }, { settings: { version: 1, schema: z.object({ currency: z.enum(['usd', 'cny']).default('usd') }) } }),
      ext('mute', (api) => {
        try { api.settings.get() } catch (err) { undeclared = err }
      }),
    ])
    expect(seenValue).toEqual({ currency: 'usd' })
    await b.settings.patch('cost', { currency: 'cny' })
    expect(changes).toEqual([['currency']])
    expect(String(undeclared)).toMatch(/没有声明 settings/)
  })

  it('api.ledger.read 读一个会话的账本记录(可从某 seq 之后起);没有的会话报错', async () => {
    let reader: ((id: string, after?: number) => Promise<readonly { type: string; seq: number }[]>) | null = null
    const b = await assemble([fakeProviderExtension, ext('auditor', (api) => { reader = (id, after) => api.ledger.read(id, after === undefined ? undefined : { after }) })])
    const session = await b.sessions.create({ title: '审计', workdir: root })
    await session.send({ text: '你好' })
    await session.idle()
    const all = await reader!(session.id)
    expect(all.map((r) => r.type).slice(0, 4)).toEqual(['ledger/opened', 'session/created', 'message/user', 'run/start'])
    expect(all.at(-1)?.type).toBe('run/end')
    const tail = await reader!(session.id, all[2].seq)
    expect(tail[0]?.type).toBe('run/start')
    await expect(reader!('ghost')).rejects.toThrow(/没有这个会话/)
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
