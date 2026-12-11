import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { TOC_FLASH_MS } from '../components/motion'
import { useChatSourceOf } from '../data/chat-source'
import { reachChatWindow, useChatWindowVersion } from './chat-window'
import { geometryPortOf } from './viewport/geometry-port'
import { useLocateMessage } from './locate-message'
import { useT } from '../i18n'
import { notify } from '../services/notify'
import { scanAnchorNodes } from './anchor-nodes'

type LandOutcome =
  | 'done'
  | 'pending'
  | 'absent'

function useScrollToMessage(
  scrollRef: RefObject<HTMLDivElement | null>,
  setFlashMessageId: (id: string | null) => void,
  flashTimer: RefObject<ReturnType<typeof setTimeout> | null>,
  sessionId: string,
  messages: readonly { readonly id: string }[],
  windowVersion: number,
): (messageId: string) => LandOutcome {
  const land = useCallback(
    (messageId: string) => {
      const el = scrollRef.current
      const node = el ? scanAnchorNodes(el).get(messageId) : undefined
      if (!el || !node) return false
      const top = node.getBoundingClientRect().top - (el.getBoundingClientRect().top - el.scrollTop)
      geometryPortOf(sessionId).jump({ top, behavior: 'smooth' })
      setFlashMessageId(null)
      if (flashTimer.current) clearTimeout(flashTimer.current)
      const raf =
        typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame
          : (fn: () => void) => setTimeout(fn, 0)
      raf(() => {
        setFlashMessageId(messageId)
        flashTimer.current = setTimeout(() => setFlashMessageId(null), TOC_FLASH_MS)
      })
      return true
    },
    [scrollRef, setFlashMessageId, flashTimer, sessionId],
  )

  const pending = useRef<string | null>(null)

  const request = useCallback(
    (messageId: string): LandOutcome => {
      if (land(messageId)) {
        pending.current = null
        return 'done'
      }
      if (reachChatWindow(sessionId, messages, messageId) === 'absent') {
        pending.current = null
        return 'absent'
      }
      pending.current = messageId
      return 'pending'
    },
    [land, sessionId, messages],
  )

  useEffect(() => {
    const id = pending.current
    if (!id) return
    if (land(id)) pending.current = null
  }, [windowVersion, messages, land])

  useEffect(() => () => void (pending.current = null), [sessionId])

  return request
}

export function useMessageLocate(
  sessionId: string,
  scrollRef: RefObject<HTMLDivElement | null>,
): string | null {
  const t = useT()
  const [flashMessageId, setFlashMessageId] = useState<string | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const foldMessages = useChatSourceOf(sessionId, (st) => st.messages)
  const windowVersion = useChatWindowVersion(sessionId)
  const scrollToMessage = useScrollToMessage(
    scrollRef,
    setFlashMessageId,
    flashTimer,
    sessionId,
    foldMessages,
    windowVersion,
  )

  useEffect(() => () => void (flashTimer.current && clearTimeout(flashTimer.current)), [])

  const locate = useLocateMessage((st) => st.request)
  const settleLocate = useLocateMessage((st) => st.settleLocate)
  const foldSessionId = useChatSourceOf(sessionId, (st) => st.sessionId)
  const foldStatus = useChatSourceOf(sessionId, (st) => st.status)
  useEffect(() => {
    if (!locate) return
    if (sessionId !== locate.sessionId) return
    if (foldSessionId !== locate.sessionId || foldStatus !== 'ready') return
    const outcome = scrollToMessage(locate.messageId)
    settleLocate(locate.token)
    if (outcome !== 'absent') return
    notify({
      level: 'info',
      source: 'search.open',
      title: t('search.messageGone'),
    })
  }, [
    locate,
    sessionId,
    foldSessionId,
    foldStatus,
    foldMessages,
    scrollToMessage,
    settleLocate,
    t,
  ])

  return flashMessageId
}
