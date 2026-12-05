import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildWorld, type World } from '../../../session/__tests__/session-world.js'
import { deepseekExtension } from '../../deepseek/deepseek-extension.js'
import { capabilityExtension, type CapabilityExports } from '../capability-extension.js'
import type { WebSearchProvider } from '../capability-web-search.js'

let world: World
beforeEach(async () => {
  world = await buildWorld({ extensions: [deepseekExtension, capabilityExtension] })
})
afterEach(async () => { await world.dispose() })

describe('能力 provider 复用模型服务商钥匙', () => {
  it('capability 不是 deepseek 的登记者，也能按声明的 providerId 读它的凭证', async () => {
    await world.credentials.of('default').add({ providerId: 'deepseek', secret: 'sk-test' })
    const capability = world.host.exportsOf('capability') as CapabilityExports
    const resolved = await capability.resolve<WebSearchProvider>({ capabilityId: 'web_search', spaceId: 'default' })
    expect(resolved.provider.providerId).toBe('deepseek')
  })

  it('没钥匙时没有可用 provider，不静默换家', async () => {
    const capability = world.host.exportsOf('capability') as CapabilityExports
    await expect(capability.resolve({ capabilityId: 'web_search', spaceId: 'default' })).rejects.toMatchObject({ code: 'no-provider' })
  })
})
