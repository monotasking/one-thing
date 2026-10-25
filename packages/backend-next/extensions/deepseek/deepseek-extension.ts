import { defineExtension, type ExtensionApi } from '@onething/backend-next/extension'
import { deepseekBalance } from './deepseek-balance.js'
import { DEEPSEEK_BASE_URL, DeepSeekProvider } from './deepseek-provider.js'

export const DEEPSEEK_API_KEY_ENV = 'ONETHING_NEXT_DEEPSEEK_KEY'
export const DEEPSEEK_BASE_ENV = 'ONETHING_NEXT_DEEPSEEK_BASE'
const LOOPBACK_BASE = /^http:\/\/127\.0\.0\.1:\d{1,5}$/

export const deepseekExtension = defineExtension({
  manifest: {
    id: 'deepseek',
    name: 'DeepSeek',
    provider: true,
    version: '0.0.0',
    description: 'DeepSeek 服务商:OpenAI Chat 协议,deepseek-chat 与 deepseek-reasoner 两个模型,思考块走 reasoning_content,本轮工具循环里助手的思考原样回传(replaysReasoning,上一轮的不传),缓存命中的输入按 prompt_cache_hit_tokens 记。每个空间各登记一份实例,钥匙先取那个空间的凭证池里 deepseek 第一条没停用的(credentials add providerId=deepseek),池子里没有再读环境变量 ONETHING_NEXT_DEEPSEEK_KEY(只在缺省空间);池子里这家的钥匙一变就用新钥匙重建实例、重新登记。查余额(credentials balance credentialId=<一把 deepseek 钥匙>):GET <base>/user/balance 带 Bearer 钥匙,官方答 is_available 与 balance_infos[](currency、total_balance、granted_balance、topped_up_balance,都是十进制字符串),照抄成 available 与 items(金额原样保留字符串,不转浮点)。base 是 https://api.deepseek.com;环境变量 ONETHING_NEXT_DEEPSEEK_BASE 只在是 http://127.0.0.1:<端口> 时生效(测试与冒烟的假 DeepSeek,聊天与查余额都走它),别的值记一行 warn 忽略。模型列表(10-25 起):上面那张表是资料表;有钥匙时核心从 GET <服务地址>/models 现拉,与资料表合并;服务地址可经 models.setProviderBaseUrl 按空间换(中转站),换了之后聊天走新地址,查余额照旧走官方地址。',
  },
  async activate(api) {
    const baseUrl = baseUrlOf(api)
    await api.providers.registerWithApiKey({ providerId: 'deepseek', envVar: DEEPSEEK_API_KEY_ENV, create: (apiKey, address) => new DeepSeekProvider(apiKey, undefined, baseUrl, address.baseUrl), balance: deepseekBalance(baseUrl) })
  },
})

function baseUrlOf(api: ExtensionApi): string {
  const override = process.env[DEEPSEEK_BASE_ENV]
  if (override === undefined || override.length === 0) return DEEPSEEK_BASE_URL
  if (LOOPBACK_BASE.test(override)) return override
  api.log.warn('deepseek base override is not loopback, ignored', { env: DEEPSEEK_BASE_ENV })
  return DEEPSEEK_BASE_URL
}
