import type { BlockModel } from '../../../model/blocks'
import { InlineRun } from '../../inline/InlineRun'
import s from './Paragraph.module.css'

type ParagraphModel = Extract<BlockModel, { kind: 'paragraph' }>

export function Paragraph({ model }: { model: ParagraphModel }) {
  return (
    <p className={s.paragraph}>
      <InlineRun nodes={model.inline} />
    </p>
  )
}
