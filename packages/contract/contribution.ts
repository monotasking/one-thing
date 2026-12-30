import { z } from 'zod'
import { THINKING_LEVELS, type ContributeStage, type Patch } from './stages.js'
import type { Inline } from './shapes.js'

const names = z.array(z.string().min(1))
const inline = z.custom<Inline>((value) => typeof value === 'string' || (typeof value === 'object' && value !== null && 'ref' in value), '要给文字')

export const contributionSchema = z.strictObject({
  tools: z.strictObject({ set: names.optional(), add: names.optional(), remove: names.optional() }).optional(),
  model: z.strictObject({ providerId: z.string().min(1), modelId: z.string().min(1) }).optional(),
  thinking: z.enum(THINKING_LEVELS).optional(),
  values: z.record(z.string(), z.unknown()).optional(),
  system: z.array(z.strictObject({ id: z.string().min(1), text: z.string(), order: z.number().optional() })).optional(),
  turn: z.array(z.strictObject({ key: z.string().min(1), text: inline })).optional(),
}) satisfies z.ZodType<Patch<'contribute'>>

export type ContributedChange = z.infer<typeof contributionSchema>

export function contributedChange(answer: unknown): ContributedChange {
  const parsed = contributionSchema.safeParse(answer ?? {})
  if (parsed.success) return parsed.data
  const [issue] = parsed.error.issues
  throw new TypeError(`contribute 的回答不对:${[issue.path.join('.'), issue.message].filter((text) => text !== '').join(' ')}`)
}

export type ContributeQuestion = Pick<ContributeStage, 'identity' | 'ext' | 'own' | 'settings'>
