import { useT, type TFn } from '../../../../i18n'
import type { BlockModel } from '../../../model/blocks'
import { MathHtml } from '../../math/MathHtml'
import { useRenderedMath } from '../../math/useRenderedMath'
import { SourceView } from '../../shell/SourceView'
import s from './MathBlock.module.css'

type MathModel = Extract<BlockModel, { kind: 'math' }>

export function MathBlock({ model }: { model: MathModel }) {
  const t = useT()
  const rendered = useRenderedMath(model.source, true, model.closed)

  if (rendered.status === 'pending') {
    return (
      <div className={`${s.block} ${s.source}`} data-slot="math">
        <SourceView source={model.source} />
      </div>
    )
  }

  if (rendered.status === 'error') {
    return (
      <div className={`${s.block} ${s.failed}`} data-slot="math">
        <FailureLine t={t} message={rendered.message} />
        <SourceView source={model.source} />
      </div>
    )
  }

  return (
    <div className={s.block} data-slot="math">
      <MathHtml html={rendered.html} display className={s.rendered} />
    </div>
  )
}

function FailureLine({ t, message }: { t: TFn; message: string }) {
  return (
    <span className={s.failureLine} role="note">
      {t('block.math.failed')}
      <span className={s.failureReason}>{message}</span>
    </span>
  )
}
