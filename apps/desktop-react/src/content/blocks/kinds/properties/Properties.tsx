import { Fragment } from 'react'
import { useT } from '../../../../i18n'
import { Checkbox } from '../../../../ui/Checkbox'
import type { BlockModel, PropertyValue } from '../../../model/blocks'
import s from './Properties.module.css'

type PropertiesModel = Extract<BlockModel, { kind: 'properties' }>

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
