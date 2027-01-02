import {
  memo,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type RefCallback,
  type RefObject,
} from 'react'
import { chatSources, loadOlderChatMessages, useChatSourceOf } from '../data/chat-source'
import { useSessionsSource } from '../data/sessions-source'
import { sessionCwdOf } from '../data/files-source'
import { OrphanPermissions } from './permission/PermissionSlot'
import { readSessionScrollAnchor, type ScrollAnchor } from '../data/session-view-state'
import { CHAT_WINDOW_STEP, growChatWindow, useChatWindowStart } from './chat-window'
import { messageRefKind } from './message-ref-kinds'
import { sessionRefIdOf } from './session-ref'
import {
  projectedBranchesOf,
  projectedCompareOf,
  projectedExtensionMarksOf,
  projectedFailedRunOf,
  projectedTranslationOf,
  projectedDeclinedProposalsOf,
  projectedWriterOf,
  saidOnWechat,
  type ProjectedWriter,
  projectedTurnStartOf,
  type LedgerNotice,
  type ProjectedBranches,
  type ProjectedCompare,
  type ProjectedMessage,
} from '../data/chat-view-types'
import type { OverlayEntry } from '../data/chat-fold'
import { ReferenceHost } from '../references/host-context'
import type { ResolvedSegment } from '../references/segment'
import { useT, type TFn } from '../i18n'
import { resolveIcon } from '../components/icons'
import { CARD_FLIP_MS, currentMotionTier } from '../components/motion'
import { ButtonBase } from '../ui/ButtonBase'
import { assembleMessage } from './assemble'
import { isFailedSent, messageSender } from './message-senders'
import { isSentIntoRef, ownRefsOf, placedKeys, placeRefs, type MessageRef, type MessageRefPlacement } from './message-refs'
import { RowElementBook } from './row-elements'
import { RowHeightObserver, rowHeightsOf } from './row-heights'
import { Seam, SeamLabel, SeamLine } from './seam/Seam'
import { DomScrollPort, type ScrollPort } from './viewport/scroll-port'
import { useViewportAnchor } from './viewport/use-viewport-anchor'
import { GeometryReportContext, useGeometryReport } from './geometry-report'
import type { SegmentModel } from './model/segments'
import { resolveSegment } from './segments/registry'
import { MessageActions } from './message/MessageActions'
import { BranchSwitch } from './message/BranchSwitch'
import { MessageChrome } from './message/MessageChrome'
import { ExtensionNotice } from './message/ExtensionNotice'
import { MessageRefs } from './message/MessageRefs'
import { SentMessage } from './message/SentMessage'
import { StopNotice } from './message/StopNotice'
import { TranslationNote } from './message/TranslationNote'
import { TurnEditor, UserTurnActions } from './message/UserTurn'
import { AutomationNote } from '../automation/AutomationNote'
import { ProposalCard } from '../automation/ProposalCard'
import { RunSeam } from '../automation/RunSeam'
import { canRepeatTurnIn } from '../automation/RepeatTurnButton'
import { proposalsOf } from '../automation/automation-proposal'
import { CompareCard } from './message/CompareCard'
import turn from './message/UserTurn.module.css'
import { AgentNoticeLine, LedgerNoticeLine } from './message/AgentNoticeRow'
import { useSessionAgentNotices, type AgentNotice } from '../data/agent-notices-source'
import { MessageSourceFoot } from './research/SourceFoot'
import { TurnReply } from './message/TurnReply'
import { ToolStatusHead } from './tools/ToolCard'
import { UserMessageBody } from './user-message'
import { UserFiles, UserImages, isImageAttachment } from './user-attachments'
import u from './user-attachments.module.css'
import { messageAttachmentMetadata } from '../data/message-attachments'
import type { MessageAttachmentMetadata } from '../data/message-attachments'
import type { UserContentPart } from './user-message'
import { FocusScope } from '../focus/FocusScope'
import { followFace } from './follow'
import { FollowPill } from './FollowPill'
import s from './ChatStream.module.css'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '../ui/Empty'

const ClipIcon = resolveIcon('Paperclip')
const RetryIcon = resolveIcon('RotateCcw')
const RouteIcon = resolveIcon('ArrowLeftRight')

interface Props {
  sessionId: string
  scrollRef?: RefObject<HTMLDivElement | null>
  flashMessageId?: string | null
  composerStage?: boolean
}

export function ChatStream({ sessionId, scrollRef, flashMessageId, composerStage }: Props) {
  const t = useT()
  const status = useChatSourceOf(sessionId, (st) => st.status)
  const error = useChatSourceOf(sessionId, (st) => st.error)
  const messages = useChatSourceOf(sessionId, (st) => st.messages)
  const activeMessageId = useChatSourceOf(sessionId, (st) => st.activeMessageId)
  const overlay = useChatSourceOf(sessionId, (st) => (st.oldVersion ? NO_OVERLAY : st.overlay))
  const hasMoreBefore = useChatSourceOf(sessionId, (st) => st.hasMoreBefore)
  const loadingOlder = useChatSourceOf(sessionId, (st) => st.loadingOlder)
  const olderTick = useChatSourceOf(sessionId, (st) => st.olderTick)
  const agentNotices = useSessionAgentNotices(sessionId)
  const cwd = useSessionsSource((st) => sessionCwdOf(st.sessions, sessionId))
  const ledgerNotices = useChatSourceOf(sessionId, (st) => st.ledgerNotices) ?? NO_LEDGER_NOTICES

  const entryRef = useRef<{ sid: string; anchor: ScrollAnchor | undefined } | undefined>(undefined)
  if (!entryRef.current || entryRef.current.sid !== sessionId) {
    entryRef.current = {
      sid: sessionId,
      anchor: messages.length > 0 ? readSessionScrollAnchor(sessionId) : undefined,
    }
  }
  const windowStart = useChatWindowStart(sessionId, messages, entryRef.current.anchor)
  const olderMarkText = loadingOlder
    ? t('chat.olderLoading')
    : windowStart > 0 || hasMoreBefore
      ? t('chat.olderMore')
      : ''
  const visible = useMemo(
    () => (windowStart <= 0 ? messages : messages.slice(windowStart)),
    [messages, windowStart],
  )
  const placedRefs = useRef<MessageRefPlacement | undefined>(undefined)
  const refsByMessage = useMemo(() => placeRefs(messages, placedRefs.current), [messages])
  useLayoutEffect(() => {
    placedRefs.current = refsByMessage
  }, [refsByMessage])
  const refKeys = useMemo(() => placedKeys(refsByMessage), [refsByMessage])
  const seatRef = useRef<HTMLDivElement | null>(null)

  const scrollRefBox = useRef(scrollRef)
  scrollRefBox.current = scrollRef
  const portRef = useRef<DomScrollPort | undefined>(undefined)
  if (!portRef.current) {
    portRef.current = new DomScrollPort(
      () => scrollRefBox.current?.current ?? null,
      () => seatRef.current,
    )
  }
  const port = portRef.current

  const expandOnScroll = useTailWindow(
    scrollRef,
    port,
    sessionId,
    messages.length,
    windowStart,
    hasMoreBefore,
    olderTick,
  )

  useEffect(() => {
    chatSources.acquire(sessionId)
    return () => chatSources.release(sessionId)
  }, [sessionId])

  const foldedSessionId = useChatSourceOf(sessionId, (st) => st.sessionId)
  const sentTick = useChatSourceOf(sessionId, (st) => st.sentTick)
  const lastDeltaAt = useChatSourceOf(sessionId, (st) => st.lastDeltaAt)

  const retryingId = useChatSourceOf(sessionId, (st) => st.retryPending?.messageId)

  const tailMessage = messages[messages.length - 1]

  const {
    follow,
    jumpToBottom,
    onScrollWithFollow,
    report: geometryReport,
    noteRowHeight,
  } = useViewportAnchor({
    scrollRef,
    port,
    sessionId: foldedSessionId,
    messageCount: messages.length,
    sentTick,
    lastDeltaAt,
    activeMessageId,
    retryingId,
    tailMessageId: tailMessage?.id,
    onScroll: expandOnScroll,
  })

  const rowBooksRef = useRef<{
    sid: string
    ledger: RowElementBook
    overlay: RowElementBook
    heights: RowHeightObserver | undefined
  } | undefined>(undefined)
  if (!rowBooksRef.current || rowBooksRef.current.sid !== sessionId) {
    rowBooksRef.current = {
      sid: sessionId,
      ledger: new RowElementBook(),
      overlay: new RowElementBook(),
      heights: sessionId ? new RowHeightObserver(rowHeightsOf(sessionId), noteRowHeight) : undefined,
    }
  }
  const rowBooks = rowBooksRef.current
  const wasAwaitingRef = useRef(false)
  const rowHeights = rowBooks.heights

  useLayoutEffect(() => {
    if (!rowHeights) return
    const root = scrollRef?.current
    if (root) rowHeights.attach(root)
    return () => rowHeights.dispose()
  }, [rowHeights, scrollRef])

  const ledgerRowElements: ReactElement[] = []
  let noticeIndex = 0
  const windowIsPartial = windowStart > 0 || hasMoreBefore
  const firstAt = visible[0]?.timestamp
  if (windowIsPartial && firstAt !== undefined) {
    while (noticeIndex < agentNotices.length && agentNotices[noticeIndex].at < firstAt) noticeIndex += 1
  }
  const flushNotices = (before: number | undefined) => {
    while (noticeIndex < agentNotices.length && (before === undefined || agentNotices[noticeIndex].at < before)) {
      ledgerRowElements.push(agentNoticeRow(agentNotices[noticeIndex]))
      noticeIndex += 1
    }
  }
  let ledgerIndex = 0
  if (ledgerNotices.length > 0 && windowIsPartial) {
    const shown = new Set(visible.map((message) => message.id))
    while (ledgerIndex < ledgerNotices.length) {
      const anchor = ledgerNotices[ledgerIndex].beforeMessageId
      if (anchor === undefined || shown.has(anchor)) break
      ledgerIndex += 1
    }
  }
  const flushLedgerNotices = (beforeMessageId: string | undefined) => {
    while (ledgerIndex < ledgerNotices.length && ledgerNotices[ledgerIndex].beforeMessageId === beforeMessageId) {
      ledgerRowElements.push(<LedgerNoticeRow key={ledgerNotices[ledgerIndex].id} notice={ledgerNotices[ledgerIndex]} sessionId={sessionId} />)
      ledgerIndex += 1
    }
  }
  const today = new Date().toDateString()
  let lastRunText: string | undefined
  rowBooks.ledger.begin()
  for (const message of visible) {
    flushNotices(message.timestamp)
    if (ledgerIndex < ledgerNotices.length) flushLedgerNotices(message.id)
    const flash = message.id === flashMessageId
    if (message.role === 'user') {
      const rowRef = rowHeights?.refFor(message.id)
      const intrinsic = rowHeights?.heightAtMount(message.id)
      const writer = projectedWriterOf(message)
      const automated = writer?.kind === 'timer'
      const repeated = automated && message.content === lastRunText
      if (automated) lastRunText = message.content
      const sender = writer?.kind === 'session' && messageSender() !== undefined ? writer.id : undefined
      const elsewhere = sender !== undefined && (isFailedSent(message.content) || isSentIntoRef(refKeys, sender, message.content))
      const rows = rowBooks.ledger.take(
        message.id,
        [message, flash, t, sessionId, rowRef, intrinsic, repeated, automated ? today : undefined, elsewhere],
        () => {
        if (elsewhere && projectedBranchesOf(message) === undefined) return []
        const row = writer !== undefined ? (
          <SentRow key={message.id} message={message} writer={writer} bare={elsewhere || repeated} runAt={automated ? message.timestamp : undefined} sessionId={sessionId} flash={flash} rowRef={rowRef} intrinsicHeight={intrinsic} />
        ) : (
          <UserBubble
            key={message.id}
            t={t}
            sessionId={sessionId}
            messageId={message.id}
            text={message.content}
            parts={message.contentParts}
            status="landed"
            attachments={messageAttachmentMetadata(message)}
            flash={flash}
            rowRef={rowRef}
            intrinsicHeight={intrinsic}
            branches={projectedBranchesOf(message)}
            turnStart={projectedTurnStartOf(message)}
            compare={projectedCompareOf(message)}
            onWechat={saidOnWechat(message)}
          />
        )
        return [row]
        },
      )
      for (const row of rows) ledgerRowElements.push(row)
      continue
    }
    const streaming = message.id === activeMessageId
    const retiring = message.id === retryingId
    const rowRef = rowHeights?.refFor(message.id)
    const intrinsic = rowHeights?.heightAtMount(message.id)
    const refs = refsByMessage.get(message.id)
    const routed = message.route !== undefined
    const routeId = `${message.id}#route`
    const routeRef = routed ? rowHeights?.refFor(routeId) : undefined
    const routeIntrinsic = routed ? rowHeights?.heightAtMount(routeId) : undefined
    const rows = rowBooks.ledger.take(
      message.id,
      [message, refs, streaming, flash, retiring, t, sessionId, cwd, rowRef, intrinsic, routeRef, routeIntrinsic],
      () => {
        if (failedSilently(message, streaming)) return []
        const row = (
          <MessageRow
            key={message.id}
            t={t}
            sessionId={sessionId}
            baseDir={cwd || undefined}
            message={message}
            refs={refs}
            streaming={streaming}
            flash={flash}
            retiring={retiring}
            arriving={wasAwaitingRef.current && streaming}
            rowRef={rowRef}
            intrinsicHeight={intrinsic}
          />
        )
        return routed ? [routeSeamRow(message, t, routeRef, routeIntrinsic), row] : [row]
      },
    )
    for (const row of rows) ledgerRowElements.push(row)
  }
  rowBooks.ledger.end()
  flushNotices(undefined)
  if (ledgerIndex < ledgerNotices.length) flushLedgerNotices(undefined)

  const overlayRowElements: ReactElement[] = []
  const nextSendStartsTurn = activeMessageId === undefined
  rowBooks.overlay.begin()
  for (const entry of overlay) {
    const rows = rowBooks.overlay.take(entry.id, [entry, t, sessionId, nextSendStartsTurn], () => [
      entry.kind === 'notice'
        ? <NoticeRow key={entry.id} t={t} />
        : (
            <UserBubble
              key={entry.messageId ?? entry.id}
              t={t}
              sessionId={sessionId}
              text={entry.text}
              segments={entry.segments}
              status={entry.status === 'failed' ? 'failed' : 'pending'}
              attachments={messageAttachmentMetadata({
                id: entry.id,
                attachments: entry.files?.map((file) => ({ file, fileName: file.name, mimeType: file.type, size: file.size })),
              })}
              attachmentCount={entry.attachments}
              error={entry.error}
              entryId={entry.id}
              startsTurn={nextSendStartsTurn}
            />
          ),
    ])
    for (const row of rows) overlayRowElements.push(row)
  }
  rowBooks.overlay.end()

  const activeAssistantReady =
    activeMessageId !== undefined && messages.some((message) => message.id === activeMessageId && message.isStreaming === true)
  const sending = overlay.findLast((entry) => entry.kind === 'pending' && entry.status === 'sending')
  const bridging = useLandedSendBridge(sending?.kind === 'pending' ? sending.messageId : undefined, tailMessage?.id)
  const awaitingAssistant = !activeAssistantReady && (sending !== undefined || bridging)
  useEffect(() => {
    wasAwaitingRef.current = awaitingAssistant
  }, [awaitingAssistant])

  return (
    <ReferenceHost sessionId={sessionId} {...(cwd ? { cwd } : {})}>
    
    <FocusScope scope="chat" owner={sessionRefIdOf(sessionId)} rootRef={scrollRef}>
      {({ scopeProps }) => (
        <GeometryReportContext.Provider value={geometryReport}>
        <>
        
        <div
          {...scopeProps}
          className={`${s.scroll} ${s.following}`}
          data-edges={activeMessageId !== undefined && follow.mode === 'pinned' ? '' : undefined}
          onScroll={onScrollWithFollow}
          data-testid="chat-stream"
          data-follow={follow.mode}
        >
          <div className={s.column}>
            
            {!sessionId && !composerStage && (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>{t('chat.noSession')}</EmptyTitle>
                </EmptyHeader>
              </Empty>
            )}
            
            {sessionId && status === 'loading' && !composerStage && <p className={s.empty}>{t('chat.loading')}</p>}
            {sessionId && status === 'error' && (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>{t('chat.error')}</EmptyTitle>
                  <EmptyDescription className={s.errorText}>{error}</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
            
            {sessionId && status === 'ready' && messages.length > 0 && (
              <p className={s.olderMark} aria-hidden={!olderMarkText || undefined}>
                {olderMarkText}
              </p>
            )}

            
            
            {[
              ...ledgerRowElements,
              ...overlayRowElements,
              ...(awaitingAssistant
                ? [
                    <article key="pending-working" className={`${s.row} typeset`} data-pending-turn="">
                      <ToolStatusHead thinking={false} />
                    </article>,
                  ]
                : []),
              ...(sessionId && status === 'ready' ? [<AutomationNote key="automation" sessionId={sessionId} lastMessageAt={overlay.length > 0 ? Number.POSITIVE_INFINITY : (messages.at(-1)?.timestamp ?? null)} />] : []),
              ...(sessionId ? [<OrphanPermissions key="orphan-permissions" sessionId={sessionId} messages={messages} />] : []),
              <div key="seat" ref={seatRef} className={s.seat} data-seat="" aria-hidden="true" />,
            ]}
          </div>
        </div>
        
        
        <FollowPill
          key={sessionId}
          face={followFace(follow, activeMessageId !== undefined)}
          onJump={jumpToBottom}
        />
        </>
        </GeometryReportContext.Provider>
      )}
    </FocusScope>
    </ReferenceHost>
  )
}

const REPLY_ROW_GRACE_MS = 2000

function useLandedSendBridge(sendingId: string | undefined, tailId: string | undefined): boolean {
  const sentRef = useRef<string | undefined>(undefined)
  if (sendingId !== undefined) sentRef.current = sendingId
  const landedId = sendingId === undefined && tailId !== undefined && tailId === sentRef.current ? tailId : undefined
  const [expiredId, setExpiredId] = useState<string | undefined>(undefined)
  useEffect(() => {
    if (landedId === undefined) return
    const timer = window.setTimeout(() => setExpiredId(landedId), REPLY_ROW_GRACE_MS)
    return () => window.clearTimeout(timer)
  }, [landedId])
  return landedId !== undefined && landedId !== expiredId
}

const CHAT_NEAR_TOP_SCREENS = 2

function useTailWindow(
  scrollRef: RefObject<HTMLDivElement | null> | undefined,
  port: ScrollPort,
  sessionId: string,
  total: number,
  windowStart: number,
  hasMoreBefore: boolean,
  olderTick: number,
): () => void {
  const pending = useRef<{ top: number; height: number } | undefined>(undefined)
  const windowStartRef = useRef(windowStart)
  windowStartRef.current = windowStart
  const hasMoreBeforeRef = useRef(hasMoreBefore)
  hasMoreBeforeRef.current = hasMoreBefore

  const grow = useCallback(
    (nextStart: number) => {
      const el = scrollRef?.current
      pending.current = el && el.clientHeight > 0
        ? { top: el.scrollTop, height: el.scrollHeight }
        : undefined
      const changed = growChatWindow(sessionId, nextStart)
      if (!changed) pending.current = undefined
    },
    [scrollRef, sessionId],
  )

  useLayoutEffect(() => {
    const captured = pending.current
    pending.current = undefined
    const el = scrollRef?.current
    if (!captured || !el) return
    if (el.clientHeight === 0) return
    const delta = el.scrollHeight - captured.height
    if (delta === 0) return
    port.setTop(captured.top + delta, 'late-insert')
  }, [windowStart, olderTick, scrollRef, port])

  useEffect(() => {
    if (windowStart <= 0 || total === 0) return
    let cancelled = false
    const run = () => {
      if (cancelled) return
      startTransition(() => grow(windowStart - CHAT_WINDOW_STEP))
    }
    const idle = (window as IdleWindow).requestIdleCallback
    if (typeof idle === 'function') {
      const handle = idle(run)
      return () => {
        cancelled = true
        ;(window as IdleWindow).cancelIdleCallback?.(handle)
      }
    }
    const handle = window.setTimeout(run, 0)
    return () => {
      cancelled = true
      window.clearTimeout(handle)
    }
  }, [windowStart, total, grow])

  return useCallback(() => {
    const el = scrollRef?.current
    if (!el) return
    if (el.scrollTop > el.clientHeight * CHAT_NEAR_TOP_SCREENS) return
    const start = windowStartRef.current
    if (start > 0) {
      grow(start - CHAT_WINDOW_STEP)
      return
    }
    if (!hasMoreBeforeRef.current) return
    pending.current = el.clientHeight > 0 ? { top: el.scrollTop, height: el.scrollHeight } : undefined
    if (!loadOlderChatMessages(sessionId)) pending.current = undefined
  }, [scrollRef, grow, sessionId])
}

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void) => number
  cancelIdleCallback?: (handle: number) => void
}


function intrinsicStyleOf(height: number | undefined): CSSProperties | undefined {
  if (height === undefined) return undefined
  return { '--msg-intrinsic-h': `${Math.round(height * 100) / 100}px` } as CSSProperties
}

function useIntrinsicStyle(height: number | undefined): CSSProperties | undefined {
  return useMemo(() => intrinsicStyleOf(height), [height])
}

const EMPTY_SEGMENTS: SegmentModel[] = []
const EMPTY_REFS: readonly MessageRef[] = []

function endsOnSettledRef(message: ProjectedMessage, own: readonly MessageRef[]): boolean {
  const last = own[own.length - 1]?.call
  return last !== undefined && last.status === 'completed' && message.toolCalls?.at(-1)?.id === last.id && message.contentParts?.at(-1)?.type !== 'text'
}

interface RowProps {
  t: TFn
  sessionId: string
  baseDir?: string
  message: ProjectedMessage
  refs?: readonly MessageRef[]
  streaming: boolean
  flash: boolean
  retiring?: boolean
  arriving?: boolean
  rowRef?: RefCallback<HTMLElement>
  intrinsicHeight?: number
}

function hasVisibleProse(segments: readonly SegmentModel[]): boolean {
  return segments.some(segment => resolveSegment(segment.kind).prose?.(segment) ?? false)
}

const MessageRow = memo(function MessageRow({
  t,
  sessionId,
  baseDir,
  message,
  refs = EMPTY_REFS,
  streaming,
  flash,
  retiring = false,
  arriving = false,
  rowRef,
  intrinsicHeight,
}: RowProps) {
  const role = message.role
  const intrinsicStyle = useIntrinsicStyle(intrinsicHeight)
  const className = [s.row, 'typeset', flash && s.flash, retiring && s.rowRetiring]
    .filter(Boolean)
    .join(' ')
  const report = useGeometryReport()
  const wasRetiring = useRef(retiring)
  useLayoutEffect(() => {
    const started = retiring && !wasRetiring.current
    wasRetiring.current = retiring
    if (!started) return
    if (currentMotionTier() === 'none') return
    report.toggle({ el: null, open: false, durationMs: CARD_FLIP_MS })
  }, [retiring, report])

  const prose = role === 'assistant' || role === 'system'
  const segments = prose ? assembleMessage(message) : EMPTY_SEGMENTS
  const translation = projectedTranslationOf(message)
  const ownRefs = ownRefsOf(message)
  const proposals = proposalsOf(message)
  const declinedProposals = projectedDeclinedProposalsOf(message)
  const extensionMarks = projectedExtensionMarksOf(message)
  const ctx = useMemo(
    () => ({ messageId: message.id, streaming, sessionId, ...(baseDir ? { baseDir } : {}) }),
    [message.id, streaming, sessionId, baseDir],
  )

  return (
    <article
      ref={rowRef}
      className={className}
      style={intrinsicStyle}
      data-message-id={message.id}
      data-role={role}
    >
      

      {role === 'error' && (
        <div className={s.errorCard} role="alert" data-slot="error">
          <span className={s.errorTitle}>{t('chat.errorCard')}</span>
          
          <span className={s.errorBody}>{message.errorDetails || message.content}</span>
        </div>
      )}

      {prose && (
        <>
          
          <TurnReply
            messageId={message.id}
            segments={segments}
            streaming={streaming}
            ctx={ctx}
            groupable={role === 'assistant'}
            arriving={arriving}
            awaitingReply={streaming && endsOnSettledRef(message, ownRefs)}
          />
          {!streaming && proposals.map((proposal) => (
            <ProposalCard key={proposal.callId} sessionId={sessionId} baseDir={baseDir ?? null} proposal={proposal} declined={declinedProposals.includes(proposal.callId)} />
          ))}
          {ownRefs.length > 0 && <MessageRefs sessionId={sessionId} own={ownRefs} refs={refs} streaming={streaming} />}
          
          <MessageSourceFoot segments={segments} messageId={message.id} ctx={ctx} />
          
          {role === 'assistant' && !streaming && translation && (
            <div className={s.lateRow}>
              <TranslationNote sessionId={sessionId} messageId={message.id} translation={translation} />
            </div>
          )}
          
          {role === 'assistant' && !streaming && message.errorDetails && projectedFailedRunOf(message) === undefined && (
            <div className={s.lateRow}>
              <div className={s.errorCard} role="alert" data-slot="error">
                <span className={s.errorTitle}>{t('chat.errorCard')}</span>
                <span className={s.errorBody}>{message.errorDetails}</span>
              </div>
            </div>
          )}
          
          
          
          {!streaming && message.stop && (
            <div className={s.lateRow}>
              <StopNotice stop={message.stop} hasVisibleText={hasVisibleProse(segments)} />
            </div>
          )}
          
          {!streaming && extensionMarks && (
            <div className={s.lateRow}>
              <ExtensionNotice marks={extensionMarks} />
            </div>
          )}

          <MessageChrome
            streaming={streaming}
            actions={
              role === 'assistant' ? (
                <MessageActions
                  sessionId={sessionId}
                  messageId={message.id}
                  text={message.content ?? ''}
                />
              ) : undefined
            }
          />
        </>
      )}
    </article>
  )
})

const UserBubble = memo(function UserBubble({
  t,
  sessionId,
  messageId,
  text,
  parts,
  segments,
  status,
  attachments,
  attachmentCount = 0,
  error,
  entryId,
  flash,
  rowRef,
  intrinsicHeight,
  branches,
  turnStart,
  compare,
  onWechat = false,
  startsTurn = false,
}: {
  t: TFn
  sessionId: string
  messageId?: string
  text?: string
  parts?: readonly UserContentPart[]
  segments?: readonly ResolvedSegment[]
  status: 'pending' | 'failed' | 'landed'
  attachments?: readonly MessageAttachmentMetadata[]
  attachmentCount?: number
  error?: string
  entryId?: string
  flash?: boolean
  rowRef?: RefCallback<HTMLElement>
  intrinsicHeight?: number
  branches?: ProjectedBranches
  turnStart?: boolean
  compare?: ProjectedCompare
  onWechat?: boolean
  startsTurn?: boolean
}) {
  const intrinsicStyle = useIntrinsicStyle(intrinsicHeight)
  const [editing, setEditing] = useState(false)
  const canEdit = useChatSourceOf(sessionId, (st) => st.editMessage !== undefined && st.retryHidden !== true && !st.oldVersion)
  const canCompare = useChatSourceOf(sessionId, (st) => st.compareModels !== undefined && st.retryHidden !== true && !st.oldVersion)
  const retry = useChatSourceOf(sessionId, (st) => st.retry)
  const dismiss = useChatSourceOf(sessionId, (st) => st.dismiss)
  const canRepeat = Boolean(text?.trim()) && canRepeatTurnIn(sessionId)
  const landed = status === 'landed'
  const failed = status === 'failed'
  const hasActions = canEdit || canCompare || canRepeat
  const actionable = landed && turnStart === true && messageId !== undefined && hasActions
  const footReserved = useRef(false)
  if (status === 'pending') footReserved.current = startsTurn && hasActions
  const images = attachments?.filter(isImageAttachment) ?? []
  const files = attachments?.filter((a) => !isImageAttachment(a)) ?? []
  const hasBody = Boolean(segments?.length || parts?.length || text?.trim())
  const showBubble = hasBody || files.length > 0 || failed
  const bubble = (
    <div
      className={[s.user, !landed && s.pending, failed && s.pendingFailed]
        .filter(Boolean)
        .join(' ')}
      data-testid={landed ? undefined : `chat-pending-${failed ? 'failed' : 'sending'}`}
    >
      
      <UserMessageBody text={text} parts={parts} segments={segments} />
      <UserFiles sessionId={sessionId} attachments={files} />
      {!attachments?.length && attachmentCount > 0 && (
        <span className={s.sentAtt}>
          <ClipIcon className={s.sentAttIcon} strokeWidth={1.8} aria-hidden="true" />
          {attachmentCount}
        </span>
      )}
      {failed && entryId !== undefined && (
        <span className={s.pendingFoot}>
          
          <span className={s.pendingError}>{error}</span>
          
          <ButtonBase className={s.pendingAction} onClick={() => retry(entryId)}>
            <RetryIcon className={s.pendingIcon} strokeWidth={1.9} aria-hidden="true" />
            {t('chat.retry')}
          </ButtonBase>
          <ButtonBase className={s.pendingAction} onClick={() => dismiss(entryId)}>
            {t('chat.discard')}
          </ButtonBase>
        </span>
      )}
    </div>
  )

  return (
    <article
      ref={rowRef}
      className={[s.row, 'typeset', flash && s.flash].filter(Boolean).join(' ')}
      style={intrinsicStyle}
      data-message-id={messageId}
      data-role="user"
      data-pending={landed ? undefined : status}
    >
      
      {images.length > 0 ? (
        <div className={u.withImages}>
          <UserImages sessionId={sessionId} images={images} pending={!landed && !failed} />
          {editing && messageId !== undefined ? <TurnEditor sessionId={sessionId} messageId={messageId} initial={text ?? ''} onClose={() => setEditing(false)} /> : showBubble && bubble}
        </div>
      ) : editing && messageId !== undefined ? (
        <TurnEditor sessionId={sessionId} messageId={messageId} initial={text ?? ''} onClose={() => setEditing(false)} />
      ) : (
        bubble
      )}
      
      {!failed && !editing && (actionable || branches || onWechat || footReserved.current) ? (
        <div className={`${turn.foot} ${actionable ? '' : turn.footReserved}`} data-slot="chrome">
          {actionable && messageId !== undefined ? (
            <UserTurnActions sessionId={sessionId} messageId={messageId} text={text ?? ''} canEdit={canEdit} canCompare={canCompare} canRepeat={canRepeat} onEdit={() => setEditing(true)} />
          ) : null}
          {branches ? <BranchSwitch sessionId={sessionId} branches={branches} /> : null}
          {onWechat ? <span className={turn.via} data-testid="said-on-wechat">{t('chat.sent.wechat')}</span> : null}
        </div>
      ) : null}
      {landed && compare
        ? compare.runs.map((run) => (
            <CompareCard key={run.jobId} sessionId={sessionId} run={run} branches={branches} />
          ))
        : null}
    </article>
  )
})

function failedSilently(message: ProjectedMessage, streaming: boolean): boolean {
  return !streaming && projectedFailedRunOf(message) !== undefined && !message.contentParts?.length && !message.toolCalls?.length
}

function SentRow({ message, writer, bare, runAt, sessionId, flash, rowRef, intrinsicHeight }: {
  message: ProjectedMessage
  writer: ProjectedWriter
  bare: boolean
  runAt?: number
  sessionId: string
  flash: boolean
  rowRef?: RefCallback<HTMLElement>
  intrinsicHeight?: number
}) {
  const intrinsicStyle = useIntrinsicStyle(intrinsicHeight)
  const branches = projectedBranchesOf(message)
  return (
    <article ref={rowRef} className={[s.row, 'typeset', flash && s.flash].filter(Boolean).join(' ')} style={intrinsicStyle} data-message-id={message.id} data-role="session">
      {runAt !== undefined && <RunSeam at={runAt} />}
      {!bare && <SentMessage sessionId={sessionId} messageId={message.id} writer={writer} text={message.content} at={message.timestamp} attachments={messageAttachmentMetadata(message)} />}
      {branches && (
        <div className={turn.foot} data-slot="chrome">
          <BranchSwitch sessionId={sessionId} branches={branches} />
        </div>
      )}
    </article>
  )
}

function agentNoticeRow(notice: AgentNotice): ReactElement {
  return (
    <article key={notice.id} className={`${s.row} typeset ${s.rowLate}`} data-agent-notice={notice.id}>
      <AgentNoticeLine notice={notice} />
    </article>
  )
}

const asksNowhere = () => false

function LedgerNoticeRow({ notice, sessionId }: { notice: LedgerNotice; sessionId: string }) {
  const useAsksHere = messageRefKind()?.useAsksHere ?? asksNowhere
  const asked = useAsksHere(sessionId, notice.openSessionId)
  if (asked && notice.level === 'warn') return null
  return (
    <article className={`${s.row} typeset ${s.rowLate}`} data-agent-notice={notice.id} data-ledger-notice="">
      <LedgerNoticeLine notice={notice} />
    </article>
  )
}

const NO_LEDGER_NOTICES: readonly LedgerNotice[] = []

const NO_OVERLAY: readonly OverlayEntry[] = []

function NoticeRow({ t }: { t: TFn }) {
  return <div className={`${s.user} ${s.declined}`}>{t('ask.rejected')}</div>
}


function routeSeamRow(
  message: ProjectedMessage,
  t: TFn,
  rowRef: RefCallback<HTMLElement> | undefined,
  intrinsicHeight: number | undefined,
) {
  return (
    <article
      key={`${message.id}#route`}
      ref={rowRef}
      className={`${s.row} typeset ${s.rowLate}`}
      style={intrinsicStyleOf(intrinsicHeight)}
      data-route-of={message.id}
    >
      <Seam data-state="settled" data-testid="route-seam">
        <SeamLine />
        <SeamLabel data-testid="route-label">
          <RouteIcon className={s.routeIcon} strokeWidth={1.9} aria-hidden="true" />
          {t('providers.routeFallbackApi')}
        </SeamLabel>
        <SeamLine />
      </Seam>
    </article>
  )
}
