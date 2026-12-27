import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from '../components/icons'
import type { TFn } from '../i18n/dict'
import { Button } from '../ui/Button'
import { StatusDot, type StatusDotTone } from '../ui/StatusDot'
import { fitFrame, markOf, placePoint, placeRect, toneOf, type MiniMark, type MiniTone, type Point, type Size } from './mini-geometry'
import type { MiniActivity as ComputerActivity, MiniSource } from '../data/next/computer-mini-next'
import s from './ComputerMini.module.css'

export interface ComputerMiniProps {
  readonly source: MiniSource
  readonly t: TFn
  /** 「回到会话」「收起」都交给主进程(小窗口自己不认识主窗口)。 */
  readonly onBack: (sessionId: string) => void
  readonly onCollapse: () => void
}

const TONE_DOT: Readonly<Record<MiniTone, StatusDotTone>> = { working: 'warn', asking: 'warn', stopped: 'bad', idle: 'idle' }
const ARROWS = { up: ArrowUp, down: ArrowDown, left: ArrowLeft, right: ArrowRight } as const

/**
 * **电脑操控的置顶小窗口**(第三期):被操控那扇窗口的一帧截图,上面画 onething 自己的鼠标 ——
 * 从上一个位置滑到目标、点下去一圈波纹(双击两圈、右键换色)、按元素操作时给元素描框、输入时冒气泡、
 * 滚动画箭头、拖拽画轨迹。真鼠标一直不动,这只鼠标只画在这扇窗里。
 *
 * 等你确认时整扇窗换橙框、底部出「允许 / 拒绝」:与会话里那张授权卡是同一张,两边哪边先答都行。
 * 标题行能拖窗;右边三颗钮:停止(中止那一轮,与 ⌘⇧Esc 同一条路)、回到会话、收起。
 */
export function ComputerMini({ source, t, onBack, onCollapse }: ComputerMiniProps) {
  const state = useSyncExternalStore(source.subscribe, () => source.state)
  const { activity, frame, holder } = state
  const tone = toneOf(activity, holder !== null)
  const stage = useStageSize()
  const fit = useMemo(() => (frame === null ? null : fitFrame(stage.size, frame)), [frame, stage.size])
  const app = holder?.app ?? activity?.app ?? null
  const sessionId = holder?.sessionId ?? activity?.sessionId ?? null
  const asking = tone === 'asking' && state.ask !== null

  return (
    <div className={s.root} data-tone={tone} data-testid="computer-mini">
      <header className={s.head}>
        <StatusDot tone={TONE_DOT[tone]} />
        <span className={s.title}>
          {app === null ? t('computer.mini.title') : t('computer.mini.holding', { app })}
          {state.title ? <span className={s.from}>{t('computer.mini.from', { title: state.title })}</span> : null}
        </span>
        <div className={s.actions}>
          <Button size="xs" variant="ghost" className={s.action} disabled={holder === null || state.busy === 'stopping'} onClick={() => void source.stop()}>
            {state.busy === 'stopping' ? t('computer.mini.stopping') : t('computer.mini.stop')}
          </Button>
          <Button size="xs" variant="ghost" className={s.action} disabled={sessionId === null} onClick={() => { if (sessionId !== null) onBack(sessionId) }}>
            {t('computer.mini.back')}
          </Button>
          <Button size="xs" variant="ghost" className={s.action} onClick={onCollapse}>
            {t('computer.mini.collapse')}
          </Button>
        </div>
      </header>

      <div className={s.stage} ref={stage.ref}>
        {frame === null || fit === null ? (
          <p className={s.empty}>{t('computer.mini.empty')}</p>
        ) : (
          <>
            <img className={s.frame} src={frame.url} alt={t('computer.mini.frameAlt', { app: app ?? '' })} style={rectStyle(fit)} draggable={false} />
            {activity !== null && activity.frame === frame.id ? <Overlay activity={activity} fit={fit} cursor={state.cursor} t={t} /> : null}
          </>
        )}
      </div>

      <footer className={s.foot}>
        <span className={s.step} aria-live="polite">{footText(activity, holder !== null, t)}</span>
        {asking ? (
          <div className={s.answer}>
            <Button size="xs" variant="outline" disabled={state.busy !== null} onClick={() => void source.answer('deny')}>
              {t('computer.mini.deny')}
            </Button>
            <Button size="xs" variant="primary" data-focus-ring-tone="on-accent" disabled={state.busy !== null} onClick={() => void source.answer('allow')}>
              {state.busy === 'answering' ? t('computer.mini.answering') : t('computer.mini.allow')}
            </Button>
          </div>
        ) : activity?.phase === 'after' && activity.effect !== null ? (
          <span className={s.effect} data-effect={activity.effect}>{t(`computer.mini.effect.${activity.effect}`)}</span>
        ) : null}
      </footer>
    </div>
  )
}

function Overlay({ activity, fit, cursor, t }: { activity: ComputerActivity; fit: ReturnType<typeof fitFrame>; cursor: Point | null; t: TFn }) {
  const mark = markOf(activity)
  const at = cursor === null ? null : placePoint(fit, cursor)
  return (
    <div className={s.overlay} aria-hidden="true">
      {activity.box !== null ? <div className={s.box} style={rectStyle(placeRect(fit, activity.box))} /> : null}
      {mark?.kind === 'trail' && at !== null ? <Trail from={at} to={placePoint(fit, mark.to)} /> : null}
      {at !== null ? (
        <div className={s.cursor} style={pointStyle(at)} data-phase={activity.phase}>
          <CursorGlyph />
          <span className={s.tag}>{t('computer.mini.cursor')}</span>
          {mark !== null ? <Mark key={activity.seq} mark={mark} /> : null}
        </div>
      ) : null}
    </div>
  )
}

function Mark({ mark }: { mark: MiniMark }) {
  switch (mark.kind) {
    case 'ripple':
      return (
        <>
          <span className={s.ripple} data-secondary={mark.secondary || undefined} />
          {mark.rings === 2 ? <span className={`${s.ripple} ${s.rippleLate}`} data-secondary={mark.secondary || undefined} /> : null}
        </>
      )
    case 'bubble':
      return <span className={s.bubble}>{mark.text}</span>
    case 'arrow': {
      const Icon = ARROWS[mark.direction]
      return <Icon className={s.arrow} data-direction={mark.direction} strokeWidth={2.25} />
    }
    case 'trail':
      return null
  }
}

/** onething 自己的鼠标:一枚强调色的箭头,带白边,不和系统鼠标长得一样。坐标是这只图形自己的 24 格。 */
function CursorGlyph() {
  return (
    <svg className={s.glyph} viewBox="0 0 24 24">
      <path d="M3 2 L20 11 L12.5 13 L9 21 Z" />
    </svg>
  )
}

function Trail({ from, to }: { from: { x: number; y: number }; to: { x: number; y: number } }) {
  return (
    <svg className={s.trail}>
      <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} />
      <circle cx={to.x} cy={to.y} r={3} />
    </svg>
  )
}

function footText(activity: ComputerActivity | null, holding: boolean, t: TFn): string {
  if (activity === null) return holding ? '' : t('computer.mini.idle')
  switch (activity.phase) {
    case 'asking': return t('computer.mini.asking', { text: activity.text })
    case 'refused': return t('computer.mini.refused', { text: activity.text })
    case 'failed': return t('computer.mini.failed', { text: activity.text })
    default: return holding ? activity.text : `${activity.text} · ${t('computer.mini.idle')}`
  }
}

/** 位置与大小是算出来的数,经 CSS 变量交给样式表(样式表里乘 1px),组件里不写长度。 */
function rectStyle(rect: { x: number; y: number; width: number; height: number }): CSSProperties {
  return { '--x': rect.x, '--y': rect.y, '--w': rect.width, '--h': rect.height } as CSSProperties
}

function pointStyle(point: { x: number; y: number }): CSSProperties {
  return { '--x': point.x, '--y': point.y } as CSSProperties
}

/** 画面那块地有多大(随窗口缩放)。 */
function useStageSize(): { ref: (node: HTMLDivElement | null) => void; size: Size } {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  const observer = useRef<ResizeObserver | null>(null)
  useEffect(() => () => observer.current?.disconnect(), [])
  const ref = useMemo(() => (node: HTMLDivElement | null) => {
    observer.current?.disconnect()
    if (node === null) return
    const measure = () => {
      const box = node.getBoundingClientRect()
      setSize((old) => (old.width === box.width && old.height === box.height ? old : { width: box.width, height: box.height }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    observer.current = new ResizeObserver(measure)
    observer.current.observe(node)
  }, [])
  return { ref, size }
}
