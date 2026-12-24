import { useId, useState, type ReactNode } from 'react'
import type { AsyncSource } from '../data/kernel/async-source'
import { useAsyncPending } from '../data/kernel'
import { useT } from '../i18n'
import { AsyncButton } from '../ui/AsyncButton'
import { TextArea } from '../ui/TextArea'
import { cronOf, planReady, type AutomationPlan } from './automation-plan'
import { WhenPicker } from './WhenPicker'
import s from './AutomationForm.module.css'

export interface AutomationFormValue {
  readonly text: string
  readonly cron: string
}

export function AutomationForm({
  text: initialText,
  plan: initialPlan,
  cron,
  paused,
  action,
  pendingKey,
  submitLabel,
  pendingLabel,
  extra,
  onSubmit,
}: {
  text: string
  plan: AutomationPlan | null
  cron?: string
  paused?: boolean
  action: AsyncSource | undefined
  pendingKey: string
  submitLabel: string
  pendingLabel: string
  extra?: ReactNode
  onSubmit: (value: AutomationFormValue) => void
}) {
  const t = useT()
  const id = useId()
  const [text, setText] = useState(initialText)
  const [plan, setPlan] = useState(initialPlan)
  const pending = useAsyncPending(action, pendingKey)
  const nextCron = plan ? (planReady(plan) ? cronOf(plan) : null) : (cron ?? null)
  const ready = text.trim() !== '' && nextCron !== null
  return (
    <div className={s.form} data-testid="automation-form">
      <div className={s.part}>
        <label className={s.label} htmlFor={id}>
          {t('automation.what')}
        </label>
        <TextArea id={id} rows={3} value={text} onValueChange={setText} disabled={pending} data-testid="automation-form-text" />
      </div>
      <div className={s.part}>
        <span className={s.label}>{t('automation.when')}</span>
        {plan === null && cron ? <code className={s.cron}>{cron}</code> : null}
        <WhenPicker plan={plan} paused={paused} onChange={setPlan} />
      </div>
      <div className={s.foot}>
        {extra}
        <AsyncButton
          variant="primary"
          className={s.submit}
          action={action}
          pendingKey={pendingKey}
          pendingLabel={pendingLabel}
          disabled={!ready}
          data-testid="automation-form-submit"
          onClick={() => {
            if (ready) onSubmit({ text: text.trim(), cron: nextCron })
          }}
        >
          {submitLabel}
        </AsyncButton>
      </div>
    </div>
  )
}
