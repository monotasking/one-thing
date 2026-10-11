import { defineExtension } from '@onething/backend-next/extension'
import { DeepSeekProvider } from './deepseek-provider.js'

export const DEEPSEEK_API_KEY_ENV = 'ONETHING_NEXT_DEEPSEEK_KEY'

export const deepseekExtension = defineExtension({
  manifest: {
    id: 'deepseek',
    name: 'DeepSeek',
    version: '0.0.0',
    description: 'DeepSeek 服务商:OpenAI Chat 协议,deepseek-chat 与 deepseek-reasoner 两个模型,思考块走 reasoning_content,缓存命中的输入按 prompt_cache_hit_tokens 记。钥匙读环境变量 ONETHING_NEXT_DEEPSEEK_KEY(凭证池在 S3-1)。',
  },
  activate(api) {
    api.providers.register(new DeepSeekProvider(process.env[DEEPSEEK_API_KEY_ENV] ?? ''))
  },
})
