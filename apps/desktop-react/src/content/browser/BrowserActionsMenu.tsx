import { useEffect } from 'react'
import { Menu, MenuItem, MenuSection, MenuSeparator } from '../../ui/Menu'
import { NativeMenu, type NativeMenuAction } from '../../ui/NativeMenu'
import { nativeViewBridge } from '../../data/browser-port'
import { useT } from '../../i18n'
import { useQuery } from '../../data/kernel'
import { browserSettingsQuery } from '../../data/browser-settings-source'
import { profileDisplayName } from '../settings/BrowserSettings'
import { insertComposerReference } from '../../composer/references'
import { pageReferenceKind } from '../../references/kinds/page'
import { notify } from '../../services/notify'
import type { BrowserTabRow } from '../../data/browser-source'

export function BrowserActionsMenu({
  tab,
  at,
  onClose,
  onOpenInProfile,
}: {
  tab: BrowserTabRow
  at: { x: number; y: number }
  onClose: () => void
  onOpenInProfile: (profile: string) => void
}) {
  const t = useT()
  const settings = useQuery(browserSettingsQuery)
  useEffect(() => {
    void browserSettingsQuery.ensure()
  }, [])
  const profiles = settings.data?.profiles ?? []
  const others = profiles.filter((profile) => profile.id !== tab.profile)

  const giveToChat = (): void => {
    const ok = insertComposerReference({
      kindId: pageReferenceKind.id,
      ref: pageReferenceKind.draft!.toRef({
        tabId: tab.id,
        ...(tab.title ? { title: tab.title } : {}),
        ...(tab.url ? { url: tab.url } : {}),
      }),
    })
    if (!ok) {
      notify({
        level: 'warn',
        source: 'browser.giveToChat',
        title: t('browser.giveToChatNoComposer'),
      })
    }
  }

  const actions: NativeMenuAction[] = [
    { type: 'item', id: 'give-to-chat', label: t('browser.giveToChat'), enabled: true, onSelect: giveToChat },
    ...(others.length > 0 ? [
      { type: 'separator' as const },
      { type: 'item' as const, id: 'profiles', label: t('browser.profileSection'), enabled: false },
      ...others.map(profile => ({ type: 'item' as const, id: `profile:${profile.id}`,
        label: t('browser.openInProfile', { name: profileDisplayName(profile, t) }), enabled: true,
        onSelect: () => onOpenInProfile(profile.id) })),
    ] : []),
  ]

  if (nativeViewBridge()?.nativePopup) {
    return <NativeMenu x={at.x} y={at.y} items={actions} onClose={onClose} />
  }

  return (
    <Menu x={at.x} y={at.y} onClose={onClose} label={t('browser.actions')}>
      {actions.map((action, index) => action.type === 'separator'
        ? <MenuSeparator key={`separator:${index}`} />
        : !action.enabled
          ? <MenuSection key={action.id}>{action.label}</MenuSection>
          : <MenuItem key={action.id} onClick={() => { onClose(); action.onSelect?.() }}>{action.label}</MenuItem>)}
    </Menu>
  )
}
