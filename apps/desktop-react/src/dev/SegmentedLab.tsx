import { useState } from 'react'
import { MessageSquare, Search, Settings, type LucideIcon } from '../components/icons'
import { Segmented } from '../ui/Segmented'
import s from './SegmentedLab.module.css'
import { Example, ExampleWrapper } from './VegaExample'

function Pick<T extends string>({
  options,
  initial,
  label,
  disabled,
}: {
  options: Array<{ value: T; label: string; icon?: LucideIcon }>
  initial: T
  label: string
  disabled?: boolean
}) {
  const [value, setValue] = useState<T>(initial)
  return (
    <div className={s.tabs}>
      <Segmented options={options} value={value} onChange={setValue} label={label} disabled={disabled} />
    </div>
  )
}

export function SegmentedLab() {
  return (
    <ExampleWrapper>
      <Example title="Basic">
        <Pick
          label="Basic"
          initial="home"
          options={[
            { value: 'home', label: 'Home' },
            { value: 'settings', label: 'Settings' },
          ]}
        />
      </Example>
      <Example title="Disabled">
        <Pick
          label="Disabled"
          initial="home"
          disabled
          options={[
            { value: 'home', label: 'Home' },
            { value: 'settings', label: 'Disabled' },
          ]}
        />
      </Example>
      <Example title="Icon Only">
        <Pick
          label="Icon Only"
          initial="home"
          options={[
            { value: 'home', label: 'Home', icon: MessageSquare },
            { value: 'search', label: 'Search', icon: Search },
            { value: 'settings', label: 'Settings', icon: Settings },
          ]}
        />
      </Example>
      <Example title="Multiple">
        <Pick
          label="Multiple"
          initial="overview"
          options={[
            { value: 'overview', label: 'Overview' },
            { value: 'analytics', label: 'Analytics' },
            { value: 'reports', label: 'Reports' },
            { value: 'settings', label: 'Settings' },
          ]}
        />
      </Example>
    </ExampleWrapper>
  )
}
