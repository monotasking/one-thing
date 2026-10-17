import { defineExtension } from '@onething/backend-next/extension'
import { ClaudeProvider } from './claude-provider.js'

export const ANTHROPIC_API_KEY_ENV = 'ONETHING_NEXT_ANTHROPIC_KEY'

export const claudeExtension = defineExtension({
  manifest: {
    id: 'claude',
    name: 'Claude',
    version: '0.0.0',
    description: 'Anthropic 的 Claude 服务商:Messages 协议,四个模型(fable-5-1、opus-5-5、sonnet-5-5、haiku-5-5),目录数字抄 2026-10-17 的官方模型页与价格页(haiku 记的是 10 万 token 以下那一档)。钥匙读环境变量 ONETHING_NEXT_ANTHROPIC_KEY(凭证池在 S3-1)。',
  },
  activate(api) {
    api.providers.register(new ClaudeProvider(process.env[ANTHROPIC_API_KEY_ENV] ?? ''))
  },
})
