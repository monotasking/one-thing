import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ButtonBase } from '../../ui/ButtonBase'
import { Input } from '../../ui/Input'
import { FocusScope } from '../../focus/FocusScope'
import { useListSelection } from '../../ui/a11y/list-selection'
import { useT } from '../../i18n'
import type { ViewerFile } from '../../data/viewer-source'
import { listNavigators, navigatorFor } from './registry'
import s from './FileViewer.module.css'

export function JumpBar({
  file,
  lineCount,
  initialQuery = '',
  onJump,
  onClose,
}: {
  file: ViewerFile
  lineCount: number
  initialQuery?: string
  onJump: (line: number) => void
  onClose: () => void
}) {
  const t = useT()
  const [query, setQuery] = useState(initialQuery)
  const navigators = listNavigators()

  const navigator = query ? navigatorFor(query) : undefined
  const candidates = useMemo(() => {
    if (!navigator?.list || !query) return []
    return navigator.list(query, { file, lineCount })
  }, [navigator, query, file, lineCount])

  const selection = useListSelection({ count: candidates.length, loop: true })

  const selectRef = useRef(selection.select)
  selectRef.current = selection.select
  useEffect(() => selectRef.current(0), [query])

  const rootRef = useRef<HTMLDivElement | null>(null)

  const restingTarget = useCallback(
    () => rootRef.current?.querySelector('input') ?? null,
    [],
  )

  useLayoutEffect(() => {
    const input = rootRef.current?.querySelector('input')
    if (!input) return
    const at = input.value.length
    input.setSelectionRange(at, at)
  }, [])

  const cycling = navigator?.cycle === true
  const at = selection.active

  const commit = () => {
    const hit = candidates[at]
    if (!hit) return
    onJump(hit.line)
    if (!cycling) {
      onClose()
      return
    }
    selection.move(1)
  }

  return (
    <FocusScope
      scope="jumpbar"
      rootRef={rootRef}
      restingTarget={restingTarget}
      activateOnMount
      onEscape={() => (onClose(), true)}
    >
      {({ scopeProps }) => (
        <div {...scopeProps} className={s.jump} data-testid="viewer-jump-bar">
          <Input
            size="sm"
            className={s.jumpInput}
            value={query}
            onValueChange={setQuery}
            aria-label={t('viewer.jumpLabel')}
            placeholder={t('viewer.jumpPlaceholder')}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                commit()
                return
              }
              if (selection.handleKey(e.key)) e.preventDefault()
            }}
          />
          
          {cycling && candidates.length > 0 && (
            <span className={s.jumpCount} data-testid="viewer-jump-count">
              {t('viewer.jumpHitCount', { index: `${at + 1}`, total: `${candidates.length}` })}
            </span>
          )}
          {cycling && query.length > 1 && candidates.length === 0 && (
            <span className={s.jumpCount} data-testid="viewer-jump-empty">
              {t('viewer.jumpNoHit')}
            </span>
          )}
          <ul className={s.jumpList} data-testid="viewer-jump-list">
            {!query &&
              navigators.map((nav) => (
                <li key={nav.id} className={s.jumpHint}>
                  <span className={s.jumpSigil}>{nav.sigil || '123'}</span>
                  <span className={s.jumpLabel}>{t(nav.labelKey)}</span>
                  {!nav.list && <span className={s.jumpSoon}>{t('files.openModeSoon')}</span>}
                </li>
              ))}
            {query && navigator && !navigator.list && (
              <li className={s.jumpHint} data-testid="viewer-jump-soon">
                <span className={s.jumpLabel}>{t(navigator.labelKey)}</span>
                <span className={s.jumpSoon}>{t('files.openModeSoon')}</span>
              </li>
            )}
            {candidates.map((candidate, index) => (
              <li key={candidate.id} ref={selection.rowRef(index)}>
                
                <ButtonBase
                  className={index === at ? `${s.jumpRow} ${s.jumpRowOn}` : s.jumpRow}
                  data-jump-active={index === at ? 'true' : undefined}
                  onClick={() => {
                    selection.select(index)
                    onJump(candidate.line)
                    if (!cycling) onClose()
                  }}
                >
                  <span className={s.jumpLabel}>{candidate.label}</span>
                  {candidate.hint && <span className={s.jumpSoon}>{candidate.hint}</span>}
                </ButtonBase>
              </li>
            ))}
          </ul>
        </div>
      )}
    </FocusScope>
  )
}
