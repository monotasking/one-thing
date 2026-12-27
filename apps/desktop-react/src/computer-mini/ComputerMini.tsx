import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type HTMLAttributes } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from '../components/icons'
import type { TFn } from '../i18n/dict'
import { Button } from '../ui/Button'
import { StatusDot, type StatusDotTone } from '../ui/StatusDot'
import { fitFrame, markOf, placePoint, placeRect, reprojector, toneOf, type MiniMark, type MiniTone, type Point, type Reprojector, type Size } from './mini-geometry'
import type { MiniActivity as ComputerActivity, MiniFrame, MiniSource } from '../data/next/computer-mini-next'
import s from './ComputerMini.module.css'

export interface ComputerMiniProps {
  readonly source: MiniSource
  readonly t: TFn
  readonly onCollapse: () => void
  /** 标题行的指针事件:外面那一层拿它拖着挪画面。 */
  readonly head?: Pick<HTMLAttributes<HTMLElement>, 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel'>
}

const TONE_DOT: Readonly<Record<MiniTone, StatusDotTone>> = { working: 'warn', asking: 'warn', stopped: 'bad', idle: 'idle' }
const ARROWS = { up: ArrowUp, down: ArrowDown, left: ArrowLeft, right: ArrowRight } as const

/**
 * **电脑操控画面**(第三期;12-27 起浮在占着电脑的那个会话里,外框在 `content/computer/ComputerLivePanel.tsx`):被操控那扇窗口的一帧截图,上面画 onething 自己的鼠标 ——
 * 从上一个位置滑到目标、点下去一圈波纹(双击两圈、右键换色)、按元素操作时给元素描框、输入时冒气泡、
 * 滚动画箭头、拖拽画轨迹。真鼠标一直不动,这只鼠标画在这扇窗里(设置里开了「真屏幕上也画」时,主进程另在真屏幕上画一只,见 `electron/computer-screen-pointer.ts`)。
 * 第四期:画面开着时每秒约 5 帧刷新(实时画面),鼠标与框按两帧的几何换算到手上这一帧。
 *
 * 等你确认时整扇窗换橙框、底部出「允许 / 拒绝」:与会话里那张授权卡是同一张,两边哪边先答都行。
 * 标题行能拖着挪;右边两颗钮:停止(中止那一轮,与 ⌘⇧Esc 同一条路)、收起。
 */
export function ComputerMini({ source, t, onCollapse, head }: ComputerMiniProps) {
  const state = useSyncExternalStore(source.subscribe, () => source.state)
  const { activity, frame, holder } = state
  const tone = toneOf(activity, holder !== null)
  const stage = useStageSize()
  const fit = useMemo(() => (frame === null ? null : fitFrame(stage.size, frame)), [frame, stage.size])
  const app = holder?.app ?? activity?.app ?? null
  const asking = tone === 'asking' && state.ask !== null

  return (
    <div className={s.root} data-tone={tone} data-testid="computer-mini">
      <header className={s.head} {...head}>
        <StatusDot tone={TONE_DOT[tone]} />
        <span className={s.title}>
          {app === null ? t('computer.mini.title') : t('computer.mini.holding', { app })}
          {state.title ? <span className={s.from}>{t('computer.mini.from', { title: state.title })}</span> : null}
        </span>
        <div className={s.actions}>
          <Button size="xs" variant="ghost" className={s.action} disabled={holder === null || state.busy === 'stopping'} onClick={() => void source.stop()}>
            {state.busy === 'stopping' ? t('computer.mini.stopping') : t('computer.mini.stop')}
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
            {activity !== null ? <ProjectedOverlay activity={activity} frame={frame} fit={fit} cursor={state.cursor} t={t} /> : null}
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

/** 实时画面(第四期)换上了更新的一帧时,这一步的坐标按两帧的几何换算过来再画;换算不了(旧后端、别的 app)就不画。 */
function ProjectedOverlay({ activity, frame, fit, cursor, t }: { activity: ComputerActivity; frame: MiniFrame; fit: ReturnType<typeof fitFrame>; cursor: Point | null; t: TFn }) {
  const project = reprojector(activity, frame)
  if (project === null) return null
  return <Overlay activity={activity} fit={fit} cursor={cursor} project={project} t={t} />
}

function Overlay({ activity, fit, cursor, project, t }: { activity: ComputerActivity; fit: ReturnType<typeof fitFrame>; cursor: Point | null; project: Reprojector; t: TFn }) {
  const mark = markOf(activity)
  const at = cursor === null ? null : placePoint(fit, project.point(cursor))
  const box = activity.box === null ? null : { ...project.point(activity.box), width: project.length(activity.box.width), height: project.length(activity.box.height) }
  return (
    <div className={s.overlay} aria-hidden="true">
      {box !== null ? <div className={s.box} style={rectStyle(placeRect(fit, box))} /> : null}
      {mark?.kind === 'trail' && at !== null ? <Trail from={at} to={placePoint(fit, project.point(mark.to))} /> : null}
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
