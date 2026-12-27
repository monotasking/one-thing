import { Suspense, lazy } from 'react'
import { registerContentKind } from '../../workbench/kinds'
import { t } from '../../i18n'
import { browserOps, browserTabOf } from '../../data/browser-source'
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
    level: 'app',
    title: titleOf,
    icon: () => 'Globe',
    tabIcon: (ref) => <SiteIcon id={ref.key} />,
    tabShrink: true,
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
