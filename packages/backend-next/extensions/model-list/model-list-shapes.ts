import { z } from 'zod'

const thinkingLevel = z.enum(['off', 'low', 'medium', 'high'])

export const listedThinkingSchema = z.object({
  thinks: z.boolean().optional(),
  graded: z.array(z.enum(['low', 'medium', 'high'])).optional(),
  switchable: z.boolean().optional(),
  default: thinkingLevel.optional(),
})

export const listedModelSchema = z.object({
  id: z.string().min(1),
  contextWindow: z.number().positive().optional(),
  maxOutputTokens: z.number().positive().optional(),
  pricePerMillionTokens: z.object({ input: z.number().nonnegative(), output: z.number().nonnegative() }).optional(),
  thinking: listedThinkingSchema.optional(),
  inputs: z.object({ image: z.boolean(), document: z.boolean() }).optional(),
})
