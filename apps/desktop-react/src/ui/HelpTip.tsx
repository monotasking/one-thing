import { CircleHelp } from '../components/icons'
import { useT } from '../i18n'
import { Tooltip } from './Tooltip'
import s from './HelpTip.module.css'

/**
 * **一项设置 / 一个概念的说明,收进一枚「?」**(10-26 用户定的文案规矩)。
 *
 * 界面上的字只写这一项叫什么(「发送」,不写「把你的消息发给 AI 服务商」);常识性的东西不解释。真要给用户解释一个
 * 概念,解释不直接摆在界面上,而是放进这一项右上角的「?」:悬停或键盘聚焦时浮出,移开就收。所以这里只有一枚小图标
 * 加一个悬停提示,没有展开态、不占行。
 *
 * ── 三张状态表 ──────────────────────────────────────────────────────────
 *  ① 生命周期:随宿主那一项挂载;提示浮层由 `ui/Tooltip` 管(悬停 / 聚焦才建,移开即收)。
 *  ② UI 生命状态:只有一种 —— 有说明才画这一枚(`content` 由调用方给,没有就别用它)。
 *  ③ UI 交互状态:rest(淡墨)/ hover · focus-visible(深一档 + 浮出说明)。它是一颗真按钮(可 Tab 到),
 *     读屏念「说明」,说明本身经 Tooltip 的 aria-describedby 念出。
 */
export function HelpTip({ content, className }: { content: string; className?: string }) {
  const t = useT()
  return (
    <Tooltip content={content}>
      <button type="button" className={[s.tip, className].filter(Boolean).join(' ')} aria-label={t('common.help')}>
        <CircleHelp className={s.icon} strokeWidth={1.75} aria-hidden="true" />
      </button>
    </Tooltip>
  )
}
