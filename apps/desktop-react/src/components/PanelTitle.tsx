import { useT } from '../i18n'
import { itemIdOfRef, panelKindOf } from '../stage/entries'
import { findItem } from '../stage/items'
import { refId } from '../workbench/kinds'
import type { ContentRef } from '../workbench/kinds'
import { HostTitle } from './HostTitle'
import { resolveIcon } from './icons'
import s from './PanelTitle.module.css'

export function PanelTitle({ contentRef, label }: { contentRef: ContentRef; label: string }) {
  const t = useT()
  const id = refId(contentRef)
  const kind = panelKindOf(contentRef)
  const item = findItem(itemIdOfRef(contentRef))
  const name = item && kind !== 'content' ? t(item.titleKey) : null
  const Icon = item && kind === 'tool' ? resolveIcon(item.icon) : null
  const detail = kind === 'content' || (kind === null && label !== name) ? label : null
  return (
    <span className={s.title} data-testid="panel-title">
      {Icon && <Icon className={s.icon} strokeWidth={1.75} aria-hidden="true" />}
      {name !== null && <span className={s.name}>{name}</span>}
      {detail !== null && <HostTitle id={id} fallback={detail} className={name === null ? s.name : s.detail} />}
    </span>
  )
}
