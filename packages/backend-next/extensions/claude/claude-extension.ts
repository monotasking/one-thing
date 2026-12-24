import { defineExtension } from '@onething/backend-next/extension'
import { ClaudeProvider } from './claude-provider.js'

export const ANTHROPIC_API_KEY_ENV = 'ONETHING_NEXT_ANTHROPIC_KEY'

export const claudeExtension = defineExtension({
  manifest: {
    id: 'claude',
    name: 'Claude',
    provider: true,
    version: '0.0.0',
    description: 'Anthropic 的 Claude 服务商:Messages 协议,四个模型(fable-5-1、opus-5-5、sonnet-5-5、haiku-5-5),目录数字抄 2026-10-17 的官方模型页与价格页(haiku 记的是 10 万 token 以下那一档)。思考(Anthropic 官方 Thinking & Effort 表,2026-10-26 查):选了档发 thinking { type: adaptive, display: summarized } 加 同名的 output_config.effort(low / medium / high / xhigh / max,4.6 没有 xhigh,预算一代只有前三档);fable 与 opus-5-5 关不掉(选关夹到 low,opus-5-5 缺省 medium),sonnet-5-5 选关发 thinking { type: between_tools }(它对 disabled 答 400),haiku-5-5 与别的能关的选关发 disabled;没选档位时缺省会想的只发 adaptive + summarized(不带 effort,不带 summarized 想的内容是空的),缺省不想的什么都不发;3.7 / 4 / 4.1 / 4.5 这一代(CLAUDE_BUDGET_FAMILY)不认 adaptive,选了档发 thinking { type: enabled, budget_tokens } 低 4096、中 8192、高 16384,max_tokens 不比预算大时抬到预算 + 4096(照老后端)。每个空间各登记一份实例,钥匙先取那个空间的凭证池里 claude 第一条没停用的(credentials add providerId=claude),池子里没有再读环境变量 ONETHING_NEXT_ANTHROPIC_KEY(只在缺省空间);池子里这家的钥匙一变就用新钥匙重建实例、重新登记。模型列表(10-25 起):上面那张表是资料表;有钥匙时核心从 GET <服务地址>/v1/models(Anthropic Models API)现拉,厂商给的 max_input_tokens、max_tokens 当上下文与输出上限,表里没有的模型看 capabilities 里的看图、读 PDF 与会不会想:说不会想的不思考,说会想的按 CLAUDE_THINKING_RULES 认档(fable / mythos 常开,opus-5-5、opus-5-6、sonnet-5-6 常开缺省中,sonnet-5-5 能关缺省高,haiku-5-5 能关缺省中,opus-5 / sonnet-5 能关缺省高,4.6 到 4.8 与预算一代能关缺省不想,3.x 其余不思考,别的 claude- 常开),规则对不上的按 effort 支持哪几档;没有 capabilities 的(中转站常见)也按这张规则认;服务地址可经 models.setProviderBaseUrl 按空间换。',
  },
  async activate(api) {
    await api.providers.registerWithApiKey({ providerId: 'claude', envVar: ANTHROPIC_API_KEY_ENV, create: (apiKey, address) => new ClaudeProvider(apiKey, undefined, address.baseUrl) })
  },
})
