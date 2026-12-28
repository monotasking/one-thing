import { z } from 'zod'
import type { BalanceReading, BalanceSource } from '@onething/backend-next/extension'

const deepseekBalanceSchema = z.object({
  is_available: z.boolean(),
  balance_infos: z.array(z.object({
    currency: z.string(),
    total_balance: z.string(),
    granted_balance: z.string().optional(),
    topped_up_balance: z.string().optional(),
  })),
})

export function deepseekBalance(baseUrl: string): BalanceSource {
  return {
    topUpUrl: 'https://platform.deepseek.com/top_up',
    request: (apiKey) => ({ url: `${baseUrl}/user/balance`, headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' } }),
    read: (body): BalanceReading | null => {
      const parsed = deepseekBalanceSchema.safeParse(body)
      if (!parsed.success) return null
      return {
        available: parsed.data.is_available,
        items: parsed.data.balance_infos.map((info) => ({ currency: info.currency, total: info.total_balance, granted: info.granted_balance ?? null, toppedUp: info.topped_up_balance ?? null })),
      }
    },
  }
}
