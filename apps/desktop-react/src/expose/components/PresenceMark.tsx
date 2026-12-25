/**
 * **一条会话此刻在干什么,画成一枚 16px 的记号**(2026-12-25 卡片分层样稿)。
 *
 *  · 在跑 = 一圈淡环上一道转动的强调色弧;
 *  · 等你 = 琥珀实心圆角方块,里面一个白色「!」;
 *  · 失败 = 红色实心圆角方块,里面一个白色「×」。
 * 中止不画(2026-11-28 用户「aborted 也不要」)。
 *
 * 两个消费方:会话行行首那一格,与列表顶上「需要你」卡片的每一条 —— 一份画法两处用。
 * 状态色只上这一枚记号,不换行底(验收第 1 轴)。它只画,不念:念什么由调用方说。
 */
import s from './PresenceMark.module.css'

export function PresenceMark({ kind }: { kind: 'running' | 'permission' | 'failed' }) {
  return (
    <span className={s.mark} data-kind={kind} aria-hidden="true">
      {kind === 'running' && <span className={s.ring} data-spin="" />}
      {kind === 'permission' && (
        <svg className={s.tile} viewBox="0 0 16 16" aria-hidden="true">
          <rect className={s.tileFace} x="2" y="2" width="12" height="12" rx="3" />
          <path className={s.tileInk} d="M8 5v3.5M8 10.8v.2" />
        </svg>
      )}
      {kind === 'failed' && (
        <svg className={s.tile} viewBox="0 0 16 16" aria-hidden="true">
          <rect className={s.tileFace} x="2" y="2" width="12" height="12" rx="3" />
          <path className={s.tileInk} d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" />
        </svg>
      )}
    </span>
  )
}
