import { defineExtension } from '@onething/backend-next/extension'
import { ClaudeProvider } from './claude-provider.js'

export const ANTHROPIC_API_KEY_ENV = 'ONETHING_NEXT_ANTHROPIC_KEY'

export const claudeExtension = defineExtension({
  manifest: {
    id: 'claude',
    name: 'Claude',
    version: '0.0.0',
    description: 'Anthropic 的 Claude 服务商:Messages 协议,四个模型(fable-5-1、opus-5-5、sonnet-5-5、haiku-5-5),目录数字抄 2026-10-17 的官方模型页与价格页(haiku 记的是 10 万 token 以下那一档)。钥匙先取凭证池里 claude 第一条没停用的(credentials add providerId=claude),池子里没有再读环境变量 ONETHING_NEXT_ANTHROPIC_KEY;池子里这家的钥匙一变就用新钥匙重建实例、重新登记。',
  },
  async activate(api) {
    const keyFromEnv = (): string => process.env[ANTHROPIC_API_KEY_ENV] ?? ''
    const current = { apiKey: keyFromEnv(), provider: new ClaudeProvider(keyFromEnv()), unregister: () => {} }
    current.unregister = api.providers.register(current.provider)
    const refresh = async (): Promise<void> => {
      const [entry] = await api.credentials.forProvider(current.provider.id)
      const apiKey = entry?.secret ?? keyFromEnv()
      if (apiKey === current.apiKey) return
      current.unregister()
      current.apiKey = apiKey
      current.provider = new ClaudeProvider(apiKey)
      current.unregister = api.providers.register(current.provider)
    }
    await refresh()
    api.credentials.onChange(current.provider.id, refresh)
  },
})
