import { StatusDot } from '../ui/StatusDot'
import { Tooltip } from '../ui/Tooltip'
import { useHomeDir } from '../data/home-dir'
import { renderTitleTip } from '../content/title-tip'
import { useLiveTitle } from '../stage/live-title'
import s from './HostTitle.module.css'

export function HostTitle({ id, fallback, className }: { id: string; fallback: string; className?: string }) {
  const live = useLiveTitle(id)
  const home = useHomeDir()
  const text = live?.text ?? fallback
  const body = (
    <span className={className} data-host-title={id}>
      {text}
      {live?.dirty && (
        <span className={s.dirtySlot}>
          <StatusDot tone="warn" size="sm" data-testid="host-title-dirty" />
        </span>
      )}
    </span>
  )
  if (!live?.tip) return body
  return <Tooltip content={renderTitleTip(live.tip, home)}>{body}</Tooltip>
}

export function useHostTitleText(id: string | null | undefined, fallback: string): string {
  const live = useLiveTitle(id)
  return live?.text ?? fallback
}
