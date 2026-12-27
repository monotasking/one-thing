import { useEffect, useRef } from 'react'
import { ArrowDown } from '../components/icons'
import { useT, type MessageKey } from '../i18n'
import { announce } from '../ui/a11y/live-region'
import { IconButton } from '../ui/IconButton'
import type { FollowFace } from './follow'
import s from './FollowPill.module.css'

const LABELS: Record<FollowFace, MessageKey> = {
  far: 'chat.follow.bottom',
  sent: 'chat.follow.sent',
  reply: 'chat.follow.reply',
  streaming: 'chat.follow.streamingLabel',
}

const SPOKEN: readonly FollowFace[] = ['sent', 'reply', 'streaming']

export interface FollowPillProps {
  face: FollowFace | undefined
  onJump: () => void
}

export function FollowPill({ face, onJump }: FollowPillProps) {
  const lastFace = useRef<FollowFace | undefined>(undefined)
  if (face) lastFace.current = face
  if (!lastFace.current) return null

  return (
    <div className={s.slot}>
      {face ? (
        <Pill face={face} onPress={onJump} />
      ) : (
        <LeavingPill face={lastFace.current} />
      )}
    </div>
  )
}

function Pill({ face, onPress }: { face: FollowFace; onPress: () => void }) {
  const t = useT()
  const label = t(LABELS[face])
  useSpokenOnce(label, SPOKEN.includes(face))

  return (
    <div className={s.backing} data-face={face}>
      <IconButton
        icon={ArrowDown}
        size="md"
        look="ink"
        label={label}
        className={s.arrow}
        testId="chat-follow-pill"
        onClick={onPress}
      />
      <PillMarks face={face} />
    </div>
  )
}

function LeavingPill({ face }: { face: FollowFace }) {
  return (
    <div className={`${s.backing} ${s.leaving}`} data-face={face} aria-hidden="true">
      <ArrowDown className={s.leavingArrow} strokeWidth={1.75} />
    </div>
  )
}

function PillMarks({ face }: { face: FollowFace }) {
  if (face === 'streaming') return <span className={s.arc} data-spin="" aria-hidden="true" />
  if (face === 'reply') return <span className={s.unseen} aria-hidden="true" />
  return null
}

function useSpokenOnce(label: string, speak: boolean) {
  const spoken = useRef(false)
  useEffect(() => {
    if (spoken.current || !speak) return
    spoken.current = true
    announce(label)
  }, [label, speak])
}
