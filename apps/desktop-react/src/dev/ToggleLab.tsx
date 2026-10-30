import { useState } from 'react'
import { ArrowDown, ArrowUp, Bold, Bookmark, Heart, Italic, Star, TrendingUp, Underline } from '../components/icons'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { IconButton } from '../ui/IconButton'
import { Input } from '../ui/Input'
import { Select } from '../ui/Select'
import { Toggle } from '../ui/Toggle'
import { ToggleGroup, ToggleGroupItem } from '../ui/ToggleGroup'
import s from './ToggleLab.module.css'
import { Example, ExampleWrapper } from './VegaExample'

export function ToggleLab() {
  return (
    <ExampleWrapper>
      <Example title="Basic">
        <div className={s.wrap}>
          <Toggle aria-label="Toggle bold" defaultPressed>
            <Bold />
          </Toggle>
          <Toggle aria-label="Toggle italic">
            <Italic />
          </Toggle>
          <Toggle aria-label="Toggle underline">
            <Underline />
          </Toggle>
        </div>
      </Example>
      <Example title="Outline">
        <div className={s.wrap}>
          <Toggle variant="outline" aria-label="Toggle italic">
            <Italic data-icon="inline-start" />
            Italic
          </Toggle>
          <Toggle variant="outline" aria-label="Toggle bold">
            <Bold data-icon="inline-start" />
            Bold
          </Toggle>
        </div>
      </Example>
      <Example title="Sizes">
        <div className={s.wrap}>
          <Toggle variant="outline" aria-label="Toggle small" size="sm">
            Small
          </Toggle>
          <Toggle variant="outline" aria-label="Toggle default" size="md">
            Default
          </Toggle>
          <Toggle variant="outline" aria-label="Toggle large" size="lg">
            Large
          </Toggle>
        </div>
      </Example>
      <Example title="With Button Text">
        <div className={s.rows}>
          <div className={s.row}>
            <Button size="sm" variant="outline">
              Button
            </Button>
            <Toggle variant="outline" aria-label="Toggle sm" size="sm">
              Toggle
            </Toggle>
          </div>
          <div className={s.row}>
            <Button size="md" variant="outline">
              Button
            </Button>
            <Toggle variant="outline" aria-label="Toggle default" size="md">
              Toggle
            </Toggle>
          </div>
        </div>
      </Example>
      <Example title="With Button Icon">
        <div className={s.rows}>
          <div className={s.row}>
            <IconButton icon={Bold} label="Bold" size="sm" />
            <Toggle variant="outline" aria-label="Toggle sm icon" size="sm">
              <Bold />
            </Toggle>
          </div>
          <div className={s.row}>
            <IconButton icon={Italic} label="Italic" size="md" />
            <Toggle variant="outline" aria-label="Toggle default icon" size="md">
              <Italic />
            </Toggle>
          </div>
          <div className={s.row}>
            <IconButton icon={Underline} label="Underline" size="lg" />
            <Toggle variant="outline" aria-label="Toggle lg icon" size="lg">
              <Underline />
            </Toggle>
          </div>
        </div>
      </Example>
      <Example title="With Button Icon + Text">
        <div className={s.rows}>
          <div className={s.row}>
            <Button size="sm" variant="outline">
              <Bold />
              Button
            </Button>
            <Toggle variant="outline" aria-label="Toggle sm icon text" size="sm">
              <Bold data-icon="inline-start" />
              Toggle
            </Toggle>
          </div>
          <div className={s.row}>
            <Button size="md" variant="outline">
              <Italic />
              Button
            </Button>
            <Toggle variant="outline" aria-label="Toggle default icon text" size="md">
              <Italic data-icon="inline-start" />
              Toggle
            </Toggle>
          </div>
        </div>
      </Example>
      <Example title="Disabled">
        <div className={s.wrap}>
          <Toggle aria-label="Toggle disabled" disabled>
            Disabled
          </Toggle>
          <Toggle variant="outline" aria-label="Toggle disabled outline" disabled>
            Disabled
          </Toggle>
        </div>
      </Example>
      <Example title="With Icon">
        <div className={s.wrap}>
          <Toggle aria-label="Toggle bookmark" defaultPressed className={s.filled}>
            <Bookmark />
          </Toggle>
          <Toggle variant="outline" aria-label="Toggle bookmark outline" className={s.filled}>
            <Bookmark data-icon="inline-start" />
            Bookmark
          </Toggle>
        </div>
      </Example>
    </ExampleWrapper>
  )
}

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'archived', label: 'Archived' },
]

const POSITIONS = ['Top', 'Bottom', 'Left', 'Right']

function WithInputAndSelect() {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  return (
    <div className={s.row}>
      <Input value={query} onValueChange={setQuery} placeholder="Search..." aria-label="Search" className={s.search} />
      <Select options={FILTERS} value={filter} onChange={setFilter} label="Filter" className={s.select} />
      <ToggleGroup type="single" defaultValue="grid" variant="outline">
        <ToggleGroupItem value="grid" aria-label="Grid view">
          Grid
        </ToggleGroupItem>
        <ToggleGroupItem value="list" aria-label="List view">
          List
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  )
}

function FontWeight() {
  const [weight, setWeight] = useState('normal')
  const weights = [
    { value: 'light', label: 'Light', cls: s.light },
    { value: 'normal', label: 'Normal', cls: s.normal },
    { value: 'medium', label: 'Medium', cls: s.medium },
    { value: 'bold', label: 'Bold', cls: s.bold },
  ]
  return (
    <Field label="Font Weight">
      <ToggleGroup type="single" value={weight} onValueChange={setWeight} variant="outline" spacing={2} size="lg">
        {weights.map((w) => (
          <ToggleGroupItem key={w.value} value={w.value} aria-label={w.label} className={s.weight}>
            <span className={`${s.weightSample} ${w.cls}`}>Aa</span>
            <span className={s.weightName}>{w.label}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </Field>
  )
}

function Formatting({ size, variant, spacing, vertical }: { size?: 'sm'; variant?: 'outline'; spacing?: number; vertical?: boolean }) {
  return (
    <ToggleGroup type="multiple" size={size} variant={variant} spacing={spacing} orientation={vertical ? 'vertical' : 'horizontal'}>
      <ToggleGroupItem value="bold" aria-label="Toggle bold">
        <Bold />
      </ToggleGroupItem>
      <ToggleGroupItem value="italic" aria-label="Toggle italic">
        <Italic />
      </ToggleGroupItem>
      <ToggleGroupItem value="underline" aria-label="Toggle underline">
        <Underline />
      </ToggleGroupItem>
    </ToggleGroup>
  )
}

export function ToggleGroupLab() {
  return (
    <ExampleWrapper>
      <Example title="Basic">
        <Formatting spacing={1} />
      </Example>
      <Example title="Outline">
        <ToggleGroup variant="outline" type="single" defaultValue="all">
          <ToggleGroupItem value="all" aria-label="Toggle all">
            All
          </ToggleGroupItem>
          <ToggleGroupItem value="missed" aria-label="Toggle missed">
            Missed
          </ToggleGroupItem>
        </ToggleGroup>
      </Example>
      <Example title="Outline With Icons">
        <Formatting variant="outline" size="sm" />
      </Example>
      <Example title="Sizes">
        <div className={s.rows}>
          {(['sm', 'md'] as const).map((size) => (
            <ToggleGroup key={size} type="single" size={size} defaultValue="top" variant="outline">
              {POSITIONS.map((p) => (
                <ToggleGroupItem key={p} value={p.toLowerCase()} aria-label={`Toggle ${p.toLowerCase()}`}>
                  {p}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          ))}
        </div>
      </Example>
      <Example title="With Spacing">
        <ToggleGroup type="single" size="sm" defaultValue="top" spacing={2}>
          {POSITIONS.map((p) => (
            <ToggleGroupItem key={p} value={p.toLowerCase()} aria-label={`Toggle ${p.toLowerCase()}`}>
              {p}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Example>
      <Example title="With Icons">
        <ToggleGroup type="multiple" variant="outline" spacing={1} size="sm">
          <ToggleGroupItem value="star" aria-label="Toggle star" className={s.bare}>
            <Star data-icon="inline-start" />
            Star
          </ToggleGroupItem>
          <ToggleGroupItem value="heart" aria-label="Toggle heart" className={s.bare}>
            <Heart data-icon="inline-start" />
            Heart
          </ToggleGroupItem>
          <ToggleGroupItem value="bookmark" aria-label="Toggle bookmark" className={s.bare}>
            <Bookmark data-icon="inline-start" />
            Bookmark
          </ToggleGroupItem>
        </ToggleGroup>
      </Example>
      <Example title="Filter">
        <ToggleGroup type="single" defaultValue="all" variant="outline" size="sm">
          {['All', 'Active', 'Completed', 'Archived'].map((v) => (
            <ToggleGroupItem key={v} value={v.toLowerCase()} aria-label={v}>
              {v}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Example>
      <Example title="Date Range">
        <ToggleGroup type="single" defaultValue="today" variant="outline" size="sm" spacing={2}>
          {[
            ['today', 'Today'],
            ['week', 'This Week'],
            ['month', 'This Month'],
            ['year', 'This Year'],
          ].map(([v, label]) => (
            <ToggleGroupItem key={v} value={v} aria-label={label}>
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Example>
      <Example title="Sort">
        <ToggleGroup type="single" defaultValue="newest" variant="outline" size="sm">
          <ToggleGroupItem value="newest" aria-label="Newest">
            <ArrowDown data-icon="inline-start" />
            Newest
          </ToggleGroupItem>
          <ToggleGroupItem value="oldest" aria-label="Oldest">
            <ArrowUp data-icon="inline-start" />
            Oldest
          </ToggleGroupItem>
          <ToggleGroupItem value="popular" aria-label="Popular">
            <TrendingUp data-icon="inline-start" />
            Popular
          </ToggleGroupItem>
        </ToggleGroup>
      </Example>
      <Example title="With Input and Select">
        <WithInputAndSelect />
      </Example>
      <Example title="Vertical">
        <Formatting spacing={2} vertical />
      </Example>
      <Example title="Vertical Outline">
        <ToggleGroup variant="outline" type="single" defaultValue="all" orientation="vertical" size="sm">
          {['All', 'Active', 'Completed', 'Archived'].map((v) => (
            <ToggleGroupItem key={v} value={v.toLowerCase()} aria-label={`Toggle ${v.toLowerCase()}`}>
              {v}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Example>
      <Example title="Vertical Outline With Icons">
        <Formatting variant="outline" size="sm" vertical />
      </Example>
      <Example title="Vertical With Spacing">
        <ToggleGroup type="single" size="sm" defaultValue="top" orientation="vertical" spacing={2}>
          {POSITIONS.map((p) => (
            <ToggleGroupItem key={p} value={p.toLowerCase()} aria-label={`Toggle ${p.toLowerCase()}`}>
              {p}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Example>
      <Example title="Font Weight Selector">
        <FontWeight />
      </Example>
    </ExampleWrapper>
  )
}
