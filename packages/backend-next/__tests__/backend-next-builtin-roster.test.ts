import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { assembleBackend, type Backend } from '../backend.js'
import { BUILTIN_EXTENSIONS, TEST_EXTENSIONS } from '../extensions/builtin-extensions.js'

let root: string | null = null
let backend: Backend | null = null
afterEach(async () => {
  await backend?.dispose()
  backend = null
  if (root !== null) await fs.rm(root, { recursive: true, force: true })
  root = null
})

const idsOf = (extensions: typeof BUILTIN_EXTENSIONS): string[] => extensions.map((extension) => extension.manifest.id)

describe('内置名册', () => {
  it('用户名册里没有假服务商:fake-provider、fake-oauth 与 fake-keyed 只在测试名册里,两份不重叠', () => {
    expect(idsOf(TEST_EXTENSIONS)).toEqual(['fake-provider', 'fake-oauth', 'fake-keyed'])
    expect(idsOf(BUILTIN_EXTENSIONS).filter((id) => id.startsWith('fake'))).toEqual([])
    expect(idsOf(BUILTIN_EXTENSIONS).filter((id) => idsOf(TEST_EXTENSIONS).includes(id))).toEqual([])
  })

  it('只装用户名册:模型目录里没有 fake 打头的服务商;ChatGPT 订阅与 OpenAI 归同一家', async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-builtin-roster-'))
    backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: BUILTIN_EXTENSIONS, defaults: { providerId: 'deepseek', modelId: 'deepseek-flash' }, http: false })
    const listed = backend.providers.list('default', { includeDisabled: true }).map((provider) => provider.id)
    expect(listed.filter((id) => id.startsWith('fake'))).toEqual([])
    expect(listed).toEqual(expect.arrayContaining(['openai', 'chatgpt', 'deepseek']))
    expect([backend.providers.presentationOf('default', 'openai')?.family, backend.providers.presentationOf('default', 'chatgpt')?.family]).toEqual(['openai', 'openai'])
  })
})
