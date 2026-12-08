import { useEffect, useRef, useState } from 'react'
import type { MouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { resolveIcon, Plus } from './icons'
import { CountBadge } from '../ui/Badge'
import { ButtonBase } from '../ui/ButtonBase'
import type { StageBadge } from '../stage/types'
import { TOOLTIP_DELAY_MS } from './motion'
import s from './DockTile.module.css'

export type LabelSide = 'top' | 'bottom' | 'left' | 'right'

const DOT_CLASS: Record<LabelSide, string> = {
  top: 'dotBottom',
  bottom: 'dotTop',
  left: 'dotRight',
  right: 'dotLeft',
}

const LABEL_CLASS: Record<LabelSide, string> = {
  top: s.labelTop,
  bottom: s.labelBottom,
  left: s.labelLeft,
  right: s.labelRight,
}

interface Props {
  title: string
  testId?: string
  icon?: string
  badge?: StageBadge
  dot?: boolean
  running?: boolean
  plus?: boolean
  face?: { className: string }
  labelSide?: LabelSide
  onClick?: () => void
  onContextMenu?: (e: MouseEvent) => void
  onDragPointerDown?: (e: ReactPointerEvent<HTMLElement>) => void
}

export function DockTile({
  title,
  testId,
  icon,
  badge,
  dot,
  running,
  plus,
  face,
  labelSide = 'top',
  onClick,
  onContextMenu,
  onDragPointerDown,
}: Props) {
  const [labelVisible, setLabelVisible] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  const enter = () => {
    timer.current = setTimeout(() => setLabelVisible(true), TOOLTIP_DELAY_MS)
  }
  const leave = () => {
    if (timer.current) clearTimeout(timer.current)
    setLabelVisible(false)
  }

  const Icon = plus ? Plus : resolveIcon(icon ?? '')
  const badgeText = badge ? (badge.text ?? String(badge.count ?? '')) : ''

  return (
    <div className={s.wrap} data-dock-tile="" onMouseEnter={enter} onMouseLeave={leave}>
      {labelVisible && <span className={`${s.label} ${LABEL_CLASS[labelSide]}`}>{title}</span>}
      <ButtonBase
        className={
          plus
            ? `${s.tile} ${s.plus}`
            : face
              ? `${s.tile} ${s.faced} ${face.className}`
              : s.tile
        }
        onClick={onClick}
        onContextMenu={onContextMenu}
        onPointerDown={onDragPointerDown}
        aria-label={title}
        data-testid={testId}
      >
        <Icon className={s.icon} strokeWidth={1.75} aria-hidden="true" />
        {badge && (
          <CountBadge tone={badge.tone} className={s.badgeAt}>
            {badgeText}
          </CountBadge>
        )}
        {dot && <span className={s.unread} data-testid="dock-unread" aria-hidden="true" />}
      </ButtonBase>
      {running && <span className={`${s.dot} ${s[DOT_CLASS[labelSide]]}`} aria-hidden="true" />}
    </div>
  )
}
