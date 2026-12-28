import { useRef, useState, type ReactNode } from 'react'
import { Ellipsis } from '../../components/icons'
import { IconButton } from '../../ui/IconButton'
import { Menu } from '../../ui/Menu'

export function MoreMenu({ label, disabled, size = 'md', testId, children }: { label: string; disabled?: boolean; size?: 'sm' | 'md'; testId?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const close = () => setOpen(false)
  const rect = () => anchor.current?.getBoundingClientRect() ?? null
  return (
    <>
      <IconButton
        ref={anchor}
        icon={Ellipsis}
        size={size}
        label={label}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        testId={testId}
        onClick={() => setOpen((was) => !was)}
      />
      {open ? (
        <Menu x={rect()?.left ?? 0} y={rect()?.bottom ?? 0} anchor={rect} anchorPlace="below-end" owner={anchor} label={label} onClose={close}>
          {children(close)}
        </Menu>
      ) : null}
    </>
  )
}
