import { useEffect, useState } from 'react'
import { useT, type TFn } from '../../../../i18n'
import type { BlockModel } from '../../../model/blocks'
import { SourceView } from '../../shell/SourceView'
import { SvgCanvas } from '../../shell/SvgCanvas'
import { readFigureEntry, renderFigure, resolveFigureKind, type FigureEntry } from './registry'
import s from './Figure.module.css'

type FigureModel = Extract<BlockModel, { kind: 'figure' }>

export function Figure({ model }: { model: FigureModel }) {
  const t = useT()
  const def = resolveFigureKind(model.figKind)
  const entry = useFigureRender(model.figKind, model.source)

  if (!def || !entry || entry.status === 'rendering') {
    return <SourceView source={model.source} />
  }

  if (entry.status === 'error') {
    return (
      <div className={s.failed}>
        <FailureLine t={t} message={entry.message} />
        <SourceView source={model.source} />
      </div>
    )
  }

  return (
    <div className={s.canvas}>
      <SvgCanvas svg={entry.svg} className={s.figure} />
    </div>
  )
}

function FailureLine({ t, message }: { t: TFn; message: string }) {
  return (
    <span className={s.failureLine} role="note">
      {t('block.figure.renderFailed')}
      <span className={s.failureReason}>{message}</span>
    </span>
  )
}

function useFigureRender(figKind: string, source: string): FigureEntry | undefined {
  const [, bump] = useState(0)

  useEffect(() => {
    const def = resolveFigureKind(figKind)
    if (!def) return
    if (readFigureEntry(figKind, source)?.status === 'done') return
    let alive = true
    void renderFigure(def, source).then(() => {
      if (alive) bump((n) => n + 1)
    })
    return () => {
      alive = false
    }
  }, [figKind, source])

  return readFigureEntry(figKind, source)
}
