import { defineExtension } from '@onething/backend-next/extension'
import { DeepSeekProvider } from './deepseek-provider.js'

export const DEEPSEEK_API_KEY_ENV = 'ONETHING_NEXT_DEEPSEEK_KEY'

export const deepseekExtension = defineExtension({
  manifest: {
    id: 'deepseek',
    name: 'DeepSeek',
    version: '0.0.0',
    description: 'DeepSeek 服务商:OpenAI Chat 协议,deepseek-chat 与 deepseek-reasoner 两个模型,思考块走 reasoning_content,缓存命中的输入按 prompt_cache_hit_tokens 记。钥匙先取凭证池里 deepseek 第一条没停用的(credentials add providerId=deepseek),池子里没有再读环境变量 ONETHING_NEXT_DEEPSEEK_KEY;池子里这家的钥匙一变就用新钥匙重建实例、重新登记。',
  },
  async activate(api) {
    const keyFromEnv = (): string => process.env[DEEPSEEK_API_KEY_ENV] ?? ''
    const current = { apiKey: keyFromEnv(), provider: new DeepSeekProvider(keyFromEnv()), unregister: () => {} }
    current.unregister = api.providers.register(current.provider)
    const refresh = async (): Promise<void> => {
      const [entry] = await api.credentials.forProvider(current.provider.id)
      const apiKey = entry?.secret ?? keyFromEnv()
      if (apiKey === current.apiKey) return
      current.unregister()
      current.apiKey = apiKey
      current.provider = new DeepSeekProvider(apiKey)
      current.unregister = api.providers.register(current.provider)
    }
    await refresh()
    api.credentials.onChange(current.provider.id, refresh)
  },
})
