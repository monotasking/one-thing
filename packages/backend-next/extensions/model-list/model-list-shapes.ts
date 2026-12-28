import { z } from 'zod'
import { modelPriceSchema, thinkingLevelSchema } from '@onething/contract/models'

export const listedThinkingSchema = z.object({
  thinks: z.boolean().optional(),
  graded: z.array(thinkingLevelSchema.exclude(['off', 'on'])).optional(),
  switchable: z.boolean().optional(),
  default: thinkingLevelSchema.optional(),
})

export const listedModelSchema = z.object({
  id: z.string().min(1),
  contextWindow: z.number().positive().optional(),
  maxOutputTokens: z.number().positive().optional(),
  pricePerMillionTokens: modelPriceSchema.optional(),
  thinking: listedThinkingSchema.optional(),
  inputs: z.object({ image: z.boolean(), document: z.boolean() }).optional(),
  tools: z.boolean().optional(),
  imageOutput: z.boolean().optional(),
  maxImages: z.number().int().positive().optional(),
})
