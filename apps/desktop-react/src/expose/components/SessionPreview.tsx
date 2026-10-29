import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SidebarCard } from '../../data/sessions-sidebar'
import type { SessionPresence } from '../../data/session-status'
import { useT } from '../../i18n'
import s from './SessionPreview.module.css'

/**
 * **悬停 400ms 之后浮出来的那张卡片**(2026-10-26,会话列表重做那一单)。
 *
 * ── 它补的是「一行装不下的那些事实」─────────────────────────────────────
 * 一行只有 28 高、一个标题:时间、目录、序号、固定 / 归档 / 通道这些答不出。
 * 它们全放进这张卡,于是**行本身不需要变高**(这一单的基本要求:状态变,几何不变)。
 *
 * 今天只有 `SidebarCard` 手上有的那些事实(标题 / 类型 / 工作目录 / 项目序号 /
 * 创建与更新时间 / 固定与归档)。分支、模型、消息数要等数据层补 —— 那时往这里加行,
 * 不动行本身。
 *
 * ── 两条纪律 ─────────────────────────────────────────────────────────────
 *  · **portal 到 body**:卡片要浮到列表右缘之外,而列表是 `overflow: auto`、侧栏是
 *    `overflow: hidden`,就地画一定被裁(样例页量到过:右缘齐边吃掉一半);
 *  · **只在 hover 之后画**:400ms 是「他停在这儿了」的意思;指针扫过一行不弹卡片,
 *    否则一路划过列表会像放烟花。
 */

/** 指针停多久才认「他停在这儿了」。与 `ui/Tooltip` 的 300ms 错开一档:那是「这是什么」,这是「这一条的全部」。 */
export const PREVIEW_DELAY_MS = 400

const KIND_LABEL = {
  chat: 'sessionPreview.kindChat',
  coding: 'sessionPreview.kindCoding',
  project: 'sessionPreview.kindProject',
} as const

export function SessionPreview({
  card,
  presence,
  anchor,
  time,
  onEnter,
  onLeave,
}: {
  card: SidebarCard
  presence: SessionPresence | null
  /** 行的矩形(视口坐标)。`null` = 不画。 */
  anchor: DOMRect | null
  time: string
  /** 指针进了卡片或桥:别关。 */
  onEnter: () => void
  /** 指针离开卡片与桥:可以关了(交给上面那个延迟)。 */
  onLeave: () => void
}) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  /* 量一次卡片的尺寸再定位:右边放不下就翻到左边(与 `ui/Tooltip` 同一套边界规则)。 */
  useLayoutEffect(() => {
    if (!anchor || !ref.current) {
      setPos(null)
      return
    }
    const box = ref.current.getBoundingClientRect()
    const gap = 10
    const left = anchor.right + gap + box.width <= window.innerWidth ? anchor.right + gap : Math.max(8, anchor.left - box.width - gap)
    const top = Math.max(8, Math.min(window.innerHeight - box.height - 12, anchor.top - 10))
    setPos({ left, top })
  }, [anchor])

  /* 指针走开之后窗口滚动,卡片跟着锚点跑是没意义的(锚点已经不在原处)—— 直接收起。 */
  useEffect(() => {
    if (!anchor) return
    const hide = () => setPos(null)
    window.addEventListener('scroll', hide, { capture: true, passive: true })
    return () => window.removeEventListener('scroll', hide, { capture: true })
  }, [anchor])

  if (!anchor) return null

  const kindLabel = KIND_LABEL[card.kind] ? t(KIND_LABEL[card.kind]) : card.kind
  const title = card.title ?? t(card.kind === 'chat' ? 'sessionSidebar.untitledChat' : 'sessionSidebar.untitledCoding')

  /*
   * **桥**(2026-10-26 用户:「我的鼠标根本没办法放上去」)。
   *
   * 卡片与行之间隔着 10px,而指针一离开行,那一行就打算把卡片收掉 —— 于是永远够不着。
   * 桥就是那 10px 宽的一条透明热区:它接住指针、把「别关」这句话转给上面。
   * 卡片与桥都 `pointer-events: auto`(上一版整张卡是 `none`,指针直接穿过去了)。
   */
  const bridge = pos
    ? anchor.right + 10 + (ref.current?.offsetWidth ?? 0) <= window.innerWidth
      ? { left: anchor.right, top: anchor.top, width: 10, height: anchor.height }
      : { left: Math.max(0, anchor.left - 10), top: anchor.top, width: 10, height: anchor.height }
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
        role="tooltip"
        data-testid="session-preview"
        onPointerEnter={onEnter}
        onPointerLeave={onLeave}
        style={pos ? { left: pos.left, top: pos.top } : { left: -9999, top: -9999 }}
      >
      <div className={s.title}>{title}</div>

      {presence && (
        <div className={s.state} data-kind={presence.kind}>
          <span className={s.stateMark} data-spin="" aria-hidden="true" />
          {presence.kind === 'running'
            ? t('sessionPreview.stateRunning')
            : presence.kind === 'permission'
              ? t('sessionPreview.statePermission')
              : presence.kind === 'failed'
                ? t('sessionPreview.stateFailed')
                : t('sessionPreview.stateAborted')}
        </div>
      )}

      <dl className={s.meta}>
        <dt>{t('sessionPreview.time')}</dt>
        <dd>{time}</dd>
        <dt>{t('sessionPreview.kind')}</dt>
        <dd>
          {kindLabel}
          {card.ordinal !== null ? ` · T${card.ordinal}` : ''}
        </dd>
        {card.workdir && (
          <>
            <dt>{t('sessionPreview.dir')}</dt>
            <dd className={s.mono}>{card.workdir}</dd>
          </>
        )}
        {card.pinned && (
          <>
            <dt>{t('sessionPreview.flags')}</dt>
            <dd>{t('sessionPreview.pinned')}</dd>
          </>
        )}
        {card.channel && (
          <>
            <dt>{card.pinned ? '' : t('sessionPreview.flags')}</dt>
            <dd>{t('sessionPreview.channel')}</dd>
          </>
        )}
      </dl>
      </div>
    </>,
    document.body,
  )
}
