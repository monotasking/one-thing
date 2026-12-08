import { Fragment } from 'react'
import type { MouseEvent } from 'react'
import { ButtonBase } from '../../ui/ButtonBase'
import { useT } from '../../i18n'
import { Highlight } from '../../expose/components/Highlight'
import type { PickView } from '../../references/drawer'
import s from './Composer.module.css'

interface Props {
  view: PickView
  index: number
  rowRef: (i: number) => (el: HTMLElement | null) => void
  onPick: (i: number) => void
}

export function DrawerPickList({ view, index, rowRef, onPick }: Props) {
  const t = useT()
  const hold = (i: number) => (e: MouseEvent) => {
    e.preventDefault()
    onPick(i)
  }

  return (
    <div className={s.pickScroll}>
      {view.groups.map((group) => (
        <Fragment key={group.kindId}>
          {group.headKey && <div className={s.pickHead}>{t(group.headKey)}</div>}
          {group.entries.map(({ row }, at) => {
            const i = group.offset + at
            return (
              <ButtonBase
                key={`${group.kindId}:${row.primary}:${row.secondary ?? ''}`}
                ref={rowRef(i)}
                className={i === index ? `${s.pickRow} ${s.pickSel}` : s.pickRow}
                onMouseDown={hold(i)}
              >
                
                <span
                  className={
                    row.secondary === undefined ? s.pickMono : `${s.pickMono} ${s.pickName}`
                  }
                >
                  
                  {row.primaryRanges ? <Highlight text={row.primary} query="" ranges={row.primaryRanges} /> : row.primary}
                </span>
                {row.secondary !== undefined && <span className={s.pickDesc}>{row.secondary}</span>}
                {row.meta && <span className={s.pickUsage}>{row.meta}</span>}
                <span className={s.pickHint}>
                  {i === index && group.hintKey ? t(group.hintKey) : ''}
                </span>
              </ButtonBase>
            )
          })}
        </Fragment>
      ))}

      {view.note && <div className={s.pickEmpty}>{t(view.note)}</div>}

      
      {view.errorNote && <div className={s.pickEmpty}>{t(view.errorNote)}</div>}
    </div>
  )
}
