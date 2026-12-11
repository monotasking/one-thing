import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Ellipsis, Plus, RotateCw, X } from '../../components/icons'
import { FocusScope } from '../../focus/FocusScope'
import { focusTree } from '../../focus/registry'
import { focusElement } from '../../focus/target'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { useT } from '../../i18n'
import { useLiveTitleStore } from '../../stage/live-title'
import { refId } from '../../workbench/kinds'
import { spawnTabNextToRef } from '../../workbench/leaf-commands'
import { locateRef } from '../../workbench/tree'
import { useWorkbenchStore } from '../../workbench/store'
import { Button } from '../../ui/Button'
import { useQuery } from '../../data/kernel'
import { nativeViewBridge } from '../../data/browser-port'
import {
  browserOps,
  browserTabsQuery,
  useBrowserLive,
  type BrowserTabRow,
} from '../../data/browser-source'
import { resolveBrowserOmniboxInput, resolveBrowserSearchEngine } from '../../browser/omnibox'
import { browserSettingsQuery } from '../../data/browser-settings-source'
import { profileDisplayName } from '../settings/BrowserSettings'
import { Tooltip } from '../../ui/Tooltip'
import { closeBrowserFind, openBrowserFind, useBrowserFind } from '../../data/browser-find'
import { hasBrowserTabSettled, markBrowserTabSettled } from '../../data/browser-settled'
import { useBrowserNotices } from '../../data/browser-notices'
import { NativeViewSlot } from '../native-view/NativeViewSlot'
import { WebPermissionCard } from '../permission/WebPermissionCard'
import { BrowserActionsMenu } from './BrowserActionsMenu'
import { BrowserDownloadRow } from './BrowserDownloadRow'
import { BrowserFindBar } from './BrowserFindBar'
import { BrowserStartPage } from './BrowserStartPage'
import { browserBodyPhase, type BrowserBodyPhase } from './start-backdrop'
import { browserRef } from './browser-ref'
import { takeBrowserFocusRequest } from './focus-request'
import s from './BrowserLeaf.module.css'
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from '../../ui/Empty'


function useOmniboxDraft(row: BrowserTabRow | undefined): {
  value: string
  setValue: (next: string) => void
  begin: () => void
  end: () => void
} {
  const [draft, setDraft] = useState<string | null>(null)
  const url = row?.url ?? ''
  return {
    value: draft ?? url,
    setValue: setDraft,
    begin: () => setDraft((now) => (now === null ? url : now)),
    end: () => setDraft(null),
  }
}

export function BrowserLeaf({ id }: { id: string }) {
  const t = useT()
  useBrowserLive()
  const tabs = useQuery(browserTabsQuery)
  const row = tabs.data?.tabs.find((tab) => tab.id === id)
  const find = useBrowserFind(id)
  const notices = useBrowserNotices(id)
  const slotRef = useRef<HTMLDivElement | null>(null)
  const [actionsAt, setActionsAt] = useState<{ x: number; y: number } | null>(null)
  const profiles = useQuery(browserSettingsQuery)
  useEffect(() => {
    void browserSettingsQuery.ensure()
  }, [])
  const barRef = useRef<HTMLDivElement | null>(null)
  const addressInput = (): HTMLInputElement | null =>
    barRef.current?.querySelector('input') ?? null
  const openedByUser = useRef<boolean | undefined>(undefined)
  if (openedByUser.current === undefined) openedByUser.current = takeBrowserFocusRequest(id)
  if (row?.url && !row.loading) markBrowserTabSettled(id)
  const draft = useOmniboxDraft(row)
  const setLiveTitle = useLiveTitleStore((st) => st.setLiveTitle)
  const bridge = nativeViewBridge()

  useEffect(() => {
    const key = refId(browserRef(id))
    const title = browserTabTitle(row)
    if (title) setLiveTitle(key, { text: title, tip: row?.url || undefined })
    return () => setLiveTitle(key, null)
  }, [id, row, setLiveTitle])

  useEffect(() => {
    if (!openedByUser.current) return
    focusTree.activateScope('browser', { owner: refId(browserRef(id)), reason: 'open' })
  }, [id])

  const focusAddress = useCallback(() => {
    const el = addressInput()
    if (!el) return
    focusElement(el)
    el.select()
  }, [])

  const findFocusWanted = useRef(false)
  const findInputRef = useRef<HTMLInputElement | null>(null)
  const mountFindInput = useCallback((el: HTMLInputElement | null) => {
    findInputRef.current = el
    if (!el || !findFocusWanted.current) return
    findFocusWanted.current = false
    focusElement(el)
    el.select()
  }, [])

  const openFind = useCallback(() => {
    openBrowserFind(id)
    const input = findInputRef.current
    if (input) {
      focusElement(input)
      input.select()
      return
    }
    findFocusWanted.current = true
  }, [id])

  const closeFind = useCallback(() => {
    closeBrowserFind(id)
    findFocusWanted.current = false
    focusElement(slotRef.current)
  }, [id])

  const respondPermission = useCallback((requestId: string, allow: boolean) => {
    void browserOps.respondPermission.run({ tabId: id, requestId, allow })
  }, [id])

  const goBack = useCallback(() => { void browserOps.back.run({ tabId: id }) }, [id])
  const goForward = useCallback(() => { void browserOps.forward.run({ tabId: id }) }, [id])
  const reloadPage = useCallback(() => { void browserOps.reload.run({ tabId: id }) }, [id])
  const zoomIn = useCallback(() => { void browserOps.zoom.run({ tabId: id, level: 'in' }) }, [id])
  const zoomOut = useCallback(() => { void browserOps.zoom.run({ tabId: id, level: 'out' }) }, [id])
  const zoomReset = useCallback(() => { void browserOps.zoom.run({ tabId: id, level: 'reset' }) }, [id])

  const searchEngineId = profiles.data?.searchEngine
  const go = useCallback(() => {
    const engine = resolveBrowserSearchEngine(searchEngineId)
    const url = resolveBrowserOmniboxInput(draft.value, engine)
    draft.end()
    if (!url) return
    void browserOps.navigate.run({ tabId: id, url })
    focusElement(slotRef.current)
  }, [draft, id, searchEngineId])

  if (!bridge) {
    return (
      <div className={s.leaf} data-testid="browser-leaf" data-tab-id={id} data-browser-state="no-host">
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t('browser.noHost')}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  if (tabs.data && !row) {
    return (
      <div className={s.leaf} data-testid="browser-leaf" data-tab-id={id} data-browser-state="missing">
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t('browser.gone')}</EmptyTitle>
          </EmptyHeader>
          <EmptyContent>
            <Button size="md" onClick={() => closeBrowserLeaf(id)} data-testid="browser-gone-close">
              {t('common.close')}
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    )
  }

  const loading = row?.loading === true
  const known = row !== undefined
  const phase: BrowserBodyPhase = known ? browserBodyPhase(row, hasBrowserTabSettled(id)) : 'live'
  const profileBadge = ((): string | null => {
    const rows = profiles.data?.profiles
    if (!row || !rows || rows.length <= 1) return null
    const mine = rows.find((profile) => profile.id === row.profile)
    return mine ? profileDisplayName(mine, t) : null
  })()

  return (
    <FocusScope
      scope="browser"
      owner={refId(browserRef(id))}
      restingTarget={() => (row?.url ? slotRef.current : addressInput() ?? slotRef.current)}
      commands={{
        'browser.address': focusAddress,
        'view.find': openFind,
        'view.reload': reloadPage,
        ...(row?.canGoBack ? { 'nav.back': goBack } : {}),
        ...(row?.canGoForward ? { 'nav.forward': goForward } : {}),
        'view.zoomIn': zoomIn,
        'view.zoomOut': zoomOut,
        'view.zoomReset': zoomReset,
      }}
    >
      {({ scopeProps }) => (
        <div
          {...scopeProps}
          className={s.leaf}
          data-testid="browser-leaf"
          data-tab-id={id}
          data-browser-state={loading ? 'loading' : known ? 'live' : 'unknown'}
        >
          <div
            className={s.bar}
            ref={barRef}
            onContextMenu={(e) => {
              if (e.target instanceof HTMLInputElement) return
              e.preventDefault()
              setActionsAt({ x: e.clientX, y: e.clientY })
            }}
          >
            <IconButton
              icon={ArrowLeft}
              label={t('browser.back')}
              disabled={!row?.canGoBack}
              onClick={goBack}
              testId="browser-back"
            />
            <IconButton
              icon={ArrowRight}
              label={t('browser.forward')}
              disabled={!row?.canGoForward}
              onClick={goForward}
              testId="browser-forward"
            />
            
            <IconButton
              icon={loading ? X : RotateCw}
              label={loading ? t('browser.stop') : t('browser.reload')}
              disabled={!known}
              onClick={reloadPage}
              testId="browser-reload"
            />
            <Input
              className={s.address}
              size="sm"
              value={draft.value}
              onValueChange={draft.setValue}
              onFocus={draft.begin}
              onBlur={draft.end}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  go()
                  return
                }
                if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  draft.end()
                  focusElement(slotRef.current)
                }
              }}
              aria-label={t('browser.address')}
              placeholder={t('browser.addressPlaceholder')}
              data-testid="browser-address"
            />
            
            {profileBadge !== null && (
              <Tooltip content={t('browser.profileBadge', { name: profileBadge })}>
                <span className={s.profile} data-testid="browser-profile-badge">
                  {profileBadge}
                </span>
              </Tooltip>
            )}
            <IconButton
              icon={Plus}
              label={t('browser.newTab')}
              onClick={() => void spawnTabNextToRef(browserRef(id))}
              testId="browser-new-tab"
            />
            <IconButton
              icon={Ellipsis}
              label={t('browser.actions')}
              disabled={!known}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect()
                setActionsAt({ x: rect.left, y: rect.bottom })
              }}
              testId="browser-actions"
            />
          </div>
          
          <div className={s.progress} data-on={loading || undefined} data-testid="browser-progress" />
          
          {find.open && (
            <BrowserFindBar tabId={id} find={find} onClose={closeFind} inputRef={mountFindInput} />
          )}
          {row?.error && (
            <p className={s.error} data-testid="browser-error">
              {row.error}
            </p>
          )}
          
          {notices.asks[0] && (
            <WebPermissionCard ask={notices.asks[0]} onRespond={respondPermission} />
          )}
          
          {notices.downloads[0] && <BrowserDownloadRow notice={notices.downloads[0]} />}
          
          <div className={s.body}>
            {phase === 'start' ? (
              <BrowserStartPage />
            ) : (
              <>
                <NativeViewSlot viewId={id} scope="browser" elementRef={slotRef} />
                {phase === 'warming' && <BrowserStartPage backdrop />}
              </>
            )}
          </div>
          {actionsAt && row && (
            <BrowserActionsMenu
              tab={row}
              at={actionsAt}
              onClose={() => setActionsAt(null)}
              onOpenInProfile={(profile) => {
                void import('../browser-launcher').then((m) =>
                  m.openBrowser(row.url || undefined, { profile, near: id }),
                )
              }}
            />
          )}
        </div>
      )}
    </FocusScope>
  )
}

function closeBrowserLeaf(id: string): void {
  const workbench = useWorkbenchStore.getState()
  const key = refId(browserRef(id))
  for (const [region, tree] of Object.entries(workbench.regions)) {
    const at = locateRef(tree, region as Parameters<typeof locateRef>[1], key)
    if (at) {
      workbench.closeTab(at.leafId, at.index)
      return
    }
  }
}

export function browserTabTitle(row: BrowserTabRow | undefined): string {
  if (!row) return ''
  if (row.title) return row.title
  if (!row.url) return ''
  try {
    return new URL(row.url).hostname
  } catch {
    return row.url
  }
}
