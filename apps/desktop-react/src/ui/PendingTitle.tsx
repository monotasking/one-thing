import { useRef, useState, type AnimationEvent, type ReactNode } from 'react'
import s from './PendingTitle.module.css'

interface PendingTitleProps {
  pending: boolean
  pendingLabel: string
  children: ReactNode
}

export function PendingTitle({ pending, pendingLabel, children }: PendingTitleProps) {
  const waited = useRef(pending)
  const [revealed, setRevealed] = useState(false)
  if (pending) waited.current = true
  if (!pending && (!waited.current || revealed)) return <>{children}</>
  const finish = (event: AnimationEvent) => {
    if (event.target === event.currentTarget) setRevealed(true)
  }
  return (
    <span className={pending ? s.pending : s.arriving} data-title-pending={pending ? '' : undefined} data-title-arriving={pending ? undefined : ''}>
      {pending ? <span role="img" aria-label={pendingLabel} className={s.spoken} /> : <span className={s.text} onAnimationEnd={finish}>{children}</span>}
      <span className={s.veil} aria-hidden="true">
        <span className={s.bar} />
      </span>
    </span>
  )
}
