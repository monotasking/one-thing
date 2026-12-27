import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { FocusScope } from '../../focus/FocusScope'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { ChevronDown, ChevronUp, Search, X } from '../../components/icons'
import { useT } from '../../i18n'
import { usePanelVisibility } from '../visibility'
import { findReadout } from '../find-readout'
import { useLiveTitleStore } from '../../stage/live-title'
import { refId } from '../../workbench/kinds'
import { createTerminal, hasTerminalFocusRequest, takeTerminalFocusRequest, terminalSessionOf } from './registry'
import './screen'
import { terminalTabName } from './tab-name'
import { terminalCwdOf } from './terminal-memory'
import { terminalRef } from './terminal-ref'
import { useStageStore } from '../../stage/store'
import { regionOfRefIn, useWorkbenchStore } from '../../workbench/store'
import type { TerminalSession } from './session'
import s from './TerminalLeaf.module.css'


function useTerminalSnapshot(session: TerminalSession) {
  return useSyncExternalStore(
    useCallback((listener: () => void) => session.subscribe(listener), [session]),
    useCallback(() => session.get(), [session]),
  )
}

function terminalFindReadout(find: { query: string; index: number; count: number }): string | null {
  return findReadout({ query: find.query, ordinal: find.index + 1, total: find.count })
}

export function TerminalLeaf({ id }: { id: string }) {
  const t = useT()
  const session = terminalSessionOf(id)
  const snapshot = useTerminalSnapshot(session)
  const { visible } = usePanelVisibility()
  const hostRef = useRef<HTMLDivElement | null>(null)
  const findInputRef = useRef<HTMLInputElement | null>(null)
  const busyRef = useRef(false)
  const [typingInFind, setTypingInFind] = useState(false)
  const openedByUser = useRef<boolean | undefined>(undefined)
  if (openedByUser.current === undefined) openedByUser.current = hasTerminalFocusRequest(id)
  useEffect(() => {
    if (openedByUser.current) takeTerminalFocusRequest(id)
  }, [id])
  const setLiveTitle = useLiveTitleStore((st) => st.setLiveTitle)

  const mountScreen = useCallback(
    (host: HTMLDivElement | null) => {
      hostRef.current = host
      if (host && !host.contains(session.element)) host.appendChild(session.element)
    },
    [session],
  )

  useEffect(() => {
    const key = refId(terminalRef(id))
    const name = terminalTabName(snapshot.title, snapshot.cwd)
    if (name.text) setLiveTitle(key, { ...name, ...(snapshot.cwd ? { tip: { path: snapshot.cwd, dir: true } } : {}) })
    return () => setLiveTitle(key, null)
  }, [id, snapshot.title, snapshot.cwd, setLiveTitle])

  useEffect(() => {
    const host = hostRef.current
    if (!host || !visible) return
    session.fit()
    const observer = new ResizeObserver(() => session.fit())
    observer.observe(host)
    return () => observer.disconnect()
  }, [session, visible])

  const openAnother = useCallback(() => {
    if (busyRef.current) return
    busyRef.current = true
    const cwd = snapshot.cwd ?? terminalCwdOf(id)
    void createTerminal(cwd ? { cwd } : {})
      .then((next) => {
        const region = regionOfRefIn(useWorkbenchStore.getState().regions, refId(terminalRef(id)))
        useStageStore.getState().placeRef(terminalRef(next), region ?? 'center')
      })
      .finally(() => {
        busyRef.current = false
      })
  }, [id, snapshot.cwd])

  const findFocusWanted = useRef(false)
  const mountFindInput = useCallback((el: HTMLInputElement | null) => {
    findInputRef.current = el
    if (!el || !findFocusWanted.current) return
    findFocusWanted.current = false
    el.focus()
    el.select()
  }, [])

  const openFind = useCallback(() => {
    session.openFind()
    const input = findInputRef.current
    if (input) {
      input.focus()
      input.select()
      return
    }
    findFocusWanted.current = true
  }, [session])

  const closeFind = useCallback(() => {
    session.closeFind()
    setTypingInFind(false)
    findFocusWanted.current = false
    session.focusScreen()
  }, [session])

  const find = snapshot.find
  const readout = terminalFindReadout(find)
  const state = snapshot.state
  const bar =
    state === 'attaching'
      ? { text: t('terminal.attaching'), action: null }
      : state === 'detached'
        ? { text: t('terminal.detached'), action: { label: t('terminal.reconnect'), run: () => void session.attach() } }
        : state === 'exited'
          ? {
              text: t('terminal.exited', { code: String(snapshot.exitCode ?? '?') }),
              action: { label: t('terminal.openAnother'), run: openAnother },
            }
          : state === 'dead'
            ? { text: t('terminal.dead'), action: { label: t('terminal.openAnother'), run: openAnother } }
            : null

  return (
    <FocusScope
      scope="terminal"
      owner={refId(terminalRef(id))}
      activateOnMount={openedByUser.current}
      restingTarget={() => hostRef.current}
      claiming={!typingInFind}
      commands={{ 'view.find': openFind }}
    >
      {({ scopeProps }) => (
        <div {...scopeProps} className={s.leaf} data-testid="terminal-leaf" data-terminal-state={state}>
          {find.open && (
            <div className={s.find} data-testid="terminal-find">
              <Input
                ref={mountFindInput}
                value={find.query}
                onValueChange={(next) => session.setFindQuery(next)}
                onFocus={() => setTypingInFind(true)}
                onBlur={() => setTypingInFind(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (e.shiftKey) session.findPrevious()
                    else session.findNext()
                    return
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    closeFind()
                  }
                }}
                size="sm"
                prefix={<Search className={s.findIcon} strokeWidth={1.75} aria-hidden="true" />}
                aria-label={t('terminal.find')}
                placeholder={t('terminal.findPlaceholder')}
                className={s.findInput}
              />
              
              {readout !== null && (
                <span className={s.findCount} data-testid="terminal-find-count" aria-live="polite">
                  {readout}
                </span>
              )}
              <IconButton
                icon={ChevronUp}
                label={t('terminal.findPrev')}
                size="xs"
                disabled={!find.query}
                onClick={() => session.findPrevious()}
                testId="terminal-find-prev"
              />
              <IconButton
                icon={ChevronDown}
                label={t('terminal.findNext')}
                size="xs"
                disabled={!find.query}
                onClick={() => session.findNext()}
                testId="terminal-find-next"
              />
              <IconButton
                icon={X}
                label={t('terminal.findClose')}
                size="xs"
                onClick={closeFind}
                testId="terminal-find-close"
              />
            </div>
          )}
          {bar && (
            <div className={s.bar} data-testid="terminal-status">
              <span>{bar.text}</span>
              {bar.action && (
                <Button onClick={bar.action.run} data-testid="terminal-status-action">
                  {bar.action.label}
                </Button>
              )}
            </div>
          )}
          {snapshot.error && (
            <div className={`${s.bar} ${s.error}`} data-testid="terminal-error">
              {snapshot.error}
            </div>
          )}
          
          <div
            ref={mountScreen}
            className={s.screen}
            data-testid="terminal-screen-host"
            tabIndex={-1}
            onFocus={() => session.focusScreen()}
          />
        </div>
      )}
    </FocusScope>
  )
}
