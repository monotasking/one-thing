import { ShieldCheck, TriangleAlert } from '../../components/icons'
import s from './PresenceMark.module.css'

/**
 * **一条会话此刻在干什么,画成一枚 16px 的记号**(2026-12-25 从 `SessionRow` 行尾那一格搬出来)。
 *
 * 画法沿用 2026-10-27 用户拍板的三档:在跑 = 匀速光弧;等你批准 = 盾徽章;上一轮失败 = 叉徽章。
 * 中止不画(2026-11-28 用户「aborted 也不要」),调用方传进来也只是一格空。
 *
 * 两个消费方:会话行**行首**那一格(卡片分层那一版把状态从行尾挪到行首,扫一眼先看到状态),
 * 与列表顶上「需要你」那张卡片的每一条。一份画法两处用,不在两只样式表里各抄一遍。
 *
 * 它只画,不念:要不要念、念什么由调用方说(行首那一格挂 `role="img"` + 那句状态话)。
 */
export function PresenceMark({ kind }: { kind: 'running' | 'permission' | 'failed' }) {
  return (
    <span className={s.mark} data-kind={kind} aria-hidden="true">
      {kind === 'running' && <span className={s.comet} data-spin="" />}
      {kind === 'permission' && <ShieldCheck className={s.icon} strokeWidth={1.9} aria-hidden="true" />}
      {kind === 'failed' && <TriangleAlert className={s.icon} strokeWidth={2} aria-hidden="true" />}
    </span>
  )
}
