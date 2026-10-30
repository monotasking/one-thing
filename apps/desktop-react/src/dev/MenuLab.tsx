import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Archive, Copy, CreditCard, LogOut, Pencil, Scissors, Settings, Share, Trash, User } from '../components/icons'
import { Button } from '../ui/Button'
import { Menu, MenuItem, MenuSection, MenuSeparator, Submenu } from '../ui/Menu'
import { Example, ExampleWrapper } from './VegaExample'

function Dropdown({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const rect = () => ref.current?.getBoundingClientRect() ?? null
  const close = () => setOpen(false)
  return (
    <div ref={ref} style={{ display: 'inline-block' }}>
      <Button variant="outline" size="md" onPointerDown={(event) => event.stopPropagation()} onClick={() => setOpen((was) => !was)}>
        Open
      </Button>
      {open ? (
        <Menu x={rect()?.left ?? 0} y={rect()?.bottom ?? 0} anchor={rect} owner={ref} onClose={close} label={label}>
          {children(close)}
        </Menu>
      ) : null}
    </div>
  )
}

function Checkboxes() {
  const [statusBar, setStatusBar] = useState(true)
  const [activityBar, setActivityBar] = useState(false)
  const [panel, setPanel] = useState(false)
  return (
    <Dropdown label="Appearance">
      {() => (
        <>
          <MenuSection>Appearance</MenuSection>
          <MenuItem checkbox checked={statusBar} onClick={() => setStatusBar((v) => !v)}>
            Status Bar
          </MenuItem>
          <MenuItem checkbox checked={activityBar} disabled onClick={() => setActivityBar((v) => !v)}>
            Activity Bar
          </MenuItem>
          <MenuItem checkbox checked={panel} onClick={() => setPanel((v) => !v)}>
            Panel
          </MenuItem>
        </>
      )}
    </Dropdown>
  )
}

function Radio() {
  const [position, setPosition] = useState('bottom')
  return (
    <Dropdown label="Panel Position">
      {() => (
        <>
          <MenuSection>Panel Position</MenuSection>
          {['top', 'bottom', 'right'].map((value) => (
            <MenuItem key={value} checked={position === value} onClick={() => setPosition(value)}>
              {value[0].toUpperCase() + value.slice(1)}
            </MenuItem>
          ))}
        </>
      )}
    </Dropdown>
  )
}

function Inset() {
  const [bookmarks, setBookmarks] = useState(true)
  const [urls, setUrls] = useState(false)
  return (
    <Dropdown label="Actions">
      {() => (
        <>
          <MenuSection>Actions</MenuSection>
          <MenuItem icon={Copy} onClick={() => {}}>
            Copy
          </MenuItem>
          <MenuItem icon={Scissors} onClick={() => {}}>
            Cut
          </MenuItem>
          <MenuItem inset onClick={() => {}}>
            Paste
          </MenuItem>
          <MenuSeparator />
          <MenuSection inset>Appearance</MenuSection>
          <MenuItem inset checkbox checked={bookmarks} onClick={() => setBookmarks((v) => !v)}>
            Show Bookmarks
          </MenuItem>
          <MenuItem inset checkbox checked={urls} onClick={() => setUrls((v) => !v)}>
            Show Full URLs
          </MenuItem>
        </>
      )}
    </Dropdown>
  )
}

export function MenuLab() {
  return (
    <ExampleWrapper>
      <Example title="Basic">
        <Dropdown label="My Account">
          {(close) => (
            <>
              <MenuSection>My Account</MenuSection>
              <MenuItem onClick={close}>Profile</MenuItem>
              <MenuItem onClick={close}>Billing</MenuItem>
              <MenuItem onClick={close}>Settings</MenuItem>
              <MenuSeparator />
              <MenuItem onClick={close}>GitHub</MenuItem>
              <MenuItem disabled onClick={close}>
                API
              </MenuItem>
              <MenuItem onClick={close}>Support</MenuItem>
            </>
          )}
        </Dropdown>
      </Example>
      <Example title="With Icons">
        <Dropdown label="Account">
          {(close) => (
            <>
              <MenuItem icon={User} onClick={close}>
                Profile
              </MenuItem>
              <MenuItem icon={CreditCard} onClick={close}>
                Billing
              </MenuItem>
              <MenuItem icon={Settings} onClick={close}>
                Settings
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={LogOut} danger onClick={close}>
                Log out
              </MenuItem>
            </>
          )}
        </Dropdown>
      </Example>
      <Example title="With Shortcuts">
        <Dropdown label="My Account">
          {(close) => (
            <>
              <MenuSection>My Account</MenuSection>
              <MenuItem shortcut="⇧⌘P" onClick={close}>
                Profile
              </MenuItem>
              <MenuItem shortcut="⌘B" onClick={close}>
                Billing
              </MenuItem>
              <MenuItem shortcut="⌘S" onClick={close}>
                Settings
              </MenuItem>
              <MenuItem shortcut="⌘K" onClick={close}>
                Shortcuts
              </MenuItem>
              <MenuSeparator />
              <MenuItem shortcut="⇧⌘Q" onClick={close}>
                Log out
              </MenuItem>
            </>
          )}
        </Dropdown>
      </Example>
      <Example title="With Submenu">
        <Dropdown label="Team">
          {(close) => (
            <>
              <MenuItem onClick={close}>Team</MenuItem>
              <Submenu label="Invite users">
                <MenuItem onClick={close}>Email</MenuItem>
                <MenuItem onClick={close}>Message</MenuItem>
                <MenuSeparator />
                <MenuItem onClick={close}>More...</MenuItem>
              </Submenu>
              <MenuItem shortcut="⌘+T" onClick={close}>
                New Team
              </MenuItem>
            </>
          )}
        </Dropdown>
      </Example>
      <Example title="With Checkboxes">
        <Checkboxes />
      </Example>
      <Example title="With Radio Group">
        <Radio />
      </Example>
      <Example title="With Inset">
        <Inset />
      </Example>
      <Example title="With Destructive Items">
        <Dropdown label="Actions">
          {(close) => (
            <>
              <MenuItem icon={Pencil} onClick={close}>
                Edit
              </MenuItem>
              <MenuItem icon={Share} onClick={close}>
                Share
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={Archive} onClick={close}>
                Archive
              </MenuItem>
              <MenuItem icon={Trash} danger onClick={close}>
                Delete
              </MenuItem>
            </>
          )}
        </Dropdown>
      </Example>
    </ExampleWrapper>
  )
}
