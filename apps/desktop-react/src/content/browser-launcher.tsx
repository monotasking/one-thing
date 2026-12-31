import { useEffect } from 'react'
import { MenuItem, MenuSection, MenuSeparator } from '../ui/Menu'
import { t } from '../i18n'
import { useQuery } from '../data/kernel'
import {
  browserOps,
  browserTabsQuery,
  openBrowserTab,
  setBrowserTabAdopter,
  onBrowserTabClosed,
  useAgentFreshTabs,
} from '../data/browser-source'
import { stashedRefIds } from '../workbench/companions'
import { currentOwnCompanionScope, ownCompanionScopeOf } from './session-companions'
import { browserSettingsQuery } from '../data/browser-settings-source'
import { profileDisplayName } from './settings/BrowserSettings'
import { registerStageLauncher } from '../stage/launchers'
import { placeEntryRef } from '../stage/entries'
import { useStageStore } from '../stage/store'
import { seatInLeaf } from '../workbench/new-tab'
import { refId } from '../workbench/kinds'
import { findLeaf, firstRefOfKindIn, locateRef, seatOfRefIn } from '../workbench/tree'
import { regionOfLeafIn, useWorkbenchStore } from '../workbench/store'
import { focusTree } from '../focus/registry'
import { BROWSER_KIND, browserRef } from './browser/browser-ref'
import { requestBrowserFocus } from './browser/focus-request'
import type { ContentRef } from '../workbench/kinds'
import type { RegionId } from '../workbench/regions'

export const BROWSER_ITEM_ID = 'browser'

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
  placeEntryRef(BROWSER_ITEM_ID, ref, { region: opts.region, ...(activate ? {} : { activate: false }) })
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

/**
 * 「界面上哪儿都找不到」的那几格:不在任何一片叶上,**也不记在哪条不在场的会话名下**
 * (第二期 ④:那几格只是收起来了,切回那条会话就回来,不算没人要的)。
 */
export function offscreenBrowserTabs(ids: readonly string[]): string[] {
  const stashed = stashedRefIds(useWorkbenchStore.getState().sessionCompanions)
  return ids.filter((id) => locateBrowserTab(id) === null && !stashed.has(refId(browserRef(id))))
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
  if (spawn.agent) useAgentFreshTabs.getState().mark(spawn.id)
  /*
   * 第二期 ④:agent 开的网页归**开它的那条会话**。那条会话此刻不在场(用户在看别的会话),
   * 这一格就直接记进它名下,不摆到眼前这条会话的标签栏上;切回那条会话时它和别的网页一起回来。
   */
  const owner = spawn.sessionId ? ownCompanionScopeOf(spawn.sessionId) : ''
  if (owner && owner !== currentOwnCompanionScope()) {
    useWorkbenchStore.getState().stashCompanionRef(owner, browserRef(spawn.id))
    return
  }
  placeBrowserTabNear(spawn.openerId, spawn.id, spawn.background)
})

/* 一格网页关掉了:它要是正记在一条不在场的会话名下,从账上划掉(不然切回去会摆出一格死的)。 */
const stopClosedWatch = onBrowserTabClosed((id) => {
  useWorkbenchStore.getState().dropStashedRef(refId(browserRef(id)))
})

/*
 * 虚线什么时候拿掉(第二期 ①):这一格成了某片叶的活动格(用户点开了它),或者它已经不在任何
 * 一片叶上(关掉了)。判据读树,不读主进程的活动格 —— agent 自己也会在主进程里激活它。
 */
const stopFreshWatch = useWorkbenchStore.subscribe((st) => {
  const fresh = useAgentFreshTabs.getState()
  if (fresh.ids.size === 0) return
  const stashed = stashedRefIds(st.sessionCompanions)
  for (const id of fresh.ids) {
    const key = refId(browserRef(id))
    const at = seatOfRefIn(st.regions, key)
    if (at ? at.active : !stashed.has(key)) fresh.seen(id)
  }
})

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    setBrowserTabAdopter(null)
    stopFreshWatch()
    stopClosedWatch()
  })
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

async function openBrowserInLeaf(leafId: string, profile?: string): Promise<void> {
  const seat = seatInLeaf(leafId)
  const tabId = await createBrowserTab(profile ? { profile } : {})
  if (!tabId) return
  requestBrowserFocus(tabId)
  seat(browserRef(tabId))
}

const newBrowser = (leafId?: string, profile?: string): Promise<unknown> =>
  leafId ? openBrowserInLeaf(leafId, profile) : openBrowser(undefined, profile ? { profile } : {})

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

function BrowserLauncherMenuRows({ onDone, leafId }: { onDone: () => void; leafId?: string }) {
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
      {/*
       * 开着的网页不在这里列(12-31 标签整理第一期):它们都在标签栏的「全部标签」里。
       * 只留一行收拾旧账 —— 这一版之前 agent 开的网页只建在主进程、界面上没有格,关掉它们走这里。
       */}
      {offscreen.length > 0 && (
        <>
          <MenuItem
            onClick={() => {
              void closeOffscreenBrowserTabs(offscreen)
              onDone()
            }}
          >
            {t('browser.closeOffscreen', { count: String(offscreen.length) })}
          </MenuItem>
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
                void newBrowser(leafId, profile.id)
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
            void newBrowser(leafId)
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
    create: (leafId) => newBrowser(leafId),
    dragRef: visibleBrowserRef,
    residentKind: BROWSER_KIND,
    MenuRows: BrowserLauncherMenuRows,
  },
  import.meta.hot,
)
