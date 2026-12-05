import { Fragment } from 'react'
import { useT } from '../../../../i18n'
import { Checkbox } from '../../../../ui/Checkbox'
import type { BlockModel, PropertyValue } from '../../../model/blocks'
import s from './Properties.module.css'

type PropertiesModel = Extract<BlockModel, { kind: 'properties' }>

/**
 * **frontmatter 属性表**(Obsidian 叫 Properties)。
 *
 * 键与值都来自 YAML,顺序就是作者写的顺序。四种值各有各的画法:
 * 布尔是只读勾选框、列表是一组片、数字按数字排版、其余是文本。认不出的值在
 * 解析侧已经折成文本(`frontmatter.ts`),这里没有第五种分支要猜。
 *
 * 它是 **flow**,不是 object:属性是文档开头的一段事实,不是一件要被折起来、
 * 带檐和动作的卡片。没有动作也就不需要 `chrome` / `actions`。
 *
 * `data-not-typeset` 是**排版层的退役声明**:typeset 给 `dl/dt/dd` 定了自己的一套
 * (dt 上留 1em、dd 缩进 1em、dl 吃段距),那是给「定义列表」的,不是给两列属性表的。
 * 这一块自己排版,所以整棵子树退出 typeset 的作用域(`typeset.css` 的 `@scope … to`)。
 *
 * 空值(作者写了键没写值)画成一格空 dd —— 不补「—」:那是壳替作者说了一句
 * 他没写的话,而空本身就是一条事实。
 */
export function Properties({ model }: { model: PropertiesModel }) {
  return (
    <dl className={s.properties} data-not-typeset>
      {model.entries.map((entry) => (
        <Fragment key={entry.key}>
          <dt className={s.key}>{entry.key}</dt>
          <dd className={s.value}>
            <PropertyValueView value={entry.value} />
          </dd>
        </Fragment>
      ))}
    </dl>
  )
}

function PropertyValueView({ value }: { value: PropertyValue }) {
  const t = useT()
  switch (value.type) {
    case 'boolean':
      return (
        <Checkbox
          checked={value.value}
          onChange={() => undefined}
          readOnly
          label={t(value.value ? 'block.property.checked' : 'block.property.unchecked')}
        />
      )
    case 'number':
      return <span className={s.number}>{value.text}</span>
    case 'list':
      return (
        <span className={s.list}>
          {value.items.map((item, index) => (
            <span className={s.item} key={`${index}:${item}`}>
              {item}
            </span>
          ))}
        </span>
      )
    case 'text':
      return value.text === '' ? null : <span>{value.text}</span>
  }
}
