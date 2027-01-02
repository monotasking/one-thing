import { useEffect, useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { refId, registerContentKind } from '../../workbench/kinds'
import { CENTER_REGION, edgeRegion } from '../../workbench/regions'
import { ErrorBoundary } from '../../components/ErrorBoundary'
import { FrameCoalescer } from '../../ui/frame-coalescer'
import { ChatStream } from '../ChatStream'
import { useMessageLocate } from '../use-message-locate'
import { useChatSourceOf } from '../../data/chat-source'
import { ComposerCompanion } from './ComposerCompanion'
import { ComputerLivePanel } from '../computer/ComputerLivePanel'
import { composerStageOf } from './composer-stage'
import { currentSessions, useSessionsSource } from '../../data/sessions-source'
import { findSession } from '../../expose/projection'
import { useSessionDir } from '../files/bind-workdir'
import { useLiveTitleStore } from '../../stage/live-title'
import { t, useT } from '../../i18n'
import { useExposeStore } from '../../expose/store'
import { BookingLine, RunNotices } from '../../expose/components/RunNotices'
import { sidebarErrorText } from '../../expose/sidebar-errors'
import { sessionSidebar } from '../../data/sessions-sidebar'
import { notify } from '../../services/notify'
import { NEW_SESSION_KEY, SESSION_KIND, isNewAutomationRef, sessionIdOfRef } from '../session-ref'
import { NewAutomation } from '../../automation/NewAutomation'
import { useAutomationOf } from '../../data/automations-source'
import { dropComposerDraft } from '../../composer/drafts'
import { disposeComposerStore } from '../../composer/store'
import { Composer } from '../../composer/components/Composer'
import { OldVersionBar } from '../message/OldVersionBar'
import { SessionAsideFrame } from '../session-asides-index'
import type { ContentRef } from '../../workbench/kinds'
import s from './ChatLeaf.module.css'


function SessionLeaf({ contentRef }: { contentRef: ContentRef }) {
  const sessionId = sessionIdOfRef(contentRef) ?? ''
  const chatRef = useRef<HTMLDivElement>(null)
  const areaRef = useRef<HTMLDivElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  useComposerGeometry(areaRef, dockRef)
  const flashMessageId = useMessageLocate(sessionId, chatRef)
  const summaryCount = useSessionsSource((st) => findSession(st.sessions, sessionId)?.messageCount ?? null)
  const justCreated = useSessionsSource((st) => st.justCreatedIds.has(sessionId))
  const status = useChatSourceOf(sessionId, (state) => state.status)
  const viewingOld = useChatSourceOf(sessionId, (state) => state.oldVersion !== undefined)
  const automated = useAutomationOf(sessionId) !== undefined
  const blank = useChatSourceOf(sessionId, (state) =>
    composerStageOf({
      sessionId,
      status: state.status,
      hasContent: state.messages.length > 0 || state.overlay.length > 0,
      summaryCount,
      justCreated,
    }),
  )
  const composerStage = blank && !automated
  const stageKnown = sessionId === '' || justCreated || status === 'ready' || status === 'error' || summaryCount === 0
  useLayoutEffect(() => {
    dockRef.current?.removeAttribute('data-composer-animate')
  }, [sessionId])
  useEffect(() => {
    const dock = dockRef.current
    if (!dock) return
    if (!stageKnown) {
      dock.removeAttribute('data-composer-animate')
      return
    }
    let inner = 0
    const outer = window.requestAnimationFrame(() => {
      inner = window.requestAnimationFrame(() => dock.setAttribute('data-composer-animate', ''))
    })
    return () => {
      window.cancelAnimationFrame(outer)
      window.cancelAnimationFrame(inner)
    }
  }, [stageKnown, sessionId])
  return (
    <SessionAsideFrame sessionId={sessionId}>
      <div className={s.chatArea} ref={areaRef}>
        <SessionIdentity contentRef={contentRef} sessionId={sessionId} />
        
        <ErrorBoundary where="chat">
          <ChatStream
            sessionId={sessionId}
            scrollRef={chatRef}
            flashMessageId={flashMessageId}
            composerStage={composerStage}
          />
        </ErrorBoundary>
        
        <div
          className={s.composerDock}
          ref={dockRef}
          data-composer-dock
          data-composer-empty={composerStage || undefined}
          data-testid="composer-dock"
        >
          <ErrorBoundary where="run-notices">
            <RunNotices sessionId={sessionId} />
          </ErrorBoundary>
          <ErrorBoundary where="composer">
            {viewingOld ? <OldVersionBar sessionId={sessionId} /> : <Composer sessionId={sessionId} owner={refId(contentRef)} />}
          </ErrorBoundary>
          
          <BookingLine sessionId={sessionId} />
          <ComposerCompanion />
        </div>
        <ComputerLivePanel sessionId={sessionId} />
      </div>
    </SessionAsideFrame>
  )
}

function composerReserveOf(dock: HTMLElement): number {
  const dockRect = dock.getBoundingClientRect()
  const rest = dock.querySelector('[data-composer-rest]')
  if (!rest) return dockRect.height
  const above = dock.querySelector<HTMLElement>('[data-composer-above]')?.offsetHeight ?? 0
  return dockRect.bottom - rest.getBoundingClientRect().top + above
}

function useComposerGeometry(
  areaRef: RefObject<HTMLDivElement | null>,
  dockRef: RefObject<HTMLDivElement | null>,
): void {
  useLayoutEffect(() => {
    const area = areaRef.current
    const dock = dockRef.current
    if (!area || !dock || typeof ResizeObserver !== 'function') return

    const write = (name: string, px: number) => {
      area.style.setProperty(name, `${Math.round(px)}px`)
    }
    const measure = () => {
      write('--composer-h', composerReserveOf(dock))
      write('--center-h', area.getBoundingClientRect().height)
    }
    measure()

    const coalescer = new FrameCoalescer(measure)
    const observer = new ResizeObserver(() => coalescer.schedule())
    observer.observe(dock)
    observer.observe(area)
    return () => {
      coalescer.cancel()
      observer.disconnect()
      area.style.removeProperty('--composer-h')
      area.style.removeProperty('--center-h')
    }
  }, [areaRef, dockRef])
}

function SessionIdentity({
  contentRef,
  sessionId,
}: {
  contentRef: ContentRef
  sessionId: string
}): null {
  const tr = useT()
  const sessions = useSessionsSource((st) => st.sessions)
  const session = findSession(sessions, sessionId)
  const pending = session?.titlePending === true
  const text = pending ? tr('session.naming') : session?.title || tr('topbar.newSession')
  const { cwd, pending: picking, pick, choosable } = useSessionDir(sessionId)
  const chooseLabel = tr('composer.workdirUnset')
  const id = refId(contentRef)
  useEffect(() => {
    useLiveTitleStore.getState().setLiveTitle(id, {
      text,
      skeleton: pending,
      ...(cwd && choosable ? { tip: { path: cwd, dir: true } } : {}),
      ...(choosable ? { menuAction: { label: chooseLabel, busy: picking, run: pick } } : {}),
    })
  }, [id, text, cwd, choosable, chooseLabel, pending, picking, pick])
  useEffect(() => () => useLiveTitleStore.getState().setLiveTitle(id, null), [id])
  return null
}

export function seedSessionKey(): string {
  const id = useExposeStore.getState().currentSessionId
  if (!id) return NEW_SESSION_KEY
  return currentSessions().some((session) => session.id === id) ? id : NEW_SESSION_KEY
}

registerContentKind(
  {
    id: SESSION_KIND,
    singleton: false,
    resident: { region: CENTER_REGION, seed: seedSessionKey },
    barredRegions: [edgeRegion('left')],
    title: (ref) => {
      if (isNewAutomationRef(ref)) return { text: t('automation.new') }
      const id = sessionIdOfRef(ref) ?? ''
      const session = id ? findSession(currentSessions(), id) : undefined
      if (session?.titlePending) return { text: t('session.naming'), skeleton: true }
      return { text: session?.title || t('topbar.newSession') }
    },
    icon: (ref) => (isNewAutomationRef(ref) ? 'Clock' : 'MessagesSquare'),
    render: (ref) => (isNewAutomationRef(ref) ? <NewAutomation owner={refId(ref)} /> : <SessionLeaf contentRef={ref} />),
    focusInto: 'composer',
    rename: {
      can: (ref) => Boolean(sessionIdOfRef(ref)),
      commit: (ref, name) => {
        const id = sessionIdOfRef(ref)
        if (!id) return undefined
        const sidebar = sessionSidebar()
        if (!sidebar) return useExposeStore.getState().commitRename(id, name)
        return sidebar.rename(id, name).then((outcome) => {
          if (outcome.ok) return
          notify({
            level: 'error',
            source: 'session.rename',
            title: t('sessionSidebar.failed.rename'),
            body: sidebarErrorText(outcome, t),
            detail: outcome.message,
          })
        })
      },
    },
    spawn: async () => {
      /* ⌘T 也只占位:拿回保留键就摆一片空白页(首次发送才落库),已开着则召唤过了、不摆。 */
      const key = await useExposeStore.getState().newSessionDetached()
      return key ? { kind: SESSION_KIND, key } : null
    },
    dispose: (ref) => {
      const id = sessionIdOfRef(ref)
      /*
       * **空白页(`''`)不收**:它的草稿与 composer store 要活着等人回来 ——
       * 切走去别的会话(这一格被顶掉)再点新建,字与附件都还在。
       * 兑现时草稿已由 handOverComposerDraft 转给真 id,这里再收只会误伤
       * 那批附件的 objectURL。真会话照旧:关格即丢草稿。
       */
      if (!id) return
      dropComposerDraft(id)
      disposeComposerStore(id)
    },
  },
  import.meta.hot,
)
