import { useState } from 'react'
import type { ReactNode } from 'react'
import { Bluetooth, Trash2 } from '../components/icons'
import { AlertDialog } from '../ui/AlertDialog'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Field, useFieldControlProps } from '../ui/Field'
import { Input } from '../ui/Input'
import s from './DialogLab.module.css'
import { Example, ExampleWrapper } from './VegaExample'

function Opener({ label, render }: { label: string; render: (close: () => void, open: boolean) => ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" size="md" onClick={() => setOpen(true)}>
        {label}
      </Button>
      {render(() => setOpen(false), open)}
    </>
  )
}

function Text({ initial }: { initial: string }) {
  const field = useFieldControlProps()
  const [value, setValue] = useState(initial)
  return <Input {...field} value={value} onValueChange={setValue} />
}

function Confirm({ size, media, title, body, cancel, action, danger }: {
  size?: 'default' | 'sm'
  media?: ReactNode
  title: string
  body: string
  cancel: string
  action: string
  danger?: boolean
}) {
  return (
    <Opener
      label={size === 'sm' ? (media ? 'Small (Media)' : 'Small') : media ? 'Default (Media)' : danger ? 'Delete Chat' : 'Default'}
      render={(close, open) => (
        <AlertDialog
          open={open}
          onClose={close}
          size={size}
          media={media}
          title={title}
          description={body}
          footer={
            <>
              <Button variant={danger ? 'ghost' : 'outline'} size="md" onClick={close}>
                {cancel}
              </Button>
              <Button variant={danger ? 'danger' : 'primary'} size="md" onClick={close}>
                {action}
              </Button>
            </>
          }
        />
      )}
    />
  )
}

const SURE = 'This action cannot be undone. This will permanently delete your account and remove your data from our servers.'
const USB = 'Do you want to allow the USB accessory to connect to this device?'

export function DialogLab() {
  return (
    <ExampleWrapper>
      <Example title="With Form">
        <Opener
          label="Edit Profile"
          render={(close, open) => (
            <Dialog
              open={open}
              onClose={close}
              title="Edit profile"
              description="Make changes to your profile here. Click save when you're done."
              footer={
                <>
                  <Button variant="outline" size="md" onClick={close}>
                    Cancel
                  </Button>
                  <Button variant="primary" size="md" onClick={close}>
                    Save changes
                  </Button>
                </>
              }
            >
              <div className={s.stack}>
                <Field label="Name">
                  <Text initial="Pedro Duarte" />
                </Field>
                <Field label="Username">
                  <Text initial="@peduarte" />
                </Field>
              </div>
            </Dialog>
          )}
        />
      </Example>
      <Example title="No Close Button">
        <Opener
          label="No Close Button"
          render={(close, open) => (
            <Dialog
              open={open}
              onClose={close}
              showClose={false}
              title="No Close Button"
              description="This dialog doesn't have a close button in the top-right corner."
            />
          )}
        />
      </Example>
      <Example title="Basic">
        <Confirm title="Are you absolutely sure?" body={SURE} cancel="Cancel" action="Continue" />
      </Example>
      <Example title="Small">
        <Confirm size="sm" title="Allow accessory to connect?" body={USB} cancel="Don't allow" action="Allow" />
      </Example>
      <Example title="With Media">
        <Confirm media={<Bluetooth />} title="Are you absolutely sure?" body={SURE} cancel="Cancel" action="Continue" />
      </Example>
      <Example title="Small With Media">
        <Confirm size="sm" media={<Bluetooth />} title="Allow accessory to connect?" body={USB} cancel="Don't allow" action="Allow" />
      </Example>
      <Example title="Destructive">
        <Confirm
          danger
          media={<Trash2 />}
          size="sm"
          title="Delete chat?"
          body="This will permanently delete this chat conversation."
          cancel="Cancel"
          action="Delete"
        />
      </Example>
    </ExampleWrapper>
  )
}
