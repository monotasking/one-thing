import type { BlockModel } from '../../../model/blocks'
import { BlockView } from '../../BlockView'
import type { BlockCtx } from '../../registry'
import s from './Quote.module.css'

type QuoteModel = Extract<BlockModel, { kind: 'quote' }>

export function Quote({ model, ctx }: { model: QuoteModel; ctx: BlockCtx }) {
  return (
    <blockquote className={s.quote} data-slot="quote">
      {model.blocks.map((block, index) => (
        <BlockView key={index} block={block} ctx={ctx} />
      ))}
    </blockquote>
  )
}
