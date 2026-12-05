import { useT } from '../../../../i18n'
import { Checkbox } from '../../../../ui/Checkbox'
import type { BlockModel } from '../../../model/blocks'
import { BlockView } from '../../BlockView'
import type { BlockCtx } from '../../registry'
import s from './List.module.css'

type ListModel = Extract<BlockModel, { kind: 'list' }>

const NOOP = () => {}

/**
 * 列表 —— flow。
 *
 * 一项是**一串块**(08-31 真机报障后改的:从前项内只装行内,围栏被拍平成字面
 * 文本,``` ```lua ``` 四个字符原样摊在屏幕上)。所以这里和 Quote 一样**递归回
 * `BlockView`**:项里可以是段落、代码块、表、引用,而那些块该长什么样已经有答案了
 * —— 嵌套不是特例,是注册表复用的自然结果(铁律 1)。
 *
 * 递归的**是项内全部块**:子列表本身就是一个 `list` 块(2026-11-26 起,理由记在
 * markdown/to-blocks.ts),所以屏幕上真的出现 `<ul>` 套 `<ul>` —— 层级、记号类型与
 * 有序列表的起点各归各层,不再靠 `depth` 缩进。GFM 任务项(`- [ ]` / `- [x]`)
 * 画只读勾选框。
 *
 * key 用下标:列表项没有独立的源偏移(它们是同一个块的内部结构),而一张列表在
 * 流式期间只会在**末尾**长项,下标因此稳定。项内的块同理。
 */
export function List({ model, ctx }: { model: ListModel; ctx: BlockCtx }) {
  const t = useT()
  const items = model.items.map((item, index) => {
    const task = item.checked !== null
    const cls = [s.item, task ? s.task : '', item.checked ? s.done : ''].filter(Boolean).join(' ')
    return (
      <li key={index} className={cls}>
        {item.blocks.map((block, blockIndex) => (
          <BlockView key={blockIndex} block={block} ctx={ctx} />
        ))}
        {/* 任务项(E1):圆点的位置换成勾选框。消息里是**只读**的 —— 那是 AI 说的一件事实,
            勾它不会改任何东西;要勾去计划抽屉(content/todo)。 */}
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
