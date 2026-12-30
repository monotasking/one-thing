import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const costBucketSchema = z.object({ usd: z.number(), requests: z.number().int() })

export const costSummarySchema = z.object({
  usd: z.number(),
  requests: z.number().int(),
  unpriced: z.number().int(),
  inputTokens: z.number().int(),
  cachedInputTokens: z.number().int(),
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

export const costRepriceSchema = z.object({
  sessions: z.number().int(),
  requests: z.number().int(),
  usdBefore: z.number(),
  usd: z.number(),
  unreadable: z.number().int(),
})

export type CostReprice = z.infer<typeof costRepriceSchema>

export const costContract = defineContract('cost', '花费读数:每次模型请求按目录单价(缓存命中与写入、长上下文档、服务商的时段倍数都算)算成美元记进会话账本(ext/cost/request),按会话汇总、按用途分桶;跨会话按后端所在机器的本地时区取日期,按日汇总 token 与花费。', {
  commands: {
    reprice: {
      description: '把没记单价的旧请求(带 rates 之前记下的)按现在目录里的价格与请求当时的时段重算:用量不动,每个有变化的会话账本里追加一条 ext/cost/repriced(按天、模型、用途写重算前后的美元),会话总额与按日汇总跟着变;删掉的会话只要还算在汇总里也重算;价格查不到的请求留原来的数。重复执行不会再变。答改了几个会话、几条请求、这些请求重算前后的美元,与读不出来跳过的会话数',
      input: z.object({}),
      output: costRepriceSchema,
    },
  },
  queries: {
    session: {
      description: '一个会话到现在花了多少:总额、请求数、没有单价的请求数、输入 token 总数与其中缓存命中的、按用途(turn / title / translate …)分桶',
      input: z.object({ sessionId: z.string().min(1) }),
      output: costSummarySchema,
    },
    usage: {
      description: '跨会话的用量读数:日期是记录时间在后端所在机器本地时区的日子(YYYY-MM-DD),from / to 两端都含,to 缺省今天、from 缺省 to 往前共 30 天;by day 一天一行按日期升序,by model 一行一个 providerId/modelId,by provider 一行一家(两者按 key 升序);每行与 total 都是请求数、输入 / 输出 / 缓存输入 / 推理 token、美元、没有单价的请求数;读数从各会话账本里的 ext/cost/request 派生,汇总文件删了会从账本重建,重建完之前的查询等它;不在会话里的请求(扩展单独借模型这类)也算在内,记在它用的那个空间名下;by space 一行一个空间(key 是空间 id,删掉的空间的花费照旧算在它名下,因为删会话是软删、账本还在);给 spaceId 只算这个空间的会话',
      input: z.object({ from: costLocalDaySchema.optional(), to: costLocalDaySchema.optional(), by: costUsageGroupingSchema, spaceId: z.string().min(1).optional() }),
      output: costUsageSchema,
    },
  },
  signals: {
    'cost.updated': {
      description: '又记了一笔花费',
      payload: z.object({ sessionId: z.string(), runId: z.string(), purpose: z.string(), usd: z.number().nullable(), totalUsd: z.number(), totalInputTokens: z.number().int(), totalCachedInputTokens: z.number().int() }),
      recover: 'session',
    },
  },
  errors: {
    SESSION_NOT_FOUND: '没有这个会话',
  },
})

export type CostContract = typeof costContract
