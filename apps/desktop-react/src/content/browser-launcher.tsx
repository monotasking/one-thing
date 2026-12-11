import { useEffect } from 'react'
import { MenuItem, MenuSection, MenuSeparator } from '../ui/Menu'
import { t } from '../i18n'
import { useQuery } from '../data/kernel'
import {
  browserOps,
  browserTabsQuery,
  openBrowserTab,
  setBrowserTabAdopter,
} from '../data/browser-source'
import { browserSettingsQuery } from '../data/browser-settings-source'
import { profileDisplayName } from './settings/BrowserSettings'
import { findItem } from '../stage/items'
import { registerStageLauncher } from '../stage/launchers'
import { nextFloatId } from '../stage/placement'
import { useStageStore } from '../stage/store'
import { CENTER_REGION, edgeRegion, floatRegion } from '../workbench/regions'
import { refId } from '../workbench/kinds'
import { findLeaf, firstRefOfKindIn, locateRef } from '../workbench/tree'
import { regionOfLeafIn, regionOfRefIn, useWorkbenchStore } from '../workbench/store'
import { focusTree } from '../focus/registry'
import { BROWSER_KIND, browserRef } from './browser/browser-ref'
import { requestBrowserFocus } from './browser/focus-request'
import type { PlacementMemory } from '../stage/types'
import type { ContentRef } from '../workbench/kinds'
import type { RegionId } from '../workbench/regions'


export const BROWSER_ITEM_ID = 'browser'

function regionForLauncher(ref: ContentRef): RegionId {
  const stage = useStageStore.getState()
  const memory: PlacementMemory | undefined = stage.memory[BROWSER_ITEM_ID]
  const wanted = memory ?? findItem(BROWSER_ITEM_ID)?.defaultPlacement
  if (wanted?.kind === 'edge') return edgeRegion(wanted.side)
  if (wanted?.kind === 'float') {
    const already = regionOfRefIn(useWorkbenchStore.getState().regions, refId(ref))
    if (already?.startsWith('float:')) return already
    const winId = nextFloatId()
    useStageStore.getState().ensureFloatRect(winId)
    return floatRegion(winId)
  }
  return CENTER_REGION
}

export function visibleBrowserRef(): ContentRef | null {
  const workbench = useWorkbenchStore.getState()
  const focusRegion = workbench.focusLeafId
    ? regionOfLeafIn(workbench.regions, workbench.focusLeafId)
    : null
  const tree = focusRegion ? workbench.regions[focusRegion] : undefined
  const leaf = tree && workbench.focusLeafId ? findLeaf(tree, workbench.focusLeafId) : null
  const active = leaf?.tabs[leaf.active]
  if (active && active.kind === BROWSER_KIND) return active
  return firstRefOfKindIn(workbench.regions, BROWSER_KIND)
}

export function placeBrowserTab(
  tabId: string,
  opts: { activate?: boolean; region?: RegionId } = {},
): void {
  const ref = browserRef(tabId)
  const activate = opts.activate !== false
  if (activate) requestBrowserFocus(tabId)
  useStageStore
    .getState()
    .placeRef(ref, opts.region ?? regionForLauncher(ref), activate ? {} : { activate: false })
}

function locateBrowserTab(tabId: string): { region: RegionId; leafId: string; index: number } | null {
  const regions = useWorkbenchStore.getState().regions
  const key = refId(browserRef(tabId))
  for (const [region, tree] of Object.entries(regions)) {
    const at = locateRef(tree, region as RegionId, key)
    if (at) return { region: region as RegionId, leafId: at.leafId, index: at.index }
  }
  return null
}

export function offscreenBrowserTabs(ids: readonly string[]): string[] {
  return ids.filter((id) => locateBrowserTab(id) === null)
}

export function closeOffscreenBrowserTabs(ids: readonly string[]): Promise<void> {
  return Promise.all(ids.map((tabId) => browserOps.close.run({ tabId }))).then(() => {})
}

export function placeBrowserTabNear(openerId: string, tabId: string, background = false): void {
  const at = locateBrowserTab(openerId)
  if (!at) {
    placeBrowserTab(tabId, background ? { activate: false } : {})
    return
  }
  if (!background) requestBrowserFocus(tabId)
  useWorkbenchStore.getState().moveRefIntoLeaf(browserRef(tabId), at.leafId, {
    at: at.index + 1,
    activate: !background,
  })
}

setBrowserTabAdopter((spawn) => {
  placeBrowserTabNear(spawn.openerId, spawn.id, spawn.background)
})

if (import.meta.hot) {
  import.meta.hot.dispose(() => setBrowserTabAdopter(null))
}

export async function createBrowserTab(
  init: { url?: string; profile?: string } = {},
): Promise<string | null> {
  const [tabId] = await Promise.all([
    openBrowserTab({ ...(init.url ? { url: init.url } : {}), ...(init.profile ? { profile: init.profile } : {}) }),
    import('./browser/BrowserLeaf'),
  ])
  return tabId
}

export async function openBrowser(
  url?: string,
  init: { profile?: string; near?: string; region?: RegionId } = {},
): Promise<boolean> {
  const tabId = await createBrowserTab({
    ...(url ? { url } : {}),
    ...(init.profile ? { profile: init.profile } : {}),
  })
  if (!tabId) return false
  if (init.near) {
    placeBrowserTabNear(init.near, tabId)
    return true
  }
  placeBrowserTab(tabId, init.region ? { region: init.region } : {})
  return true
}

export async function summonBrowser(region?: RegionId): Promise<void> {
  await browserTabsQuery.ensure()
  const table = browserTabsQuery.get().data
  const wanted = table?.activeId ?? table?.tabs[table.tabs.length - 1]?.id
  if (!wanted) {
    await openBrowser(undefined, region ? { region } : {})
    return
  }
  if (region) {
    placeBrowserTab(wanted, { region })
    return
  }
  const ref = browserRef(wanted)
  if (useStageStore.getState().summonRef(ref) === null) placeBrowserTab(wanted)
  else focusTree.activateScope('browser', { owner: refId(ref), reason: 'open' })
}

function BrowserLauncherMenuRows({ onDone }: { onDone: () => void }) {
  const tabs = useQuery(browserTabsQuery)
  const settings = useQuery(browserSettingsQuery)
  useEffect(() => {
    void browserTabsQuery.ensure()
    void browserSettingsQuery.ensure()
  }, [])
  const rows = tabs.data?.tabs ?? []
  const profiles = settings.data?.profiles ?? []
  const offscreen = offscreenBrowserTabs(rows.map((row) => row.id))
  return (
    <>
      {rows.length > 0 && (
        <>
          <MenuSection>{t('browser.openTabsSection')}</MenuSection>
          {rows.map((row) => (
            <MenuItem
              key={row.id}
              onClick={() => {
                const ref = browserRef(row.id)
                if (useStageStore.getState().summonRef(ref) === null) placeBrowserTab(row.id)
                else focusTree.activateScope('browser', { owner: refId(ref), reason: 'open' })
                void browserOps.activate.run({ tabId: row.id })
                onDone()
              }}
            >
              {row.title || row.url || t('browser.newTab')}
            </MenuItem>
          ))}
          
          {offscreen.length > 0 && (
            <MenuItem
              onClick={() => {
                void closeOffscreenBrowserTabs(offscreen)
                onDone()
              }}
            >
              {t('browser.closeOffscreen', { count: String(offscreen.length) })}
            </MenuItem>
          )}
          <MenuSeparator />
        </>
      )}
      
      {profiles.length > 1 ? (
        <>
          <MenuSection>{t('browser.profileSection')}</MenuSection>
          {profiles.map((profile) => (
            <MenuItem
              key={profile.id}
              onClick={() => {
                void openBrowser(undefined, { profile: profile.id })
                onDone()
              }}
            >
              {t('browser.newTabInProfile', { name: profileDisplayName(profile, t) })}
            </MenuItem>
          ))}
        </>
      ) : (
        <MenuItem
          onClick={() => {
            void openBrowser()
            onDone()
          }}
        >
          {t('browser.newTab')}
        </MenuItem>
      )}
    </>
  )
}

registerStageLauncher(
  BROWSER_ITEM_ID,
  {
    open: () => void summonBrowser(),
    openIn: (region) => void summonBrowser(region),
    dragRef: visibleBrowserRef,
    residentKind: BROWSER_KIND,
    MenuRows: BrowserLauncherMenuRows,
  },
  import.meta.hot,
)
