import { useState } from 'react'
import { CircleAlert, Folder } from '../components/icons'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '../ui/Alert'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Field } from '../ui/Field'
import { Input } from '../ui/Input'
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '../ui/Item'
import { Select } from '../ui/Select'
import s from './AlertLab.module.css'
import { Example, ExampleWrapper } from './VegaExample'

const DOCS = 'https://ui.shadcn.com/docs/components/alert'

const FRAMEWORKS = [
  { value: 'next', label: 'Next.js' },
  { value: 'remix', label: 'Remix' },
  { value: 'astro', label: 'Astro' },
  { value: 'nuxt', label: 'Nuxt' },
]

function Icon() {
  return <CircleAlert aria-hidden="true" />
}

function InsideCard() {
  const [name, setName] = useState('')
  const [framework, setFramework] = useState('next')
  return (
    <Card
      className={s.panel}
      pad="lg"
      title="Create project"
      note="Fill in the form below to create a new project."
      notePlacement="below"
    >
      <div className={s.panelBody}>
        <Alert>
          <Icon />
          <AlertTitle>You have reached the limit of 3 free projects.</AlertTitle>
          <AlertDescription>Upgrade to Pro to create unlimited projects.</AlertDescription>
        </Alert>
        <div className={s.fields}>
          <Field label="Name">
            <Input value={name} onValueChange={setName} placeholder="My project" />
          </Field>
          <Field label="Framework">
            <Select options={FRAMEWORKS} value={framework} onChange={setFramework} label="Framework" />
          </Field>
        </div>
        <Item variant="outline">
          <ItemMedia variant="icon">
            <Folder aria-hidden="true" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>Project Alpha</ItemTitle>
            <ItemDescription>Created 2 days ago</ItemDescription>
          </ItemContent>
        </Item>
        <Button variant="primary" size="md" className={s.full}>
          Create project
        </Button>
      </div>
    </Card>
  )
}

export function AlertLab() {
  return (
    <ExampleWrapper single>
      <Example title="Basic">
        <div className={s.stack}>
          <Alert>
            <AlertTitle>Success! Your changes have been saved.</AlertTitle>
          </Alert>
          <Alert>
            <AlertTitle>Success! Your changes have been saved.</AlertTitle>
            <AlertDescription>This is an alert with title and description.</AlertDescription>
          </Alert>
          <Alert>
            <AlertDescription>This one has a description only. No title. No icon.</AlertDescription>
          </Alert>
        </div>
      </Example>
      <Example title="With Icons">
        <div className={s.stack}>
          <Alert>
            <Icon />
            <AlertTitle>
              Let&apos;s try one with icon, title and a <a href={DOCS}>link</a>.
            </AlertTitle>
          </Alert>
          <Alert>
            <Icon />
            <AlertDescription>
              This one has an icon and a description only. No title. <a href={DOCS}>But it has a link</a> and a{' '}
              <a href={DOCS}>second link</a>.
            </AlertDescription>
          </Alert>
          <Alert>
            <Icon />
            <AlertTitle>Success! Your changes have been saved</AlertTitle>
            <AlertDescription>This is an alert with icon, title and description.</AlertDescription>
          </Alert>
          <Alert>
            <Icon />
            <AlertTitle>
              This is a very long alert title that demonstrates how the component handles extended text content and
              potentially wraps across multiple lines
            </AlertTitle>
          </Alert>
          <Alert>
            <Icon />
            <AlertDescription>
              This is a very long alert description that demonstrates how the component handles extended text content
              and potentially wraps across multiple lines
            </AlertDescription>
          </Alert>
          <Alert>
            <Icon />
            <AlertTitle>
              This is an extremely long alert title that spans multiple lines to demonstrate how the component handles
              very lengthy headings while maintaining readability and proper text wrapping behavior
            </AlertTitle>
            <AlertDescription>
              This is an equally long description that contains detailed information about the alert. It shows how the
              component can accommodate extensive content while preserving proper spacing, alignment, and readability
              across different screen sizes and viewport widths. This helps ensure the user experience remains
              consistent regardless of the content length.
            </AlertDescription>
          </Alert>
        </div>
      </Example>
      <Example title="Destructive">
        <div className={s.stack}>
          <Alert variant="destructive">
            <Icon />
            <AlertTitle>Something went wrong!</AlertTitle>
            <AlertDescription>Your session has expired. Please log in again.</AlertDescription>
          </Alert>
          <Alert variant="destructive">
            <Icon />
            <AlertTitle>Unable to process your payment.</AlertTitle>
            <AlertDescription>
              <p>
                Please verify your <a href={DOCS}>billing information</a> and try again.
              </p>
              <ul className={s.list}>
                <li>Check your card details</li>
                <li>Ensure sufficient funds</li>
                <li>Verify billing address</li>
              </ul>
            </AlertDescription>
          </Alert>
        </div>
      </Example>
      <Example title="With Actions">
        <div className={s.stack}>
          <Alert>
            <Icon />
            <AlertTitle>The selected emails have been marked as spam.</AlertTitle>
            <AlertAction>
              <Button variant="primary" size="xs">
                Undo
              </Button>
            </AlertAction>
          </Alert>
          <Alert>
            <Icon />
            <AlertTitle>The selected emails have been marked as spam.</AlertTitle>
            <AlertDescription>
              This is a very long alert title that demonstrates how the component handles extended text content.
            </AlertDescription>
            <AlertAction>
              <Badge variant="secondary">Badge</Badge>
            </AlertAction>
          </Alert>
        </div>
      </Example>
      <Example title="Inside Card">
        <InsideCard />
      </Example>
    </ExampleWrapper>
  )
}
