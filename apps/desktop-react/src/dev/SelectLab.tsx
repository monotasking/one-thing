import { useState } from 'react'
import { ChartBar, ChartLine, ChartPie } from '../components/icons'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Field, useFieldControlProps } from '../ui/Field'
import { Input } from '../ui/Input'
import { NativeSelect, NativeSelectOption } from '../ui/NativeSelect'
import { Select } from '../ui/Select'
import type { SelectGroup, SelectOption, SelectProps } from '../ui/Select'
import s from './SelectLab.module.css'
import { Example, ExampleWrapper } from './VegaExample'

const FRUITS: SelectOption[] = [
  { value: 'apple', label: 'Apple' },
  { value: 'banana', label: 'Banana' },
  { value: 'blueberry', label: 'Blueberry' },
  { value: 'grapes', label: 'Grapes', disabled: true },
  { value: 'pineapple', label: 'Pineapple' },
]

const FIVE_FRUITS = FRUITS.map((fruit) => ({ ...fruit, disabled: undefined }))
const THREE_FRUITS = FIVE_FRUITS.slice(0, 3)

const CHARTS: SelectOption[] = [
  { value: 'line', label: 'Line', icon: ChartLine },
  { value: 'bar', label: 'Bar', icon: ChartBar },
  { value: 'pie', label: 'Pie', icon: ChartPie },
]

const FOOD: SelectGroup[] = [
  { label: 'Fruits', options: THREE_FRUITS },
  {
    label: 'Vegetables',
    options: [
      { value: 'carrot', label: 'Carrot' },
      { value: 'broccoli', label: 'Broccoli' },
      { value: 'spinach', label: 'Spinach' },
    ],
  },
]

const MANY: SelectOption[] = Array.from({ length: 100 }, (_, i) => ({ value: `item-${i}`, label: `Item ${i}` }))

const PLANS: SelectOption[] = [
  { value: 'Starter', label: 'Starter', description: 'Perfect for individuals getting started.' },
  { value: 'Professional', label: 'Professional', description: 'Ideal for growing teams and businesses.' },
  { value: 'Enterprise', label: 'Enterprise', description: 'Advanced features for large organizations.' },
]

const FILTERS: SelectOption[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
]

function Pick(props: Omit<SelectProps, 'value' | 'onChange'> & { initial?: string }) {
  const { initial = '', ...rest } = props
  const [value, setValue] = useState(initial)
  return <Select {...rest} value={value} onChange={setValue} />
}

function FieldPick(props: Omit<SelectProps, 'value' | 'onChange'>) {
  const field = useFieldControlProps()
  return <Pick {...props} {...field} />
}

function InDialog() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" size="md" onClick={() => setOpen(true)}>
        Open Dialog
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Select Example">
        <p>Use the select below to choose a fruit.</p>
        <Pick options={FIVE_FRUITS} placeholder="Select a fruit" label="Fruit" />
      </Dialog>
    </>
  )
}

function Search() {
  const [query, setQuery] = useState('')
  return <Input value={query} onValueChange={setQuery} placeholder="Search..." aria-label="Search" className={s.grow} />
}

export function SelectLab() {
  return (
    <ExampleWrapper>
      <Example title="Basic">
        <Pick options={FRUITS} placeholder="Select a fruit" label="Fruit" />
      </Example>
      <Example title="With Icons">
        <div className={s.stack}>
          <Pick options={CHARTS} size="sm" placeholder="Chart Type" label="Chart type" />
          <Pick options={CHARTS} size="md" placeholder="Chart Type" label="Chart type" />
        </div>
      </Example>
      <Example title="With Groups & Labels">
        <Pick options={FOOD} placeholder="Select a fruit" label="Food" />
      </Example>
      <Example title="Large List">
        <Pick options={MANY} placeholder="Select an item" label="Item" />
      </Example>
      <Example title="Sizes">
        <div className={s.stack}>
          <Pick options={THREE_FRUITS} size="sm" placeholder="Small size" label="Small" />
          <Pick options={THREE_FRUITS} size="md" placeholder="Default size" label="Default" />
        </div>
      </Example>
      <Example title="Subscription Plan">
        <Pick options={PLANS} initial="Starter" className={s.plan} label="Plan" />
      </Example>
      <Example title="With Button">
        <div className={s.stack}>
          <div className={s.row}>
            <Pick options={THREE_FRUITS} size="sm" placeholder="Small" label="Small" />
            <Button variant="outline" size="sm">
              Submit
            </Button>
          </div>
          <div className={s.row}>
            <Pick options={THREE_FRUITS} placeholder="Default" label="Default" />
            <Button variant="outline" size="md">
              Submit
            </Button>
          </div>
        </div>
      </Example>
      <Example title="Popper">
        <Pick options={FRUITS} placeholder="Select a fruit" label="Fruit" />
      </Example>
      <Example title="With Field">
        <Field label="Favorite Fruit" hint="Choose your favorite fruit from the list.">
          <FieldPick options={FIVE_FRUITS} placeholder="Select a fruit" />
        </Field>
      </Example>
      <Example title="Invalid">
        <div className={s.stack}>
          <Pick options={FIVE_FRUITS} placeholder="Select a fruit" invalid label="Fruit" />
          <Field label="Favorite Fruit" error="Please select a valid fruit.">
            <FieldPick options={FIVE_FRUITS} placeholder="Select a fruit" invalid />
          </Field>
        </div>
      </Example>
      <Example title="Inline with Input & NativeSelect">
        <div className={s.row}>
          <Search />
          <Pick options={FILTERS} placeholder="Filter" className={s.w140} label="Filter" />
          <NativeSelect className={s.w140} aria-label="Sort by" defaultValue="">
            <NativeSelectOption value="">Sort by</NativeSelectOption>
            <NativeSelectOption value="name">Name</NativeSelectOption>
            <NativeSelectOption value="date">Date</NativeSelectOption>
            <NativeSelectOption value="status">Status</NativeSelectOption>
          </NativeSelect>
        </div>
      </Example>
      <Example title="Disabled">
        <Pick options={FRUITS} placeholder="Disabled" disabled label="Disabled" />
      </Example>
      <Example title="In Dialog">
        <InDialog />
      </Example>
    </ExampleWrapper>
  )
}
