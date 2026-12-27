import { useCallback, useImperativeHandle, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { KeyboardEvent, RefObject } from 'react'
import { useFocusScope } from '../../focus/useFocusScope'
import '../../references'
import { ReferenceChip } from '../../references/ReferenceChip'
import { projectSegmentsToText } from '../../references/segment'
import type { ResolvedSegment, TextSegmentValue } from '../../references/segment'
import {
  draftTokenTailPattern,
  expandReferenceToken,
  parseToken,
  referenceTokenOf,
} from '../../references/registry'
import type { TokenHit } from '../../references/registry'
import rs from '../../references/ReferenceChip.module.css'
import s from './Composer.module.css'


export interface ComposerInputHandle {
  element: () => HTMLElement | null
  insert: (kindId: string, ref: unknown, opts?: { argHint?: string }) => void
  appendReference: (kindId: string, ref: unknown) => void
  segments: () => ResolvedSegment[]
  text: () => string
  clear: () => void
  html: () => string
  restore: (html: string) => void
}

interface ChipHost {
  id: number
  node: HTMLElement
  kindId: string
  ref: unknown
}

let hostSeq = 0

function scanHosts(root: HTMLElement): ChipHost[] {
  const out: ChipHost[] = []
  for (const node of Array.from(root.querySelectorAll<HTMLElement>('[data-ref]'))) {
    const kindId = node.dataset.kind
    const raw = node.dataset.ref
    if (!kindId || raw === undefined) continue
    let ref: unknown
    try {
      ref = JSON.parse(raw)
    } catch {
      continue
    }
    if (node.dataset.hostId === undefined) node.dataset.hostId = String((hostSeq += 1))
    const id = Number(node.dataset.hostId)
    if (Number.isFinite(id) && id > hostSeq) hostSeq = id
    out.push({ id, node, kindId, ref })
  }
  return out
}

function sameHosts(a: readonly ChipHost[], b: readonly ChipHost[]): boolean {
  return a.length === b.length && a.every((one, i) => one.node === b[i].node)
}

function readSegments(root: Node, out: ResolvedSegment[] = []): ResolvedSegment[] {
  for (const node of Array.from(root.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      pushText(out, node.textContent ?? '')
      continue
    }
    if (!(node instanceof HTMLElement)) {
      readSegments(node, out)
      continue
    }
    if (node.dataset.argGhost !== undefined) continue
    const raw = node.dataset.ref
    if (raw !== undefined && node.dataset.kind) {
      try {
        out.push({ kindId: node.dataset.kind, value: JSON.parse(raw) })
        continue
      } catch {
      }
    }
    const token = node.dataset.token
    if (token !== undefined) {
      pushText(out, expandReferenceToken(node.dataset.kind, token))
      continue
    }
    readSegments(node, out)
  }
  return out
}

function pushText(out: ResolvedSegment[], text: string): void {
  if (!text) return
  const last = out[out.length - 1]
  if (last && last.kindId === null) {
    ;(last.value as TextSegmentValue).text += text
    return
  }
  out.push({ kindId: null, value: { kind: 'text', text } satisfies TextSegmentValue })
}

function dissolveArgGhost(el: HTMLElement): void {
  const ghost = el.querySelector('[data-arg-ghost]')
  if (!(ghost instanceof HTMLElement)) return
  const prev = ghost.previousSibling
  const lead = prev && prev.nodeType === Node.TEXT_NODE ? (prev.textContent ?? '') : ''
  const sel = typeof window === 'undefined' ? null : window.getSelection()
  const caretHere = sel?.anchorNode === prev && sel?.anchorOffset === lead.length
  if (lead === ' ' && caretHere) return
  ghost.remove()
}

interface Props {
  apiRef: RefObject<ComposerInputHandle | null>
  placeholder: string
  picking: boolean
  onToken: (hit: TokenHit | null) => void
  quietWhileComposing?: boolean
  onMove: (delta: number) => void
  onPick: () => void
  onEscape: () => void
  onSend: (text: string, segments: ResolvedSegment[]) => void
  onDraftChange?: () => void
}

function isComposingKey(e: KeyboardEvent<HTMLDivElement>): boolean {
  const native = e.nativeEvent as unknown as { isComposing?: boolean; keyCode?: number }
  return native?.isComposing === true || native?.keyCode === 229
}

function caretToken(
  el: HTMLElement,
): { hit: TokenHit; node: Text; offset: number } | null {
  const sel = typeof window === 'undefined' ? null : window.getSelection()
  const node = sel?.anchorNode
  if (!node || node.nodeType !== Node.TEXT_NODE || !el.contains(node)) return null
  const offset = sel?.anchorOffset ?? 0
  const upto = (node.textContent ?? '').slice(0, offset)
  const hit = parseToken(upto, el.textContent ?? '')
  return hit ? { hit, node: node as Text, offset } : null
}

export function ComposerInput({
  apiRef,
  placeholder,
  picking,
  onToken,
  quietWhileComposing = false,
  onMove,
  onPick,
  onEscape,
  onSend,
  onDraftChange,
}: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const { activate } = useFocusScope()
  const [hosts, setHosts] = useState<readonly ChipHost[]>([])
  const syncHosts = useCallback(() => {
    const el = ref.current
    const next = el ? scanHosts(el) : []
    setHosts((prev) => (sameHosts(prev, next) ? prev : next))
  }, [])

  const makeHost = useCallback((kindId: string, value: unknown): HTMLElement => {
    const host = document.createElement('span')
    host.className = rs.host
    host.dataset.kind = kindId
    host.dataset.ref = JSON.stringify(value)
    const token = referenceTokenOf(kindId, value)
    if (token !== undefined) host.dataset.token = token
    host.contentEditable = 'false'
    return host
  }, [])

  useImperativeHandle(apiRef, () => ({
    element: () => ref.current,
    segments: () => (ref.current ? readSegments(ref.current) : []),
    text: () => (ref.current ? projectSegmentsToText(readSegments(ref.current)) : ''),
    clear: () => {
      if (ref.current) ref.current.innerHTML = ''
      syncHosts()
      onDraftChange?.()
    },
    html: () => ref.current?.innerHTML ?? '',
    restore: (html) => {
      if (!ref.current) return
      ref.current.innerHTML = html
      for (const ghost of Array.from(ref.current.querySelectorAll('[data-arg-ghost]'))) {
        ghost.remove()
      }
      /*
       * 光标落到内容末尾:恢复草稿是「接着写」,不是「从头改」。
       * 只设 selection 不抢焦点(后台叶也会恢复),落焦那一拍由 focusComposerAfterCommit 给。
       */
      const range = document.createRange()
      range.selectNodeContents(ref.current)
      range.collapse(false)
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(range)
      syncHosts()
    },
    insert: (kindId, value, opts) => {
      const el = ref.current
      if (!el) return
      const cur = caretToken(el)
      if (!cur) return
      const raw = cur.node.textContent ?? ''
      const before = raw.slice(0, cur.offset).replace(draftTokenTailPattern(), '')
      const rest = raw.slice(cur.offset)
      const chip = makeHost(kindId, value)
      const gap = document.createTextNode(' ')
      const tail = document.createTextNode(rest)
      cur.node.textContent = before
      cur.node.parentNode?.insertBefore(chip, cur.node.nextSibling)
      chip.parentNode?.insertBefore(gap, chip.nextSibling)
      let mark: Node = gap
      if (opts?.argHint) {
        const ghost = document.createElement('span')
        ghost.className = s.argGhost
        ghost.textContent = opts.argHint
        ghost.contentEditable = 'false'
        ghost.dataset.argGhost = ''
        gap.parentNode?.insertBefore(ghost, gap.nextSibling)
        mark = ghost
      }
      mark.parentNode?.insertBefore(tail, mark.nextSibling)
      const range = document.createRange()
      const sel = window.getSelection()
      range.setStart(gap, 1)
      range.collapse(true)
      sel?.removeAllRanges()
      sel?.addRange(range)
      syncHosts()
      onDraftChange?.()
      activate('programmatic')
    },
    appendReference: (kindId, value) => {
      const el = ref.current
      if (!el) return
      const chip = makeHost(kindId, value)
      const gap = document.createTextNode(' ')
      el.appendChild(chip)
      el.appendChild(gap)
      const range = document.createRange()
      const sel = window.getSelection()
      range.setStart(gap, 1)
      range.collapse(true)
      sel?.removeAllRanges()
      sel?.addRange(range)
      syncHosts()
      onDraftChange?.()
      activate('programmatic')
    },
  }))

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (isComposingKey(e)) return
    if (picking) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        onMove(1)
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        onMove(-1)
        return
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        onPick()
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        onEscape()
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      const segments = ref.current ? readSegments(ref.current) : []
      onSend(projectSegmentsToText(segments), segments)
    }
  }

  return (
    <>
      <div
        ref={ref}
        className={s.input}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        tabIndex={0}
        aria-multiline="true"
        aria-label={placeholder}
        data-testid="composer-input"
        data-placeholder={placeholder}
        onInput={(e) => {
          if (ref.current) dissolveArgGhost(ref.current)
          syncHosts()
          onDraftChange?.()
          if (quietWhileComposing && (e.nativeEvent as InputEvent).isComposing) return
          onToken(ref.current ? (caretToken(ref.current)?.hit ?? null) : null)
        }}
        onCompositionEnd={() => {
          if (!quietWhileComposing) return
          onToken(ref.current ? (caretToken(ref.current)?.hit ?? null) : null)
        }}
        onKeyDown={handleKeyDown}
      />
      
      {hosts.map((host) => createPortal(
        <ReferenceChip kindId={host.kindId} value={host.ref} />,
        host.node,
        String(host.id),
      ))}
    </>
  )
}
