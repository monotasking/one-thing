import type { ComposerStrip, StripBarModel } from '../strip'
import { useBackendHas } from '../../platform/backend-capabilities'
import { statusStrip } from './status'
import { agentStrip } from './agent'
import { backgroundStrip } from './background'

export const COMPOSER_STRIPS: readonly ComposerStrip[] = [statusStrip, agentStrip, backgroundStrip]
  .slice()
  .sort((a, b) => a.order - b.order)

export function findComposerStrip(id: string): ComposerStrip | undefined {
  return COMPOSER_STRIPS.find((strip) => strip.id === id)
}

export function useComposerStripBars(sessionId: string): { strip: ComposerStrip; bar: StripBarModel | null }[] {
  const backendHas = useBackendHas()
  return COMPOSER_STRIPS.map((strip) => {
    const bar = strip.useBar(sessionId)
    return { strip, bar: backendHas(strip.requires) ? bar : null }
  })
}
