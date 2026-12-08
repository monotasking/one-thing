import { useMemo } from 'react'
import { useT } from '../../i18n'
import type { MessageKey } from '../../i18n'
import type { AcpSessionNotice, AcpSessionState } from '@shared/contracts/acp'
import { useAcpSessionState } from '../../data/acp-session-state-source'
import { LEGACY_RPC } from '../../platform/backend-capabilities'
import type { ComposerStrip, StripBarModel } from '../strip'
import s from '../components/Composer.module.css'


const DRAWER_NOTICES = 5

export type AgentBarFact =
  | { kind: 'compacting' }
  | { kind: 'process-error'; error: string | undefined }
  | { kind: 'notice'; notice: AcpSessionNotice }

export function agentBarFactOf(state: AcpSessionState | null): AgentBarFact | null {
  if (!state) return null
  if (state.compaction?.status === 'in_progress') return { kind: 'compacting' }
  if (state.process.status === 'error') return { kind: 'process-error', error: state.process.error }
  const latest = state.notices[state.notices.length - 1]
  return latest ? { kind: 'notice', notice: latest } : null
}

export function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim())?.trim() ?? text.trim()
}

const SEVERITY_KEY: Record<AcpSessionNotice['severity'], MessageKey> = {
  info: 'agentStrip.severityInfo',
  warning: 'agentStrip.severityWarning',
  error: 'agentStrip.severityError',
}

function useAgentBar(sessionId: string): StripBarModel | null {
  const t = useT()
  const state = useAcpSessionState(sessionId)
  return useMemo(() => {
    const fact = agentBarFactOf(state)
    if (!fact) return null
    const label = t('agentStrip.toggle')
    if (fact.kind === 'compacting') {
      return { indicator: { kind: 'spinner' }, text: t('agentStrip.compacting'), label }
    }
    if (fact.kind === 'process-error') {
      return {
        indicator: { kind: 'notice', severity: 'error' },
        text: fact.error ? firstLine(fact.error) : t('agentStrip.processError'),
        label,
        ...(fact.error ? { tip: fact.error } : {}),
      }
    }
    const { notice } = fact
    return {
      indicator: { kind: 'notice', severity: notice.severity },
      text: notice.title,
      label,
      ...(notice.description ? { tip: notice.description } : {}),
    }
  }, [state, t])
}

function AgentStatusDrawer({ sessionId }: { sessionId: string }) {
  const t = useT()
  const state = useAcpSessionState(sessionId)
  if (!state) return null
  const notices = state.notices.slice(-DRAWER_NOTICES).reverse()
  return (
    <div className={s.statusBody} data-testid="agent-status-drawer">
      {state.process.status === 'error' && (
        <div className={s.step}>
          <span className={s.stepLabel}>{t('agentStrip.processError')}</span>
          <span>{state.process.error ?? ''}</span>
        </div>
      )}
      {state.compaction?.status === 'in_progress' && (
        <div className={`${s.step} ${s.stepDoing}`}>
          <span className={s.stepLabel}>{t('agentStrip.compacting')}</span>
        </div>
      )}
      {notices.map((notice) => (
        <div key={`${notice.at}-${notice.title}`} className={s.step}>
          <span className={s.stepLabel}>{t(SEVERITY_KEY[notice.severity])}</span>
          <span>
            {notice.title}
            {notice.description ? ` — ${notice.description}` : ''}
          </span>
        </div>
      ))}
    </div>
  )
}

export const agentStrip: ComposerStrip = {
  id: 'agent',
  order: 1,
  useBar: useAgentBar,
  Drawer: AgentStatusDrawer,
  requires: LEGACY_RPC,
}
