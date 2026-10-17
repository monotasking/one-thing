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

export const costContract = defineContract('cost', '花费读数:每次模型请求按目录单价算成美元记进会话账本(ext/cost/request),按会话汇总、按用途分桶。', {
  commands: {},
  queries: {
    session: {
      description: '一个会话到现在花了多少:总额、请求数、没有单价的请求数、按用途(turn / title / translate …)分桶',
      input: z.object({ sessionId: z.string().min(1) }),
      output: costSummarySchema,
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
