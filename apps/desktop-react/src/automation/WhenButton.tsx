import { useRef } from 'react'
import { Clock } from '../components/icons'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import { Popover } from '../ui/Popover'
import type { AutomationPlan } from './automation-plan'
import { planReady } from './automation-plan'
import { planText } from './automation-words'
import { WhenPicker } from './WhenPicker'
import s from './automation-settings.module.css'

export function WhenButton({
  plan,
  open,
  disabled,
  onOpenChange,
  onChange,
}: {
  plan: AutomationPlan | null
  open: boolean
  disabled?: boolean
  onOpenChange: (open: boolean) => void
  onChange: (plan: AutomationPlan) => void
}) {
  const t = useT()
  const button = useRef<HTMLButtonElement>(null)
  return (
    <>
      <Button
        ref={button}
        className={s.setting}
        data-unset={plan === null || undefined}
        data-testid="automation-when"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={() => onOpenChange(!open)}
      >
        <Clock className={s.glyph} strokeWidth={1.75} aria-hidden="true" />
        <span className={s.text}>{plan && planReady(plan) ? planText(plan, t) : t('automation.when')}</span>
      </Button>
      {open && (
        <Popover
          x={0}
          y={0}
          anchor={() => button.current?.getBoundingClientRect() ?? null}
          owner={button}
          label={t('automation.when')}
          testId="automation-when-popover"
          onClose={() => onOpenChange(false)}
        >
          <div className={s.when}>
            <WhenPicker plan={plan} onChange={onChange} />
          </div>
        </Popover>
      )}
    </>
  )
}
