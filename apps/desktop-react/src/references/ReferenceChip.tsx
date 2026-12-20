import { useCallback, useEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import { notify } from '../services/notify'
import { ButtonBase } from '../ui/ButtonBase'
import { PathText } from '../ui/PathText'
import { FileGlyphMark } from '../content/FileGlyph'
import { Tooltip } from '../ui/Tooltip'
import { Menu, MenuItem } from '../ui/Menu'
import { COPY_FEEDBACK_MS } from '../components/motion'
import { useHomeDir } from '../data/home-dir'
import { useReferenceHost } from './host-context'
import { referenceKindOf } from './registry'
import type { ChipAction } from './kind'
import type { MessageKey } from '../i18n'
import chipStyles from './ReferenceChip.module.css'

/**
 * **一枚引用画出来的样子** —— 全壳唯一那一只(正本 §2)。
 *
 * 09-12 之前这里是三个各写各的组件(`RefChip` / `SkillChip` / 三段裸 `<span>`),
 * 每加一种引用就多一个。今天它只读那一种自述交出来的 `ChipSpec` **数据表**:
 * 图标 / 记号 / 标签 / 提示 / 可不可点全由那一种说,这只文件一个种类名都不认得。
 *
 * ── 09-14:它从「气泡里那一枚」升成**三个宿主那一枚** ──────────────────────
 * 输入框的草稿(`ComposerInput` 的宿主节点 + `createPortal`)、在飞的乐观气泡
 * (`ChatStream` 的 `UserBubble`)、落账的气泡(`content/user-message`)画的都是
 * 这一只、读的都是同一份 `render(ref)`。所以一条消息从按下回车到落账**一次形都
 * 不换** —— 那正是「所见即所发」在代码里的那一句(正本 §6)。皮住在
 * `ReferenceChip.module.css`,同样只有一份。
 *
 * ── 两形,判据是「点得点不得」 ────────────────────────────────────────────
 *  · 可点 = 一枚真按钮(`ui/ButtonBase`,裸钮三类判的第③类:它有自己的形,
 *    不该硬套 `ui/Button`);提示走 `ui/Tooltip`(禁 native `title=`),
 *    键盘可达是 `<button>` 自带的那一格,焦点环走全局 `:focus-visible`。
 *  · 不可点 = 一枚 `<span>`。**屏幕上不该出现一个按下去没反应的东西** ——
 *    所以「可点」不是一档皮肤开关,它说的是这一种到底有没有 `open`。
 *
 * ── pending 那一格的判据:`open` 交回来的是不是一个 promise ────────────────
 * 同步开完的(文件 / 目录:一句 `placeRef`)一格都不闪;要等一发的(技能得先问
 * 一次表)才画「在飞」。**不转圈**(spinner 只许出现在按钮内或状态栏,而这是
 * 一枚行内小牌)—— 只把 `aria-busy` 打上,让 CSS 压淡一档。
 *
 * **不用 `disabled` 挡重复点**:一颗拿着焦点的按钮变 disabled,浏览器会把焦点
 * 丢回 `<body>` —— 那正是响应链 I1 禁的那一形。改用一格 ref 当闸:pending 期间
 * 再点是恒等,焦点一动不动。
 *
 * ── 右键:一种引用说得出「还能怎么开」时才有菜单(2026-11-24)────────────
 * 左键那一下由 `kind.open` 说(默认怎么开);右键这张表由 `kind.actions` 说
 * (**还能怎么开**)。两件事都是自述,这只文件照旧一个种类名都不认得 —— 它只把
 * `ChipAction[]` 画成 `ui/Menu` 的几行。出处引用因此有了「在内置浏览器打开 /
 * 在默认浏览器打开」两种选法(markdown 行内链接用的是同一份 `content/link-open`)。
 *
 * 键盘那一路与 `workbench/Tabs` 的页签菜单同一条:`ContextMenu` 键与 `Shift+F10`
 * 把菜单开在 chip 下缘。没有 `actions` 的引用右键什么都不发生(不弹浏览器自己
 * 那张「复制 / 检查」的菜单 —— 壳里没有那个面)。
 */
/* 2026-11-25:图标与文字共用行内 baseline(`.ref` 是 display:inline)。 */
export function ReferenceChip({
  kindId,
  value,
  prose = false,
}: {
  kindId: string
  value: unknown
  prose?: boolean
}) {
  const t = useT()
  // 家目录:一格宿主事实,拿到之前是 null = 路径不缩(判词在 `data/home-dir`)。
  const home = useHomeDir()
  // 这一枚长在谁身上(哪条会话)。判词整段在 `host-context.tsx`。
  const host = useReferenceHost()
  const [pending, setPending] = useState(false)
  const [menuAt, setMenuAt] = useState<{
    x: number
    y: number
    actions: readonly ChipAction[]
  } | null>(null)
  /** 复制那一类的就地反馈:哪一行、现在是哪句话。菜单不关,过一拍换回来。 */
  const [feedback, setFeedback] = useState<{ index: number; key: MessageKey } | null>(null)
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const busy = useRef(false)
  const kind = referenceKindOf(kindId)
  const spec = kind?.render?.(value)

  useEffect(() => () => clearTimeout(feedbackTimer.current), [])

  /**
   * 跑一次「开 / 右键里的一行」。同步答 boolean 的不闪;pending 那一格与点击
   * 共用同一道闸 —— 菜单里再点一下与 chip 上再点一下是同一件事。
   */
  const fire = useCallback(
    (outcome: boolean | Promise<boolean>) => {
      const failed = () => {
        if (!spec?.failKey) return
        // 路全落空。说一句话就够 —— 没有详情可看,也不该赖着不走。
        notify({
          level: 'warn',
          source: spec.failSource ?? 'chat.reference',
          title: t(spec.failKey, spec.tooltipArgs),
        })
      }
      if (typeof outcome === 'boolean') {
        if (!outcome) failed()
        return
      }
      busy.current = true
      setPending(true)
      void outcome
        .then((ok) => {
          if (!ok) failed()
        })
        // 开那一下自己抛了也是「没开成」—— 不许留下一条无人接的 rejection。
        .catch(() => failed())
        .finally(() => {
          busy.current = false
          setPending(false)
        })
    },
    [spec, t],
  )

  const click = useCallback(() => {
    if (busy.current || !kind?.open) return
    fire(kind.open(value, host))
  }, [kind, value, host, fire])

  /** 这一枚有没有右键菜单;有就开在给定的那一点并答 true。 */
  const openMenu = useCallback(
    (x: number, y: number) => {
      const actions = kind?.actions?.(value, host) ?? []
      if (actions.length === 0) return false
      clearTimeout(feedbackTimer.current)
      setFeedback(null)
      setMenuAt({ x, y, actions })
      return true
    },
    [kind, value, host],
  )

  // 认得出却画不出来在登记那一刻就抛了(registry),所以这一句只会在
  // 「这台上没登记过这一种」时成立 —— 那时什么都不画,而不是画半个空壳。
  if (!spec) return null

  const asPath = prose && Boolean(spec.glyph)
  const className = asPath ? `${spec.className} ${chipStyles.prosePath}` : spec.className

  const body = (
    <>
      {asPath ? null : spec.glyph ? (
        <FileGlyphMark glyph={spec.glyph} className={spec.iconClassName} size="inline" />
      ) : (
        spec.icon && <spec.icon className={spec.iconClassName} strokeWidth={1.75} aria-hidden="true" />
      )}
      {spec.mark && <span aria-hidden="true">{spec.mark}</span>}
      {spec.labelClassName ? <span className={spec.labelClassName}>{spec.label}</span> : spec.label}
      {/* 名字后面那一截语法(行号 / 符号名)。它**不进弯腰件**:一行恰有一个
          会缩的东西,而截掉 `:12` 之后这枚 chip 说的就不是同一件事了。 */}
      {spec.suffix && <span className={spec.suffixClassName}>{spec.suffix}</span>}
    </>
  )

  /*
   * 屏幕上那句提示:**这一种自述了什么就画什么**,三档按具体程度排 ——
   * 路径(两层形)▷ 一截数据(URL,不过字典)▷ 字典里那一句。这只文件照旧一个
   * 种类名都不认得:它读的是表上那一格,不是「这个 label 看起来像不像路径」
   * (判词整段在 `content/model/title-tip.ts`)。
   */
  const hint = spec.tooltipKey ? t(spec.tooltipKey, spec.tooltipArgs) : undefined
  const tip = spec.tooltipPath ? (
    <PathText path={spec.tooltipPath.path} home={home} layout="stacked" dir={spec.tooltipPath.dir} />
  ) : (
    spec.tooltipText ?? hint
  )

  if (!spec.clickable) {
    /*
     * 不可点 = 一枚 `<span>`,**但它照样可以有提示**(09-14,网页那一枚要说出
     * 整条 URL)。span 进不了 Tab 序,所以这一形的提示只有悬停一条路 ——
     * 那正是「它不是一个可操作的东西」的诚实后果,不必给它硬挂一个 aria-label。
     */
    const plain = (
      <span className={className} data-ref-kind={spec.dataKind}>
        {body}
      </span>
    )
    return tip ? <Tooltip content={tip} side="top">{plain}</Tooltip> : plain
  }

  const menu = menuAt ? (
    <Menu x={menuAt.x} y={menuAt.y} onClose={() => setMenuAt(null)}>
      {menuAt.actions.map((action, index) => {
        const shown = feedback?.index === index ? feedback : null
        return (
          <MenuItem
            key={`${action.labelKey}-${index}`}
            testId={`ref-action-${index}`}
            icon={action.icon}
            iconBox
            iconTone={action.iconTone}
            onClick={() => {
              /*
               * 有就地反馈的那一行(复制)**不关菜单**:关掉就没地方落「已复制」
               * 了。开浏览器那两行照旧点完就关 —— 它们没有就地反馈可言。
               */
              if (action.feedback) {
                const keys = action.feedback
                void Promise.resolve(action.run(host))
                  .then((ok) => {
                    setFeedback({ index, key: ok ? keys.done : keys.failed })
                  })
                  .catch(() => {
                    setFeedback({ index, key: keys.failed })
                  })
                  .finally(() => {
                    clearTimeout(feedbackTimer.current)
                    feedbackTimer.current = setTimeout(() => setFeedback(null), COPY_FEEDBACK_MS)
                  })
                return
              }
              setMenuAt(null)
              if (busy.current) return
              fire(action.run(host))
            }}
          >
            {shown ? t(shown.key) : t(action.labelKey)}
          </MenuItem>
        )
      })}
    </Menu>
  ) : null

  const button = (
    <ButtonBase
      className={className}
      data-ref-kind={spec.dataKind}
      // **动词留在这儿**(09-13):`hint` 仍是「打开 /Users/…」整句全路径,
      // 屏幕上那一句换成了两层路径。可见文字(basename)包含在无障碍名里,
      // WCAG 2.5.3 成立;复制与打开走的也是全路径。
      aria-label={hint}
      aria-busy={pending || undefined}
      onClick={click}
      onContextMenu={(event) => {
        if (!openMenu(event.clientX, event.clientY)) return
        event.preventDefault()
        event.stopPropagation()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
        const rect = event.currentTarget.getBoundingClientRect()
        if (!openMenu(rect.left, rect.bottom)) return
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      {body}
    </ButtonBase>
  )

  return (
    <>
      {tip ? <Tooltip content={tip} side="top">{button}</Tooltip> : button}
      {menu}
    </>
  )
}
