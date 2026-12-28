import { ButtonBase } from '../../ui/ButtonBase'
import { Progress } from '../../ui/Progress'
import { StatusDot } from '../../ui/StatusDot'
import { ChevronDown, CircleAlert, Info, TriangleAlert } from '../../components/icons'
import { Tooltip } from '../../ui/Tooltip'
import type { StripBarModel } from '../strip'
import s from './Composer.module.css'

const TONE_CLASS = { normal: '', accent: s.stripAccent, muted: s.stripMuted } as const

const NOTICE_GLYPH = {
  info: { Icon: Info, className: s.noticeInfo },
  warning: { Icon: TriangleAlert, className: s.noticeWarn },
  error: { Icon: CircleAlert, className: s.noticeError },
} as const

export function StripBar({ bar, open, onToggle }: {
  bar: StripBarModel
  open: boolean
  onToggle: () => void
}) {
  const { indicator } = bar
  const glyph = indicator.kind === 'notice' ? NOTICE_GLYPH[indicator.severity] : null
  const button = (
    <ButtonBase
      className={s.statusbar}
      aria-label={bar.label}
      aria-description={bar.iconOnly ? bar.tip : undefined}
      aria-expanded={open}
      data-icon-only={bar.iconOnly || undefined}
      onClick={onToggle}
    >
      {indicator.kind === 'spinner' && <span className={s.spinner} data-spin="" aria-hidden="true" />}
      {indicator.kind === 'done' && <span className={s.doneDot} aria-hidden="true" />}
      {indicator.kind === 'dot' && <StatusDot tone={indicator.tone} />}
      {indicator.kind === 'icon' && (
        <indicator.icon
          className={s.stripGlyph}
          strokeWidth={2}
          aria-hidden="true"
          data-live={indicator.live || undefined}
        />
      )}
      {glyph && (
        <glyph.Icon
          className={`${s.noticeGlyph} ${glyph.className}`}
          strokeWidth={2}
          aria-hidden="true"
          data-severity={indicator.kind === 'notice' ? indicator.severity : undefined}
        />
      )}
      {indicator.kind === 'progress' && (
        <Progress className={s.stripProgress} value={indicator.value} label={bar.text} />
      )}
      {!bar.iconOnly && (<>
      <span className={[s.statusText, TONE_CLASS[bar.tone ?? 'normal']].filter(Boolean).join(' ')}>
        {bar.text}
        {bar.detail && <span className={s.stripDetail}> {bar.detail}</span>}
      </span>
      <ChevronDown
        className={open ? `${s.chev} ${s.chevOpen}` : s.chev}
        strokeWidth={2}
        aria-hidden="true"
      />
      </>)}
    </ButtonBase>
  )
  return bar.tip ? <Tooltip content={bar.tip}>{button}</Tooltip> : button
}
