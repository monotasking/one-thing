import { useT } from '../../../../i18n'
import { Checkbox } from '../../../../ui/Checkbox'
import type { BlockModel } from '../../../model/blocks'
import { useStreamingReveal } from '../../inline/StreamingReveal'
import { BlockView } from '../../BlockView'
import type { BlockCtx } from '../../registry'
import s from './List.module.css'

type ListModel = Extract<BlockModel, { kind: 'list' }>

const NOOP = () => {}

export function List({ model, ctx }: { model: ListModel; ctx: BlockCtx }) {
  const t = useT()
  const reveal = useStreamingReveal()
  const items = model.items.map((item, index) => {
    const task = item.checked !== null
    const cls = [s.item, task ? s.task : '', item.checked ? s.done : '', reveal ? s.arriving : ''].filter(Boolean).join(' ')
    return (
      <li key={index} className={cls}>
        {item.blocks.map((block, blockIndex) => (
          <BlockView key={blockIndex} block={block} ctx={ctx} />
        ))}
        
        {task && (
          <span className={s.check}>
            <Checkbox checked={item.checked === true} onChange={NOOP} readOnly label={t(item.checked ? 'todo.checked' : 'todo.unchecked')} />
          </span>
        )}
      </li>
    )
  })
  return model.ordered ? (
    <ol className={s.list}>
      {items}
    </ol>
  ) : (
    <ul className={s.list}>
      {items}
    </ul>
  )
}
