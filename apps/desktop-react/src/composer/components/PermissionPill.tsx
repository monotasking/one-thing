import { ShieldCheck, ShieldOff } from '../../components/icons'
import { useAsyncPending } from '../../data/kernel'
import { permissionModeBackend, type PermissionModeSlot } from '../../data/permission-mode'
import { useT } from '../../i18n'
import { ButtonBase } from '../../ui/ButtonBase'
import { Tooltip } from '../../ui/Tooltip'
import { announce } from '../../ui/a11y/live-region'
import s from './PermissionPill.module.css'

/**
 * **权限药丸:这条会话动手之前先不先问你**(10-26,用户「权限开关呢?」)。输入框工具行里模型药丸旁边那一颗;项目抽屉
 * 线程页回复框旁边同一颗(`expose/components/ProjectDrawer.tsx`)。数据层是 `data/permission-mode.ts`:这台后端没有这只
 * 开关(旧后端)时那一格不交,这里什么都不画 —— 组件里没有「新后端时怎样」的分支。
 *
 * 写的是这条会话**此刻**是哪一档(「先问我」/「直接动手」),点一下切到另一档;「直接动手」时那枚小盾换成划掉的、
 * 上提示色(只上图标,不换底)。悬停只写它叫什么(「权限」;10-26 文案规矩:按钮与悬停写叫什么,不写一段解释,两档的
 * 字本身就是说明)。项目里的线程跟着项目:照样写项目此刻那一档,但点不动,悬停说「跟着项目:在项目的主聊天里切」。
 *
 * ── ① 生命周期 ─────────────────────────────────────────────────────────────
 *  · 挂载:跟着它所在的那一行(输入框工具行 / 抽屉线程页的回复行)挂、卸;换宿主(叶搬进架子、撕成浮窗)由外面的结构
 *    共享保证不重挂。挂上就确保问过:有会话问它的环境(模型药丸读的是同一份,不多问);草稿态(会话 id 空串)问设置的
 *    缺省,并记「一颗草稿态的药丸在场」—— 最后一颗下场时草稿里切过的那一档作废。
 *  · 草稿 → 真会话:发第一句话时建会话那条路先把草稿里切过的那一档兑现、把新会话的环境问好,再交出 id;这一颗换到真会话
 *    那一帧手里就有值,不闪空。
 *  · 卸载:那只 hook 的 effect 自己收(草稿那一格的计数);全局流上的订阅归数据层,不随一颗药丸退。
 *
 * ── ② UI 生命状态 ──────────────────────────────────────────────────────────
 *  · 还不知道(环境 / 设置没到):**不画** —— 宁可晚一拍出现,也不拿一个猜的档位顶(说错「先问我」比不说更糟)。它排在
 *    这一行左半的最后,右半(读数环、发送)不因它出现而挪动;
 *  · 先问我 / 直接动手:就地换字换图标,同一个 DOM 节点;
 *  · 线程(跟着项目):写项目那一档,`aria-disabled`;
 *  · 切不成:回滚到切之前那一档 + 一条通知(后端原话);
 *  · 超量:不适用(一颗丸、两档定长的字);挤压时它不弯腰,字在 `--composer-mode-max` 里截断。
 *
 * ── ③ UI 交互状态 ──────────────────────────────────────────────────────────
 *  · rest / hover(换描边色,与模式粒同一套)/ focus(全局环,`ButtonBase` 缺省载体)/ 键盘:Tab 走到、Space / ↵ 切
 *    (原生按钮,不挂任何键盘监听);
 *  · pending:乐观先翻(字与图标当场换),在飞时 `aria-busy`、这一颗再点不发第二发 —— **永不禁用**(与模型药丸同一条:
 *    禁了连 Tooltip 都摸不到);
 *  · 线程:`aria-disabled`,点了什么都不做,光标与悬停不像能点;
 *  · 切换之后读屏播一句「权限:直接动手」(按钮的名字变了,焦点没动,不播就听不到)。
 */
export function PermissionPill({ sessionId }: { sessionId: string }) {
  const slot = permissionModeBackend().mode
  return slot ? <PermissionPillBody slot={slot} sessionId={sessionId} /> : null
}

function PermissionPillBody({ slot, sessionId }: { slot: PermissionModeSlot; sessionId: string }) {
  const t = useT()
  const mode = slot.useMode(sessionId)
  const pending = useAsyncPending(slot.set, sessionId)
  if (!mode) return null

  const state = t(mode.direct ? 'composer.permissionDirect' : 'composer.permissionAsk')
  const tip = mode.followsProject ? t('composer.permissionFollowsProject') : t('composer.permissionName')
  const Icon = mode.direct ? ShieldOff : ShieldCheck

  const toggle = () => {
    if (mode.followsProject || pending) return
    const direct = !mode.direct
    void slot.set.run({ sessionId, direct })
    announce(t('composer.permission', { state: t(direct ? 'composer.permissionDirect' : 'composer.permissionAsk') }))
  }

  return (
    <Tooltip content={tip}>
      {/* 结构件(裸钮三类判第③类):描边丸形是输入框这一行自己的语汇,只接 `ui/ButtonBase` 清 UA。 */}
      <ButtonBase
        className={s.permissionPill}
        aria-label={t('composer.permission', { state })}
        aria-busy={pending}
        aria-disabled={mode.followsProject || undefined}
        data-permission-mode={mode.direct ? 'direct' : 'ask'}
        data-follows-project={mode.followsProject ? 'true' : undefined}
        data-testid="permission-pill"
        onClick={toggle}
      >
        <Icon className={s.permissionPillIcon} strokeWidth={1.75} aria-hidden="true" />
        <span className={s.permissionPillLabel}>{state}</span>
      </ButtonBase>
    </Tooltip>
  )
}
