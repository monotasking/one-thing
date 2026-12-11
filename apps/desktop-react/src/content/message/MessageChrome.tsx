import type { ReactNode } from 'react'
import s from './MessageChrome.module.css'

export function MessageChrome({
  actions,
  streaming,
}: {
  actions?: ReactNode
  streaming: boolean
}) {
  if (!actions) return null
  return (
    <div
      className={s.chrome}
      data-testid="chat-chrome"
      data-slot="chrome"
      data-face={streaming ? 'none' : 'actions'}
    >
      
      <div className={s.face} data-on={!streaming || undefined} inert={streaming}>
        {actions}
      </div>
    </div>
  )
}
