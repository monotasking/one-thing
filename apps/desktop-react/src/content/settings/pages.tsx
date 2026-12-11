import { GeneralPage } from './GeneralPage'
import { AppearancePage } from './AppearancePage'
import { DockPage } from './DockPage'
import { OpenPage } from './OpenPage'
import { BrowserSettings } from './BrowserSettings'
import { NetworkSettings } from './NetworkSettings'
import { SearchSettings } from './SearchSettings'
import { SearchStorage } from './SearchStorage'
import { NotesSettings } from './NotesSettings'
import { PermissionGrants } from './PermissionGrants'
import { PetSettings } from './PetSettings'
import { AgentsSettings } from './AgentsSettings'
import { ConnectorsSettings } from './ConnectorsSettings'
import { CredentialsSettings } from './CredentialsSettings'
import { ExtensionsPage } from './ExtensionsPage'
import { UsagePage } from './UsagePage'
import { Section } from './Section'
import { KeymapSettings } from '../KeymapSettings'
import { ModelServicesPage } from '../../providers/components/ModelServicesPanel'
import type { ReactNode } from 'react'
import { LEGACY_RPC, type BackendHas } from '../../platform/backend-capabilities'
import type { MessageKey } from '../../i18n'

export type SettingsPageId =
  | 'general'
  | 'pet'
  | 'models'
  | 'extensions'
  | 'agents'
  | 'connectors'
  | 'appearance'
  | 'dock'
  | 'open'
  | 'search'
  | 'notes'
  | 'browser'
  | 'network'
  | 'permissions'
  | 'usage'
  | 'workspace'
  | 'keymap'

export interface SettingsPageSpec {
  id: SettingsPageId
  titleKey: MessageKey
  layout: 'form' | 'fill'
  render: () => ReactNode
  requires?: string
  nextOnly?: true
}

export const SETTINGS_PAGES: readonly SettingsPageSpec[] = [
  { id: 'general', titleKey: 'settings.sectionGeneral', layout: 'form', render: () => <GeneralPage /> },
  { id: 'pet', titleKey: 'settings.pagePet', layout: 'form', render: () => <PetSettings />, requires: LEGACY_RPC },
  { id: 'models', titleKey: 'item.providers', layout: 'fill', render: () => <ModelServicesPage />, requires: 'models' },
  { id: 'extensions', titleKey: 'settings.pageExtensions', layout: 'form', render: () => <ExtensionsPage />, requires: 'extensions', nextOnly: true },
  { id: 'agents', titleKey: 'settings.pageAgents', layout: 'fill', render: () => <AgentsSettings />, requires: LEGACY_RPC },
  { id: 'connectors', titleKey: 'settings.pageConnectors', layout: 'form', render: () => <ConnectorsSettings />, requires: 'mcp' },
  { id: 'appearance', titleKey: 'settings.pageAppearance', layout: 'form', render: () => <AppearancePage /> },
  { id: 'dock', titleKey: 'settings.sectionDock', layout: 'form', render: () => <DockPage /> },
  { id: 'open', titleKey: 'dock.openWith', layout: 'form', render: () => <OpenPage /> },
  {
    id: 'search',
    titleKey: 'settings.sectionSearch',
    layout: 'form',
    requires: LEGACY_RPC,
    render: () => (
      <>
        <Section titleKey="settings.sectionSearch">
          <SearchSettings />
        </Section>
        <Section titleKey="search.storageTitle">
          <SearchStorage />
        </Section>
      </>
    ),
  },
  { id: 'notes', titleKey: 'settings.pageNotes', layout: 'form', render: () => <NotesSettings />, requires: LEGACY_RPC },
  {
    id: 'browser',
    titleKey: 'settings.sectionBrowser',
    layout: 'form',
    requires: LEGACY_RPC,
    render: () => (
      <Section titleKey="settings.sectionBrowser">
        <BrowserSettings />
      </Section>
    ),
  },
  {
    id: 'network',
    titleKey: 'settings.sectionNetwork',
    layout: 'form',
    requires: 'proxy',
    render: () => (
      <Section titleKey="settings.sectionNetwork">
        <NetworkSettings />
      </Section>
    ),
  },
  { id: 'permissions', titleKey: 'settings.sectionPermissions', layout: 'form', render: () => <PermissionGrants />, requires: 'settings' },
  { id: 'usage', titleKey: 'settings.pageUsage', layout: 'form', render: () => <UsagePage />, requires: 'cost', nextOnly: true },
  {
    id: 'workspace',
    titleKey: 'item.workspace',
    layout: 'form',
    requires: 'credentials',
    render: () => (
      <Section titleKey="item.workspace">
        <CredentialsSettings />
      </Section>
    ),
  },
  {
    id: 'keymap',
    titleKey: 'settings.sectionKeymap',
    layout: 'form',
    render: () => (
      <Section titleKey="settings.sectionKeymap">
        <KeymapSettings />
      </Section>
    ),
  },
]

export const DEFAULT_SETTINGS_PAGE: SettingsPageId = 'general'

export function isSettingsPageId(value: unknown): value is SettingsPageId {
  return typeof value === 'string' && SETTINGS_PAGES.some((page) => page.id === value)
}

export function settingsPageOf(id: SettingsPageId, has: BackendHas = () => true): SettingsPageSpec {
  const page = SETTINGS_PAGES.find((one) => one.id === id)
  return page && settingsPageShown(page, has) ? page : SETTINGS_PAGES[0]!
}

export function settingsPageShown(page: SettingsPageSpec, has: BackendHas): boolean {
  return has(page.requires, page.nextOnly)
}
