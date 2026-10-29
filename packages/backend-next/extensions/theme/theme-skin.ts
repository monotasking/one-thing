export const SKIN_KNOBS = ['bubbleRadius'] as const

export type SkinKnob = (typeof SKIN_KNOBS)[number]

export const SKIN_VAR_MAP: Record<SkinKnob, string> = {
  bubbleRadius: '--skin-bubble-radius',
}

export const SKIN_TIER_VALUES: Record<SkinKnob, Record<string, string | null>> = {
  bubbleRadius: {
    sharp: '0',
    standard: null,
    soft: '10px',
    round: '18px',
  },
}

export function isSkinKnob(name: string): name is SkinKnob {
  return Object.prototype.hasOwnProperty.call(SKIN_TIER_VALUES, name)
}

export function isSkinTier(knob: SkinKnob, tier: string): boolean {
  return Object.prototype.hasOwnProperty.call(SKIN_TIER_VALUES[knob], tier)
}

export function skinTiersOf(knob: SkinKnob): string[] {
  return Object.keys(SKIN_TIER_VALUES[knob])
}

export function sanitizeSkinTiers(
  skinTiers?: Record<string, string>
): Record<string, string> | undefined {
  if (!skinTiers) return undefined
  const sanitized: Record<string, string> = {}
  for (const [knob, tier] of Object.entries(skinTiers)) {
    if (!isSkinKnob(knob)) continue
    if (typeof tier !== 'string' || !isSkinTier(knob, tier)) continue
    sanitized[knob] = tier
  }
  return Object.keys(sanitized).length ? sanitized : undefined
}

export function generateSkinVariables(
  skinTiers?: Record<string, string>
): Record<string, string> {
  const sanitized = sanitizeSkinTiers(skinTiers)
  if (!sanitized) return {}
  const variables: Record<string, string> = {}
  for (const [knob, tier] of Object.entries(sanitized)) {
    const value = SKIN_TIER_VALUES[knob as SkinKnob][tier]
    if (value === null) continue
    variables[SKIN_VAR_MAP[knob as SkinKnob]] = value
  }
  return variables
}
