import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { sessionSidebar } from '../../data/sessions-sidebar'
import { FocusScope } from '../../focus/FocusScope'
import { useFocusScopeActive } from '../../focus/useFocusScope'
import { useExposeStore } from '../store'
import { useExposeLive } from './use-live'
import type { FocusDir } from '../types'
import { Overview } from './Overview'
import { QuickLook } from './QuickLook'
import { SessionSidebar } from './SessionSidebar'
import { exposeIntentOf } from '../keys'
import { togglePinAndAnnounce } from './pin-announce'
import type { TreeKeyIntent } from '../transitions'
import s from './ExposeView.module.css'

const MOVE: Partial<Record<string, FocusDir>> = { 'move-up': 'up', 'move-down': 'down' }
const TREE: Partial<Record<string, TreeKeyIntent>> = {
  expand: 'expand',
  collapse: 'collapse',
  home: 'home',
  end: 'end',
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
}

function ownsStructuralKeys(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return Boolean(target.closest('input, textarea, button, [role="option"], [role="combobox"]'))
}

export function ExposeView() {
  const sidebar = sessionSidebar()
  if (sidebar) return <SessionSidebar backend={sidebar} />
  return <LegacyExposeView />
}

function LegacyExposeView() {
  const view = useExposeStore(useShallow((st) => st.view))
  const rootRef = useRef<HTMLDivElement | null>(null)
  const treeRef = useRef<HTMLDivElement>(null)

  const restingTarget = useCallback(() => {
    const root = rootRef.current
    const renaming = root?.querySelector<HTMLInputElement>('[data-expose-rename]')
    if (renaming) return renaming
    if (useExposeStore.getState().focusVisible) return treeRef.current
    if (!root) return null
    return (
      root.querySelector<HTMLInputElement>('[data-expose-search]')
      ?? root.querySelector<HTMLButtonElement>('[data-testid="expose-search-row"]')
    )
  }, [])

  const exposeKeys = useMemo(
    () => ({
      'expose.pin': () => {
        const { focusId } = useExposeStore.getState()
        if (focusId) togglePinAndAnnounce(focusId)
      },
      'content.new': () => {
        void useExposeStore.getState().newSessionInCurrentProject()
      },
    }),
    [],
  )

  const onEscape = useCallback(() => {
    const st = useExposeStore.getState()
    if (st.view.mode === 'overview') {
      if (st.searching) {
        st.closeSearch()
        return true
      }
      if (st.query) {
        st.setQuery('')
        return true
      }
      return false
    }
    st.escape()
    return true
  }, [])

  const onGridKey = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    const st = useExposeStore.getState()
    if (e.defaultPrevented) return
    if (isTypingTarget(e.target)) return

    const intent = exposeIntentOf(e.key)
    if (!intent) return

    if (st.view.mode === 'quicklook') {
      if (intent === 'collapse') {
        e.preventDefault()
        st.quickLookPrev()
      } else if (intent === 'expand') {
        e.preventDefault()
        st.quickLookNext()
      } else if (intent === 'quicklook') {
        e.preventDefault()
        st.closeQuickLook()
      } else if (intent === 'enter') {
        e.preventDefault()
        st.enterSession(st.view.sessionId)
      }
      return
    }

    if (ownsStructuralKeys(e.target)) return

    const dir = MOVE[intent]
    if (dir) {
      e.preventDefault()
      st.moveFocus(dir)
      return
    }
    const tree = TREE[intent]
    if (tree) {
      e.preventDefault()
      st.treeKey(tree)
      return
    }
    if (intent === 'quicklook' && st.focusId) {
      e.preventDefault()
      st.openQuickLook(st.focusId)
      return
    }
    if (intent === 'enter' && st.focusId) {
      e.preventDefault()
      st.activateRow()
    }
  }, [])

  return (
    <FocusScope
      scope="expose"
      rootRef={rootRef}
      restingTarget={restingTarget}
      onEscape={onEscape}
      commands={exposeKeys}
    >
      {({ scopeProps }) => (
        // eslint-disable-next-line jsx-a11y/no-static-element-interactions
        <div {...scopeProps} className={s.view} onKeyDown={onGridKey}>
          <ExposeBindings />
          <ExposeRetract />
          <Overview treeRef={treeRef} />
          {view.mode === 'quicklook' && <QuickLook sessionId={view.sessionId} />}
        </div>
      )}
    </FocusScope>
  )
}

function ExposeBindings() {
  const open = useExposeStore((st) => st.open)
  const live = useExposeLive()

  useEffect(() => {
    if (live) open()
  }, [live, open])

  return null
}

function ExposeRetract() {
  const active = useFocusScopeActive()
  const was = useRef(active)

  useEffect(() => {
    const left = was.current && !active
    was.current = active
    if (left) useExposeStore.getState().leaveExpose()
  }, [active])

  return null
}
