import { useRef, useState } from 'react'
import type { MusicPlayerBackend, MusicRuntimeState } from '@shared/ipc/music'
import { CircleUserRound } from '../../components/icons'
import { IconButton } from '../../ui/IconButton'
import { Menu, MenuItem, MenuSeparator } from '../../ui/Menu'
import { useConfirm } from '../../ui/Dialog'
import { musicSetupOp } from '../../data/music-source'
import { useT } from '../../i18n'

export function AccountMenu({ state, onOpenAccount }: { state: MusicRuntimeState; onOpenAccount?: () => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement | null>(null)

  return (
    <>
      <IconButton
        ref={anchor}
        icon={CircleUserRound}
        label={t('music.account.menu')}
        testId="music-account"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((on) => !on)}
      />
      {open && (
        <Menu
          x={0}
          y={0}
          anchor={() => anchor.current?.getBoundingClientRect() ?? null}
          anchorPlace="below-end"
          label={t('music.account.menu')}
          onClose={() => setOpen(false)}
        >
          <AccountMenuItems state={state} onDone={() => setOpen(false)} onOpenAccount={onOpenAccount} />
        </Menu>
      )}
    </>
  )
}

export function AccountMenuItems({
  state,
  onDone,
  onOpenAccount,
}: {
  state: MusicRuntimeState
  onDone: () => void
  onOpenAccount?: () => void
}) {
  const t = useT()
  const confirm = useConfirm()

  const pick = (player: MusicPlayerBackend) => {
    onDone()
    if (player === state.playerBackend) return
    void musicSetupOp('set-player').run({ player })
  }

  return (
    <>
      {onOpenAccount && (
        <>
          <MenuItem
            onClick={() => {
              onDone()
              onOpenAccount()
            }}
          >
            {t('music.account.open')}
          </MenuItem>
          <MenuSeparator />
        </>
      )}
      <MenuItem checked={state.playerBackend === 'mpv'} onClick={() => pick('mpv')}>
        {t('music.account.playHere')}
      </MenuItem>
      <MenuItem checked={state.playerBackend === 'orpheus'} onClick={() => pick('orpheus')}>
        {t('music.account.playInApp')}
      </MenuItem>
      <MenuSeparator />
      
      <MenuItem
        danger
        onClick={() => {
          onDone()
          void confirm({
            title: t('music.account.logoutConfirmTitle'),
            description: t('music.account.logoutConfirmBody'),
            confirmLabel: t('music.account.logout'),
          }).then((yes) => {
            if (yes) void musicSetupOp('logout').run({})
          })
        }}
      >
        {t('music.account.logout')}
      </MenuItem>
    </>
  )
}
