import type { BlockModel } from '../../../model/blocks'
import s from './Sources.module.css'

type SourcesModel = Extract<BlockModel, { kind: 'sources' }>

export function Sources({ model }: { model: SourcesModel }) {
  return (
    <ol className={s.list} data-block-kind="sources">
      {model.items.map((item, index) => (
        <li className={s.item} key={`${item.url}:${index}`}>
          <span className={s.num}>{index + 1}</span>
          <a className={s.title} href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
          {item.domain && <span className={s.domain}>{item.domain}</span>}
        </li>
      ))}
    </ol>
  )
}
