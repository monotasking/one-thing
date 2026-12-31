import { useCallback, useRef, useState } from 'react'
import { ArrowDownUp } from '../../components/icons'
import { useT, type MessageKey } from '../../i18n'
import { IconButton } from '../../ui/IconButton'
import { Menu, MenuItem } from '../../ui/Menu'
import { CODING_ORDERS, type CodingOrder } from '../sidebar-model'
import { useSessionSidebarUi } from '../sidebar-store'

const ORDER_LABEL: Readonly<Record<CodingOrder, MessageKey>> = {
  dir: 'sessionSidebar.orderByDir',
  activity: 'sessionSidebar.orderByActivity',
}

export function CodingOrderMenu() {
  const t = useT()
  const order = useSessionSidebarUi((st) => st.codingOrder)
  const [open, setOpen] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const anchor = useCallback(() => buttonRef.current?.getBoundingClientRect() ?? null, [])
  const close = useCallback(() => setOpen(false), [])
  return (
    <>
      <IconButton
        ref={buttonRef}
        icon={ArrowDownUp}
        size="sm"
        label={t('sessionSidebar.order')}
        testId="session-sidebar-order"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((shown) => !shown)}
      />
      {open && (
        <Menu x={0} y={0} anchor={anchor} anchorPlace="below-end" owner={buttonRef} label={t('sessionSidebar.order')} onClose={close}>
          {CODING_ORDERS.map((one) => (
            <MenuItem
              key={one}
              checked={one === order}
              testId={`session-sidebar-order-${one}`}
              onClick={() => {
                close()
                useSessionSidebarUi.getState().setCodingOrder(one)
              }}
            >
              {t(ORDER_LABEL[one])}
            </MenuItem>
          ))}
        </Menu>
      )}
    </>
  )
}
