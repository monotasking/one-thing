import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { TriangleAlert } from '../../components/icons'
import { Button } from '../../ui/Button'
import { Splitter } from '../../ui/Splitter'
import { useListSelection } from '../../ui/a11y/list-selection'
import { useT } from '../../i18n'
import { FocusScope } from '../../focus/FocusScope'
import { useQuery } from '../../data/kernel'
import {
  CHANGES_SPLIT_ID,
  DEFAULT_SPLIT_RATIOS,
  SPLIT_MAX,
  SPLIT_MIN,
  useSplitPrefs,
  useSplitRatio,
} from '../../data/split-prefs'
import { refreshChangesOf, statusQuery, useChangesLive } from '../../data/changes-source'
import type { GitChangedFile } from '../../data/changes-source'
import { useFileOpenMode } from '../../data/file-open-mode'
import { useContentDrag } from '../../workbench/useContentDrag'
import { refId } from '../../workbench/kinds'
import { openStateOf, useWorkbenchStore } from '../../workbench/store'
import { focusIntoRefAfterCommit } from '../../workbench/focus-into'
import { anchorAtPointer } from '../file-floats'
import type { Anchor } from '../file-floats'
import { diffRef } from '../kinds/diff-ref'
import { gitChangesRef, worktreePlace } from '../kinds/git-changes-ref'
import { openRefByFileMode } from '../viewer/open-target'
import { ChangeActionsMenu } from './ChangeActionsMenu'
import { showInTab, useCompareTab } from '../compare/compare-tabs'
import { CompareView } from '../compare/CompareView'
import { openWorktreeChange } from '../git/git-open'
import { ChangeList } from './ChangeList'
import { ChangesHeader } from './ChangesHeader'
import s from './ChangesPanel.module.css'
import { Alert, AlertAction, AlertDescription } from '../../ui/Alert'


export function ChangesPanel({ root }: { root: string }) {
  const t = useT()
  useChangesLive(root)

  const status = useQuery(statusQuery.get(root))
  const view = status.data
  const files: readonly GitChangedFile[] = view?.files ?? []

  const [spins, setSpins] = useState(0)

  const selection = useListSelection({ count: files.length, homeEnd: true })

  const [inlinePath, setInlinePath] = useState<string | null>(null)
  const openMode = useFileOpenMode((st) => st.mode)
  const changesRef = useMemo(() => gitChangesRef(worktreePlace(root)), [root])
  const tabPath = useCompareTab(refId(changesRef)).path
  const inlineOwner = `diff-inline:${root}`
  const splitOpen = inlinePath !== null && openMode === 'panel'

  const regions = useWorkbenchStore((st) => st.regions)
  const hiddenTabs = useWorkbenchStore((st) => st.hidden)
  const restoreHidden = useWorkbenchStore((st) => st.restoreHidden)
  const openStateOfFile = useCallback(
    (file: GitChangedFile): 'shown' | 'hidden' | null => {
      if (splitOpen && inlinePath === file.path) return 'shown'
      return tabPath === file.path ? openStateOf({ regions, hidden: hiddenTabs, panelPath: null }, changesRef) : null
    },
    [regions, hiddenTabs, splitOpen, inlinePath, tabPath, changesRef],
  )

  const picked = useRef(false)
  useEffect(() => {
    if (picked.current || files.length === 0) return
    picked.current = true
    selection.select(0)
  }, [files.length, selection])
  useEffect(() => {
    picked.current = false
    setInlinePath(null)
  }, [root])

  const splitRef = useRef<HTMLDivElement>(null)
  const splitRatio = useSplitRatio(CHANGES_SPLIT_ID)
  const setSplitRatio = useSplitPrefs((st) => st.setRatio)

  const startDrag = useContentDrag({ ref: () => diffRef(root) })

  const absPathOf = useCallback(
    (file: GitChangedFile): string | null => (view?.root ? `${view.root}/${file.path}` : null),
    [view?.root],
  )

  const openChange = useCallback(
    (file: GitChangedFile, viaKeyboard: boolean) => {
      if (openRefByFileMode(changesRef) === 'panel') {
        showInTab(inlineOwner, file.path)
        setInlinePath(file.path)
        return
      }
      showInTab(refId(changesRef), file.path)
      setInlinePath(null)
      if (viaKeyboard) focusIntoRefAfterCommit(refId(changesRef), 'open')
    },
    [changesRef, inlineOwner],
  )

  const onRefresh = useCallback(() => {
    setSpins((n) => n + 1)
    refreshChangesOf(root)
  }, [root])

  const [menu, setMenu] = useState<{ file: GitChangedFile; at: Anchor } | null>(null)

  const panelRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  const restingTarget = useCallback(() => {
    const body = listRef.current
    if (!body) return panelRef.current
    const hit =
      body.querySelector('[data-change-selected="true"]') ?? body.querySelector('[data-change-path]')
    return hit instanceof HTMLElement ? hit : panelRef.current
  }, [])

  return (
    <FocusScope scope="diff" rootRef={panelRef} restingTarget={restingTarget}>
      {({ scopeProps }) => (
        /* eslint-disable-next-line jsx-a11y/no-static-element-interactions --
         * 这里挂 onKeyDown 是**事件委托**,不是把一个 div 变成控件:真正拿焦点的是
         * 列里那些行(它们是真 `<button>`,落点声明指着第一行),↑↓ / Home / End
         * 从它们冒泡上来由面板按当前键盘位统一处理。与 `SearchPanel` 那一处逐字
         * 同一条判例。(↵ **不在这里** —— 它长在行自己身上,见 `ChangeList`。) */
        <div
          {...scopeProps}
          className={s.panel}
          data-testid="changes-panel"
          data-changes-root={root}
          onKeyDown={(event) => {
            if (event.metaKey || event.ctrlKey || event.altKey) return
            if (selection.handleKey(event.key)) event.preventDefault()
          }}
        >
          <ChangesHeader
            root={root}
            view={view}
            spins={spins}
            onRefresh={onRefresh}
            refreshing={status.inflight}
            onDragPointerDown={startDrag}
            t={t}
          />

          
          {status.error && (
            <div className={s.notice}>
              <Alert variant="destructive" data-testid="changes-error">
                <TriangleAlert strokeWidth={1.75} aria-hidden="true" />
                <AlertDescription>{status.error}</AlertDescription>
                <AlertAction>
                  <Button size="xs" variant="outline" onClick={onRefresh}>
                    {t('diff.retry')}
                  </Button>
                </AlertAction>
              </Alert>
            </div>
          )}

          {status.phase === 'initial' && !status.error ? (
            <div className={s.skel} aria-hidden="true" data-testid="changes-skeleton">
              <span className={`${s.skelBar} ${s.skelBar1}`} />
              <span className={`${s.skelBar} ${s.skelBar2}`} />
              <span className={`${s.skelBar} ${s.skelBar3}`} />
            </div>
          ) : view && !view.repo ? (
            <p className={s.empty} data-testid="changes-not-repo">
              <span className={s.emptyText}>{t('diff.notRepo')}</span>
              <span className={s.emptyPath}>{root}</span>
            </p>
          ) : view && files.length === 0 ? (
            <p className={s.empty} data-testid="changes-clean">
              <span className={s.emptyText}>{t('diff.clean')}</span>
              {view.branch && <span className={s.emptyPath}>{view.branch}</span>}
            </p>
          ) : (
            <div
              className={s.split}
              ref={splitRef}
              data-body={splitOpen ? 'open' : 'closed'}
              style={{ '--changes-split': `${splitRatio}` } as CSSProperties}
            >
              <ChangeList
                files={files}
                active={selection.active}
                onSelect={selection.select}
                onOpen={openChange}
                openStateOf={openStateOfFile}
                onRestore={() => restoreHidden(refId(changesRef))}
                onMenu={(file, origin) => setMenu({ file, at: anchorAtPointer(origin) })}
                rowRef={selection.rowRef}
                t={t}
                bodyRef={(el) => {
                  listRef.current = el
                }}
              />
              {splitOpen && (
                <Splitter
                  containerRef={splitRef}
                  value={splitRatio}
                  min={SPLIT_MIN}
                  max={SPLIT_MAX}
                  defaultValue={DEFAULT_SPLIT_RATIOS[CHANGES_SPLIT_ID]}
                  label={t('diff.splitLabel')}
                  controls="changes-list-column"
                  liveVar="--changes-split"
                  testId="changes-splitter"
                  onCommit={(next) => setSplitRatio(CHANGES_SPLIT_ID, next)}
                />
              )}
              
              {splitOpen && inlinePath && (
                <div className={s.inline} data-testid="changes-inline">
                  <CompareView place={worktreePlace(root)} owner={inlineOwner} />
                </div>
              )}
            </div>
          )}

          
          {menu && (
            <ChangeActionsMenu
              target={{ file: menu.file, absPath: absPathOf(menu.file) }}
              x={menu.at.x}
              y={menu.at.y}
              onClose={() => setMenu(null)}
              onOpenChange={() => openChange(menu.file, false)}
              onOpenChangeInNewTab={() => openWorktreeChange(root, menu.file.path, 'first', true)}
            />
          )}
        </div>
      )}
    </FocusScope>
  )
}
