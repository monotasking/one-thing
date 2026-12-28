import { GeneralPage } from './GeneralPage'
import { AppearancePage } from './AppearancePage'
import { OpenPage } from './OpenPage'
import { BrowserSettings } from './BrowserSettings'
import { SearchSettings } from './SearchSettings'
import { SearchStorage } from './SearchStorage'
import { NotesSettings } from './NotesSettings'
import { PermissionGrants } from './PermissionGrants'
import { PetSettings } from './PetSettings'
import { AgentsSettings } from './AgentsSettings'
import { ComputerSettings } from './ComputerSettings'
import { ConnectorsSettings } from './ConnectorsSettings'
import { ExtensionsPage } from './ExtensionsPage'
import { UsagePage } from './UsagePage'
import { Section } from './Section'
import { KeymapSettings } from '../KeymapSettings'
import { ModelServicesPage } from '../../providers/components/ModelServicesPanel'
import type { ReactNode } from 'react'
import { Blocks, Boxes, ChartColumn, FileText, Globe, Keyboard, MousePointerClick, Palette, PanelsTopLeft, Plug, Search, ShieldCheck, Settings, Smile, Users, type LucideIcon } from '../../components/icons'
import { LEGACY_RPC, type BackendHas } from '../../platform/backend-capabilities'
import type { MessageKey } from '../../i18n'

export type SettingsPageId =
  | 'general'
  | 'pet'
  | 'models'
  | 'extensions'
  | 'agents'
  | 'connectors'
  | 'computer'
  | 'appearance'
  | 'open'
  | 'search'
  | 'notes'
  | 'browser'
  | 'permissions'
  | 'usage'
  | 'keymap'

export const SETTINGS_PAGE_GROUPS = ['app', 'ai', 'records', 'legacy'] as const
export type SettingsPageGroup = (typeof SETTINGS_PAGE_GROUPS)[number]

export interface SettingsPageSpec {
  id: SettingsPageId
  titleKey: MessageKey
  group: SettingsPageGroup
  icon: LucideIcon
  layout: 'column' | 'fill' | 'form'
  render: () => ReactNode
  requires?: string
  nextOnly?: true
}

export const SETTINGS_PAGES: readonly SettingsPageSpec[] = [
  { id: 'general', titleKey: 'settings.sectionGeneral', group: 'app', icon: Settings, layout: 'column', render: () => <GeneralPage /> },
  { id: 'appearance', titleKey: 'settings.pageAppearance', group: 'app', icon: Palette, layout: 'column', render: () => <AppearancePage /> },
  { id: 'open', titleKey: 'settings.pageLayout', group: 'app', icon: PanelsTopLeft, layout: 'column', render: () => <OpenPage /> },
  { id: 'keymap', titleKey: 'settings.sectionKeymap', group: 'app', icon: Keyboard, layout: 'column', render: () => <KeymapSettings /> },
  { id: 'models', titleKey: 'item.providers', group: 'ai', icon: Boxes, layout: 'fill', render: () => <ModelServicesPage />, requires: 'models' },
  { id: 'connectors', titleKey: 'settings.pageConnectors', group: 'ai', icon: Plug, layout: 'fill', render: () => <ConnectorsSettings />, requires: 'mcp' },
  { id: 'computer', titleKey: 'settings.pageComputer', group: 'ai', icon: MousePointerClick, layout: 'column', render: () => <ComputerSettings />, requires: 'computer', nextOnly: true },
  { id: 'extensions', titleKey: 'settings.pageExtensions', group: 'ai', icon: Blocks, layout: 'fill', render: () => <ExtensionsPage />, requires: 'extensions', nextOnly: true },
  { id: 'permissions', titleKey: 'settings.pagePermissions', group: 'records', icon: ShieldCheck, layout: 'column', render: () => <PermissionGrants />, requires: 'settings' },
  { id: 'usage', titleKey: 'settings.pageUsage', group: 'records', icon: ChartColumn, layout: 'column', render: () => <UsagePage />, requires: 'cost', nextOnly: true },
  { id: 'pet', titleKey: 'settings.pagePet', group: 'legacy', icon: Smile, layout: 'form', render: () => <PetSettings />, requires: LEGACY_RPC },
  { id: 'agents', titleKey: 'settings.pageAgents', group: 'legacy', icon: Users, layout: 'fill', render: () => <AgentsSettings />, requires: LEGACY_RPC },
  {
    id: 'search',
    titleKey: 'settings.sectionSearch',
    group: 'legacy',
    icon: Search,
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
  { id: 'notes', titleKey: 'settings.pageNotes', group: 'legacy', icon: FileText, layout: 'form', render: () => <NotesSettings />, requires: LEGACY_RPC },
  {
    id: 'browser',
    titleKey: 'settings.sectionBrowser',
    group: 'legacy',
    icon: Globe,
    layout: 'form',
    requires: LEGACY_RPC,
    render: () => (
      <Section titleKey="settings.sectionBrowser">
        <BrowserSettings />
      </Section>
    ),
  },
]

const MERGED_INTO_GENERAL: ReadonlySet<unknown> = new Set(['network', 'workspace'])

export const DEFAULT_SETTINGS_PAGE: SettingsPageId = 'general'

export function isSettingsPageId(value: unknown): value is SettingsPageId {
  return typeof value === 'string' && SETTINGS_PAGES.some((page) => page.id === value)
}

export function settingsPageIdFrom(value: unknown): SettingsPageId {
  if (MERGED_INTO_GENERAL.has(value)) return 'general'
  return isSettingsPageId(value) ? value : DEFAULT_SETTINGS_PAGE
}

export function settingsPageOf(id: SettingsPageId, has: BackendHas = () => true): SettingsPageSpec {
  const page = SETTINGS_PAGES.find((one) => one.id === id)
  return page && settingsPageShown(page, has) ? page : SETTINGS_PAGES[0]!
}

export function settingsPageShown(page: SettingsPageSpec, has: BackendHas): boolean {
  return has(page.requires, page.nextOnly)
}
