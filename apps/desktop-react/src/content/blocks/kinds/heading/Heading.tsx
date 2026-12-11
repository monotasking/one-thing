import type { BlockModel } from '../../../model/blocks'
import { InlineRun } from '../../inline/InlineRun'
import s from './Heading.module.css'

type HeadingModel = Extract<BlockModel, { kind: 'heading' }>

export function Heading({ model }: { model: HeadingModel }) {
  const inline = <InlineRun nodes={model.inline} />
  if (model.level === 1) return <h1 className={s.h1}>{inline}</h1>
  if (model.level === 2) return <h2 className={s.h2}>{inline}</h2>
  return <h3 className={s.h3}>{inline}</h3>
}
