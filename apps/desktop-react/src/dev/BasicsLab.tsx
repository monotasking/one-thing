import { useState } from 'react'
import { ArrowUpRight, Bookmark, CircleAlert, Plus } from '../components/icons'
import { Badge } from '../ui/Badge'
import type { BadgeVariant } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Kbd, KbdGroup } from '../ui/Kbd'
import { Switch } from '../ui/Switch'
import { Tooltip } from '../ui/Tooltip'
import s from './BasicsLab.module.css'
import { Example, ExampleWrapper } from './VegaExample'

type Variant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'link'
const VARIANTS: Array<[Variant, string]> = [
  ['primary', 'Default'],
  ['secondary', 'Secondary'],
  ['outline', 'Outline'],
  ['ghost', 'Ghost'],
  ['danger', 'Destructive'],
  ['link', 'Link'],
]
const SIZES = ['xs', 'sm', 'md', 'lg'] as const
const BADGES: BadgeVariant[] = ['default', 'secondary', 'destructive', 'outline', 'ghost', 'link']

function Switches() {
  const [a, setA] = useState(true)
  const [b, setB] = useState(false)
  return (
    <div className={s.row}>
      <Switch checked={a} onChange={setA} label="Default" />
      <Switch checked={b} onChange={setB} label="Default off" />
      <Switch size="sm" checked={a} onChange={setA} label="Small" />
      <Switch size="sm" checked={b} onChange={setB} label="Small off" />
      <Switch checked disabled onChange={() => {}} label="Disabled" />
    </div>
  )
}

export function BasicsLab() {
  return (
    <ExampleWrapper>
      <Example title="Variants & Sizes">
        <div className={s.rows}>
          {SIZES.map((size) => (
            <div key={size} className={s.row}>
              {VARIANTS.map(([variant, label]) => (
                <Button key={variant} size={size} variant={variant}>
                  {label}
                </Button>
              ))}
            </div>
          ))}
        </div>
      </Example>
      <Example title="Icon Left / Right">
        <div className={s.rows}>
          {SIZES.map((size) => (
            <div key={size} className={s.row}>
              <Button size={size} variant="outline">
                <Plus data-icon="inline-start" />
                Add
              </Button>
              <Button size={size} variant="outline">
                Next
                <ArrowUpRight data-icon="inline-end" />
              </Button>
            </div>
          ))}
        </div>
      </Example>
      <Example title="Icon Only">
        <div className={s.row}>
          {SIZES.map((size) => (
            <Button key={size} size={size} variant="outline" iconOnly aria-label={`Add ${size}`}>
              <Plus />
            </Button>
          ))}
        </div>
      </Example>
      <Example title="Badge Variants">
        <div className={s.rows}>
          <div className={s.row}>
            {BADGES.map((variant) => (
              <Badge key={variant} variant={variant}>
                {variant[0].toUpperCase() + variant.slice(1)}
              </Badge>
            ))}
          </div>
          <div className={s.row}>
            <Badge variant="secondary">
              <CircleAlert data-icon="inline-start" />
              Verified
            </Badge>
            <Badge variant="outline">
              <Bookmark data-icon="inline-start" />
              Bookmark
            </Badge>
          </div>
        </div>
      </Example>
      <Example title="Switch">
        <Switches />
      </Example>
      <Example title="Kbd">
        <div className={s.rows}>
          <div className={s.row}>
            <Kbd>⌘</Kbd>
            <Kbd>⇧</Kbd>
            <Kbd>⌥</Kbd>
            <Kbd>⌃</Kbd>
          </div>
          <div className={s.row}>
            <KbdGroup>
              <Kbd>Ctrl</Kbd>
              <span>+</span>
              <Kbd>B</Kbd>
            </KbdGroup>
          </div>
        </div>
      </Example>
      <Example title="Tooltip">
        <div className={s.row}>
          <Tooltip content="Add to library">
            <Button variant="outline" size="md">
              Hover
            </Button>
          </Tooltip>
          <Tooltip
            content={
              <>
                Save Changes <Kbd>S</Kbd>
              </>
            }
          >
            <Button variant="outline" size="md">
              With Kbd
            </Button>
          </Tooltip>
        </div>
      </Example>
    </ExampleWrapper>
  )
}
