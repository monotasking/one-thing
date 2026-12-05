import { z } from 'zod'
import type { CapabilitySelection } from './capability-types.js'

export const capabilitySettingsSchema = z.object({
  webSearch: z.string().default('auto'),
  webFetch: z.string().default('auto'),
  ocr: z.enum(['auto', 'deepseek']).default('auto'),
  /** Brave Search 的订阅令牌。纯工具家的钥匙放在设置里，不属于任何模型服务商。 */
  braveApiKey: z.string().default(''),
})

export type CapabilitySettings = z.infer<typeof capabilitySettingsSchema>

export function selectionOf(value: string | undefined): CapabilitySelection {
  const provider = (value ?? '').trim()
  return { provider: provider === '' || provider === 'auto' ? 'auto' : provider }
}
