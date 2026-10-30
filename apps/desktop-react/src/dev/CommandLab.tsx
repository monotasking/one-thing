import { Fragment, useMemo, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Calculator, Calendar, CreditCard, Settings, Smile, User } from '../components/icons'
import type { LucideIcon } from '../components/icons'
import { useListSelection } from '../ui/a11y/list-selection'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '../ui/Command'
import s from './CommandLab.module.css'
import { Example, ExampleWrapper } from './VegaExample'

interface Entry {
  icon: LucideIcon
  label: string
  shortcut?: string
  disabled?: boolean
}

const GROUPS: Array<{ heading: string; items: Entry[] }> = [
  {
    heading: 'Suggestions',
    items: [
      { icon: Calendar, label: 'Calendar' },
      { icon: Smile, label: 'Search Emoji' },
      { icon: Calculator, label: 'Calculator', disabled: true },
    ],
  },
  {
    heading: 'Settings',
    items: [
      { icon: User, label: 'Profile', shortcut: '⌘P' },
      { icon: CreditCard, label: 'Billing', shortcut: '⌘B' },
      { icon: Settings, label: 'Settings', shortcut: '⌘S' },
    ],
  },
]

function Palette() {
  const [query, setQuery] = useState('')
  const groups = useMemo(
    () =>
      GROUPS.map((group) => ({ ...group, items: group.items.filter((item) => item.label.toLowerCase().includes(query.toLowerCase())) })).filter(
        (group) => group.items.length > 0,
      ),
    [query],
  )
  const pickable = groups.flatMap((group) => group.items).filter((item) => !item.disabled)
  const { active, handleKey, rowRef } = useListSelection({ count: pickable.length, loop: true })
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (handleKey(event.key)) event.preventDefault()
  }
  return (
    <Command className={s.box} onKeyDown={onKeyDown}>
      <CommandInput value={query} onValueChange={setQuery} placeholder="Type a command or search..." aria-label="Command" aria-controls="lab-command-list" />
      <CommandList id="lab-command-list" aria-label="Commands">
        {groups.length === 0 ? <CommandEmpty>No results found.</CommandEmpty> : null}
        {groups.map((group, index) => (
          <Fragment key={group.heading}>
            {index > 0 ? <CommandSeparator /> : null}
            <CommandGroup heading={group.heading}>
              {group.items.map((item) => {
                const at = pickable.indexOf(item)
                const Icon = item.icon
                return (
                  <CommandItem key={item.label} ref={at >= 0 ? rowRef(at) : undefined} active={at === active} disabled={item.disabled}>
                    <Icon aria-hidden="true" />
                    <span>{item.label}</span>
                    {item.shortcut ? <CommandShortcut>{item.shortcut}</CommandShortcut> : null}
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </Fragment>
        ))}
      </CommandList>
    </Command>
  )
}

export function CommandLab() {
  return (
    <ExampleWrapper single>
      <Example title="Basic">
        <Palette />
      </Example>
    </ExampleWrapper>
  )
}
