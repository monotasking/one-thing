import { useState } from 'react'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Field, useFieldControlProps } from '../ui/Field'
import { Input } from '../ui/Input'
import s from './CardLab.module.css'
import { Example, ExampleWrapper } from './VegaExample'

function Text({ type, placeholder }: { type?: string; placeholder?: string }) {
  const field = useFieldControlProps()
  const [value, setValue] = useState('')
  return <Input {...field} type={type} value={value} onValueChange={setValue} placeholder={placeholder} />
}

function Sized({ size }: { size: 'sm' | 'md' }) {
  return (
    <Card
      className={s.panel}
      size={size}
      title={size === 'md' ? 'Default Card' : 'Small Card'}
      note={size === 'md' ? 'This card uses the default size variant.' : 'This card uses the small size variant.'}
      notePlacement="below"
    >
      <p>
        {size === 'md'
          ? 'The card component supports a size prop that defaults to "default" for standard spacing and sizing.'
          : 'The card component supports a size prop that can be set to "sm" for a more compact appearance.'}
      </p>
      <Button variant="outline" size={size === 'md' ? 'md' : 'sm'} className={s.full}>
        Action
      </Button>
    </Card>
  )
}

export function CardLab() {
  return (
    <ExampleWrapper>
      <Example title="Login">
        <Card
          className={s.panel}
          size="md"
          title="Login to your account"
          note="Enter your email below to login to your account"
          notePlacement="below"
          actions={
            <Button variant="link" size="md">
              Sign Up
            </Button>
          }
        >
          <div className={s.stack}>
            <Field label="Email">
              <Text type="email" placeholder="m@example.com" />
            </Field>
            <Field label="Password">
              <Text type="password" />
            </Field>
            <Button variant="primary" size="md" className={s.full}>
              Login
            </Button>
          </div>
        </Card>
      </Example>
      <Example title="Default Size">
        <Sized size="md" />
      </Example>
      <Example title="Small Size">
        <Sized size="sm" />
      </Example>
    </ExampleWrapper>
  )
}
