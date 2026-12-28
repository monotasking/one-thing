import { CircleCheck, CircleHelp, CircleX } from '../../components/icons'
import { Tooltip } from '../../ui/Tooltip'
import s from './YesNo.module.css'

const FACES = { yes: CircleCheck, no: CircleX, unknown: CircleHelp }

export function YesNo({ is, label }: { is: keyof typeof FACES; label: string }) {
  const Icon = FACES[is]
  return (
    <Tooltip content={label}>
      <span className={s.mark} data-is={is} role="img" aria-label={label}><Icon strokeWidth={2} aria-hidden="true" /></span>
    </Tooltip>
  )
}
