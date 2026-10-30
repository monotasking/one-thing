import { useState } from 'react'
import { ArrowUpRight, CircleDashed, Folder, Plus } from '../components/icons'
import { Button } from '../ui/Button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '../ui/Empty'
import { Input } from '../ui/Input'
import { Kbd } from '../ui/Kbd'
import s from './EmptyLab.module.css'
import { Example, ExampleWrapper } from './VegaExample'

function LearnMore() {
  return (
    <Button variant="link" size="md" className={s.mutedLink}>
      Learn more <ArrowUpRight aria-hidden="true" />
    </Button>
  )
}

function SearchPages() {
  const [value, setValue] = useState('')
  return (
    <Input
      value={value}
      onValueChange={setValue}
      className={s.search}
      placeholder="Try searching for pages..."
      aria-label="Search pages"
      prefix={<CircleDashed aria-hidden="true" />}
      suffix={<Kbd>/</Kbd>}
    />
  )
}

export function EmptyLab() {
  return (
    <ExampleWrapper single>
      <Example title="Basic">
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No projects yet</EmptyTitle>
            <EmptyDescription>
              You haven&apos;t created any projects yet. Get started by creating your first project.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <div className={s.row}>
              <Button variant="primary" size="md">Create project</Button>
              <Button variant="outline" size="md">Import project</Button>
            </div>
            <LearnMore />
          </EmptyContent>
        </Empty>
      </Example>
      <Example title="With Muted Background">
        <Empty variant="muted">
          <EmptyHeader>
            <EmptyTitle>No results found</EmptyTitle>
            <EmptyDescription>No results found for your search. Try adjusting your search terms.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="primary" size="md">Try again</Button>
            <LearnMore />
          </EmptyContent>
        </Empty>
      </Example>
      <Example title="With Border">
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyTitle>404 - Not Found</EmptyTitle>
            <EmptyDescription>
              The page you&apos;re looking for doesn&apos;t exist. Try searching for what you need below.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <SearchPages />
            <EmptyDescription>
              Need help? <a href="https://ui.shadcn.com/docs/components/empty">Contact support</a>
            </EmptyDescription>
          </EmptyContent>
        </Empty>
      </Example>
      <Example title="With Icon">
        <Empty variant="outline">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Folder aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>Nothing to see here</EmptyTitle>
            <EmptyDescription>
              No posts have been created yet. Get started by <a href="https://ui.shadcn.com/docs/components/empty">creating your first post</a>.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" size="md">
              <Plus aria-hidden="true" />
              New Post
            </Button>
          </EmptyContent>
        </Empty>
      </Example>
      <Example title="With Muted Background Alt">
        <Empty variant="muted">
          <EmptyHeader>
            <EmptyTitle>404 - Not Found</EmptyTitle>
            <EmptyDescription>
              The page you&apos;re looking for doesn&apos;t exist. Try searching for what you need below.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <SearchPages />
            <EmptyDescription>
              Need help? <a href="https://ui.shadcn.com/docs/components/empty">Contact support</a>
            </EmptyDescription>
          </EmptyContent>
        </Empty>
      </Example>
      <Example title="In Card">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Folder aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>No projects yet</EmptyTitle>
            <EmptyDescription>
              You haven&apos;t created any projects yet. Get started by creating your first project.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <div className={s.row}>
              <Button variant="primary" size="md">Create project</Button>
              <Button variant="outline" size="md">Import project</Button>
            </div>
            <LearnMore />
          </EmptyContent>
        </Empty>
      </Example>
    </ExampleWrapper>
  )
}
