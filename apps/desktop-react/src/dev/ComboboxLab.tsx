import { useState } from 'react'
import { Button } from '../ui/Button'
import { Combobox } from '../ui/Combobox'
import type { ComboboxMultipleProps, ComboboxSingleProps } from '../ui/Combobox'
import { Dialog } from '../ui/Dialog'
import { Field, useFieldControlProps } from '../ui/Field'
import { Input } from '../ui/Input'
import { Select } from '../ui/Select'
import type { SelectGroup, SelectOption } from '../ui/Select'
import s from './ComboboxLab.module.css'
import { Example, ExampleWrapper } from './VegaExample'

const FRAMEWORKS: SelectOption[] = ['Next.js', 'SvelteKit', 'Nuxt.js', 'Remix', 'Astro'].map((name) => ({ value: name, label: name }))
const DISABLED = new Set(['SvelteKit', 'Remix'])
const WITH_DISABLED = FRAMEWORKS.map((option) => ({ ...option, disabled: DISABLED.has(option.value) }))

const TIMEZONES: SelectGroup[] = [
  { label: 'Americas', items: ['(GMT-5) New York', '(GMT-8) Los Angeles', '(GMT-6) Chicago', '(GMT-5) Toronto', '(GMT-8) Vancouver', '(GMT-3) São Paulo'] },
  { label: 'Europe', items: ['(GMT+0) London', '(GMT+1) Paris', '(GMT+1) Berlin', '(GMT+1) Rome', '(GMT+1) Madrid', '(GMT+1) Amsterdam'] },
  { label: 'Asia/Pacific', items: ['(GMT+9) Tokyo', '(GMT+8) Shanghai', '(GMT+8) Singapore', '(GMT+4) Dubai', '(GMT+11) Sydney', '(GMT+9) Seoul'] },
].map((group) => ({ label: group.label, options: group.items.map((item) => ({ value: item, label: item })) }))

const MANY: SelectOption[] = Array.from({ length: 100 }, (_, i) => ({ value: `Item ${i + 1}`, label: `Item ${i + 1}` }))

const COUNTRIES: SelectOption[] = [
  ['af', 'Afghanistan', 'Asia'],
  ['al', 'Albania', 'Europe'],
  ['dz', 'Algeria', 'Africa'],
  ['ad', 'Andorra', 'Europe'],
  ['ao', 'Angola', 'Africa'],
  ['ar', 'Argentina', 'South America'],
].map(([code, label, continent]) => ({ value: code, label, description: `${continent} (${code})` }))

type SingleLab = Omit<ComboboxSingleProps, 'value' | 'onChange' | 'emptyText'> & { initial?: string; emptyText?: string }
type MultiLab = Omit<ComboboxMultipleProps, 'value' | 'onChange' | 'emptyText' | 'multiple'> & { initial?: string[] }

function One({ initial = '', emptyText = 'No items found.', ...rest }: SingleLab) {
  const [value, setValue] = useState(initial)
  return <Combobox {...rest} emptyText={emptyText} value={value} onChange={setValue} clearLabel="Clear" />
}

function Many({ initial = [], ...rest }: MultiLab) {
  const [value, setValue] = useState(initial)
  return (
    <Combobox
      {...rest}
      multiple
      emptyText="No items found."
      value={value}
      onChange={setValue}
      removeLabel={(label) => `Remove ${label}`}
    />
  )
}

function FieldOne(props: SingleLab) {
  const field = useFieldControlProps()
  return <One {...props} {...field} />
}

function InDialog() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" size="md" onClick={() => setOpen(true)}>
        Open Dialog
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Select Framework">
        <p>Choose your preferred framework from the list below.</p>
        <One options={FRAMEWORKS} placeholder="Select a framework" label="Framework" />
      </Dialog>
    </>
  )
}

function OtherInputs() {
  const [select, setSelect] = useState('')
  const [text, setText] = useState('')
  return (
    <div className={s.wrap}>
      <One options={FRAMEWORKS} placeholder="Select a framework" className={s.w208} label="Framework" />
      <Select options={FRAMEWORKS} value={select} onChange={setSelect} placeholder="Select a framework" className={s.w208} label="Framework" />
      <Input value={text} onValueChange={setText} placeholder="Select a framework" className={s.w208} aria-label="Framework" />
    </div>
  )
}

export function ComboboxLab() {
  return (
    <ExampleWrapper>
      <Example title="Basic">
        <One options={FRAMEWORKS} placeholder="Select a framework" label="Framework" />
      </Example>
      <Example title="Disabled">
        <One options={FRAMEWORKS} placeholder="Select a framework" disabled label="Framework" />
      </Example>
      <Example title="Disabled Items">
        <One options={WITH_DISABLED} placeholder="Select a framework" label="Framework" />
      </Example>
      <Example title="Invalid">
        <div className={s.stack}>
          <One options={FRAMEWORKS} placeholder="Select a framework" invalid label="Framework" />
          <Field label="Framework" hint="Please select a valid framework." error="This field is required.">
            <FieldOne options={FRAMEWORKS} placeholder="Select a framework" invalid />
          </Field>
        </div>
      </Example>
      <Example title="With Clear Button">
        <One options={FRAMEWORKS} initial="Next.js" placeholder="Select a framework" showClear label="Framework" />
      </Example>
      <Example title="With Groups">
        <One options={TIMEZONES} placeholder="Select a timezone" emptyText="No timezones found." label="Timezone" />
      </Example>
      <Example title="Large List (100 items)">
        <One options={MANY} placeholder="Search from 100 items" label="Item" />
      </Example>
      <Example title="Auto Highlight">
        <One options={FRAMEWORKS} placeholder="Select a framework" autoHighlight label="Framework" />
      </Example>
      <Example title="Combobox Multiple">
        <Many options={FRAMEWORKS} initial={['Next.js']} autoHighlight label="Frameworks" />
      </Example>
      <Example title="Combobox Multiple Disabled">
        <Many options={FRAMEWORKS} initial={['Next.js', 'SvelteKit']} disabled label="Frameworks" />
      </Example>
      <Example title="Combobox Multiple Invalid">
        <Many options={FRAMEWORKS} initial={['Next.js']} invalid label="Frameworks" />
      </Example>
      <Example title="Combobox Multiple (No Remove)">
        <Many options={FRAMEWORKS} initial={['Next.js', 'SvelteKit']} showRemove={false} label="Frameworks" />
      </Example>
      <Example title="With Custom Item Rendering">
        <One options={COUNTRIES} placeholder="Search countries..." emptyText="No countries found." label="Country" />
      </Example>
      <Example title="Combobox in Dialog">
        <InDialog />
      </Example>
      <Example title="With Other Inputs">
        <OtherInputs />
      </Example>
    </ExampleWrapper>
  )
}
