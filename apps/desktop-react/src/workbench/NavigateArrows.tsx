import { ChevronLeft, ChevronRight } from '../components/icons'
import { useT } from '../i18n'
import { IconButton } from '../ui/IconButton'
import { navigateBack, navigateForward, useCanBack, useCanForward } from './navigate-history'
import s from './NavigateArrows.module.css'

/**
 * **后退 / 前进那一对 `< >`**(2026-11-28 用户:「在 ui 上有一个 <> 可以 navigate」)。
 *
 * 位置:**红绿灯那一行里,sidebar 开关钮的左边**(2026-11-28 用户:「在红绿灯那一栏
 * sidebar 按钮的左侧」)。那颗钮有两种住处,这一对跟着它走、屏幕上只有一份可见:
 *  · 架子**展开** → 檐右端那颗「收起左侧栏」,这一对排在它左边(`EdgeShelf` 的 `host.actions`);
 *  · 架子**收起** → 顶栏让位块右边那颗「展开左侧栏」,这一对排在它左边(`ShelfToggle` 的 `place: 'lead'`)。
 *
 * 「收起 / 展开有点卡顿」不是这一对造成的:量出来是**鬼影飞行**在头两帧先向右跳
 * 再掉头(病历与修法在 `ShelfToggle.tsx` 的 `toggleShelfWithFlight` 上)。这一对
 * 只是把那个右跳从 ~22px 放大到 ~68px,所以先显形。
 *
 * 为什么不在「会话」标签的左边:那条檐先让出红绿灯那一截(`--topbar-lead` 80),
 * 放那儿等于放进了窗口标题栏、紧挨着一枚内容标签 —— 用户明确说不是那里。
 *
 * 判定与账全在 `navigate-history.ts`;这里只做三件:
 *  · 两颗钮各自在**没有可去的地方**时禁用(禁用而不是藏:用户说的是要有这个形);
 *  · 键盘那条路是同一件事 —— `nav.back` / `nav.forward` 由叶这一层答
 *    (`leaf-commands.ts`),两处调的是同两个函数,没有第二套判据;
 *  · 落在檐右端那组动作里(`LeafStrip` 的 `.actions`,gap `--sp-1`)—— 这一件只声明
 *    「两颗成对、垂直居中」,不写页边距。
 *
 * 焦点不进这里:按完一下,键盘应当落回被带到的那一格内容里(`activateTab` 改了
 * 焦点叶,落焦由内容那一层自己的 effect 接走),不是停在钮上。
 */
export function NavigateArrows() {
  const t = useT()
  const canBack = useCanBack()
  const canForward = useCanForward()
  return (
    <div className={s.wrap} data-testid="nav-arrows">
      <IconButton
        data-testid="nav-back"
        icon={ChevronLeft}
        label={t('keymap.navBack')}
        size="sm"
        disabled={!canBack}
        onClick={() => void navigateBack()}
      />
      <IconButton
        data-testid="nav-forward"
        icon={ChevronRight}
        label={t('keymap.navForward')}
        size="sm"
        disabled={!canForward}
        onClick={() => void navigateForward()}
      />
    </div>
  )
}
