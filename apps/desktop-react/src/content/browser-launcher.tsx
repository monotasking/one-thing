import { useEffect } from 'react'
import { MenuItem, MenuSection, MenuSeparator } from '../ui/Menu'
import { t } from '../i18n'
import { useQuery } from '../data/kernel'
import {
  browserOps,
  browserTabsQuery,
  openBrowserSource,
  openBrowserTab,
  setBrowserTabAdopter,
  setBrowserTabRevealer,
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
import { findLeaf, firstRefOfKindIn, leavesOf, locateRef, seatOfRefIn } from '../workbench/tree'
import { heldContentRefIds, regionOfLeafIn, useWorkbenchStore } from '../workbench/store'
import { CENTER_REGION, edgeRegion } from '../workbench/regions'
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
 * 「界面上哪儿都找不到」的那几格:哪个工作区的树上都没有、不在全屏里、不在台面上,**也不记在
 * 哪条不在场的会话名下**(第二期 ④:那几格只是收起来了,切回那条会话就回来,不算没人要的)。
 * 2027-01-01 起别的工作区那份布局里的也算有人要(从前只看眼前这个工作区,「关闭不在屏上的」
 * 会把别的工作区摆着的网页一起关掉)。
 */
export function offscreenBrowserTabs(ids: readonly string[]): string[] {
  const held = heldContentRefIds(useWorkbenchStore.getState())
  const staged = useStageStore.getState().stageId
  return ids.filter((id) => {
    const key = refId(browserRef(id))
    return !held.has(key) && key !== staged
  })
}

export function closeOffscreenBrowserTabs(ids: readonly string[]): Promise<void> {
  return Promise.all(ids.map((tabId) => browserOps.close.run({ tabId }))).then(() => {})
}

export function placeBrowserTabNear(openerId: string, tabId: string, background = false): void {
  const at = locateBrowserTab(openerId)
  if (!at) {
    /*
     * 开它的那一格不在眼前。它要是收在一条不在场的会话名下,新开的这一格跟它记在一起;
     * 都不是,就照浏览器入口的落位**前台**摆出来 —— 摆成后台,用户根本不知道它在哪。
     */
    const owner = stashOwnerOf(openerId)
    if (owner) {
      useWorkbenchStore.getState().stashCompanionRef(owner, browserRef(tabId))
      return
    }
    placeBrowserTab(tabId)
    ensureSeated(tabId)
    return
  }
  if (!background) requestBrowserFocus(tabId)
  useWorkbenchStore.getState().moveRefIntoLeaf(browserRef(tabId), at.leafId, {
    at: at.index + 1,
    activate: !background,
  })
}

/** 这一格收在哪个不在场的作用域名下(`''` = 不在任何一份账上)。 */
function stashOwnerOf(tabId: string): string {
  const key = refId(browserRef(tabId))
  for (const [scope, record] of Object.entries(useWorkbenchStore.getState().sessionCompanions)) {
    if (record.seats.some((seat) => refId(seat.ref) === key)) return scope
  }
  return ''
}

/**
 * 摆了却没摆上(架子放不下被拒、那一种进不了那个区域):落到中间区,前台。
 * 一格在主进程里活着、界面上哪儿都没有,就是「看不见、关不掉」的那种后台标签。
 */
function ensureSeated(tabId: string): void {
  if (locateBrowserTab(tabId)) return
  useStageStore.getState().placeRef(browserRef(tabId), CENTER_REGION)
}

/**
 * 摆一格、点亮它,但**不挪焦点叶**:agent 开网页时用户可能正在输入框里打字,
 * 把焦点叶挪到架子上会让正在看的那条会话失去「当前」那一格。
 */
function withFocusLeafKept(run: () => void): void {
  const before = useWorkbenchStore.getState().focusLeafId
  run()
  const st = useWorkbenchStore.getState()
  if (!before || st.focusLeafId === before) return
  const stillThere = Object.values(st.regions).some((tree) => leavesOf(tree).some((leaf) => leaf.id === before))
  if (stillThere) st.setFocusLeaf(before)
}

/**
 * **agent 开的网页摆在右架,点亮,架子展开**(2027-01-01 用户原话:「让browser的open也好,
 * 始终让用户可见,在右架子打开浏览器」)。这一版之前它开在用户那一格旁边、后台不点亮,
 * 用户只有自己点过去才看得到。右架放不下时落中间区,同样点亮。
 */
export function placeAgentTab(tabId: string): void {
  withFocusLeafKept(() => {
    const ref = browserRef(tabId)
    if (locateBrowserTab(tabId)) {
      revealBrowserTab(tabId)
      return
    }
    useStageStore.getState().placeRef(ref, edgeRegion('right'), { activate: true })
    ensureSeated(tabId)
  })
}

/** 眼前已经有这一格:翻到它(所在那片叶点亮它、所在的架子展开)。 */
function revealBrowserTab(tabId: string): void {
  const at = locateBrowserTab(tabId)
  if (!at) return
  useWorkbenchStore.getState().activateTab(at.leafId, at.index)
  useStageStore.getState().revealRegion(at.region)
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
  if (spawn.agent) {
    placeAgentTab(spawn.id)
    return
  }
  placeBrowserTabNear(spawn.openerId, spawn.id, spawn.background)
})

/*
 * agent 又用上了一格已经开着的网页(换地址、交给用户):在眼前就翻到它;收在别的会话名下就不动
 * (那条会话不在场,切回去时它是那条会话点亮的那一格之一);哪儿都没有(这一版之前留下的)就照
 * agent 新开的那样摆进右架。
 */
setBrowserTabRevealer((shown) => {
  const owner = shown.sessionId ? ownCompanionScopeOf(shown.sessionId) : ''
  if (owner && owner !== currentOwnCompanionScope()) return
  if (stashOwnerOf(shown.id)) return
  withFocusLeafKept(() => {
    if (locateBrowserTab(shown.id)) revealBrowserTab(shown.id)
    else placeAgentTab(shown.id)
  })
})

/*
 * 一格网页在主进程里关掉了(谁关的都算:用户、agent、页面自己):界面上那一格跟着走,
 * 记在不在场的会话名下的也从账上划掉。从前只划账,agent 关掉的那一格在标签栏上留着一块
 * 「这一页已经关掉了」。主进程已经关了,所以这里只摘不 `dispose`。
 */
const stopClosedWatch = onBrowserTabClosed((id) => {
  const key = refId(browserRef(id))
  const wb = useWorkbenchStore.getState()
  wb.dropStashedRef(key)
  if (seatOfRefIn(wb.regions, key)) wb.detachRef(key)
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
    setBrowserTabRevealer(null)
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

/**
 * 点浏览器入口、眼前一格网页都没有时:**开一格新的起始页**(2027-01-01 标签整理)。
 *
 * 从前这里拿的是主进程的「活动格」(没有就拿最后一格)摆出来。而 agent 每开、每换一页都把
 * 主进程的活动格指到它那一格,别的会话收着的、浮窗关掉时藏起来的、这一版之前后台开下的也都
 * 在主进程的表里 —— 用户点「打开浏览器」,冒出来的是一页不知从哪来的网页。眼前已经有网页时
 * 入口不走这里(`stage/entries.ts` 的 `summonStageItem` 先找界面上已经摆着的那一格)。
 */
export async function summonBrowser(region?: RegionId): Promise<void> {
  const seated = firstRefOfKindIn(useWorkbenchStore.getState().regions, BROWSER_KIND)
  if (seated) {
    if (region) {
      placeBrowserTab(seated.key, { region })
      return
    }
    if (useStageStore.getState().summonRef(seated) === null) placeBrowserTab(seated.key)
    else focusTree.activateScope('browser', { owner: refId(seated), reason: 'open' })
    return
  }
  await openBrowser(undefined, region ? { region } : {})
}

/**
 * **启动时接上浏览器的事实流,并把没人要的网页关掉**(2027-01-01)。
 *
 * ① 事实流从前只在界面上有一格网页时才接(`BrowserLeaf` 里的 `useBrowserLive`)。眼前一格网页都没有时
 *   (刚切到一条没开网页的会话、刚启动),agent 开网页、网页自己开新格报来的 `spawned` 没人听,那一格在主进程里
 *   开着、界面上哪儿都不摆 —— 用户看不到 agent 开的网页,之后又被当成没人要的关掉。所以启动时就接上,一直接着。
 * ② 主进程把全部网页记在盘上、重启全部恢复;界面的布局也记在盘上。两本账对不上的那几格 —— 界面上哪儿都没有、
 *   也不记在哪条会话名下(这一版之前 agent 在后台开下的、浮窗关掉时藏起来的、放不下被拒的)—— 在主进程里一直
 *   活着、看不见也关不掉。等两秒(让启动那一拍里的摆放、会话切换的收放先落定)关一次,**只关启动那一刻就在的**:
 *   那之后才开的格正在被摆,不能当成没人要的。
 */
const BOOT_SWEEP_DELAY_MS = 2_000
let upkeepStarted = false

export function startBrowserTabUpkeep(): void {
  if (upkeepStarted) return
  upkeepStarted = true
  void openBrowserSource().then(() => browserTabsQuery.ensure()).then(() => {
    const atBoot = new Set((browserTabsQuery.get().data?.tabs ?? []).map((row) => row.id))
    if (atBoot.size === 0) return
    setTimeout(() => {
      void browserTabsQuery.refetch().then(
        () => {
          const rows = browserTabsQuery.get().data?.tabs ?? []
          const leftovers = offscreenBrowserTabs(rows.map((row) => row.id)).filter((id) => atBoot.has(id))
          if (leftovers.length > 0) void closeOffscreenBrowserTabs(leftovers)
        },
        () => {},
      )
    }, BOOT_SWEEP_DELAY_MS)
  }, () => {})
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
