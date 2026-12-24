import { useRef, useState } from 'react'
import { Clock } from '../components/icons'
import type { AutomationsBackend, AutomationView } from '../data/automations-backend'
import { automationsBackend, useAutomationOf } from '../data/automations-source'
import { useAsyncPending } from '../data/kernel'
import { useExposeStore } from '../expose/store'
import { useT } from '../i18n'
import { AsyncButton } from '../ui/AsyncButton'
import { Button } from '../ui/Button'
import { useConfirm } from '../ui/Dialog'
import { Popover } from '../ui/Popover'
import { AutomationForm } from './AutomationForm'
import { useRemoveAutomation } from './automation-actions'
import { planOf } from './automation-plan'
import { whenText } from './automation-words'
import s from './SessionSchedule.module.css'

export function SessionSchedule() {
  const sessionId = useExposeStore((state) => state.currentSessionId)
  const automation = useAutomationOf(sessionId)
  const backend = automationsBackend()
  return automation && backend ? <ScheduleButton key={automation.sessionId} automation={automation} backend={backend} /> : null
}

function ScheduleButton({ automation, backend }: { automation: AutomationView; backend: AutomationsBackend }) {
  const t = useT()
  const button = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const when = whenText(automation.cron, t)
  const text = automation.paused ? t('automation.pausedWhen', { when }) : when
  return (
    <>
      <Button
        ref={button}
        variant="ghost"
        size="xs"
        className={s.button}
        aria-label={t('automation.schedule', { when: text })}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-paused={automation.paused || undefined}
        data-testid="session-schedule"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => setOpen((was) => !was)}
      >
        <Clock className={s.glyph} strokeWidth={1.75} aria-hidden="true" />
        <span className={s.text}>{text}</span>
      </Button>
      {open && (
        <Popover
          x={0}
          y={0}
          anchor={() => button.current?.getBoundingClientRect() ?? null}
          anchorPlace="below-end"
          owner={button}
          label={t('automation.schedule', { when: text })}
          testId="session-schedule-popover"
          onClose={() => setOpen(false)}
        >
          <AutomationForm
            text={automation.text}
            plan={planOf(automation.cron)}
            cron={automation.cron}
            paused={automation.paused}
            action={backend.update}
            pendingKey={automation.sessionId}
            submitLabel={t('automation.save')}
            pendingLabel={t('automation.saving')}
            extra={<ScheduleActions automation={automation} backend={backend} onDone={() => setOpen(false)} />}
            onSubmit={(value) => {
              const change = {
                sessionId: automation.sessionId,
                ...(value.text === automation.text ? {} : { text: value.text }),
                ...(value.cron === automation.cron ? {} : { cron: value.cron }),
              }
              void backend.update.run(change).then((saved) => {
                if (saved) setOpen(false)
              })
            }}
          />
        </Popover>
      )}
    </>
  )
}

function ScheduleActions({ automation, backend, onDone }: { automation: AutomationView; backend: AutomationsBackend; onDone: () => void }) {
  const t = useT()
  const confirm = useConfirm()
  const { sessionId, paused } = automation
  const updating = useAsyncPending(backend.update, sessionId)
  const removing = useAsyncPending(backend.remove, sessionId)
  const remove = useRemoveAutomation(confirm)
  return (
    <>
      <AsyncButton
        variant="ghost"
        action={backend.runNow}
        pendingKey={sessionId}
        pendingLabel={t('automation.starting')}
        data-testid="automation-run-now"
        onClick={() => void backend.runNow.run({ sessionId }).then(onDone)}
      >
        {t('automation.runNow')}
      </AsyncButton>
      <Button variant="ghost" disabled={updating} data-testid="automation-pause" onClick={() => void backend.update.run({ sessionId, paused: !paused })}>
        {t(paused ? 'automation.resume' : 'automation.pause')}
      </Button>
      <Button
        variant="ghost"
        disabled={removing}
        data-testid="automation-remove"
        onClick={() => {
          onDone()
          void remove(sessionId)
        }}
      >
        {t('automation.remove')}
      </Button>
    </>
  )
}
