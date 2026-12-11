import { formatQuantity } from '../../format/quantity'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import s from './MessageChrome.module.css'


export interface StopNoticeFact {
  kind: string
  reason: string
  maxTokens?: number
  outputTokens?: number
  reasoningTokens?: number
}

export function stopNoticeLine(
  stop: StopNoticeFact,
  hasVisibleText: boolean,
): { key: MessageKey; vars?: Record<string, string | number> } {
  if (stop.kind === 'output-limit') {
    const thinking = !hasVisibleText
      && stop.reasoningTokens !== undefined
      && stop.outputTokens !== undefined
      && stop.reasoningTokens >= stop.outputTokens
    if (stop.maxTokens === undefined) {
      return { key: thinking ? 'chat.stopOutputLimitThinkingNoLimit' : 'chat.stopOutputLimitNoLimit' }
    }
    const max = formatQuantity(stop.maxTokens)
    return {
      key: thinking ? 'chat.stopOutputLimitThinking' : 'chat.stopOutputLimit',
      vars: { max },
    }
  }
  if (stop.kind === 'content-filter') return { key: 'chat.stopContentFilter' }
  return { key: 'chat.stopGeneric', vars: { reason: stop.reason } }
}

export function StopNotice({ stop, hasVisibleText }: { stop: StopNoticeFact; hasVisibleText: boolean }) {
  const t = useT()
  const { key, vars } = stopNoticeLine(stop, hasVisibleText)
  return (
    <div className={s.readout} role="status" data-testid="chat-stop-notice" data-kind={stop.kind}>
      <span>{t(key, vars)}</span>
    </div>
  )
}
