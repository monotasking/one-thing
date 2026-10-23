import type { Patch, Stage, TransformStage, TurnOverride } from '@onething/contract/stages'

export type ExtensionTier = 'builtin' | 'user' | 'dev'

export type TierStage<T extends ExtensionTier> = T extends 'builtin' ? Stage : Exclude<Stage, 'view'>

export type TierTransformStage<T extends ExtensionTier> = Extract<TransformStage, TierStage<T>>

export type OpenToView<T extends ExtensionTier, V> = 'view' extends TierStage<T> ? V : never

type Closed<P, K extends keyof P> = Omit<P, K> & { readonly [F in K]?: never }

type ThirdPartyPatch<S extends Stage> =
  S extends 'environment' ? Closed<Patch<'environment'>, 'executor' | 'systemPrompt'>
  : S extends 'turnSetup' ? Closed<Omit<Patch<'turnSetup'>, 'override'>, 'reject'> & { readonly override?: Closed<TurnOverride, 'systemPrompt'> }
  : Patch<S>

export type TierPatch<T extends ExtensionTier, S extends Stage> = T extends 'builtin' ? Patch<S> : ThirdPartyPatch<S>

export function stageOpenTo(tier: ExtensionTier, stage: Stage): boolean {
  return tier === 'builtin' || stage !== 'view'
}

export function writesClosedTo(tier: ExtensionTier, stage: Stage, patch: object): string[] {
  if (tier === 'builtin') return []
  const fields = patch as Record<string, unknown>
  const closed: string[] = []
  if (stage === 'environment') {
    if (fields.executor !== undefined) closed.push('executor')
    if (fields.systemPrompt !== undefined) closed.push('systemPrompt')
  }
  if (stage === 'turnSetup') {
    if (fields.reject !== undefined) closed.push('reject')
    if ((fields.override as TurnOverride | undefined)?.systemPrompt !== undefined) closed.push('override.systemPrompt')
  }
  return closed
}
