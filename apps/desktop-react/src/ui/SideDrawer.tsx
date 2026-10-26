import { useEffect, useState } from 'react'
import type { HTMLAttributes, ReactNode, Ref } from 'react'
import { LAND_MS } from '../components/motion'
import s from './SideDrawer.module.css'

/**
 * **聊天右边那条能收没的抽屉**(10-26 从项目抽屉里抬进库:第二个消费者「这一轮给 AI 带了什么」出现的那一天;
 * 项目抽屉的来历在 `expose/components/ProjectDrawer.tsx`)。
 *
 * 它只是一副外壳:宽 0 ↔ `--side-drawer-w`,收着时零宽、零边框(「关上就不占地方,连一条边框都没有」);身子定宽贴着
 * 外壳左边,外壳长出来的那一段里是被「露出来」的,字不跟着折行;身子同时淡入、从右边移进 `--side-drawer-shift`。
 * 里面装什么(页头、几页、滚动)归消费方。
 *
 * ── 挤还是盖 ────────────────────────────────────────────────────────────
 * 它住在会话叶外框那一行里(`content/session-asides.module.css` 的 `.row`,尺寸容器 `session-aside`):会话叶不窄于
 * `--side-drawer-overlay-below` 时**挤**(占那么宽,聊天区让出来);更窄时**盖**在聊天右边、带影子(聊天区一个像素都不让)。
 * 判据是会话叶自己的宽,不是窗口。
 *
 * ── 三张状态表(库件规格)──────────────────────────────────────────────
 * ① 生命周期:外壳一直挂着(开合不挂卸);**身子**只在开着、以及收起之后那一段收的动画(`--dur-land` 的 JS 镜像
 *    `LAND_MS`)里挂着,收完卸掉 —— 看不见的时候不该还订着数据。没有订阅、没有模块级状态。
 * ② UI 生命状态:件不取数,没有 empty / loading / error;**超量**归身子自己滚。
 * ③ UI 交互状态:收着时整格 `inert`(Tab 走不进、读屏摸不到);开合的动效走动效表(动效档「无」全归零)。
 *    焦点归消费方的作用域:剩下的属性(`FocusScope` 的 `scopeProps`、`data-testid`、`aria-label`)原样摊到外壳上。
 */
export interface SideDrawerProps extends Omit<HTMLAttributes<HTMLElement>, 'children'> {
  readonly open: boolean
  readonly children: ReactNode
  readonly ref?: Ref<HTMLElement>
}

/** 开着的时候是它;收起之后还留 `ms` 毫秒(收的动画放完)再答 false。 */
export function useHeldWhile(on: boolean, ms: number): boolean {
  const [held, setHeld] = useState(on)
  useEffect(() => {
    if (on) {
      setHeld(true)
      return
    }
    const timer = setTimeout(() => setHeld(false), ms)
    return () => clearTimeout(timer)
  }, [on, ms])
  return on || held
}

export function SideDrawer({ open, children, className, ...rest }: SideDrawerProps) {
  const shown = useHeldWhile(open, LAND_MS)
  return (
    <aside {...rest} className={className ? `${s.drawer} ${className}` : s.drawer} data-open={open || undefined} inert={!open}>
      <div className={s.inner}>{shown && children}</div>
    </aside>
  )
}
