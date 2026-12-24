import { automationsBackend, useAutomationOf } from '../data/automations-source'
import type { AutomationsBackend, AutomationView } from '../data/automations-backend'
import chat from '../content/ChatStream.module.css'
import { useT } from '../i18n'
import { AsyncButton } from '../ui/AsyncButton'
import { momentText } from './automation-words'
import s from './AutomationNote.module.css'

export function AutomationNote({ sessionId, lastMessageAt }: { sessionId: string; lastMessageAt: number | null }) {
  const automation = useAutomationOf(sessionId)
  const backend = automationsBackend()
  if (!automation || !backend) return null
  if (lastMessageAt === null) return <BeforeFirstRun automation={automation} backend={backend} />
  if (automation.missedAt !== null && automation.missedAt > lastMessageAt) return <MissedRun automation={automation} missedAt={automation.missedAt} backend={backend} />
  return null
}

function RunButton({ sessionId, backend, label }: { sessionId: string; backend: AutomationsBackend; label: string }) {
  const t = useT()
  return (
    <AsyncButton action={backend.runNow} pendingKey={sessionId} pendingLabel={t('automation.starting')} data-testid="automation-try-now" onClick={() => void backend.runNow.run({ sessionId })}>
      {label}
    </AsyncButton>
  )
}

function BeforeFirstRun({ automation, backend }: { automation: AutomationView; backend: AutomationsBackend }) {
  const t = useT()
  const line = automation.paused
    ? t('automation.paused')
    : automation.missedAt !== null
      ? t('automation.missed', { time: momentText(automation.missedAt, Date.now(), t) })
      : automation.nextAt !== null
        ? t('automation.first', { time: momentText(automation.nextAt, Date.now(), t) })
        : t('automation.stopped')
  return (
    <>
      <article className={`${chat.row} typeset`} data-role="user" data-testid="automation-first">
        <div className={chat.user}>{automation.text}</div>
      </article>
      <div className={s.line}>
        <span className={s.text}>{line}</span>
        <RunButton sessionId={automation.sessionId} backend={backend} label={t('automation.tryNow')} />
      </div>
    </>
  )
}

function MissedRun({ automation, missedAt, backend }: { automation: AutomationView; missedAt: number; backend: AutomationsBackend }) {
  const t = useT()
  return (
    <div className={s.line} data-testid="automation-missed">
      <span className={s.text}>{t('automation.missed', { time: momentText(missedAt, Date.now(), t) })}</span>
      <RunButton sessionId={automation.sessionId} backend={backend} label={t('automation.runNow')} />
    </div>
  )
}
