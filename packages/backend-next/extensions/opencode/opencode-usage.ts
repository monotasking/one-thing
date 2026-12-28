import { z } from 'zod'
import type { UsageLimit } from '@onething/contract/credentials'
import type { BalanceReading, BalanceSource } from '@onething/backend-next/extension'

const meterSchema = z.object({ status: z.string(), percent: z.number().min(0).max(100), resetsAt: z.iso.datetime() })
const goUsageSchema = z.object({ usage: z.object({ rolling: meterSchema, weekly: meterSchema, monthly: meterSchema }) })

const limitOf = (window: UsageLimit['window'], meter: z.infer<typeof meterSchema>): UsageLimit => ({ window, percent: meter.percent, resetsAt: Date.parse(meter.resetsAt) })

export function opencodeGoUsage(root: string): BalanceSource {
  return {
    request: (apiKey) => ({ url: `${root}/v1/usage`, headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json', 'user-agent': 'onething' } }),
    read: (body): BalanceReading | null => {
      const parsed = goUsageSchema.safeParse(body)
      if (!parsed.success) return null
      const { rolling, weekly, monthly } = parsed.data.usage
      return {
        available: [rolling, weekly, monthly].every((meter) => meter.status === 'ok' && meter.percent < 100),
        items: [],
        limits: [limitOf('fiveHour', rolling), limitOf('week', weekly), limitOf('month', monthly)],
      }
    },
  }
}
