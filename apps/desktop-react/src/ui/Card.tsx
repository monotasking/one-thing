import type { HTMLAttributes, ReactNode } from 'react'
import { HelpTip } from './HelpTip'
import s from './Card.module.css'

/**
 * **区块卡骨架**(09-01 批 2a 第 3 件,视觉词汇立件)。
 *
 * ── 立件依据:并集实测 ──────────────────────────────────────────────────
 * providers 详情栏的五处卡(OAuthCard / UsageCard / ProviderDetail 的 .card /
 * ModeCard / CredentialPool)那九行 CSS **逐字相同**;第六处
 * components/ErrorBoundary 只差一格内边距。`ui:consume` 的 `shared-vocab-css`
 * 把 `.card` 记成 7 个产地 —— 这件就是那 7 个产地的收口。
 *
 * ── API 形状:开放内容走 children(09-01 库自审立法)──────────────────
 * 判据是「项里装什么由谁说了算」。卡身里装的是**任意东西**(表单行、读数条、
 * 一张七列表、几颗钮),由消费方说了算 → 走复合 children,不收 `items`/`rows`。
 * `title` / `note` 是**卡自己的檐**,形态封闭(一行标题 + 一格弱色注),
 * 所以它们是 props。两种风格不许混用:这件永远不会长出一个 `sections` 数组。
 *
 * ── 标题层级不定死(titleAs)─────────────────────────────────────────
 * 卡不知道自己挂在文档的第几层。写死 h3 会让某些面出现「h2 底下直接跳 h4」
 * 或者反过来,而**跳级是读屏软件导航时真的会迷路的那一类问题**。
 * 缺省 h3(详情栏里最常见的一档:面标题 h2 → 卡标题 h3),
 * 迁移时各面按原级显式传,不引起无障碍树跳级。
 *
 * ── 檐上第三格:`actions`(09-02 批 8a 补口)────────────────────────────
 * 同一个缺口撞过三次,三处都被迫绕开这件的檐自己画一行:UsageCard 的檐是
 * 「标题 + 缓存读数 + 刷新钮」、CredentialPool 的檐挂着三件、总览的三件头也一样。
 * 封闭两槽(title / note)塞不下第三件,于是那三处各写一份 `.head` ——
 * 正是立这件要治的病本身。
 *
 * 它是 **props 而不是 children**,与 title / note 同一条判据(文件头「API 形状」):
 * 檐是**卡自己的**,形态封闭 —— 一行标题、一格弱色注、右端一撮动作。
 * 卡身才是开放的那一半。
 *
 * 与 `note` 的位置关系,两档各说一次:
 *  · `notePlacement='inline'`(缺省)→ 檐里三件依次是 标题 / 读数 / 动作,
 *    **动作在最右**(读数是标题的附注,贴着标题走;动作是这张卡的入口,靠边站);
 *  · `notePlacement='below'` → 注自成一段落在檐外,檐里只剩标题与动作,
 *    **动作仍在檐右**(它的落点由「它是动作」决定,不由注站在哪儿决定)。
 *
 * 它**不会**让卡变成控件:动作是消费方塞进来的 `ui/Button` / `ui/IconButton`,
 * 卡自己一个事件都不收(见下「交互状态」那条守卫)。
 *
 * ── 三类状态(库件规格)────────────────────────────────────────────────
 *   生命状态:无订阅 / 无计时器 / 无模块级副作用 → 不需要 HMR dispose;
 *             `title` / `note` / `actions` **全部缺席时整条檐不渲染 DOM**
 *             (不是渲染一个空 div —— 空檐会在 column flex 里多吃一个 gap,
 *             卡身位置整段下移);三格里任一格在场,檐就在。
 *   交互状态:无。**卡不是控件** —— 它没有 hover / focus / disabled。
 *             整张卡可点的那一形(WorkspaceOverview 的工作区卡)是**结构性交互件**,
 *             归 `ui/ButtonBase`,不归这件:一件既是容器又是按钮,
 *             迟早要给它加 `onClick` 再加 `disabled` 再加 hover 配方。
 *             `actions` 不是这条的例外:交互归塞进来的那几颗钮自己,卡只给一格地方。
 *   数据状态:pad 两档、bordered 两态、note 两个落点、actions 在场 / 不在场、
 *             超长标题截断不换行(动作不弯腰 —— 一行恰有一个弯腰件)。
 *
 * ── 透传口子:落点自己的身份,不是样式旁路(09-01 批 2c)────────────────
 * 剩下的 `HTMLAttributes` 原样摊到根 `<div>`(照 `ui/Button` 的既有先例)。
 * 它开的是**落点自己的 `data-testid` / `role` / `aria-*`** —— 比如错误边界
 * 那张卡要带 `role="alert"` 才播得出来,而「是不是警报」是落点的事实,
 * 不是卡的事实,所以它不该变成这件的第 N 个 prop。
 * **样式仍然只走 `className` 皮肤**:透传不是给人塞 `style={{…}}` 的口子,
 * 那会把配方产地重新打散成每个消费面一份 —— 正是立这件要治的病。
 *
 * `title` 与 HTMLAttributes 自带的 `title` **撞名**,所以 Omit 掉后者:
 * 原生 `title=` 是浏览器那个悬停小黄条,本仓明令禁止(提示一律 `ui/Tooltip`);
 * 而这件的 `title` 是**卡的标题**,还是 ReactNode。两个词义不可能共存,
 * 留下的是卡的那一个 —— 想要原生 title 的人本来就该被 `ui:consume` 拦下。
 * ──────────────────────────────────────────────────────────────────────
 */
export interface CardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: ReactNode
  /** 弱色注。落点由 notePlacement 决定(并集里两种落点都真实存在)。 */
  note?: ReactNode
  /**
   * `'inline'`(缺省)= 标题右侧的一个**读数**(UsageCard 的缓存时刻);
   * `'below'` = 标题下方的一**句话**(ProviderDetail 的 .cardNote)。
   * 两者字号与行距不同,因为它们不是同一种东西 —— 见 .module.css。
   */
  notePlacement?: 'inline' | 'below'
  /**
   * 这张卡要给用户解释的一句(10-26 文案规矩):不摆在卡上,收进标题右边那枚「?」(`ui/HelpTip`),悬停 / 聚焦才看到。
   * 只在有标题时画;「?」紧跟标题、不进标题的 `<h*>`(进去了读屏念标题时会连「说明」一起念)。
   */
  help?: string
  /**
   * 檐右端那一撮动作(刷新钮 / ⋯ / 一对开关)。两档 note 之下**都在檐右**。
   * 塞进来的应当是 `ui/Button` / `ui/IconButton` —— 卡自己不收任何事件。
   */
  actions?: ReactNode
  /** 标题的标签名。缺省 h3;迁移时各面保持原级,别让无障碍树跳级。 */
  titleAs?: 'h2' | 'h3' | 'h4'
  size?: 'sm' | 'md'
  /** 缺省 true(并集里今天六处全有边线)。 */
  bordered?: boolean
  className?: string
  children?: ReactNode
}

export function Card({
  title,
  note,
  notePlacement = 'inline',
  help,
  actions,
  titleAs: Title = 'h3',
  size = 'sm',
  bordered = true,
  className,
  children,
  ...rest
}: CardProps) {
  const cls = [
    s.card,
    bordered ? s.bordered : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')

  const inlineNote = notePlacement === 'inline' && note != null
  const belowNote = notePlacement === 'below' && note != null
  const hasActions = actions != null
  const hasHead = title != null || inlineNote || hasActions || belowNote

  return (
    // `className` 显式在前:皮肤是这件算出来的那一串,`rest` 里已经没有它
    //(它被上面解构走了),所以透传不可能把皮肤覆盖掉。
    <div className={cls} data-size={size} {...rest}>
      {/* 空槽不渲染 DOM —— 理由见文件头「生命状态」。 */}
      {hasHead ? (
        <div className={s.head} data-actions={hasActions ? '' : undefined}>
          {title != null || inlineNote ? (
            <div className={s.titleRow}>
              {title == null ? null : help ? (
                <div className={s.titleWithHelp}>
                  <Title className={s.title}>{title}</Title>
                  <HelpTip content={help} />
                </div>
              ) : (
                <Title className={s.title}>{title}</Title>
              )}
              {inlineNote ? <span className={s.note}>{note}</span> : null}
            </div>
          ) : null}
          {belowNote ? <p className={s.noteBelow}>{note}</p> : null}
          {hasActions ? <div className={s.actions}>{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </div>
  )
}
