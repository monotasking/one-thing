import { HostTitle } from './HostTitle'
import s from './PanelTitle.module.css'

export function PanelTitle({ id, name, detail }: { id: string; name: string | null; detail: string | null }) {
  return (
    <span className={s.title} data-testid="panel-title">
      {name !== null && <span className={s.name}>{name}</span>}
      {detail !== null && <HostTitle id={id} fallback={detail} className={name === null ? s.name : s.detail} />}
    </span>
  )
}
