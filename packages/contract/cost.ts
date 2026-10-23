import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const costBucketSchema = z.object({ usd: z.number(), requests: z.number().int() })

export const costSummarySchema = z.object({
  usd: z.number(),
  requests: z.number().int(),
  unpriced: z.number().int(),
  byPurpose: z.record(z.string(), costBucketSchema),
})

export type CostSummary = z.infer<typeof costSummarySchema>

export const costUsageTotalsSchema = z.object({
  requests: z.number().int(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  cachedInputTokens: z.number().int(),
  reasoningTokens: z.number().int(),
  usd: z.number(),
  unpriced: z.number().int(),
})

export type CostUsageTotals = z.infer<typeof costUsageTotalsSchema>

export const costUsageRowSchema = costUsageTotalsSchema.extend({ key: z.string() })

export type CostUsageRow = z.infer<typeof costUsageRowSchema>

export const costUsageSchema = z.object({ rows: z.array(costUsageRowSchema), total: costUsageTotalsSchema })

export type CostUsage = z.infer<typeof costUsageSchema>

export const costLocalDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期写成 YYYY-MM-DD')

export const costUsageGroupingSchema = z.enum(['day', 'model', 'provider', 'space'])

export type CostUsageGrouping = z.infer<typeof costUsageGroupingSchema>

export const costContract = defineContract('cost', '花费读数:每次模型请求按目录单价算成美元记进会话账本(ext/cost/request),按会话汇总、按用途分桶;跨会话按后端所在机器的本地时区取日期,按日汇总 token 与花费。', {
  commands: {},
  queries: {
    session: {
      description: '一个会话到现在花了多少:总额、请求数、没有单价的请求数、按用途(turn / title / translate …)分桶',
      input: z.object({ sessionId: z.string().min(1) }),
      output: costSummarySchema,
    },
    usage: {
      description: '跨会话的用量读数:日期是记录时间在后端所在机器本地时区的日子(YYYY-MM-DD),from / to 两端都含,to 缺省今天、from 缺省 to 往前共 30 天;by day 一天一行按日期升序,by model 一行一个 providerId/modelId,by provider 一行一家(两者按 key 升序);每行与 total 都是请求数、输入 / 输出 / 缓存输入 / 推理 token、美元、没有单价的请求数;读数从各会话账本里的 ext/cost/request 派生,汇总文件删了会从账本重建,重建完之前的查询等它;by space 一行一个空间(key 是空间 id,删掉的空间的花费照旧算在它名下,因为删会话是软删、账本还在);给 spaceId 只算这个空间的会话',
      input: z.object({ from: costLocalDaySchema.optional(), to: costLocalDaySchema.optional(), by: costUsageGroupingSchema, spaceId: z.string().min(1).optional() }),
      output: costUsageSchema,
    },
  },
  signals: {
    'cost.updated': {
      description: '又记了一笔花费',
      payload: z.object({ sessionId: z.string(), runId: z.string(), purpose: z.string(), usd: z.number().nullable(), totalUsd: z.number() }),
      recover: 'session',
    },
  },
  errors: {
    SESSION_NOT_FOUND: '没有这个会话',
  },
})

export type CostContract = typeof costContract
