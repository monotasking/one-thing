import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { useT } from '../i18n'
import { announce } from '../ui/a11y/live-region'
import { Button } from '../ui/Button'
import { Dots } from '../ui/Dots'
import { followPillVisible, type FollowState } from './follow'
import s from './FollowPill.module.css'

export interface FollowPillProps {
  follow: FollowState
  streaming: boolean
  onJump: () => void
}

export function FollowPill({ follow, streaming, onJump }: FollowPillProps) {
  const t = useT()
  if (!followPillVisible(follow)) return null

  const text =
    follow.unseen === 'sent' ? t('chat.follow.sent') : follow.unseen === 'reply' ? t('chat.follow.reply') : t('chat.follow.bottom')
  const label = streaming ? t('chat.follow.streamingLabel') : text
  const speak = streaming || follow.unseen !== 'none'

  return (
    <Pill label={label} speak={speak} onJump={onJump}>
      {streaming ? <Dots /> : text}
    </Pill>
  )
}

function Pill({ label, speak, onJump, children }: { label: string; speak: boolean; onJump: () => void; children: ReactNode }) {
  const spoken = useRef(false)
  useEffect(() => {
    if (spoken.current || !speak) return
    spoken.current = true
    announce(label)
  }, [label, speak])

  return (
    <div className={s.slot}>
      
      <div className={s.backing}>
        <Button pill variant="outline" aria-label={label} data-testid="chat-follow-pill" onClick={onJump}>
          {children}
        </Button>
      </div>
    </div>
  )
}
