import { SCROLL_ANCHOR_SETTLE_MS } from '../../components/motion'
import {
  readSessionScrollAnchor,
  saveSessionScrollAnchor,
  type ScrollAnchor,
} from '../../data/session-view-state'
import {
  AT_BOTTOM_EPS,
  FOLLOW_PINNED,
  followShouldStick,
  reduceFollow,
  type FollowEvent,
  type FollowState,
} from '../follow'
import { AnchorRecorder, hostTimers, type TimerPort } from './anchor-recorder'
import { EntryRestore } from './entry-restore'
import type { GeometryLedger } from './geometry-ledger'
import { FOLLOW_ROOM_LINES, Glide } from './glide'
import { IntentWindow, type Hold } from './intent-window'
import { Slide } from './slide'
import { TailPad } from './tail-pad'
import type { AnchoredElement, ResizeBatch, ScrollPort } from './scroll-port'
import type { GeometryCause } from './types'

export class ViewportAnchor {
  readonly #port: ScrollPort
  readonly #pad: TailPad
  readonly #intents: IntentWindow
  readonly #slide: Slide
  readonly #glide: Glide
  readonly #returnMs: () => number
  readonly #restore: EntryRestore
  readonly #recorder: AnchorRecorder
  readonly #onFollowChange: (next: FollowState) => void
  readonly #now: () => number
  readonly #foldSlackMs: number
  readonly #expandHoldMs: number
  readonly #timers: TimerPort

  #toggleTimer: number | undefined = undefined

  #follow: FollowState = FOLLOW_PINNED

  #lastGap = 0

  #lastColumnHeight = 0

  #lastClientHeight = 0

  #pendingRestore: number | undefined = undefined

  readonly #ledger: GeometryLedger | undefined

  constructor(port: ScrollPort, options: ViewportAnchorOptions) {
    this.#port = port
    this.#onFollowChange = options.onFollowChange
    this.#now = options.now ?? (() => performance.now())
    this.#foldSlackMs = options.foldSlackMs
    this.#expandHoldMs = options.expandHoldMs
    this.#timers = options.timers ?? hostTimers
    this.#pad = new TailPad(port)
    this.#intents = new IntentWindow()
    this.#restore = new EntryRestore()
    this.#slide = new Slide(port, {
      durationOf: options.slideDurationOf,
      onSettle: () => {
        this.#lastGap = port.gapNow()
        this.#followTail()
      },
      frames: options.frames,
    })
    this.#returnMs = options.returnMs ?? (() => 0)
    this.#glide = new Glide(port, {
      frames: options.frames,
      roomPx: () => port.lineHeight() * FOLLOW_ROOM_LINES,
      vanishingPx: () => this.#vanishingPx(),
      returnMs: this.#returnMs,
      onStep: () => void (this.#lastGap = port.gapNow()),
    })
    this.#recorder = new AnchorRecorder({
      hasLayout: () => port.hasLayout(),
      measure: () => port.measureAnchor(),
      save: options.saveAnchor ?? saveSessionScrollAnchor,
      settleMs: options.settleMs ?? SCROLL_ANCHOR_SETTLE_MS,
      timers: options.timers,
    })
    this.#readAnchor = options.readAnchor ?? readSessionScrollAnchor
    this.#ledger = options.ledger
  }

  readonly #readAnchor: (sessionId: string) => ScrollAnchor | undefined


  get follow(): FollowState {
    return this.#follow
  }

  get pad(): TailPad {
    return this.#pad
  }

  get sliding(): boolean {
    return this.#slide.running
  }


  set seatActive(next: boolean) {
    this.#pad.active = next
  }

  #activeRowId: string | undefined = undefined
  #tailRowId: string | undefined = undefined
  #turnRunning = false
  #turnEndedAt = Number.NEGATIVE_INFINITY

  setRowFacts(activeRowId: string | undefined, tailRowId: string | undefined, turnRunning: boolean): void {
    this.#activeRowId = activeRowId
    this.#tailRowId = tailRowId
    if (this.#turnRunning && !turnRunning) this.#turnEndedAt = this.#now()
    this.#turnRunning = turnRunning
  }


  dispatch(event: FollowEvent): void {
    const next = reduceFollow(this.#follow, event)
    if (next === this.#follow) return
    this.#follow = next
    this.#onFollowChange(next)
  }

  #stick(): void {
    this.#port.stickToBottom('tail-growth')
  }

  get gliding(): boolean {
    return this.#glide.running
  }

  #vanishingPx(): number {
    const written = this.#pad.written ?? 0
    if (written === 0) return 0
    this.#pad.measure()
    return Math.max(0, written - this.#pad.height)
  }

  #followsSmoothly(): boolean {
    if (this.#returnMs() === 0) return false
    return this.#turnRunning || this.#glide.running || this.#now() - this.#turnEndedAt < TAIL_DRAIN_MS
  }

  #followTail(): void {
    if (!this.#followsSmoothly() || !followShouldStick(this.#follow)) return
    if (this.#slide.running || this.#intents.current(this.#now())) return
    this.#glide.wake()
  }

  jumpToBottom(): void {
    this.#intents.clear()
    this.#glide.returnToBottom()
    this.dispatch({ type: 'jumpToBottom' })
  }

  #noteScrolled(gap: number): void {
    this.dispatch({ type: 'scrolled', gap, view: this.#port.clientHeight() })
  }


  enter(sessionId: string, facts: { hasElement: boolean; hasMessages: boolean }): void {
    this.dispatch({ type: 'enter' })
    this.#glide.stop()
    this.#intents.clear()
    this.#ledger?.reset()
    const settle = () => {
      const gap = this.#port.gapNow()
      this.#noteScrolled(gap)
      this.#lastGap = gap
      this.#recorder.saveNow(sessionId)
    }
    const anchor = this.#readAnchor(sessionId)
    if (facts.hasElement && anchor && anchor !== 'bottom' && this.#port.applyAnchor(anchor)) {
      settle()
      this.#restore.arm(anchor)
    } else if (facts.hasElement && facts.hasMessages && followShouldStick(this.#follow)) {
      this.#stick()
      this.#lastGap = this.#port.gapNow()
    }
  }

  leave(sessionId: string, hasElement: boolean): void {
    this.#recorder.cancel()
    this.#restore.clear()
    if (hasElement) this.#recorder.saveNow(sessionId)
  }

  beginObserving(): void {
    this.#lastColumnHeight = this.#port.columnHeight()
    this.#lastGap = this.#port.gapNow()
    this.#lastClientHeight = this.#port.clientHeight()
  }

  retireSeat(): void {
    this.#pad.retire()
  }

  cancelLanding(): void {
    this.#slide.cancel()
    this.#glide.stop()
  }

  dispose(): void {
    this.#cancelToggleSettle()
    this.#slide.cancel()
    this.#glide.stop()
    this.#recorder.cancel()
    this.#pad.dispose()
  }


  #cancelToggleSettle(): void {
    if (this.#toggleTimer !== undefined) this.#timers.clear(this.#toggleTimer)
    this.#toggleTimer = undefined
  }

  #settleToggleAfter(ms: number): void {
    this.#cancelToggleSettle()
    this.#toggleTimer = this.#timers.set(() => {
      this.#toggleTimer = undefined
      const now = this.#now()
      if (this.#intents.current(now)) this.#settleToggleAfter(this.#intents.holdUntil - now + 1)
      else this.#settleToggle()
    }, ms)
  }

  #settleToggle(): void {
    const expired = this.#intents.takeExpired()
    if (!expired || !this.#port.hasLayout()) return
    this.#pad.relax(this.#port.gapNow())
    this.#pad.flushNow()
    const gap = this.#port.gapNow()
    this.#lastGap = gap
    if (expired.rejudge) this.#noteScrolled(gap)
  }

  #holdMsOf(change: UserToggleReport): number {
    return change.open ? this.#expandHoldMs : change.durationMs + this.#foldSlackMs
  }

  #adoptUserScroll(hold: Hold, previousTop: number | undefined, top: number, gap: number): void {
    if (!hold.anchor || hold.top === undefined) return
    if (previousTop !== undefined && Math.abs(top - previousTop) <= 1) return
    const at = hold.anchor.top()
    if (Math.abs(at - hold.top) <= 1) return
    if (hold.growing && gap <= AT_BOTTOM_EPS) this.#intents.clear()
    else hold.top = at
  }

  reportUserToggle(change: UserToggleReport): void {
    const now = this.#now()
    const block = change.block
    this.#glide.stop()
    this.#intents.clear()
    // 贴底时开、合都跟着底部走(长高贴底、变矮让浏览器收起并贴底),不钉被点的那一块也不垫空白
    if (followShouldStick(this.#follow) && this.#port.gapNow() <= AT_BOTTOM_EPS) return
    this.#settleToggleAfter(this.#holdMsOf(change) + 1)
    if (!block) {
      this.#intents.open(
        now,
        this.#holdMsOf(change),
        change.open ? { rejudge: true, growing: true } : undefined,
      )
      return
    }
    this.#ledger?.note(change.sourceId ?? 'toggled-block', 'user-toggle', block.height)
    const view = this.#port.viewportRect()
    const landing = change.open
      ? block.top
      : Math.max(block.top, view.top + this.#port.topInset())
    const drop = landing - block.top
    const targetTop = drop > 0.5 ? this.#port.top - drop : undefined
    if (!change.open) {
      this.#pad.requestAbsorb(block.height, targetTop ?? this.#port.top)
    }
    if (targetTop !== undefined) this.#port.setTop(targetTop, 'user-toggle')
    this.#intents.open(
      now,
      this.#holdMsOf(change),
      { anchor: block.anchor, top: landing, rejudge: true, growing: change.open },
    )
  }

  reportJump(jump: { top: number; behavior?: ScrollBehavior }): void {
    this.#glide.stop()
    const m = this.#port.measure()
    if (!m) return
    const landing = Math.max(0, Math.min(jump.top, Math.max(0, m.scrollHeight - m.clientHeight)))
    this.#port.setTop(landing, 'jump', { behavior: jump.behavior })
    const gap = m.scrollHeight - m.clientHeight - landing
    this.#lastGap = gap
    this.#noteScrolled(gap)
  }

  noteUnpark(): void {
    this.#pendingRestore = this.#port.lastTop
  }

  onScroll(sessionId: string, hasElement: boolean): void {
    if (hasElement) {
      const gap = this.#port.gapNow()
      this.#lastGap = gap
      const hold = this.#intents.current(this.#now())
      const { previousTop, top } = this.#port.noteScrolled()
      if (hold) this.#adoptUserScroll(hold, previousTop, top, gap)
      else this.#pad.relax(gap)
      const rejudge = this.#intents.takeExpired()?.rejudge ?? false
      const wentUp = previousTop === undefined || top < previousTop
      if (wentUp || rejudge || !followShouldStick(this.#follow)) this.#noteScrolled(gap)
    }
    this.#recorder.schedule(sessionId)
  }

  onResize(batch: ResizeBatch, sessionId: string): void {
    const port = this.#port
    const clientHeight = port.clientHeight()
    const viewportChanged = clientHeight !== this.#lastClientHeight
    this.#lastClientHeight = clientHeight
    const wantTop = this.#pendingRestore
    if (wantTop !== undefined) {
      this.#pendingRestore = undefined
      const browsing = !followShouldStick(this.#follow)
      if (browsing && Math.abs(port.top - wantTop) > AT_BOTTOM_EPS) port.setTop(wantTop, 'restore')
      this.#lastGap = port.gapNow()
      if (browsing) return
    }
    const seat = this.#pad.measure()
    const now = this.#now()
    const hold = this.#intents.current(now)
    if (hold) {
      if (!hold.anchor || !hold.anchor.alive()) {
        const picked = port.pickFoldAnchor()
        if (picked) {
          hold.anchor = picked
          hold.top = picked.top()
        }
      }
      if (hold.anchor && hold.top !== undefined) {
        const drift = hold.anchor.top() - hold.top
        if (Math.abs(drift) > 0.5) {
          port.setTop(Math.max(0, port.top + drift), 'user-toggle')
        }
      }
      if (hold.rejudge && followShouldStick(this.#follow)) {
        this.#noteScrolled(port.gapNow())
      }
      const grown = port.columnHeight()
      if (grown > this.#lastColumnHeight + 0.5) this.#intents.extend(now, this.#expandHoldMs)
      this.#ledger?.note(COLUMN_SOURCE, 'user-toggle', grown)
      this.#lastColumnHeight = grown
      this.#lastGap = port.gapNow()
      return
    }
    const expired = this.#intents.takeExpired()
    if (expired?.rejudge) this.#noteScrolled(port.gapNow())
    let contentGrew = false
    let contentChanged = false
    const containerChanged = batch.containerChanged
    for (const height of batch.columnHeights) {
      if (height !== this.#lastColumnHeight) contentChanged = true
      if (height > this.#lastColumnHeight) contentGrew = true
      this.#ledger?.note(COLUMN_SOURCE, 'tail-growth', height)
      this.#lastColumnHeight = height
    }
    const restoring = this.#restore.anchor
    if (restoring !== undefined) {
      const before = port.top
      const applied = port.applyAnchor(restoring)
      if (this.#restore.consume(applied, port.top - before, AT_BOTTOM_EPS)) {
        this.#recorder.saveNow(sessionId)
      }
      this.#lastGap = port.gapNow()
      return
    }
    if (!contentChanged && !containerChanged) return
    if (!contentChanged && !viewportChanged) {
      this.#lastGap = port.gapNow()
      return
    }
    const gap = port.gapNow()
    this.#pad.relax(gap)
    const grewBelow = gap - this.#lastGap > AT_BOTTOM_EPS
    if (followShouldStick(this.#follow)) {
      const written = this.#pad.written ?? 0
      if (seat > 0) {
        this.#lastGap = gap
        return
      }
      if (!viewportChanged && gap <= clientHeight && this.#followsSmoothly()) {
        this.#lastGap = gap
        this.#followTail()
        return
      }
      this.#glide.stop()
      if (written > 0) {
        if (this.#pad.height === 0) {
          const m = port.measure()
          if (m) {
            const target = Math.max(0, m.scrollHeight - written - m.clientHeight)
            if (m.gap <= written + AT_BOTTOM_EPS) {
              port.setTop(target, 'tail-growth')
            }
          }
        }
        this.#lastGap = port.gapNow()
        return
      }
      this.#stick()
      this.#lastGap = port.gapNow()
      return
    }
    this.#lastGap = gap
    if (contentGrew && grewBelow) this.dispatch({ type: 'grew' })
  }


  landOnSendLine(): void {
    this.#glide.stop()
    this.#pad.landed = false
    if (!this.#port.hasLayout()) return
    this.#pad.relax(this.#port.gapNow())
    if (!followShouldStick(this.#follow)) return
    this.#intents.clear()
    this.#pad.landed = true
    this.#slide.cancel()
    this.#pad.measure()
    this.#pad.flushNow()
    const target = this.#port.sendLineTarget()
    if (target === undefined) return
    this.#slide.to(target)
  }

  landOnRetry(): void {
    if (!this.#port.hasLayout()) return
    const rect = this.#port.lastUserRect()
    if (!rect) return
    const view = this.#port.viewportRect()
    if (rect.top >= view.top && rect.bottom <= view.bottom) return
    this.#pad.landed = true
    this.#slide.cancel()
    this.#pad.measure()
    this.#pad.flushNow()
    const target = this.#port.sendLineTarget()
    if (target === undefined) return
    this.#slide.to(target)
  }

  noteSettle(): void {
    if (!this.#ledger) return
    this.#ledger.settle(COLUMN_SOURCE, this.#port.columnHeight() - this.#lastColumnHeight)
  }

  noteRowHeight(rowId: string, height: number, width: number): void {
    this.#ledger?.noteFrozen(rowId, height, width, this.#frozenCause(rowId))
  }

  #frozenCause(rowId: string): GeometryCause | undefined {
    if (!this.#turnRunning) return undefined
    if (rowId === this.#activeRowId || rowId === this.#tailRowId) return undefined
    return this.#intents.inWindow(this.#now()) ? 'user-toggle' : 'tail-growth'
  }

  syncSeatOnSettle(): void {
    if (!this.#port.hasLayout()) return
    const before = this.#pad.written ?? 0
    const next = this.#pad.measure()
    if (next > before) this.#pad.flushNow()
  }

  syncSeatSameFrame(): void {
    if (this.#slide.running) return
    if (!this.#port.hasLayout()) return
    this.#pad.measure()
    this.#pad.flushNow()
  }
}

const COLUMN_SOURCE = 'content-column'

const TAIL_DRAIN_MS = 1000

export interface ReportedBlock {
  readonly height: number
  readonly top: number
  readonly anchor: AnchoredElement
}

export interface UserToggleReport {
  readonly sourceId?: string
  readonly open: boolean
  readonly durationMs: number
  readonly block?: ReportedBlock
}

export interface ViewportAnchorOptions {
  onFollowChange: (next: FollowState) => void
  expandHoldMs: number
  foldSlackMs: number
  slideDurationOf: (distancePx: number) => number
  returnMs?: () => number
  now?: () => number
  frames?: ConstructorParameters<typeof Slide>[1]['frames']
  timers?: ConstructorParameters<typeof AnchorRecorder>[0]['timers']
  readAnchor?: (sessionId: string) => ScrollAnchor | undefined
  saveAnchor?: (sessionId: string, anchor: ScrollAnchor | undefined) => void
  settleMs?: number
  ledger?: GeometryLedger
}
