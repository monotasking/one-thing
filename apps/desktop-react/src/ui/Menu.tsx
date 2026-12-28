import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from 'react'
import { Check, ChevronRight } from '../components/icons'
import type { LucideIcon } from '../components/icons'
import { FocusScope } from '../focus/FocusScope'
import { focusRovingEdge, useRoving } from './a11y/roving'
import { floatSideAttrs, useFloatDismiss, useFloatOwner, useFloatPosition } from './float'
import type { FloatAnchor } from './float'
import s from './Menu.module.css'

/**
 * 规范画布「菜单族」的唯一实现:浮出面 + 项 + 小节标题 + 分隔线。
 * 面 --surface-2 / r-2、项 r-1 / 高 30 / 字 12.5、投影 sh-2、层级 --z-dropdown。
 *
 * 它只负责「一个菜单该怎么行为」:定位并 clamp 进视口、Esc 关、点外关、
 * 入场动效。菜单里放什么由消费方决定 —— Menu 不认识任何业务。
 * 前三件的实现与判例都在 `ui/float`(Popover 与它共用同一份)。
 *
 * 用 portal 挂到 body 不是洁癖:Dock 条上有 backdrop-filter,而 backdrop-filter
 * 会给 position:fixed 的后代造一个包含块,菜单留在 Dock 里会以 Dock 为原点定位。
 *
 * ── 键盘表(A11y 线 · A2;09-02 R1 起 Tab / Esc 由响应链答)────────────────
 *   ↑ / ↓             在项之间移动(循环),整组只占**一个** Tab 位
 *   Home / End        到首项 / 末项
 *   Enter / Space     触发当前项(原生 <button> 白送,不自造)
 *   Tab / Shift+Tab   圈在菜单内 —— 浮层开着的时候焦点不许溜到它后面那一屏去
 *                     (`modal` 作用域的内置行为,从前是 `ui/a11y/focus-trap`)
 *   Esc               关闭 → 焦点结构性地回到开它的那块面(§4.5,没有锚点簿记了)
 * 开启瞬间焦点移进菜单容器(tabIndex=-1,`activateOnMount` 那一格):不移进来,
 * 上面这几行就都够不着。**「对话框里开一张菜单,一下 Esc 只关菜单」由树的深度
 * 保证**:菜单 portal 到 body,在 DOM 上是对话框的兄弟,在树上是它的孩子。
 * ──────────────────────────────────────────────────────────────────────
 *
 * ── 两种角色,同一件浮层 ────────────────────────────────────────────────
 * `role="menu"`(默认)= 一组动作;`role="listbox"` = 一组**值**里选一个
 * (Select 用的就是这一档,见 ui/Select.tsx)。两者的键盘行为逐字相同,
 * 差的只是读屏软件念什么 —— 所以是一个 prop,不是第二个组件。
 * 项的角色由容器决定、经 context 下发:**没有哪个消费方该自己去写 role**。
 * ──────────────────────────────────────────────────────────────────────
 *
 * ── **封顶与头部槽**(A6,09-13;报障:真店 24 个项目让范围菜单无限长)───────
 * 壳规「浮层 / 抽屉列表必有最大高度约束 + 选中项 scrollIntoView」从前只在
 * `ui/Select` 那层壳上落地过一次,菜单族本身没有上限 —— 于是任何一张由**数据**
 * 撑起来的菜单都随数据长。封顶因此是**库件的事**:`--menu-max-h`(判词在
 * tokens.css)加在菜单体上,开出来那一拍把打勾的那一项 `scrollIntoView`。
 *
 * 头部槽 `header` 是它的另一半:**表长到读不过来时配一格筛选,而不是更长的菜单**。
 * 三条约束写死在这里,消费方不必也不该自己想:
 *  ① 它**不进 roving**(它不是一项),所以 `useRoving` 挂在菜单体上而不是面上;
 *  ② 它**不跟着滚**(滚的是菜单体);
 *  ③ 它在 `role="menu"` **外面** —— 一只 `<input>` 是 `textbox`,不是 menu 的
 *    合法孩子,塞进去 axe 的 `aria-required-children` 当场判红。
 * 键的分工也在这里:头部槽里 ↓ / ↑ 把键盘**交给**菜单体(`focusRovingEdge`),
 * ↵ 选当前那一项,其余(打字 / ← → / Home / End / 选词)一个不碰 ——
 * 那正是「让 ← → 与打字通过」那句话的落地。Esc 走 `onEscape`(见那格 prop)。
 * ──────────────────────────────────────────────────────────────────────
 *
 * ── 三类状态(库件入库的规格,CLAUDE.md「组件收敛战役纪律」)────────────────
 * ① **生命状态**:开 = 挂载(`activateOnMount` 把焦点送进落点:有头部槽且槽里
 *    有输入框 → 那只框,否则 → 菜单体);关 = 卸载(消费方 `onClose` 之后不再
 *    渲染它,`ui/float` 的监听随之全拆,幂等)。没有 loading / error 两格:
 *    菜单不取数,内容是消费方现给的。
 * ② **交互状态**:项随 `MenuItem`(rest / hover / active / disabled / 两段确认);
 *    面本身只有一格入场,没有 hover 也没有 pressed。
 * ③ **页面与数据状态**:empty = 消费方一项都没给(面仍在场、只有内衬与头部槽;
 *    这时 ↓ 不动焦点,`focusRovingEdge` 答 false 所以键不被吞);
 *    **超量** = 项多到超过 `--menu-max-h`,菜单体自己滚、选中项开场即在视野里,
 *    面的位置由 `ui/float` 的视口 clamp 往上顶(底部开菜单时整张表抬起来)。
 * ──────────────────────────────────────────────────────────────────────
 */
export type MenuRole = 'menu' | 'listbox'

const RoleCtx = createContext<MenuRole>('menu')

interface MenuProps {
  /** 光标位置(视口坐标) */
  x: number
  y: number
  onClose: () => void
  children: ReactNode
  label?: string
  /** 默认 'menu'。选值用 'listbox'(项自动变成 option)。 */
  role?: MenuRole
  /** 给 aria-controls 指过来用(Select 的触发器要指着它)。 */
  id?: string
  /**
   * 缺省宽度是菜单族的 `--menu-w`(176)。个别菜单装的东西天然更宽 —— 文件面
   * 那张要放得下「打开方式」七行 + 一句折行的注脚 —— 由消费方**递一格 token**
   * (不是一个字面 px)把下界抬上去。它只改 min-width:内容更宽时照样撑开。
   */
  minWidth?: string
  /**
   * 给了它就换一档锚:菜单贴着这个**活矩形**的下缘左对齐,并且**跟着它滚**
   * (Select 的面板用的就是这一档 —— 触发器随页面滚,面板不跟就与它脱开了)。
   * 不给就是老行为:光标那个点摆一次,不跟滚。
   * 两档的差别写在 ui/float 的 `FloatAnchor` 上。
   */
  anchor?: () => DOMRect | null
  /**
   * `anchor` 档的对齐边。缺省 `below-start`(贴锚点下缘左对齐,Select 面板那一形)。
   * **锚点自己贴着右边线时给 `below-end`** —— 一行尾巴上的 ⋯ 左对齐开出去,
   * 菜单整个探到那块面外面(判例:密钥池的行菜单,09-02 批 12)。
   * 左对齐还是右对齐是「锚点在这一行的哪一头」的函数,不是口味,所以是一格 prop。
   * **`right-start` = 开在锚的旁边**(09-24,文件面板的行菜单):贴锚的右缘、顶对齐,
   * 右边放不下翻到左缘之外 —— 锚是一块**不许被盖住**的东西时用它(判词在 ui/float)。
   */
  anchorPlace?: 'below-start' | 'below-end' | 'above-start' | 'right-start'
  /**
   * **头部槽**(A6):画在面里、菜单体外的一格。不进 roving、不跟着滚、不在
   * `role="menu"` 里面(三条判词见文件头)。今天唯一的消费者是会话侧栏的范围
   * 菜单那格筛选框 —— 表长到读不过来时配一格筛选,而不是更长的菜单。
   */
  header?: ReactNode
  /**
   * **这一下 Esc 先问消费方**:答 `true` = 这一下归它(菜单**不关**),答
   * `false` / 不传 = 照旧关掉这张菜单。
   *
   * 它为什么必须长在库件上:Esc 由响应链**从最深那一格问起**,而菜单就是此刻
   * 最深的那一格 —— 消费方在自己那层写一个 keydown 监听既够不着这一下
   * (它被树在更深处消费掉了),也当场违反不变量 I2。「菜单里装了自己的一格
   * 状态(比如一格筛选词),Esc 先退那一格」是头部槽的孪生条款。
   */
  onEscape?: () => boolean
  /**
   * **开它的那个元素**(09-29,判词在 `ui/float` 的「逻辑包含」节)。菜单 portal 到
   * body,在 DOM 上与开它的宿主是兄弟;给了主人,宿主的点外关就把「按在这张菜单上」
   * 算作按在主人身上 —— 于是一只长在抽屉 / 弹层里的 `Select`,点它的选项不会先把
   * 宿主关掉。**不给 = 老行为**(光标处开的右键菜单不属于任何元素,点它对无关的宿主
   * 仍是「点了外面」)。消费方今天只有 `ui/Select`(交触发器)。
   */
  owner?: RefObject<Element | null> | Element | null
  className?: string
}

export function Menu({
  x,
  y,
  onClose,
  children,
  label,
  role = 'menu',
  id,
  minWidth,
  anchor,
  anchorPlace = 'below-start',
  header,
  onEscape,
  owner,
  className,
}: MenuProps) {
  const ref = useRef<HTMLDivElement>(null)
  /** 菜单体(那格 `role`)。roving / 封顶 / 落点三件都认它,不是外面那张面。 */
  const listRef = useRef<HTMLDivElement>(null)

  useRoving(listRef, { axis: 'vertical' })

  /*
   * 开出来那一拍,把**打勾的那一项**滚进视野(壳规「浮层列表必有最大高度约束
   * **+ 选中项 scrollIntoView**」的后半句)。只跑一次:之后的滚动位归用户。
   * `block: 'nearest'` = 已经在视野里就一格都不动 —— 短表上它是空操作。
   * 两种角色各有各的选中属性(menuitemradio 用 aria-checked、option 用
   * aria-selected),所以选择器是两条,不是一条。
   */
  useLayoutEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(
        '[data-roving-item][aria-checked="true"],[data-roving-item][aria-selected="true"]',
      )
      ?.scrollIntoView({ block: 'nearest' })
  }, [])

  /**
   * 头部槽的键。**只交三个键,其余一个不碰**(文件头那条):
   *  · ↓ / ↑ → 键盘交给菜单体(组里一项都没有时不 preventDefault,别吞空键);
   *  · ↵ → 选**当前那一项**。焦点还在头部槽里时「当前」= 第一项,与 roving 自己
   *    那条豁免(「焦点还在容器上时第一下方向键落到当前项本身」)是同一句话。
   * 只在 `<input>` 上认这三下:头部槽里换成一颗钮时,↵ 是那颗钮自己的激活键。
   */
  const onHeaderKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented) return
    if (!(e.target instanceof HTMLInputElement)) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (focusRovingEdge(listRef.current, e.key === 'ArrowDown' ? 'first' : 'last')) {
        e.preventDefault()
      }
      return
    }
    if (e.key === 'Enter') {
      const first = listRef.current?.querySelector<HTMLElement>(
        '[data-roving-item]:not([disabled])',
      )
      if (!first) return
      e.preventDefault()
      first.click()
    }
  }

  // 定位与点外关在 ui/float —— 行为与判例都写在那儿,这里不重写一份。
  // x/y 在 anchor 在场时只当首帧兜底:矩形量得到就一次都用不上。
  const floatAnchor: FloatAnchor = anchor
    ? { kind: 'rect', get: anchor, place: anchorPlace }
    : { kind: 'point', x, y }
  const pos = useFloatPosition(ref, floatAnchor, { fallback: { left: x, top: y } })
  useFloatDismiss(ref, onClose)
  useFloatOwner(ref, owner)

  return createPortal(
    <RoleCtx.Provider value={role}>
      {/* 菜单在场即开启,所以 `activateOnMount` 是「挂载即入焦」;`ref` 交给作用域一并写
        * (定位与点外关都要读它,而一个元素上只能写一格 ref)。
        * 落点**明说**(A6):头部槽里有输入框就落它(开出来就能打字),否则落菜单体 ——
        * 从前不声明落点、靠「根恰好就是那格 role」成立,而根现在是外面那张面。 */}
      <FocusScope
        scope="menu"
        rootRef={ref}
        activateOnMount
        restingTarget={() =>
          ref.current?.querySelector<HTMLElement>('[data-menu-header] input') ?? listRef.current
        }
        onEscape={() => (onEscape?.() ? true : (onClose(), true))}
      >
        {({ scopeProps }) => (
          <div
            {...scopeProps}
            className={className ? `${s.menu} ${className}` : s.menu}
            data-menu-surface=""
            {...floatSideAttrs(floatAnchor, pos.flipped)}
            style={{ left: `${pos.left}px`, top: `${pos.top}px`, ...(minWidth ? { minWidth } : {}) }}
            onContextMenu={(e) => e.preventDefault()}
          >
            {header !== undefined && (
              /* eslint-disable-next-line jsx-a11y/no-static-element-interactions --
               * 三个键的**委托**(↓ / ↑ / ↵),不是把一个 div 变成控件:焦点在槽里
               * 那只真输入框上,判词与消费方一行代码都不用写的理由见文件头。 */
              <div className={s.header} data-menu-header="" onKeyDown={onHeaderKeyDown}>
                {header}
              </div>
            )}
            <div
              ref={listRef}
              id={id}
              className={s.list}
              role={role}
              /* ARIA 菜单模式:容器**可编程聚焦**(-1),项走 roving tabindex。
               * 不给 -1 的话容器根本拿不到焦点,读屏软件进不去这棵菜单树。 */
              tabIndex={-1}
              aria-label={label}
            >
              {children}
            </div>
          </div>
        )}
      </FocusScope>
    </RoleCtx.Provider>,
    document.body,
  )
}

/**
 * 小节标题:10px 宽字距的弱色分组名,自身不可交互。
 * `role="presentation"`:它在 menu / listbox 里是**布局**,不是一项 ——
 * 不摘掉隐式角色,读屏软件会把它当成菜单树里的一个不明成员念出来。
 */
export function MenuSection({ children, inset }: { children: ReactNode; inset?: boolean }) {
  return (
    <div className={s.section} role="presentation" data-inset={inset ? '' : undefined}>
      {children}
    </div>
  )
}

/**
 * **一段说明**(S4-b 笔 5:会话列表目录组那张菜单顶上的完整路径、「从列表移除」下面那句「只是不显示」)。
 * 与 `MenuSection` 同一族 —— 弱色、不可交互、`role="presentation"` —— 差在它**会折行**:说明是一句话、路径可能
 * 很长,一行放不下就换行,而且**不撑宽菜单**(宽由菜单项与 `minWidth` 定,说明在那个宽里折)。
 * `mono`:等宽字(路径)。
 */
export function MenuNote({ children, mono }: { children: ReactNode; mono?: boolean }) {
  return (
    <div className={s.note} data-mono={mono ? '' : undefined} role="presentation">
      {children}
    </div>
  )
}

/**
 * 菜单项。checked 有值时该项是单选项 —— 勾位永远占着,
 * 所以选中态切换只换字色和那个勾,不引起一像素的重排。
 *
 * 角色三态,全由容器的 role 与 checked 推出来,消费方一个字都不用写:
 *   listbox → option(aria-selected)
 *   menu + checked 有值 → menuitemradio(aria-checked)
 *   menu + 没有 checked → menuitem
 */
interface MenuItemProps {
  onClick: () => void
  checked?: boolean
  /**
   * 危险动作(删除一类)。**只换字色,不换底** —— 状态色永远不上底
   * (CLAUDE.md 第 1 轴);一行红字在一列黑字里已经足够扎眼,而红底会让
   * 这一项看起来像「已选中」。
   */
  danger?: boolean
  /**
   * 给了它就是**两段就地确认**:第一下把字换成这句话、**不触发** onClick,
   * 第二下才真做。菜单不关(onClick 才是关它的那一下),所以两段都在原地发生。
   *
   * 为什么不弹 `confirm` 对话框:那会把焦点从菜单上拽走、再拽回来,而这一族
   * 动作(删一行、删一家)的后果是**局部**的 —— 一个模态框对它太重了。
   * 判例:自定义 provider 的删除从前就是这么两段的,只是那时藏在编辑对话框的
   * 页脚里;09-01 把入口挪进右键菜单,这一段行为跟着搬进库件,不在业务面重写。
   *
   * 离开这一项(blur)就撤回第一段 —— 一个「点了一下就走开」的半截确认
   * 不该在那儿等着下一次误触。
   */
  confirmLabel?: ReactNode
  /**
   * **禁灰而不消失**(09-02 批 12 补口)。一张菜单的形状不该随上下文变 ——
   * 「到顶了所以上移这一项没了」会让同一张菜单在第 1 行与第 2 行长得不一样,
   * 于是每次打开都要重新找那一项在第几格。禁灰说的是「这一项此刻做不了」,
   * 那是**同一张表的一个状态**,不是另一张表。
   *
   * 走原生 `disabled` 而不是 `aria-disabled`:`a11y/roving` 的入组判据
   * (`itemsOf`)两者都认得,而原生那一格连点击都一并挡掉 —— `aria-disabled`
   * 还要各消费方自己记得别响应。禁掉的项因此不进方向键的循环,这是对的:
   * 方向键该在**做得动的**项之间走。
   */
  disabled?: boolean
  /** `data-testid` 的短写(给真机门一个稳定的选择器)。 */
  testId?: string
  icon?: LucideIcon
  /**
   * **图标托底**(2026-11-24,链接动作菜单选 B 那一版):把图标放进一枚
   * 20px 的小方块里。缺席 = 光秃秃一枚图标(菜单族原来的形)。
   */
  iconBox?: boolean
  /** 托底那一格用强调色(复制一类的「另一类动作」)。只在 `iconBox` 时生效。 */
  iconTone?: 'accent'
  shortcut?: ReactNode
  inset?: boolean
  checkbox?: boolean
  children: ReactNode
}

export function MenuItem({
  onClick,
  checked,
  danger,
  confirmLabel,
  disabled,
  testId,
  icon: Icon,
  iconBox,
  iconTone,
  shortcut,
  inset,
  checkbox,
  children,
}: MenuItemProps) {
  const menuRole = useContext(RoleCtx)
  const radio = checked !== undefined
  const listbox = menuRole === 'listbox'
  const [confirming, setConfirming] = useState(false)
  const armed = confirmLabel !== undefined
  return (
    <button
      type="button"
      className={[s.item, checked ? s.itemOn : '', danger ? s.itemDanger : '']
        .filter(Boolean)
        .join(' ')}
      role={listbox ? 'option' : radio ? (checkbox ? 'menuitemcheckbox' : 'menuitemradio') : 'menuitem'}
      aria-selected={listbox ? Boolean(checked) : undefined}
      aria-checked={!listbox && radio ? checked : undefined}
      // roving tabindex 的入组标记。初值 -1,由 useRoving 每次渲染后重排 ——
      // 不给初值的话,菜单开出来那一瞬间每一项都还在 Tab 序里。
      data-roving-item
      tabIndex={-1}
      disabled={disabled}
      data-testid={testId}
      data-confirming={armed && confirming ? 'true' : undefined}
      data-inset={inset ? '' : undefined}
      onClick={() => {
        if (armed && !confirming) {
          setConfirming(true)
          return
        }
        setConfirming(false)
        onClick()
      }}
      onBlur={() => setConfirming(false)}
    >
      {Icon ? (
        iconBox ? (
          <span
            className={s.iconBox}
            data-icon-tone={iconTone === 'accent' ? 'accent' : undefined}
            aria-hidden="true"
          >
            <Icon className={s.icon} />
          </span>
        ) : (
          <Icon className={s.icon} aria-hidden="true" />
        )
      ) : null}
      <span className={s.itemLabel}>{armed && confirming ? confirmLabel : children}</span>
      {shortcut != null ? <span className={s.shortcut}>{shortcut}</span> : null}
      {radio && (
        <span className={s.check} aria-hidden="true">
          {checked && <Check className={s.checkIcon} strokeWidth={2} />}
        </span>
      )}
    </button>
  )
}

export function MenuSeparator() {
  return <div className={s.sep} role="separator" />
}

/**
 * **一项带 ▸ 的子菜单**(W7-c 入库,菜单族的第四件)。
 *
 * ── 它为什么是库件,而不是某张表自己画的两层 ────────────────────────────────
 * W7-c 把标签动作表收成六项,做法是把「移到架子 ▸ 四边」「分屏 ▸ 四向」这两组
 * 从**八行平铺**折成**两行 + 两张子表**。折叠这件事本身与业务无关:一项、一个
 * ▸、按下去在它右边开一张表、Esc 只关那一张 —— 换成任何一张菜单都是同一句话。
 * 所以它进 `ui/Menu`(CLAUDE.md「基础件先行」),消费方一个坐标都不算。
 *
 * ── **不 portal**,这是硬约束不是风格 ──────────────────────────────────────
 * 父菜单的点外关(`ui/float.useFloatDismiss`)判据是「按下那一点在不在我的 ref
 * 子树里」。子表要是 portal 到 body,点它一下在父菜单眼里就是「点了外面」——
 * 父表当场关掉,子表跟着一起没了,屏幕上是「点了一下什么都没发生」。
 * 所以子表是父菜单 DOM 的**真孩子**,只是 `position: fixed` 自己摆位置。
 *
 * ── 三张状态表 ────────────────────────────────────────────────────────────
 * ① 生命周期:挂载 = 父表画出这一项;卸载 = 父表关掉(子表随之没,不必自己收)。
 * ② UI 生命状态:**收着**(只有一行 + ▸)/ **开着**(右边那张表在场,`aria-expanded`
 *    跟着翻)/ **禁灰**(`disabled`:整项按不动,也就开不出子表)。
 * ③ UI 交互状态:行本身随 `.item`(rest/hover/active/disabled 全套,与兄弟项逐字
 *    相同);子表里的项随 `MenuItem`;键盘 = ↵ / Space / → 开,Esc / ← 关
 *    (Esc 由响应链问下来,子表是父表的孩子,所以一下只关一层)。
 */
export function Submenu({
  label,
  icon: Icon,
  disabled,
  children,
}: {
  label: ReactNode
  /** 行首那一枚(与 `MenuItem` 的用法一致:消费方自己画在 children 里的那种不走这里)。 */
  icon?: (props: { className?: string; strokeWidth?: number; 'aria-hidden'?: string }) => ReactNode
  disabled?: boolean
  children: ReactNode
}) {
  const rowRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  /** 子表的**体**。与 `Menu` 逐字同一套两层(封顶与 roving 都认体,不认面)。 */
  const panelListRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)

  useRoving(panelListRef, { axis: 'vertical' })

  /*
   * 子表贴在这一行的**右上角**:左缘 = 行的右缘(压掉父表那格内边距,两张表看起来
   * 是咬合的一对而不是隔一条缝的两块),顶缘 = 行的上缘再抬一格内边距 —— 于是子表
   * 的第一项与这一行**同高**,视线不必上下找。越界的那一档由 `useFloatPosition`
   * 的视口 clamp 接住(它是浮层族唯一一处算坐标的地方)。
   */
  /*
   * `active: open` —— 子表**开的那一刻**才量(09-24 报障「sessions 二级菜单跑到左上角」):
   * 从前这里恒 active,行一挂上就量,可那时子表还没渲染(panelRef 为空,measure 早退),
   * 开了之后 `[active, key, measure]` 一个都没变,于是子表带着初值 (0,0) 画出来,
   * 要等一次 scroll/resize 才跳回原位。跟着 `open` 走,开的那一次提交里 panelRef 已挂上,
   * layout effect 在绘制前把位置算对。
   */
  const anchor = (): DOMRect | null => rowRef.current?.getBoundingClientRect() ?? null
  const subAnchor: FloatAnchor = { kind: 'rect', get: anchor, place: 'right-start' }
  const pos = useFloatPosition(panelRef, subAnchor, { active: open })

  return (
    <div className={s.sub} role="presentation">
      <button
        ref={rowRef}
        type="button"
        className={s.item}
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        data-roving-item
        tabIndex={-1}
        disabled={disabled}
        onClick={() => setOpen((on) => !on)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault()
            setOpen(true)
          }
        }}
      >
        <span className={s.itemLabel}>
          {Icon ? (
            <span className={s.subLead}>
              <Icon className={s.subIcon} strokeWidth={1.75} aria-hidden="true" />
              {label}
            </span>
          ) : (
            label
          )}
        </span>
        {/* ▸ 永远占着位:开合切换不动一个像素的布局(与 `MenuItem` 的勾位同一条)。 */}
        <ChevronRight className={s.subArrow} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {open && (
        <FocusScope
          scope="menu"
          rootRef={panelRef}
          activateOnMount
          /* 落点明说 = 子表的体(面是它外面那一层,见 `Menu` 那一处的同一句)。 */
          restingTarget={() => panelListRef.current}
          /* 关掉就够了 —— **归还是结构性的**(§4.5):这一格 `menu` 作用域摘掉时,
           * 树按 `returnTo` 把焦点交回开它的那一行。手写一句 `.focus()` 既多一条
           * 产地,又违反不变量 I3(跨作用域搬焦点一律走树)。 */
          onEscape={() => (setOpen(false), true)}
        >
          {({ scopeProps }) => (
            <div
              {...scopeProps}
              className={s.menu}
              data-menu-surface=""
              {...floatSideAttrs(subAnchor, pos.flipped)}
              style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
              onContextMenu={(e) => e.preventDefault()}
            >
              <div
                ref={panelListRef}
                className={s.list}
                role="menu"
                tabIndex={-1}
                aria-label={typeof label === 'string' ? label : undefined}
                onKeyDown={(e) => {
                  /* ← 收起子表。焦点回那一行同样靠结构性归还(见上面 onEscape)。
                   * 它挂在**体**上而不是面上:焦点在体里的项上,冒泡到这一格就够了,
                   * 而面没有 role —— 一个没有角色的 div 不该接键(jsx-a11y)。 */
                  if (e.key === 'ArrowLeft') {
                    e.preventDefault()
                    setOpen(false)
                  }
                }}
              >
                {children}
              </div>
            </div>
          )}
        </FocusScope>
      )}
    </div>
  )
}
