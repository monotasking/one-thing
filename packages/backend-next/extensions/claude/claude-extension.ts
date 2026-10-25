import { defineExtension } from '@onething/backend-next/extension'
import { ClaudeProvider } from './claude-provider.js'

export const ANTHROPIC_API_KEY_ENV = 'ONETHING_NEXT_ANTHROPIC_KEY'

export const claudeExtension = defineExtension({
  manifest: {
    id: 'claude',
    name: 'Claude',
    provider: true,
    version: '0.0.0',
    description: 'Anthropic 的 Claude 服务商:Messages 协议,四个模型(fable-5-1、opus-5-5、sonnet-5-5、haiku-5-5),目录数字抄 2026-10-17 的官方模型页与价格页(haiku 记的是 10 万 token 以下那一档)。每个空间各登记一份实例,钥匙先取那个空间的凭证池里 claude 第一条没停用的(credentials add providerId=claude),池子里没有再读环境变量 ONETHING_NEXT_ANTHROPIC_KEY(只在缺省空间);池子里这家的钥匙一变就用新钥匙重建实例、重新登记。模型列表(10-25 起):上面那张表是资料表;有钥匙时核心从 GET <服务地址>/v1/models(Anthropic Models API)现拉,厂商给的 max_input_tokens、max_tokens 当上下文与输出上限,表里没有的模型看 capabilities 里的看图、读 PDF 与思考强度档;服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'claude', envVar: ANTHROPIC_API_KEY_ENV, create: (apiKey, address) => new ClaudeProvider(apiKey, undefined, address.baseUrl) })
  },
})
