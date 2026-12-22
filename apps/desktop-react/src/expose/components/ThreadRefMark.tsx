import { useState } from 'react'
import type { ThreadRefStatus } from '../thread-refs-model'
import s from './ThreadRefs.module.css'

const CIRCLE = <circle cx="9" cy="9" r="7" />

function shapeOf(status: ThreadRefStatus) {
  switch (status) {
    case 'opening':
      return <circle className={s.dash} data-spin="" cx="9" cy="9" r="7" pathLength="16" strokeDasharray="0.8 1.2" />
    case 'running':
      return (
        <>
          <circle className={s.base} cx="9" cy="9" r="7" />
          <path className={s.arc} data-spin="" d="M9 2a7 7 0 0 1 7 7" />
        </>
      )
    case 'waiting-approval':
      return <>{CIRCLE}<path d="M7.2 6.6v4.8M10.8 6.6v4.8" /></>
    case 'blocked':
      return <>{CIRCLE}<path d="M6 9h6" /></>
    case 'failed':
      return <>{CIRCLE}<path d="M9 5.6v4M9 12.2v.01" /></>
    case 'completed':
      return <path className={s.tick} pathLength="1" d="m4 9.4 3.3 3.3 6.7-7.2" />
    case 'idle':
    case 'unknown':
      return CIRCLE
  }
}

export function ThreadRefMark({ status }: { status: ThreadRefStatus }) {
  const [first] = useState(status)
  const [moved, setMoved] = useState(false)
  if (!moved && status !== first) setMoved(true)
  return (
    <svg className={s.mark} viewBox="0 0 18 18" data-mark={status} data-moved={moved || undefined} aria-hidden="true">
      <g key={status}>{shapeOf(status)}</g>
    </svg>
  )
}
