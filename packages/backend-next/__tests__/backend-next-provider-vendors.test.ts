import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { THINKING_LEVELS } from '@onething/contract/stages'
import type { ExtensionDefinition } from '@onething/backend-next/extension'
import { assembleBackend, type Backend } from '../backend.js'
import { cerebrasExtension } from '../extensions/cerebras/cerebras-extension.js'
import { fireworksExtension } from '../extensions/fireworks/fireworks-extension.js'
import { groqExtension } from '../extensions/groq/groq-extension.js'
import { huggingfaceExtension } from '../extensions/huggingface/huggingface-extension.js'
import { mimoExtension } from '../extensions/mimo/mimo-extension.js'
import { minimaxExtension } from '../extensions/minimax/minimax-extension.js'
import { mistralExtension } from '../extensions/mistral/mistral-extension.js'
import { nvidiaExtension } from '../extensions/nvidia/nvidia-extension.js'
import { siliconflowExtension } from '../extensions/siliconflow/siliconflow-extension.js'
import { stepfunExtension } from '../extensions/stepfun/stepfun-extension.js'
import { tencentExtension } from '../extensions/tencent/tencent-extension.js'
import { togetherExtension } from '../extensions/together/together-extension.js'
import { vercelExtension } from '../extensions/vercel/vercel-extension.js'
import { volcengineExtension } from '../extensions/volcengine/volcengine-extension.js'

interface Vendor {
  readonly extension: ExtensionDefinition
  readonly envVar: string
  readonly baseUrl: string
  readonly other?: { readonly endpoint: string; readonly baseUrl: string }
}

const VENDORS: readonly Vendor[] = [
  { extension: volcengineExtension, envVar: 'ARK_API_KEY', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', other: { endpoint: 'coding', baseUrl: 'https://ark.cn-beijing.volces.com/api/coding/v3' } },
  { extension: minimaxExtension, envVar: 'MINIMAX_API_KEY', baseUrl: 'https://api.minimax.cn/v1', other: { endpoint: 'global', baseUrl: 'https://api.minimax.io/v1' } },
  { extension: siliconflowExtension, envVar: 'SILICONFLOW_API_KEY', baseUrl: 'https://api.siliconflow.cn/v1', other: { endpoint: 'global', baseUrl: 'https://api.siliconflow.com/v1' } },
  { extension: stepfunExtension, envVar: 'STEPFUN_API_KEY', baseUrl: 'https://api.stepfun.com/v1', other: { endpoint: 'global', baseUrl: 'https://api.stepfun.ai/v1' } },
  { extension: mimoExtension, envVar: 'MIMO_API_KEY', baseUrl: 'https://api.xiaomimimo.com/v1' },
  { extension: mistralExtension, envVar: 'MISTRAL_API_KEY', baseUrl: 'https://api.mistral.ai/v1' },
  { extension: groqExtension, envVar: 'GROQ_API_KEY', baseUrl: 'https://api.groq.com/openai/v1' },
  { extension: togetherExtension, envVar: 'TOGETHER_API_KEY', baseUrl: 'https://api.together.ai/v1' },
  { extension: fireworksExtension, envVar: 'FIREWORKS_API_KEY', baseUrl: 'https://api.fireworks.ai/inference/v1' },
  { extension: cerebrasExtension, envVar: 'CEREBRAS_API_KEY', baseUrl: 'https://api.cerebras.ai/v1' },
  { extension: vercelExtension, envVar: 'AI_GATEWAY_API_KEY', baseUrl: 'https://ai-gateway.vercel.sh/v1' },
  { extension: huggingfaceExtension, envVar: 'HF_TOKEN', baseUrl: 'https://router.huggingface.co/v1' },
  { extension: tencentExtension, envVar: 'TENCENT_TOKENHUB_API_KEY', baseUrl: 'https://tokenhub.tencentmaas.com/v1' },
  { extension: nvidiaExtension, envVar: 'NVIDIA_API_KEY', baseUrl: 'https://integrate.api.nvidia.com/v1' },
]

const idOf = (vendor: Vendor): string => vendor.extension.manifest.id
const keyOf = (vendor: Vendor): string => `key-of-${idOf(vendor)}`

let root: string
let backend: Backend
const requests: Array<{ readonly url: string; readonly authorization: string | null }> = []

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'next-provider-vendors-'))
  requests.length = 0
  for (const vendor of VENDORS) vi.stubEnv(vendor.envVar, keyOf(vendor))
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const headers = input instanceof Request ? input.headers : new Headers(init?.headers as ConstructorParameters<typeof Headers>[0])
    requests.push({ url: input instanceof Request ? input.url : String(input), authorization: headers.get('authorization') })
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`, { status: 200 })
  })
  backend = await assembleBackend({ storeRoot: path.join(root, 'store'), extensions: VENDORS.map((vendor) => vendor.extension), defaults: { providerId: 'mistral', modelId: 'mistral-large-4' }, http: false })
})
afterEach(async () => {
  await backend.dispose()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await fs.rm(root, { recursive: true, force: true })
})

async function requestOf(vendor: Vendor): Promise<{ readonly url: string; readonly authorization: string | null }> {
  const provider = backend.providers.get('default', idOf(vendor))
  await provider.streamTurn({ modelId: provider.models()[0]!.id, system: '', messages: [{ id: 'u', role: 'user', content: [{ kind: 'text', text: 'x' }] }], tools: [], params: {}, signal: new AbortController().signal }, { partStart: () => {}, chunk: () => {}, partEnd: () => {} })
  return requests.at(-1)!
}

function expectUsableCatalog(vendor: Vendor): void {
  const models = backend.providers.get('default', idOf(vendor)).models()
  expect(models.length).toBeGreaterThan(0)
  expect(new Set(models.map((model) => model.id)).size).toBe(models.length)
  for (const model of models) {
    expect(model.thinking.levels.every((level) => THINKING_LEVELS.includes(level))).toBe(true)
    expect(model.thinking.levels).toContain(model.thinking.default)
    expect(model.maxOutputTokens).toBeLessThanOrEqual(model.contextWindow)
  }
}

describe('OpenAI Chat 形状的服务商', () => {
  it('每一家都登记上了、有自己的名字,资料表里的型号能用,官方名字的环境变量里的钥匙进请求头,请求打到自己的地址', async () => {
    for (const vendor of VENDORS) {
      expect(backend.providers.presentationOf('default', idOf(vendor))).toMatchObject({ name: vendor.extension.manifest.name, family: idOf(vendor) })
      expectUsableCatalog(vendor)
      expect(await requestOf(vendor)).toEqual({ url: `${vendor.baseUrl}/chat/completions`, authorization: `Bearer ${keyOf(vendor)}` })
    }
  })

  it('有两个地址的几家:设置换了就用新地址重建,钥匙不变,另一份资料表也能用', async () => {
    for (const vendor of VENDORS) {
      if (vendor.other === undefined) continue
      const before = backend.providers.get('default', idOf(vendor))
      await backend.settings.patch(idOf(vendor), { endpoint: vendor.other.endpoint }, 'default')
      await vi.waitFor(() => {
        expect(backend.providers.has('default', idOf(vendor))).toBe(true)
        expect(backend.providers.get('default', idOf(vendor))).not.toBe(before)
      })
      expectUsableCatalog(vendor)
      expect(await requestOf(vendor)).toEqual({ url: `${vendor.other.baseUrl}/chat/completions`, authorization: `Bearer ${keyOf(vendor)}` })
    }
  })
})
