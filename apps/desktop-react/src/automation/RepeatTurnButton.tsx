import { useMemo, useRef } from 'react'
import { Clock } from '../components/icons'
import { createKeyOf } from '../data/automations-backend'
import { automationsBackend, useAutomationOf } from '../data/automations-source'
import { sessionHomeOf } from '../content/session-home'
import { useT } from '../i18n'
import { IconButton } from '../ui/IconButton'
import { Popover } from '../ui/Popover'
import { useCurrentSpaceId } from '../workspace/current'
import { AutomationForm } from './AutomationForm'
import { DEFAULT_PLAN } from './automation-plan'
import { EMPTY_SENTENCE, readSentence } from './automation-draft'

export function canRepeatTurnIn(sessionId: string): boolean {
  return automationsBackend() !== undefined && sessionHomeOf(sessionId) === null
}

export function RepeatTurnButton({ sessionId, text, open, onOpenChange }: { sessionId: string; text: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT()
  const spaceId = useCurrentSpaceId()
  const button = useRef<HTMLButtonElement>(null)
  const automation = useAutomationOf(sessionId)
  const backend = automationsBackend()
  const reading = useMemo(() => readSentence({ ...EMPTY_SENTENCE, text }), [text])
  if (automation || !backend || reading.what === '') return null
  return (
    <>
      <IconButton
        ref={button}
        size="xs"
        look="ink"
        icon={Clock}
        label={t('automation.repeatTurn')}
        testId="chat-action-repeat"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      />
      {open && (
        <Popover
          x={0}
          y={0}
          anchor={() => button.current?.getBoundingClientRect() ?? null}
          anchorPlace="below-end"
          owner={button}
          label={t('automation.repeatTurn')}
          testId="chat-repeat-popover"
          onClose={() => onOpenChange(false)}
        >
          <AutomationForm
            text={reading.what}
            plan={reading.plan ?? DEFAULT_PLAN}
            action={backend.create}
            pendingKey={createKeyOf({ sessionId })}
            submitLabel={t('automation.create')}
            pendingLabel={t('automation.creating')}
            onSubmit={(value) => {
              void backend.create.run({ spaceId, sessionId, ...value }).then((view) => {
                if (view) onOpenChange(false)
              })
            }}
          />
        </Popover>
      )}
    </>
  )
}
