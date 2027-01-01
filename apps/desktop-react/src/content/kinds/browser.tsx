import { Suspense, lazy } from 'react'
import { registerContentKind } from '../../workbench/kinds'
import { t } from '../../i18n'
import { browserOps, browserTabOf, browserTabsQuery } from '../../data/browser-source'
import { BROWSER_KIND, browserRef } from '../browser/browser-ref'
import { requestBrowserFocus } from '../browser/focus-request'
import { SiteIcon } from '../browser/SiteIcon'
import type { ContentRef } from '../../workbench/kinds'


const BrowserLeaf = lazy(() =>
  import('../browser/BrowserLeaf').then((m) => ({ default: m.BrowserLeaf })),
)

function titleOf(ref: ContentRef): { text: string; tip?: string } {
  const row = browserTabOf(ref.key)
  const live = row?.title || (row?.url ? hostnameOf(row.url) : '')
  return live ? { text: live, tip: row?.url } : { text: t('browser.newTab') }
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

registerContentKind(
  {
    id: BROWSER_KIND,
    singleton: true,
    /*
     * 12-31 标签整理第二期 ④:一格网页**归开它时在场的那条会话**,切会话时跟着收放(同一个
     * 工作目录下的会话也各记各的)。所以它不再是「随人走」的 app 级家具:会话住在工作区里,
     * 它的网页也住在那里。
     */
    level: 'space',
    companion: { perSession: true },
    /*
     * 2027-01-01 标签整理:网页没有「藏起来」。关浮窗、收区域、「隐藏标签」落到它身上 = 关掉它,
     * 不会在主进程里接着活(用户原话「tab没有后台的」)。
     */
    hideable: false,
    /*
     * 主进程里已经没有这一格了(agent 关的、上次退出前关的)= 认不得。表还没读到时一律认,
     * 水合那一刻主进程的表必然还没到,那时拿它去筛会把整张布局里的网页清光。
     */
    exists: (ref) => {
      const table = browserTabsQuery.get().data
      return !table || table.tabs.some((row) => row.id === ref.key)
    },
    title: titleOf,
    icon: () => 'Globe',
    tabIcon: (ref) => <SiteIcon id={ref.key} />,
    render: (ref) => (
      <Suspense fallback={null}>
        <BrowserLeaf id={ref.key} />
      </Suspense>
    ),
    focusInto: 'browser',
    fullable: true,
    spawn: async (ref) => {
      const { createBrowserTab } = await import('../browser-launcher')
      const profile = browserTabOf(ref.key)?.profile
      const tabId = await createBrowserTab(profile ? { profile } : {})
      if (!tabId) return null
      requestBrowserFocus(tabId)
      return browserRef(tabId)
    },
    snapshot: (ref) => {
      const row = browserTabOf(ref.key)
      return { url: row?.url ?? '', profile: row?.profile }
    },
    restore: async (snapshot) => {
      const shot = snapshot as { url?: unknown; profile?: unknown } | null
      const url = typeof shot?.url === 'string' ? shot.url : ''
      if (!url) return null
      const { createBrowserTab } = await import('../browser-launcher')
      const profile = typeof shot?.profile === 'string' ? shot.profile : undefined
      const tabId = await createBrowserTab({ url, ...(profile ? { profile } : {}) })
      if (!tabId) return null
      requestBrowserFocus(tabId)
      return browserRef(tabId)
    },
    dispose: (ref) => {
      void browserOps.close.run({ tabId: ref.key })
    },
  },
  import.meta.hot,
)
