import { useEffect, useLayoutEffect, useRef, useState, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUpRight, Folder } from '../../components/icons'
import { COPY_FEEDBACK_MS, EXIT_MS_BY_TIER, currentMotionTier } from '../../components/motion'
import type { ChatSourceState } from '../../data/chat-backend'
import { chatSources, useChatSourceOf } from '../../data/chat-source'
import { useHomeDir } from '../../data/home-dir'
import { useSessionFolder } from '../../data/next/session-folder-next'
import { lastReplyExcerpt, lastUserExcerpt } from '../../data/session-excerpt'
import type { SidebarCard } from '../../data/sessions-sidebar'
import type { SessionPresence } from '../../data/session-status'
import { useT, type MessageKey } from '../../i18n'
import { canRunClientActions, openLocalPath } from '../../platform/host'
import { copyText } from '../../services/clipboard'
import { notify } from '../../services/notify'
import { announce } from '../../ui/a11y/live-region'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import { PathText, abbreviateHome } from '../../ui/PathText'
import { Tooltip } from '../../ui/Tooltip'
import { dirHeadOf } from '../sidebar-model'
import s from './SessionPreview.module.css'

export const PREVIEW_DELAY_MS = 400

const KIND_LABEL = {
  chat: 'sessionPreview.kindChat',
  coding: 'sessionPreview.kindCoding',
  project: 'sessionPreview.kindProject',
} as const

const STATE_LABEL: Record<SessionPresence['kind'], MessageKey> = {
  running: 'sessionPreview.stateRunning',
  permission: 'sessionPreview.statePermission',
  failed: 'sessionPreview.stateFailed',
  aborted: 'sessionPreview.stateAborted',
}

const ROW_GAP = 10
const WINDOW_INSET = 8

const stopPropagation = (event: SyntheticEvent) => event.stopPropagation()

const statusOf = (state: ChatSourceState) => state.status

function useOpenFolder(): (path: string) => Promise<void> {
  const t = useT()
  return async (path) => {
    const done = await openLocalPath(path)
    if (done.ok || done.reason === 'unsupported') return
    notify({ level: 'error', source: 'expose.sessionPreview', title: t('sessionPreview.openFailed'), detail: done.error })
  }
}

function ProjectCrumb({ path, home }: { path: string; home: string | null }) {
  const t = useT()
  const open = useOpenFolder()
  const name = dirHeadOf(path).name
  const canOpen = canRunClientActions()
  const body = (
    <>
      <Folder aria-hidden="true" />
      <span className={s.crumbName}>{name}</span>
      <span className={s.crumbFull}>
        <Folder aria-hidden="true" />
        <span className={s.crumbPath}>
          <PathText path={path} home={home} keepSegments />
        </span>
        {canOpen && <ArrowUpRight aria-hidden="true" />}
      </span>
    </>
  )
  if (!canOpen) return <span className={s.crumb}>{body}</span>
  return (
    <ButtonBase
      className={s.crumb}
      aria-label={t('sessionPreview.openProject', { name })}
      onPointerDown={stopPropagation}
      onClick={(event) => {
        event.stopPropagation()
        void open(path)
      }}
    >
      {body}
    </ButtonBase>
  )
}

function CopyButton({ text, label }: { text: string; label: MessageKey }) {
  const t = useT()
  const [copied, setCopied] = useState<boolean | null>(null)
  useEffect(() => {
    if (copied === null) return
    const timer = setTimeout(() => setCopied(null), COPY_FEEDBACK_MS)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = async () => {
    const ok = await copyText(text)
    announce(t(ok ? 'common.copied' : 'common.copyFailed'))
    setCopied(ok)
  }
  return (
    <Button
      variant="ghost"
      size="xs"
      onPointerDown={stopPropagation}
      onClick={(event) => {
        event.stopPropagation()
        void copy()
      }}
    >
      {copied === null ? t(label) : t(copied ? 'common.copied' : 'common.copyFailed')}
    </Button>
  )
}

function SessionFolderButton({ path, home }: { path: string; home: string | null }) {
  const t = useT()
  const open = useOpenFolder()
  if (!canRunClientActions()) return null
  return (
    <Tooltip content={abbreviateHome(path, home)}>
      <Button
        variant="ghost"
        size="xs"
        onPointerDown={stopPropagation}
        onClick={(event) => {
          event.stopPropagation()
          void open(path)
        }}
      >
        {t('sessionPreview.openFolder')}
      </Button>
    </Tooltip>
  )
}

function useHeldAnchor(anchor: DOMRect | null): DOMRect | null {
  const [held, setHeld] = useState(anchor)
  useEffect(() => {
    if (anchor !== null) {
      setHeld(anchor)
      return
    }
    const timer = setTimeout(() => setHeld(null), EXIT_MS_BY_TIER[currentMotionTier()])
    return () => clearTimeout(timer)
  }, [anchor])
  return anchor ?? held
}

interface PreviewPlacement {
  readonly left: number
  readonly top: number
  readonly side: 'left' | 'right'
  readonly originY: number
}

interface PreviewFacts {
  card: SidebarCard
  presence: SessionPresence | null
  time: string
  onEnter: () => void
  onLeave: () => void
}

function placementOf(el: HTMLElement, anchor: DOMRect): PreviewPlacement {
  const width = el.offsetWidth
  const height = el.offsetHeight
  const side = anchor.right + ROW_GAP + width <= window.innerWidth ? 'right' : 'left'
  const left = side === 'right' ? anchor.right + ROW_GAP : Math.max(WINDOW_INSET, anchor.left - width - ROW_GAP)
  const top = Math.max(WINDOW_INSET, Math.min(window.innerHeight - height - 12, anchor.top - 10))
  return { left, top, side, originY: anchor.top + anchor.height / 2 - top }
}

function samePlacement(a: PreviewPlacement | null, b: PreviewPlacement): boolean {
  return a !== null && a.left === b.left && a.top === b.top && a.side === b.side && a.originY === b.originY
}

function PreviewCard({ card, presence, time, onEnter, onLeave, anchor, closing }: PreviewFacts & { anchor: DOMRect; closing: boolean }) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<PreviewPlacement | null>(null)
  const folder = useSessionFolder(card.id, true)
  const home = useHomeDir()
  const status = useChatSourceOf(card.id, statusOf)
  const you = useChatSourceOf(card.id, lastUserExcerpt)
  const reply = useChatSourceOf(card.id, lastReplyExcerpt)

  useEffect(() => {
    chatSources.acquire(card.id)
    return () => chatSources.release(card.id)
  }, [card.id])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const next = placementOf(el, anchor)
    setPos((current) => (samePlacement(current, next) ? current : next))
  }, [anchor, you, reply])

  const kindLabel = `${t(KIND_LABEL[card.kind] ?? 'sessionPreview.kindChat')}${card.ordinal !== null ? ` T${card.ordinal}` : ''}`
  const title = card.title ?? t(card.kind === 'chat' ? 'sessionSidebar.untitledChat' : 'sessionSidebar.untitledCoding')
  const waiting = card.lastUserMessageAt != null && (status === 'idle' || status === 'loading') && you === '' && reply === ''
  const bridge =
    pos && !closing
      ? {
          left: pos.side === 'right' ? anchor.right : Math.max(0, anchor.left - ROW_GAP),
          top: anchor.top,
          width: ROW_GAP,
          height: anchor.height,
        }
      : null

  return createPortal(
    <>
      {bridge && (
        <div
          className={s.bridge}
          style={{ left: bridge.left, top: bridge.top, width: bridge.width, height: bridge.height }}
          onPointerEnter={onEnter}
          onPointerLeave={onLeave}
          aria-hidden="true"
        />
      )}
      <div
        ref={ref}
        className={s.preview}
        role="group"
        aria-label={title}
        data-testid="session-preview"
        data-closing={closing || undefined}
        onPointerEnter={onEnter}
        onPointerLeave={onLeave}
        style={
          pos
            ? { left: pos.left, top: pos.top, transformOrigin: `${pos.side === 'right' ? 'left' : 'right'} ${pos.originY}px` }
            : { left: -9999, top: -9999 }
        }
      >
        <header className={s.head}>
          <div className={s.top}>
            {card.workdir ? <ProjectCrumb path={card.workdir} home={home} /> : <span>{kindLabel}</span>}
            <div className={s.facts}>
              {card.pinned && <span>{t('sessionPreview.pinned')}</span>}
              {card.channel && <span>{t('sessionPreview.channel')}</span>}
              {card.workdir && <span>{kindLabel}</span>}
              {presence ? (
                <span className={s.state} data-kind={presence.kind}>
                  {(presence.kind === 'running' || presence.kind === 'permission') && (
                    <span className={s.stateMark} data-spin="" aria-hidden="true" />
                  )}
                  {t(STATE_LABEL[presence.kind])}
                </span>
              ) : (
                <span>{time}</span>
              )}
            </div>
          </div>
          <div className={s.titleRow}>
            <div className={s.title}>{title}</div>
            <div className={s.titleActions}>
              {card.title !== null && <CopyButton text={card.title} label="sessionPreview.copyTitle" />}
              <CopyButton text={card.id} label="sessionPreview.copyId" />
              {folder && <SessionFolderButton path={folder} home={home} />}
            </div>
          </div>
        </header>
        {(you !== '' || reply !== '' || waiting) && (
          <div className={s.exchange} data-waiting={waiting || undefined}>
            {you !== '' && <div className={s.you}>{t('sessionPreview.you', { text: you })}</div>}
            {reply !== '' && <div className={s.reply}>{reply}</div>}
          </div>
        )}
      </div>
    </>,
    document.body,
  )
}

export function SessionPreview({ anchor, ...facts }: PreviewFacts & { anchor: DOMRect | null }) {
  const [scrolledAway, setScrolledAway] = useState<DOMRect | null>(null)
  const live = anchor !== null && anchor !== scrolledAway ? anchor : null
  const held = useHeldAnchor(live)

  useEffect(() => {
    if (!anchor) return
    const hide = () => setScrolledAway(anchor)
    window.addEventListener('scroll', hide, { capture: true, passive: true })
    return () => window.removeEventListener('scroll', hide, { capture: true })
  }, [anchor])

  if (!held) return null
  return <PreviewCard {...facts} anchor={held} closing={live === null} />
}
