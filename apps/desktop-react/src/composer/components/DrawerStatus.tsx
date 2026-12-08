import type { StatusState } from '../types'
import s from './Composer.module.css'

export function DrawerStatus({ status }: { status: StatusState }) {
  const shown = status.steps.slice(0, status.stepIdx + 1)

  return (
    <div className={s.statusBody}>
      <div className={s.statusPrompt}>
        <span className={s.statusName}>{status.name}</span> {status.prompt}
      </div>
      {shown.map((step, i) => {
        const doing = i === status.stepIdx && status.running
        return (
          <div key={`${step.label}-${i}`} className={doing ? `${s.step} ${s.stepDoing}` : s.step}>
            <span className={s.stepLabel}>{step.label}</span>
            <span>
              {step.detail}
              {doing ? '…' : ' ✓'}
            </span>
          </div>
        )
      })}
    </div>
  )
}
